// ---------- settings ----------
const BUDGET = 100;
const SAVE_KEY = "fpl-pick-score-squad-v2";
const IMPORT_KEY = "fpl-pick-score-import-v1";
const PLAN_KEY = "fpl-pick-score-plan-v1";

// every legal FPL formation: 3-5 defenders, 2-5 midfielders, 1-3 forwards
const FORMATIONS = {};
for (let d = 5; d >= 3; d--) {
  for (let m = 5; m >= 2; m--) {
    const f = 10 - d - m;
    if (f >= 1 && f <= 3) FORMATIONS[`${d}-${m}-${f}`] = [d, m, f];
  }
}

const shirtUrl = (teamCode) =>
  `https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${teamCode}-110.png`;
const badgeUrl = (teamCode) =>
  `https://resources.premierleague.com/premierleague/badges/70/t${teamCode}.png`;
const photoUrl = (code) =>
  `https://resources.premierleague.com/premierleague25/photos/players/110x140/${code}.png`;
const gwPoints = (p) => `${p.last_gw_points ?? 0} pts`;
const gwLabel = () => (data && data.last_gameweek ? `GW${data.last_gameweek}` : "Last GW");
const ppgText = (p) => Number(p.points_per_game || 0).toFixed(1);
// How many of all FPL managers own him (issue #91). "–" when FPL did not tell us
const ownedText = (p) => (typeof p.owned === "number" ? `${p.owned.toFixed(1)}%` : "–");
const scoreText = (p) => (p.pick_score == null ? "–" : Math.round(p.pick_score));
const matchesPosition = (player, position) =>
  position === "OUT" ? player.position !== "GKP" : player.position === position;
const labelOf = (position) => (position === "OUT" ? "SUB" : position);
const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- page elements ----------
const $ = (id) => document.getElementById(id);
const formationSelect = $("formation");
const pitchElement = $("pitch");
const benchElement = $("bench");
const statsElement = $("stats");
const overlay = $("overlay");
const searchInput = $("search");
const teamFilter = createMenu($("teamFilter"), "Filter by team", () => renderPickerList());
const priceFilter = createMenu($("priceFilter"), "Filter by price", () => renderPickerList());
const pickerList = $("pickerList");
const pickerTitle = $("pickerTitle");
const detailOverlay = $("detailOverlay");
const detailBody = $("detailBody");
const detailTitle = $("detailTitle");
const plannerElement = $("planner");

// ---------- state ----------
let data = null;
let teamsById = {};
let playersById = {};
let saved = readJson(SAVE_KEY, { formation: "4-4-2", squad: {}, teamId: "" });
let squad = saved.squad || {};
let imported = readJson(IMPORT_KEY, null);
let activeSlot = null;
let activePosition = null;
let detailSlot = null;
let detailPosition = null;
let captainId = saved.captain ?? null;
let viceId = saved.vice ?? null;

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value || fallback;
  } catch (error) {
    return fallback;
  }
}

function save() {
  localStorage.setItem(
    SAVE_KEY,
    JSON.stringify({
      formation: formationSelect.value,
      squad,
      teamId: $("teamId").value,
      captain: captainId,
      vice: viceId,
    })
  );
}

// ---------- slots ----------
function visibleSlots() {
  const [defenders, midfielders, forwards] = FORMATIONS[formationSelect.value];
  const counts = [["GKP", 1], ["DEF", defenders], ["MID", midfielders], ["FWD", forwards]];
  const rows = counts.map(([position, count]) =>
    Array.from({ length: count }, (_, i) => ({ id: `${position}-${i}`, position }))
  );
  const bench = ["GKP", "OUT", "OUT", "OUT"].map((position, i) => ({ id: `BEN-${i}`, position }));
  return { rows, bench };
}

function allSlots() {
  const { rows, bench } = visibleSlots();
  return [...rows.flat(), ...bench];
}

function spentExcluding(slotId) {
  return allSlots()
    .filter((s) => s.id !== slotId)
    .map((s) => playersById[squad[s.id]])
    .filter(Boolean)
    .reduce((sum, p) => sum + p.price, 0);
}

// ---------- drawing the pitch ----------
function nextFixture(team) {
  const fixture = team.fixtures[0];
  if (!fixture) return null;
  const opponent = teamsById[fixture.opp];
  const level = fixture.diff <= 2 ? "easy" : fixture.diff >= 4 ? "hard" : "";
  return { text: `${opponent.team_short} (${fixture.home ? "H" : "A"})`, level };
}

// ---------- transfer planner ----------

// The planner ranks swaps by expected points (xPts) from the model in src/scoring/xpts.py:
// the points we expect a player to score in the next games, given his playing time, his
// attack and defence numbers, and how strong each opponent is. Price and total points
// do not matter here, only what he is likely to score from now on.
let plannerWindow = 5; // how many upcoming games the planner looks at (1, 3 or 5)
const MIN_MINUTES_FOR_SUGGESTION = 270; // ignore players with a tiny sample (under 3 full games)

function xpts(player, games = plannerWindow) {
  return (player.xp || []).slice(0, games).reduce((sum, value) => sum + value, 0);
}

function avgDifficulty(player, games = plannerWindow) {
  const fixtures = teamsById[player.team_id].fixtures.slice(0, games);
  return fixtures.length ? fixtures.reduce((sum, f) => sum + f.diff, 0) / fixtures.length : 3;
}

function avgCleanSheet(player, games = plannerWindow) {
  const values = (player.cs || []).slice(0, games);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

// a short, honest explanation for a swap, built from the numbers behind the model
function swapReasons(out, incoming) {
  const reasons = [];
  if (out.availability < 1 || ["i", "d", "s", "u", "n"].includes(out.status)) {
    reasons.push(`${out.name} is a doubt (${Math.round(out.availability * 100)}% chance to play)`);
  }
  const easier = avgDifficulty(out) - avgDifficulty(incoming);
  if (easier >= 0.5) {
    reasons.push(`easier fixtures (difficulty ${avgDifficulty(incoming).toFixed(1)} vs ${avgDifficulty(out).toFixed(1)})`);
  }
  if (incoming.position !== "FWD") {
    const csIn = avgCleanSheet(incoming) * 100;
    const csOut = avgCleanSheet(out) * 100;
    if (csIn - csOut >= 5) reasons.push(`better clean-sheet chance (${Math.round(csIn)}% vs ${Math.round(csOut)}%)`);
  }
  const perGameIn = xpts(incoming) / plannerWindow;
  const perGameOut = xpts(out) / plannerWindow;
  if (!reasons.length || perGameIn - perGameOut >= 0.5) {
    reasons.push(`expected ${perGameIn.toFixed(1)} pts per game vs ${perGameOut.toFixed(1)}`);
  }
  return reasons.join(" · ");
}

function plannerSuggestions() {
  const suggestions = [];
  const minGain = 0.4 * plannerWindow; // at least 0.4 expected points per game
  for (const slot of allSlots()) {
    const current = playersById[squad[slot.id]];
    if (!current) continue;
    const others = Object.entries(squad).filter(([id]) => id !== slot.id).map(([, pid]) => playersById[pid]).filter(Boolean);
    const taken = new Set(others.map((p) => p.player_id));
    const budget = BUDGET - others.reduce((sum, p) => sum + p.price, 0);

    let best = null;
    for (const candidate of data.players) {
      if (candidate.position !== current.position || taken.has(candidate.player_id)) continue;
      if ((candidate.minutes || 0) < MIN_MINUTES_FOR_SUGGESTION || candidate.price > budget) continue;
      if (clubIsFull(squad, playersById, candidate, slot.id)) continue; // max 3 per club (web/rules.js)
      if (!best || xpts(candidate) > xpts(best)) best = candidate;
    }
    if (!best) continue;
    const gain = xpts(best) - xpts(current);
    if (gain >= minGain) suggestions.push({ slotId: slot.id, out: current, in: best, gain });
  }
  return suggestions.sort((a, b) => b.gain - a.gain).slice(0, 5);
}

function renderPlanner() {
  const picked = allSlots().filter((s) => squad[s.id]).length;
  if (picked < 15) {
    plannerElement.innerHTML = `<h2>Transfer planner</h2><div class="none">Fill all 15 spots (or import your team) to see suggested swaps.</div>`;
    return;
  }
  const suggestions = plannerSuggestions();
  const rows = suggestions
    .map((s) => {
      const outTeam = teamsById[s.out.team_id];
      const inTeam = teamsById[s.in.team_id];
      const priceDiff = s.in.price - s.out.price;
      const sign = priceDiff > 0 ? "+" : "";
      return `
      <div class="plan-row">
        <div class="plan-player out" data-info="${s.out.player_id}"><img src="${shirtUrl(outTeam.team_code)}" alt=""><div><strong>${escapeHtml(s.out.name)}</strong><span>${outTeam.team_short} · <b>${xpts(s.out).toFixed(1)} xPts</b> · ${gwLabel()}: ${gwPoints(s.out)}</span></div></div>
        <div class="plan-arrow">→</div>
        <div class="plan-player" data-info="${s.in.player_id}" data-info-slot="${s.slotId}" data-info-in="1"><img src="${shirtUrl(inTeam.team_code)}" alt=""><div><strong>${escapeHtml(s.in.name)}</strong><span>${inTeam.team_short} · <b>${xpts(s.in).toFixed(1)} xPts</b> · ${gwLabel()}: ${gwPoints(s.in)}</span><span class="plan-why">${escapeHtml(swapReasons(s.out, s.in))}</span></div></div>
        <div class="plan-money">£${s.in.price.toFixed(1)}m<span>(${sign}${priceDiff.toFixed(1)})</span></div>
        <div class="plan-gain">+${s.gain.toFixed(1)}</div>
        <button class="swap" data-plan-swap="${s.slotId}" data-plan-in="${s.in.player_id}">Swap</button>
      </div>`;
    })
    .join("");
  plannerElement.innerHTML = `
    <h2>Transfer planner</h2>
    <div class="plan-window" role="group" aria-label="Planning window">
      ${[1, 3, 5].map((n) => `<button type="button" class="${n === plannerWindow ? "active" : ""}" data-plan-window="${n}">Next ${n} ${n === 1 ? "game" : "games"}</button>`).join("")}
    </div>
    <p class="plan-note">Swaps ranked by <strong>expected points (xPts)</strong> over your next ${plannerWindow} ${plannerWindow === 1 ? "game" : "games"}. The model uses playing time, goals and assists chances, clean-sheet chances and how strong each opponent is. Price and past points are not counted, only what a player is likely to score. It is a prediction, not a promise. Budget and the 3-players-per-club rule are respected, and players with under 3 full games played are not suggested.</p>
    ${rows || `<div class="none">Your squad looks strong. No swap is clearly better right now.</div>`}`;
}

// ---------- plan ahead (issue #80) ----------
// Transfers over the next 5 gameweeks. The rules are in web/plan.js; this part only draws them.
// It never changes your real squad above: a plan is only an idea you can try.
const PLAN_WEEKS = 5;
const MAX_WEEK_TRANSFERS = 5; // enough for a first version, and keeps a week readable
// transfers are saved per gameweek number, so last week's plan never slides into this week
let aheadPlan = readJson(PLAN_KEY, { startFree: 1, transfers: {} }); // { startFree, transfers: { 19: [{ out, in }] }, chips: { 21: "3xc" } }
aheadPlan.chips = aheadPlan.chips || {}; // plans saved before issue #82 have no chips
let aheadDraft = null; // the transfer you are choosing right now: { gw, out }
let aheadSuggest = false; // are the suggestions open?
let aheadIdeaTab = "one"; // which options are shown: "one" transfer or "two"
let aheadPosition = "all"; // suggestions for every position, or only GKP, DEF, MID or FWD
const SMALL_GAIN = 2; // xPts over the whole plan; below this, saving the transfer may be just as good
const aheadOthersOpen = new Set(); // players whose "more" list is open
const aheadOpen = new Set(); // gameweeks whose "Squad" list is open

const aheadSquad = () => allSlots().map((s) => squad[s.id]).filter((id) => playersById[id]);
const planGameweeks = () => Array.from({ length: PLAN_WEEKS }, (_, i) => nextGameweek() + i).filter((gw) => gw <= 38);
const xptsInGameweek = (id, gw) => gameweekXpts(playersById[id].xp || [], teamsById[playersById[id].team_id].fixtures, gw);
// £100m like My Team, or what your squad costs today if prices already took it above that
const planBudget = () => Math.max(BUDGET, squadCost(aheadSquad(), playersById));

// Chips: the ones you have really played (from your imported team), and the ones in this plan
const chipsKnown = () => Array.isArray(imported?.chips);
const playedChips = () => (chipsKnown() ? imported.chips : []);
const plannedChips = () => checkPlannedChips(aheadPlan.chips, planGameweeks(), playedChips()); // { chips, problems }
const asList = (chips) => Object.entries(chips).map(([gw, name]) => ({ name, event: Number(gw) }));
const isFreeTransferChip = (name) => FREE_TRANSFER_CHIPS.includes(name);

// transfersByGw: { gw: [{ out, in }] }, chipsByGw: { gw: name }
function runPlan(transfersByGw, chipsByGw = {}) {
  const gameweeks = planGameweeks();
  return evaluatePlan({
    squad: aheadSquad(), weeks: gameweeks.map((gw) => transfersByGw[gw] || []),
    chips: gameweeks.map((gw) => chipsByGw[gw] || null), startFree: aheadPlan.startFree,
    gameweeks, playersById, budget: planBudget(), xptsOf: xptsInGameweek,
  });
}

function savePlan() {
  localStorage.setItem(PLAN_KEY, JSON.stringify(aheadPlan));
  renderPlanAhead();
}

function renderPlanAhead() {
  const view = $("planAhead");
  if (aheadSquad().length < 15) {
    view.innerHTML = `<h2>Plan ahead</h2><div class="none">Fill all 15 spots (or import your team) to plan your next ${PLAN_WEEKS} gameweeks.</div>`;
    return;
  }
  const { chips, problems } = plannedChips();
  const plan = runPlan(aheadPlan.transfers, chips);
  const difference = plan.total - runPlan({}).total; // against no transfers and no chips
  const hits = plan.weeks.reduce((sum, week) => sum + week.cost, 0);
  // the squad a week starts from: after a Free Hit, that is the squad from before it
  const squadBefore = (i) => (!i ? aheadSquad() : plan.weeks[i - 1].chip === "freehit" ? squadBefore(i - 1) : plan.weeks[i - 1].squad);
  const planned = plan.weeks.some((week) => (aheadPlan.transfers[week.gw] || []).length || aheadPlan.chips[week.gw]);
  view.innerHTML = `
    <h2>Plan ahead</h2>
    <p class="plan-note">Try transfers for the next ${plan.weeks.length} gameweeks. Your real squad above does not change. Each week counts the <strong>expected points (xPts) of your best 11</strong>, minus 4 points for every extra transfer. The captain's double points are not counted.</p>
    ${chipNoteHtml(chips)}
    <div class="ahead-free">
      <span id="aheadFreeLabel">Free transfers you have now</span>
      <div class="plan-window" role="group" aria-labelledby="aheadFreeLabel">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-ahead-free="${n}" class="${n === aheadPlan.startFree ? "active" : ""}" aria-pressed="${n === aheadPlan.startFree}">${n}</button>`).join("")}
      </div>
    </div>
    <button type="button" class="swap" data-ahead-suggest="1" aria-expanded="${aheadSuggest}">${aheadSuggest ? "Hide suggestions" : "Suggest a plan"}</button>
    ${aheadSuggest ? aheadSuggestHtml(aheadIdeas()) : ""}
    <div class="ahead-total" role="status">
      <div><strong>${plan.total.toFixed(1)}</strong><span>xPts in ${plan.weeks.length} gameweeks${hits ? `, after -${hits} for extra transfers` : ""}</span></div>
      ${planned ? `<div class="ahead-diff ${difference >= 0.05 ? "up" : difference <= -0.05 ? "down" : ""}">${signed(difference)} compared with no transfers or chips</div>
      <button type="button" class="ghost" data-ahead-clear="1">Clear plan</button>` : ""}
    </div>
    <div class="ahead-weeks">${plan.weeks.map((week, i) => aheadWeekHtml(week, squadBefore(i), problems[week.gw])).join("")}</div>`;
  plan.weeks.forEach((week, i) => placeChipMenu(week, i, chips));
  if (aheadSuggest) $("aheadPositionPlace").append(aheadPositionMenu.root);
  const drafting = plan.weeks.findIndex((week) => aheadDraft && week.gw === aheadDraft.gw);
  if (drafting >= 0) placeAheadMenus(squadBefore(drafting), aheadPlan.transfers[aheadDraft.gw] || []);
}

// Which chips are about to be lost, or how to let the app know your chips
function chipNoteHtml(chips) {
  if (!chipsKnown()) return `<p class="plan-note">Import your team with your Team ID so the chip menus know which chips you have already played.</p>`;
  const lost = chipsToLose(planGameweeks(), [...playedChips(), ...asList(chips)]);
  if (!lost) return "";
  const names = lost.names.map((name) => CHIPS[name]).join(", ");
  const one = lost.names.length === 1;
  return `<p class="chip-warning"><strong>⚠ ${names}:</strong> ${one ? "you lose this chip" : "you lose these chips"} after GW${lost.lastGw} if you don't use ${one ? "it" : "them"}. New chips start in GW${lost.lastGw + 1}.</p>`;
}

const signed = (value) => `${value >= 0.05 ? "+" : ""}${Math.abs(value) < 0.05 ? "0.0" : value.toFixed(1)}`;

function aheadWeekHtml(week, before, chipIssue) {
  const transfers = aheadPlan.transfers[week.gw] || [];
  const nameOf = (id) => (playersById[id] ? `${escapeHtml(playersById[id].name)} <small>${teamsById[playersById[id].team_id].team_short}</small>` : "Unknown player");
  const rows = transfers.map((t, i) => `
    <li><span><b class="out">${nameOf(t.out)}</b> → <b>${nameOf(t.in)}</b></span>
      <button type="button" class="ahead-remove" data-ahead-remove="${i}" data-gw="${week.gw}" aria-label="Remove this transfer">&times;</button></li>`).join("");
  const drafting = aheadDraft && aheadDraft.gw === week.gw;
  return `
    <article class="ahead-week">
      <header>
        <h3>GW${week.gw}</h3>
        <span class="ahead-xpts">${(week.xpts + week.chipXpts).toFixed(1)} xPts${week.cost ? ` <b>-${week.cost}</b>` : ""}</span>
      </header>
      <p class="ahead-info">${isFreeTransferChip(week.chip) ? `${week.made} ${week.made === 1 ? "transfer" : "transfers"}, all free` : `${week.free} free ${week.free === 1 ? "transfer" : "transfers"} · ${week.made} used${week.extra ? ` · ${week.extra} extra` : ""}`}</p>
      <div class="chip-place" id="chipPlace${week.gw}"></div>
      ${week.chip ? `<p class="chip-effect">${chipEffectText(week)}</p>` : ""}
      ${chipIssue ? `<p class="ahead-reason">⚠ Chip not counted: ${escapeHtml(chipIssue)}</p>` : ""}
      ${rows ? `<ul class="ahead-transfers">${rows}</ul>` : ""}
      ${week.reason ? `<p class="ahead-reason">⚠ Not counted: ${escapeHtml(week.reason)}</p>` : ""}
      ${drafting ? aheadDraftHtml(week.gw, before)
        : transfers.length < (isFreeTransferChip(week.chip) ? 15 : MAX_WEEK_TRANSFERS) && !week.reason ? `<button type="button" class="ghost" data-ahead-add="${week.gw}">Add transfer</button>` : ""}
      <details data-gw="${week.gw}" ${aheadOpen.has(week.gw) ? "open" : ""}>
        <summary>Squad and best 11${week.formation ? ` (${week.formation})` : ""}</summary>
        ${aheadSquadHtml(week)}
      </details>
    </article>`;
}

function chipEffectText(week) {
  if (week.chip === "bboost") return `Your bench adds <b>${signed(week.chipXpts)}</b> xPts.`;
  if (week.chip === "3xc") return `${week.captain ? escapeHtml(playersById[week.captain].name) : "Your captain"} counts 3 times: <b>${signed(week.chipXpts)}</b> xPts.`;
  if (week.chip === "wildcard") return "Transfers cost no points, and the new squad stays.";
  return `Transfers cost no points. Your old squad comes back in GW${week.gw + 1}.`;
}

// One chip menu per week, made once and moved into its week each time the section is redrawn.
const chipMenus = [];
function placeChipMenu(week, index, chips) {
  const { gw } = week;
  if (!chipMenus[index]) {
    const made = newAheadMenu(`chipMenu${index}`, "Chip", () => chooseChip(made.gw, made.menu.value));
    chipMenus[index] = made;
  }
  const { root, menu } = chipMenus[index];
  chipMenus[index].gw = gw;
  const others = Object.fromEntries(Object.entries(chips).filter(([week]) => Number(week) !== gw));
  const without = runPlan(aheadPlan.transfers, others).total;
  const rows = Object.entries(CHIPS).map(([name, text]) => {
    const problem = chipProblem(name, gw, [...playedChips(), ...asList(others)]);
    if (problem) return { value: name, text, info: blockedText(name, gw, others), disabled: true };
    const gain = runPlan(aheadPlan.transfers, { ...others, [gw]: name }).total - without;
    const nothingYet = isFreeTransferChip(name) && !week.made;
    return { value: name, text, info: nothingYet ? "free transfers" : `${signed(gain)} xPts` };
  });
  const chosen = aheadPlan.chips[gw] || "";
  menu.setOptions([{ value: "", text: "No chip" }, ...rows], chosen);
  $(`chipPlace${gw}`).append(root);
}

// Why a chip is grey, short enough for the menu (the full rules are in chipProblem, web/chips.js)
function blockedText(name, gw, planned) {
  const inSet = (chip) => chip.name === name && chipSet(chip.event) === chipSet(gw);
  const played = playedChips().find(inSet);
  if (played) return `used in GW${played.event}`;
  const later = asList(planned).find(inSet);
  if (later) return `planned in GW${later.event}`;
  return name === "freehit" ? "not 2 weeks in a row" : "not possible";
}

function chooseChip(gw, name) {
  if (name) aheadPlan.chips[gw] = name;
  else delete aheadPlan.chips[gw];
  savePlan();
  chipMenus.find((made) => made.gw === gw).root.querySelector("button").focus();
}

// Suggestions are for the coming gameweek, so a Wildcard or Free Hit planned there changes them:
// transfers are free, and with a Free Hit only that one gameweek counts.
function ideaChip() {
  const name = plannedChips().chips[nextGameweek()];
  return isFreeTransferChip(name) ? name : null;
}
const ideaGameweeks = () => (ideaChip() === "freehit" ? [nextGameweek()] : planGameweeks());
const ideaFreeTransfers = () => (ideaChip() ? MAX_FREE_TRANSFERS : aheadPlan.startFree);

// The best options for the coming gameweek (suggestTransfers in web/plan.js): { one: [...], two: [...] }
function aheadIdeas() {
  const candidates = buyableIds();
  return suggestTransfers({
    squad: aheadSquad(), candidates, startFree: ideaFreeTransfers(), gameweeks: ideaGameweeks(),
    playersById, budget: planBudget(), xptsOf: xptsInGameweek, isEasier: hasEasierGames, position: aheadPosition,
  });
}

// Average difficulty of a player's games in the planned gameweeks (1 easy to 5 hard, FPL's own rating)
function planDifficulty(id) {
  const gameweeks = ideaGameweeks();
  const games = teamsById[playersById[id].team_id].fixtures.filter((f) => gameweeks.includes(f.gw));
  return games.length ? games.reduce((sum, f) => sum + f.diff, 0) / games.length : 5; // no game at all is the worst
}
const hasEasierGames = (outId, inId) => planDifficulty(inId) < planDifficulty(outId);

// Two tabs (1 or 2 transfers), each with a ranked list: one suggestion for each player you could sell.
function aheadSuggestHtml(ideas) {
  const gw = nextGameweek();
  const lastGw = ideaGameweeks().at(-1);
  const options = ideas[aheadIdeaTab];
  const tab = (key, label) => {
    const best = ideas[key][0];
    return `<button type="button" data-ahead-tab="${key}" class="${key === aheadIdeaTab ? "active" : ""}" aria-pressed="${key === aheadIdeaTab}">${label}${best ? ` · best +${best.gain.toFixed(1)}` : ""}</button>`;
  };
  const kind = aheadPosition === "all" ? "" : `${AHEAD_POSITIONS[aheadPosition].one} `;
  const empty = aheadIdeaTab === "one"
    ? `No ${kind || "single "}transfer you can afford adds points to your best 11.${kind ? "" : " Save your free transfer."}`
    : `No pair of ${kind}transfers ${transferCosts([2], ideaFreeTransfers())[0].cost ? "earns back what it costs" : "adds points to your best 11"}.`;
  const suggested = new Set(ideas.one.map((idea) => idea.transfers[0].out));
  const keep = aheadSquad()
    .filter((id) => !suggested.has(id) && (aheadPosition === "all" || playersById[id].position === aheadPosition))
    .map((id) => escapeHtml(playersById[id].name));
  const keepNote = aheadIdeaTab === "one" && options.length && keep.length
    ? `<p class="plan-note"><strong>No swap for:</strong> ${keep.join(", ")}. Nobody you can afford would add points to your best 11 in their place.</p>` : "";
  return `
    <div class="ahead-ideas">
      <div class="ahead-filter">
        <div class="plan-window" role="group" aria-label="How many transfers">${tab("one", "1 transfer")}${tab("two", "2 transfers")}</div>
        <div id="aheadPositionPlace"></div>
      </div>
      ${options.length ? `<ol>${options.map((idea, i) => aheadIdeaHtml(idea, String(i), gw, lastGw)).join("")}</ol>` : `<div class="none">${empty}</div>`}
      ${keepNote}
      <p class="plan-note">One suggestion for each player out. The new player is expected to score more and, when possible, has easier games. Big number: xPts added to your best 11 ${lastGw === gw ? `in GW${gw}` : `from GW${gw} to GW${lastGw}`}, after any points cost.${ideaChip() ? ` Transfers are free because you planned ${CHIPS[ideaChip()]} in GW${gw}.` : ""} Bench Boost and Triple Captain points are not included here. All transfers are made in GW${gw}, from the squad above. In the coloured boxes, green is an easy game and red a hard one; H is a home game and A is away. These are predictions: when two options are close, choose the player you trust more and check the news.${options.length && options[0].gain < SMALL_GAIN ? " <strong>These gains are small, so saving your transfer may be just as good.</strong>" : ""}</p>
    </div>`;
}

// One option: the swaps with their next games, the numbers to compare, and a button to try it.
// place: where the option is in the list, "3" or, for another replacement of that player, "3.1"
function aheadIdeaHtml(idea, place, gw, lastGw) {
  const playerHtml = (id, out) => {
    const p = playersById[id];
    const team = teamsById[p.team_id];
    return `<span class="ahead-idea-player ${out ? "out" : ""}"><img src="${shirtUrl(team.team_code)}" alt="">
      <span><b>${escapeHtml(p.name)}</b><small><img src="${badgeUrl(team.team_code)}" alt="">${team.team_short} · £${p.price.toFixed(1)}m</small></span></span>`;
  };
  const planXpts = (id) => ideaGameweeks().reduce((sum, week) => sum + xptsInGameweek(id, week), 0).toFixed(1);
  const swapHtml = (t) => `
    <div class="ahead-swap">
      ${playerHtml(t.out, true)}<span class="plan-arrow" aria-label="to">→</span>${playerHtml(t.in)}
      ${gameStripHtml(t.out)}<span></span>${gameStripHtml(t.in)}
      <small class="ahead-why"><span>${planXpts(t.out)} → <b>${planXpts(t.in)} xPts</b></span>
        <span class="${t.easier ? "easier" : ""}">${t.easier ? "✓ Easier games" : "Games not easier"} (difficulty ${planDifficulty(t.out).toFixed(1)} → ${planDifficulty(t.in).toFixed(1)})</span></small>
    </div>`;
  const withIdea = runPlan({ [gw]: idea.transfers }, { [gw]: ideaChip() }).weeks[0];
  const firstWeek = withIdea.net - runPlan({}).weeks[0].net; // the points cost is paid in the first week
  const left = planBudget() - squadCost(withIdea.squad, playersById);
  const others = idea.others || [];
  return `
    <li class="ahead-idea ${place === "0" ? "best" : ""}">
      <span class="ahead-rank">${place.includes(".") ? "" : Number(place) + 1}</span>
      <div class="ahead-swaps">${idea.transfers.map(swapHtml).join("")}</div>
      <div class="ahead-idea-facts"><span>GW${gw} only: <b>${signed(firstWeek)}</b></span><span>Money left: <b>£${Math.max(left, 0).toFixed(1)}m</b></span>${idea.cost ? `<span>Cost: <b>-${idea.cost}</b> (already taken off)</span>` : ""}</div>
      <span class="plan-gain" title="xPts added by GW${lastGw}">+${idea.gain.toFixed(1)}</span>
      <button type="button" class="ghost" data-ahead-use="${place}">Use this plan</button>
      ${others.length ? `
      <details class="ahead-others" ${aheadOthersOpen.has(idea.transfers[0].out) ? "open" : ""} data-out="${idea.transfers[0].out}">
        <summary>${others.length} more for ${escapeHtml(playersById[idea.transfers[0].out].name)}</summary>
        <ol>${others.map((other, i) => aheadIdeaHtml(other, `${place}.${i}`, gw, lastGw)).join("")}</ol>
      </details>` : ""}
    </li>`;
}

// A player's games in the planned gameweeks as small coloured boxes, same colours as the Fixtures page.
// H = at home, A = away.
function gameStripHtml(id) {
  const { fixtures } = teamsById[playersById[id].team_id];
  return `<span class="game-strip">${gamesByGameweek(fixtures, planGameweeks()).map((games, i) => games.map((game) => {
    const opponent = teamsById[game.opp];
    const label = `GW${planGameweeks()[i]}: ${opponent.team_name} ${game.home ? "at home" : "away"}, ${LEVEL_NAMES[game.diff]}`;
    return `<i class="level-${game.diff}" title="${escapeHtml(label)}">${opponent.team_short}<small>${game.home ? "H" : "A"}</small></i>`;
  }).join("") || `<i title="GW${planGameweeks()[i]}: no game">–</i>`).join("")}</span>`;
}

function useAheadIdea(place) {
  const planned = Object.values(aheadPlan.transfers).some((list) => list.length);
  if (planned && !confirm("Replace the transfers you already planned?")) return;
  const [index, other] = place.split(".");
  const idea = aheadIdeas()[aheadIdeaTab][index];
  const { transfers } = other === undefined ? idea : idea.others[other];
  aheadPlan.transfers = { [nextGameweek()]: transfers.map((t) => ({ out: t.out, in: t.in })) };
  aheadDraft = null;
  savePlan(); // the list stays open, so you can try another option
  $("planAhead").querySelector(`[data-ahead-use="${place}"]`).focus();
}

// Two menus: who goes out, then who comes in. They are the app's own dropdown (createMenu), made once
// and moved into the open week each time the section is redrawn.
function newAheadMenu(id, label, onChange) {
  const root = document.createElement("div");
  root.className = "menu";
  root.id = id;
  return { root, menu: createMenu(root, label, onChange) };
}
const aheadOutMenu = newAheadMenu("aheadOutMenu", "Player out", () => chooseAheadOut(Number(aheadOutMenu.menu.value) || null));
const aheadInMenu = newAheadMenu("aheadInMenu", "Player in", () => chooseAheadIn(Number(aheadInMenu.menu.value) || null));

// Which position do you want suggestions for?
const AHEAD_POSITIONS = {
  all: { many: "All positions" },
  GKP: { many: "GK · Goalkeepers", one: "goalkeeper" },
  DEF: { many: "DEF · Defenders", one: "defender" },
  MID: { many: "MID · Midfielders", one: "midfielder" },
  FWD: { many: "ATT · Attackers", one: "attacker" },
};
const aheadPositionMenu = newAheadMenu("aheadPositionMenu", "Position", () => {
  aheadPosition = aheadPositionMenu.menu.value;
  renderPlanAhead();
  aheadPositionMenu.root.querySelector("button").focus();
});
aheadPositionMenu.menu.setOptions(Object.entries(AHEAD_POSITIONS).map(([value, { many }]) => ({ value, text: many })));

function aheadDraftHtml(gw, before) {
  if (!before.includes(aheadDraft.out)) aheadDraft.out = null; // an earlier week changed and he is gone
  return `
    <div class="ahead-draft">
      <span class="ahead-label">Player out</span>
      <div id="aheadOutPlace"></div>
      ${aheadDraft.out ? `
      <span class="ahead-label">Player in</span>
      <div id="aheadInPlace"></div>
      <p class="ahead-info">Best first, by xPts from GW${gw} to GW${planGameweeks().at(-1)}. Only players you can afford are listed: to buy someone expensive, add a cheaper swap first.</p>` : ""}
      <button type="button" class="ghost" data-ahead-cancel="1">Cancel</button>
    </div>`;
}

// Fill the menus and put them in their places (after the section is drawn).
function placeAheadMenus(before, transfers) {
  const { gw, out } = aheadDraft;
  const weeksLeft = planGameweeks().filter((week) => week >= gw);
  const value = (id) => weeksLeft.reduce((sum, week) => sum + xptsInGameweek(id, week), 0);
  const option = (id) => {
    const p = playersById[id];
    const team = teamsById[p.team_id];
    return {
      value: id, text: p.name, image: shirtUrl(team.team_code), badge: badgeUrl(team.team_code),
      note: `${p.position} · ${team.team_short}`, price: `£${p.price.toFixed(1)}m`, xpts: `${value(id).toFixed(1)} xPts`,
    };
  };
  const selling = new Set(transfers.map((t) => t.out));
  const order = ["GKP", "DEF", "MID", "FWD"];
  const mine = before
    .filter((id) => !selling.has(id))
    .sort((a, b) => order.indexOf(playersById[a].position) - order.indexOf(playersById[b].position));
  aheadOutMenu.menu.setOptions([{ value: "", text: "Choose who goes out" }, ...mine.map(option)], out || "");
  $("aheadOutPlace").append(aheadOutMenu.root);
  if (!out) return;

  const allowed = data.players
    .filter((p) => p.position === playersById[out].position && p.availability > 0)
    .map((p) => p.player_id)
    .filter((id) => applyTransfers(before, [...transfers, { out, in: id }], playersById, planBudget()).ok)
    .sort((a, b) => value(b) - value(a));
  aheadInMenu.menu.setOptions([
    { value: "", text: allowed.length ? "Choose who comes in" : "Nobody fits your budget" }, ...allowed.map(option),
  ]);
  $("aheadInPlace").append(aheadInMenu.root);
}

function chooseAheadOut(id) {
  aheadDraft.out = id;
  renderPlanAhead();
  (id ? aheadInMenu : aheadOutMenu).root.querySelector("button").focus();
}

function chooseAheadIn(id) {
  if (!id) return;
  const { gw, out } = aheadDraft;
  aheadPlan.transfers[gw] = [...(aheadPlan.transfers[gw] || []), { out, in: id }];
  aheadDraft = null;
  savePlan();
  $("planAhead").querySelector(`[data-ahead-add="${gw}"]`)?.focus();
}

function aheadSquadHtml(week) {
  const playing = new Set(week.eleven);
  const list = (ids) => ids.map((id) => `<span class="chip">${escapeHtml(playersById[id].name)} ${xptsInGameweek(id, week.gw).toFixed(1)}</span>`).join("");
  const lines = ["GKP", "DEF", "MID", "FWD"].map((position) =>
    `<div><b>${position}</b><div class="fixtures">${list(week.eleven.filter((id) => playersById[id].position === position))}</div></div>`).join("");
  return `<div class="ahead-squad">${lines}<div><b>Bench</b><div class="fixtures">${list(week.squad.filter((id) => !playing.has(id)))}</div></div></div>`;
}

// Clicks in the Plan ahead section
function onAheadClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  const { aheadFree, aheadAdd, aheadRemove, aheadClear, aheadCancel, aheadSuggest: suggestClicked, aheadUse, aheadTab, gw } = button.dataset;
  if (suggestClicked) {
    aheadSuggest = !aheadSuggest;
    renderPlanAhead();
    $("planAhead").querySelector("[data-ahead-suggest]").focus();
  } else if (aheadUse) {
    useAheadIdea(aheadUse);
  } else if (aheadTab) {
    aheadIdeaTab = aheadTab;
    renderPlanAhead();
    $("planAhead").querySelector(`[data-ahead-tab="${aheadTab}"]`).focus();
  } else if (aheadFree) {
    aheadPlan.startFree = Number(aheadFree);
    savePlan();
    $("planAhead").querySelector(`[data-ahead-free="${aheadFree}"]`).focus(); // keep keyboard focus
  } else if (aheadAdd) {
    aheadDraft = { gw: Number(aheadAdd), out: null };
    renderPlanAhead();
    aheadOutMenu.root.querySelector("button").focus();
  } else if (aheadRemove) {
    aheadPlan.transfers[gw].splice(Number(aheadRemove), 1);
    savePlan();
  } else if (aheadClear) {
    aheadPlan.transfers = {};
    aheadPlan.chips = {};
    aheadDraft = null;
    savePlan();
  } else if (aheadCancel) {
    aheadDraft = null;
    renderPlanAhead();
  }
}

// ---------- captain and vice-captain ----------
function ensureCaptainsValid() {
  const inSquad = new Set(Object.values(squad));
  if (captainId !== null && !inSquad.has(captainId)) captainId = null;
  if (viceId !== null && !inSquad.has(viceId)) viceId = null;
}

function setCaptain(id) {
  if (viceId === id) viceId = null;
  captainId = captainId === id ? null : id;
}

function setVice(id) {
  if (captainId === id) captainId = null;
  viceId = viceId === id ? null : id;
}

// Captain and vice-captain for my starting 11, issue #74. Same rule as the Compare page's
// Captain mode (#72): expected points for the next gameweek, via captainPicks() in compare.js.
// Returns up to 2 picks, captain first: { role: "C" | "V", xpts, reasons, player }.
function suggestedCaptains() {
  const starters = visibleSlots().rows.flat()
    .map((s) => playersById[squad[s.id]])
    .filter(Boolean);
  if (!starters.length) return [];
  return captainPicks(starters.map(captainCandidate), nextGameweek())
    .filter((pick) => pick.role)
    .map((pick) => ({ ...pick, player: playersById[pick.id] }));
}

function scoreTier(player) {
  if (player.pick_score == null) return "tier-none";
  if (player.pick_score >= 80) return "tier-high";
  if (player.pick_score >= 60) return "tier-mid";
  return "tier-low";
}

function armbandHtml(playerId) {
  if (playerId === captainId) return `<span class="armband">C</span>`;
  if (playerId === viceId) return `<span class="armband vice">V</span>`;
  return "";
}

function spotHtml(slot) {
  const player = playersById[squad[slot.id]];
  const swap = swapState(slot);
  if (!player) {
    return `
      <div class="spot ${swap.cls}" data-slot="${slot.id}" data-position="${slot.position}">
        <div class="empty"><span class="plus">+</span><span class="pos">${labelOf(slot.position)}</span></div>
      </div>`;
  }
  const team = teamsById[player.team_id];
  const fixture = nextFixture(team);
  return `
    <div class="spot ${swap.cls}" data-slot="${slot.id}" data-position="${slot.position}" ${swap.why ? `title="${escapeHtml(swap.why)}"` : ""}>
      <button class="remove" data-remove="${slot.id}" aria-label="Remove ${escapeHtml(player.name)}">&times;</button>
      <span class="score ${scoreTier(player)}">${scoreText(player)}</span>
      ${armbandHtml(player.player_id)}
      <img class="shirt" src="${shirtUrl(team.team_code)}" alt="${team.team_short} shirt">
      <div class="name">${escapeHtml(player.name)}</div>
      <div class="pts">${gwLabel()}: ${gwPoints(player)}</div>
      <div class="info ${fixture ? fixture.level : ""}">${fixture ? fixture.text : team.team_short}</div>
    </div>`;
}

// ---------- swap a substitute (issue #70) ----------
// Swap mode starts from a player card: the pitch then shows which players he can swap with
// (the rule is substitute() in web/rules.js), and a bar explains what to do, with Cancel.
let swapFrom = null;      // the slot the swap started from, or null
let swapMessage = "";     // why the last tapped player could not be swapped

const currentFormation = () => FORMATIONS[formationSelect.value];
const positionOfPlayer = (id) => playersById[id] && playersById[id].position;

// the result of swapping `swapFrom` with `slotId`, from the bench player's side
function trySwap(slotId) {
  const [bench, starter] = swapFrom.startsWith("BEN-") ? [swapFrom, slotId] : [slotId, swapFrom];
  return substitute(squad, positionOfPlayer, currentFormation(), bench, starter);
}

function startSwap(slotId) {
  swapFrom = slotId;
  swapMessage = "";
  render();
}

function cancelSwap() {
  swapFrom = null;
  swapMessage = "";
  render();
}

function finishSwap(result) {
  squad = result.squad;
  formationSelect.value = result.formation;
  // FPL's captain and vice-captain must start: a benched captain hands the armband to the vice
  const starters = new Set(Object.entries(squad).filter(([s]) => !s.startsWith("BEN-")).map(([, id]) => id));
  if (captainId !== null && !starters.has(captainId)) { captainId = starters.has(viceId) ? viceId : null; viceId = null; }
  if (viceId !== null && !starters.has(viceId)) viceId = null;
  swapFrom = null;
  swapMessage = "";
  save();
  render();
}

// classes for a spot while swap mode is on: the start, a possible swap, or not possible (with why)
function swapState(slot) {
  if (!swapFrom) return { cls: "", why: "" };
  if (slot.id === swapFrom) return { cls: "swap-source", why: "" };
  const sameSide = slot.id.startsWith("BEN-") === swapFrom.startsWith("BEN-");
  if (sameSide || !squad[slot.id]) return { cls: "swap-no", why: "Pick a player from the other group (starters or substitutes)." };
  const result = trySwap(slot.id);
  return result.ok ? { cls: "swap-ok", why: "" } : { cls: "swap-no", why: result.reason };
}

function renderSwapBar() {
  const bar = $("swapBar");
  bar.hidden = !swapFrom;
  document.body.classList.toggle("swapping", Boolean(swapFrom));
  if (!swapFrom) return;
  const player = playersById[squad[swapFrom]];
  const target = swapFrom.startsWith("BEN-") ? "a starter" : "a substitute";
  bar.innerHTML = `
    <span><strong>Swap ${escapeHtml(player.name)}:</strong> tap ${target} with a green ring.
      ${swapMessage ? `<em class="swap-why">${escapeHtml(swapMessage)}</em>` : ""}</span>
    <button type="button" class="secondary" data-swap-cancel="1">Cancel</button>`;
}

// The formation menu only offers shapes that show every starter (web/rules.js), so changing it
// can never hide a player. With a full starting 11 there is one shape: change it with swaps.
function tidyFormation() {
  squad = compactStarters(squad); // close gaps left by removed players: DEF-0, DEF-2 -> DEF-0, DEF-1
  const fits = fittingFormations(squad, FORMATIONS);
  for (const option of formationSelect.options) option.disabled = !fits.includes(option.value);
  if (!fits.includes(formationSelect.value) && fits.length) {
    formationSelect.value = fits[0]; // an older saved team with a hidden player: show him again
    save();
  }
  $("formationNote").textContent = fits.length === 1 ? "Change the shape by swapping a substitute in." : "";
}

function render() {
  tidyFormation();
  ensureCaptainsValid();
  const { rows, bench } = visibleSlots();
  pitchElement.innerHTML = rows
    .map((row) => `<div class="row">${row.map(spotHtml).join("")}</div>`)
    .join("");
  benchElement.innerHTML = bench.map(spotHtml).join("");
  renderStats([...rows.flat(), ...bench]);
  renderRateTeam();
  renderPlanner();
  renderPlanAhead();
  renderSwapBar();
}

// The "Best captain" tile above the pitch: C and V with xPts and the same reasons as Compare (#74)
function captainCardHtml() {
  const picks = suggestedCaptains();
  if (!picks.length) {
    return `<div class="stat"><div class="label">Best captain</div><div class="value small">Pick starters first</div></div>`;
  }
  const rows = picks.map((pick) => {
    // the xPts number is shown next to the name, so the "Highest xPts ..." reason would repeat it
    const reasons = pick.reasons.filter((r) => !r.includes("xPts"));
    return `
      <div class="captain-line">
        <span class="captain-role ${pick.role === "V" ? "vice" : ""}" aria-label="${pick.role === "C" ? "Captain" : "Vice-captain"}">${pick.role}</span>
        <div class="captain-who">
          <strong>${escapeHtml(pick.player.name)}</strong> <span class="sub">${pick.xpts.toFixed(1)} xPts</span>
          <ul class="captain-reasons">${reasons.map((r) =>
            `<li class="${r.startsWith("⚠") ? "warn" : ""}">${escapeHtml(r)}</li>`).join("")}</ul>
        </div>
      </div>`;
  }).join("");
  return `
    <div class="stat captain-card">
      <div class="label">Best captain · GW${nextGameweek()}</div>
      ${rows}
      <button class="swap tiny" data-apply-captain="1">Use suggestion</button>
    </div>`;
}

function renderStats(slots) {
  const picked = slots.map((s) => playersById[squad[s.id]]).filter(Boolean);
  const scored = picked.filter((p) => p.pick_score != null);
  const spent = picked.reduce((sum, p) => sum + p.price, 0);
  const left = BUDGET - spent;
  const average = scored.length
    ? Math.round(scored.reduce((sum, p) => sum + p.pick_score, 0) / scored.length)
    : 0;
  statsElement.innerHTML = `
    <div class="stat"><div class="label">Players</div><div class="value">${picked.length}/15</div></div>
    <div class="stat"><div class="label">Budget left</div><div class="value ${left < 0 ? "over" : ""}">£${left.toFixed(1)}m</div></div>
    <div class="stat"><div class="label">Spent</div><div class="value">£${spent.toFixed(1)}m</div></div>
    <div class="stat"><div class="label">Avg Pick Score</div><div class="value">${average}</div></div>
    <button type="button" class="stat rate-tile" data-go-rate="1" id="rateTile" hidden></button>
    ${captainCardHtml()}`;
}

// ---------- rate my team (issue #92) ----------
// The rules are in web/rate.js. Here we give them the squad on the pitch, and put the reasons into words.
const RATE_NAMES = { eleven: "Best 11", playing: "Who will play", future: "Next 5 games", bench: "Bench", captain: "Captain" };
const rateLevel = (score) => (score >= 70 ? "good" : score >= 50 ? "fair" : "weak");
const RATE_WORDS = { good: "Strong", fair: "Okay", weak: "Weak" };

function teamToRate() {
  const { rows, bench } = visibleSlots();
  const idsIn = (slots) => slots.map((s) => squad[s.id]).filter((id) => playersById[id]);
  return {
    eleven: idsIn(rows.flat()), bench: idsIn(bench), captain: captainId,
    players: data.players.filter((p) => p.xp && p.availability > 0),
    playersById, budget: planBudget(), gameweeks: planGameweeks(), xptsOf: xptsInGameweek,
    labelOf: (id) => startLabel(playersById[id], predictions, nextGameweek()),
  };
}
// the players worth buying: the same ones as in Plan ahead
const buyableIds = () => data.players
  .filter((p) => (p.minutes || 0) >= MIN_MINUTES_FOR_SUGGESTION && p.availability > 0).map((p) => p.player_id);

// One sentence that says why a check got its score
function rateReason(check) {
  const names = (ids) => ids.map(playerName).join(", ");
  const points = (value) => value.toFixed(0);
  if (check.name === "eleven") return `We expect ${points(check.mine)} points. A very strong 11 for the same money: ${points(check.best)}.`;
  if (check.name === "future") return `Your best 11s: ${points(check.mine)} points. A very strong 11 for the same money: ${points(check.best)}.`;
  if (check.name === "playing") return check.risky.length ? `May not start: ${names(check.risky)}.` : "All your starters will probably play.";
  if (check.name === "bench") return check.ready.length ? `${check.ready.length} of 4 will probably start for their club: ${names(check.ready)}.` : "Nobody on your bench will probably start for his club.";
  if (!check.captain) return "You have no captain in your 11.";
  return check.captain === check.top ? `${playerName(check.top)} has the most expected points.` : `${playerName(check.top)} has more expected points than ${playerName(check.captain)}.`;
}

function renderRateTeam() {
  const view = $("rateTeam");
  const team = teamToRate();
  const rating = rateTeam(team);
  const tile = $("rateTile");
  tile.hidden = !rating;
  if (!rating) {
    view.innerHTML = `<h2>Rate my team</h2><div class="none">Fill all 15 spots (or import your team) to see your score.</div>`;
    return;
  }
  const level = rateLevel(rating.score);
  tile.innerHTML = `<span class="label">Team score</span><span class="value rate-${level}">${rating.score}<small>/100</small></span>`;
  view.innerHTML = `
    <h2>Rate my team</h2>
    <p class="plan-note">How ready your squad is for gameweek ${nextGameweek()}. The score is <strong>our own opinion</strong>, not a promise of points.</p>
    <div class="rate">
      <div class="rate-score rate-${level}"><strong>${rating.score}</strong><span>out of 100</span><b>${RATE_WORDS[level]}</b></div>
      <ul class="rate-checks">${rating.checks.map((check) => `
        <li class="rate-${rateLevel(check.score)}">
          <div><b>${RATE_NAMES[check.name]}</b><span>${check.points} of ${check.weight} points</span></div>
          <i class="rate-bar" aria-hidden="true"><i style="width:${Math.round(check.score)}%"></i></i>
          <p>${rateReason(check)}</p>
        </li>`).join("")}</ul>
    </div>
    <p class="plan-note rate-money">${moneyNote()}</p>
    ${fixesHtml(findFixes(team, buyableIds()))}`;
}

// Money in the bank gives no points in the score: saving it for a transfer can be a good plan
function moneyNote() {
  const left = BUDGET - squadCost(aheadSquad(), playersById);
  const text = left >= 1 ? `£${left.toFixed(1)}m of your £${BUDGET}m is not used. A better player could help, if you are not saving it for a transfer.`
    : "Almost all your money is in your players.";
  return `<strong>Money in the bank:</strong> ${text} This is from today's prices and is not part of the score.`;
}

const FIX_TITLES = { swap: "Change your 11", captain: "Change your captain", transfer: "Make a transfer" };
const FIX_BUTTONS = { swap: "Swap them", captain: "Make him captain", transfer: "Try in Plan ahead" };

function fixesHtml(fixes) {
  if (!fixes.length) return `<p class="plan-note">We found no change that makes your score clearly better. Good job!</p>`;
  const points = (id) => xptsInGameweek(id, nextGameweek()).toFixed(1);
  const person = (id) => `<b>${playerName(id)}</b> (${points(id)})`;
  const text = ({ type, out, in: coming }) => {
    if (type === "captain") return `${person(coming)}${out ? ` instead of ${person(out)}` : ""}.`;
    if (type === "swap") return `Start ${person(coming)} and put ${person(out)} on the bench.`;
    return `Sell ${person(out)} and buy ${person(coming)}, £${playersById[coming].price.toFixed(1)}m.`;
  };
  return `
    <h3 class="fixes-title">Your weak spots</h3>
    <p class="plan-note">The best changes we found, free ones first. The number after a name is his expected points in gameweek ${nextGameweek()}. Do them in this order: each one starts from the team after the one before it.</p>
    <ol class="fixes">${fixes.map((fix) => `
      <li><div><strong>${FIX_TITLES[fix.type]} <em>+${fix.gain} score</em></strong><p>${text(fix)}</p></div>
        <button type="button" class="ghost" data-fix="${fix.type}" data-out="${fix.out ?? ""}" data-in="${fix.in}">${FIX_BUTTONS[fix.type]}</button></li>`).join("")}</ol>
    ${fixes.some((fix) => fix.type === "transfer") ? `<p class="plan-note">A transfer above your free ones costs 4 points in FPL. A better bench helps most when you play your Bench Boost, or when a starter misses his game.</p>` : ""}`;
}

// "Swap them" and "Make him captain" change the team on this page. A transfer goes to Plan ahead,
// where you see what it costs and what it gives over the next games.
function useFix({ fix, out, in: coming }) {
  const [outId, inId] = [Number(out), Number(coming)];
  if (fix === "transfer") {
    const week = aheadPlan.transfers[nextGameweek()] || [];
    aheadPlan.transfers[nextGameweek()] = [...week.filter((t) => t.out !== outId && t.in !== inId), { out: outId, in: inId }];
    savePlan();
    $("planAhead").scrollIntoView({ behavior: "smooth" });
    return;
  }
  if (fix === "captain") {
    if (viceId === inId) viceId = captainId; // the old captain becomes the vice-captain
    captainId = inId;
  } else {
    const slotOf = (id) => allSlots().find((s) => squad[s.id] === id).id;
    const result = substitute(squad, positionOfPlayer, currentFormation(), slotOf(inId), slotOf(outId));
    if (!result.ok) return;
    squad = result.squad;
    formationSelect.value = result.formation;
  }
  save();
  render();
}

// ---------- player card with compare ----------
function fixtureChips(team) {
  return team.fixtures
    .map((f) => {
      const level = f.diff <= 2 ? "easy" : f.diff >= 4 ? "hard" : "";
      return `<span class="chip ${level}">${teamsById[f.opp].team_short} (${f.home ? "H" : "A"})</span>`;
    })
    .join("");
}

function openDetail(slotId, position) {
  detailSlot = slotId;
  detailPosition = position;
  const player = playersById[squad[slotId]];
  const team = teamsById[player.team_id];
  const budgetForSlot = BUDGET - spentExcluding(slotId);
  const taken = new Set(
    Object.entries(squad).filter(([slot]) => slot !== slotId).map(([, id]) => id)
  );
  const better = data.players
    .filter(
      (p) =>
        matchesPosition(p, position) &&
        p.player_id !== player.player_id &&
        !taken.has(p.player_id) &&
        p.pick_score != null &&
        p.pick_score > (player.pick_score ?? 0) &&
        p.price <= budgetForSlot &&
        !clubIsFull(squad, playersById, p, slotId)
    )
    .sort((a, b) => b.pick_score - a.pick_score)
    .slice(0, 6);

  const availability =
    player.availability >= 1 ? "Available" : `${Math.round(player.availability * 100)}% chance`;

  detailTitle.textContent = player.name;
  detailBody.innerHTML = `
    <div class="detail-top">
      <img class="photo" src="${photoUrl(player.player_code)}" alt="${escapeHtml(player.name)}">
      <div class="facts">
        <div class="fact"><div class="label">Team</div><div class="value">${team.team_short}</div></div>
        <div class="fact"><div class="label">Price</div><div class="value">£${player.price.toFixed(1)}m</div></div>
        <div class="fact"><div class="label">Pick Score</div><div class="value">${scoreText(player)}</div></div>
        <div class="fact"><div class="label">Total points</div><div class="value">${player.total_points}</div></div>
        <div class="fact"><div class="label">${gwLabel()} points</div><div class="value">${player.last_gw_points ?? 0}</div></div>
        <div class="fact"><div class="label">Points per game</div><div class="value">${ppgText(player)}</div></div>
        <div class="fact"><div class="label">Owned by</div><div class="value">${ownedText(player)}</div></div>
        <div class="fact"><div class="label">xPts, next 5</div><div class="value">${xpts(player, 5).toFixed(1)}</div></div>
        <div class="fact"><div class="label">Status</div><div class="value">${availability}</div></div>
        <div class="fact"><div class="label">Budget for swap</div><div class="value">£${budgetForSlot.toFixed(1)}m</div></div>
      </div>
    </div>
    ${playerPageLink(player)}
    <h3>Next 5 games</h3>
    <div class="fixtures">${fixtureChips(team)}</div>
    <h3>Better options (same position, fits your budget)</h3>
    ${
      better.length
        ? better
            .map((p) => {
              const t = teamsById[p.team_id];
              const priceDiff = p.price - player.price;
              const sign = priceDiff > 0 ? "+" : "";
              return `
        <div class="alt-row">
          <img src="${shirtUrl(t.team_code)}" alt="">
          <div class="who"><strong>${escapeHtml(p.name)}</strong><span>${escapeHtml(t.team_name)}</span></div>
          <div class="money">£${p.price.toFixed(1)}m (${sign}${priceDiff.toFixed(1)})</div>
          <div class="up">+${Math.round(p.pick_score - (player.pick_score ?? 0))}</div>
          <button class="swap" data-swap="${p.player_id}">Swap</button>
        </div>`;
            })
            .join("")
        : `<div class="none">No better player fits your budget. This pick looks strong.</div>`
    }
    <div class="captain-buttons">
      <button class="secondary ${player.player_id === captainId ? "on" : ""}" data-captain="${player.player_id}">${player.player_id === captainId ? "Captain ✓" : "Make captain"}</button>
      <button class="secondary ${player.player_id === viceId ? "on" : ""}" data-vice="${player.player_id}">${player.player_id === viceId ? "Vice-captain ✓" : "Make vice-captain"}</button>
    </div>
    <button class="secondary" data-sub-start="${slotId}">${slotId.startsWith("BEN-") ? "Bring into the starting 11" : "Swap with a substitute"}</button>
    <button class="secondary" data-change="1">Choose another player</button>`;
  detailOverlay.hidden = false;
}

// The button on both player cards that opens his own page (issue #93)
const playerPageLink = (player) => `<a class="swap wide page-link" href="#/player/${player.player_id}">See his form and last games ›</a>`;

// Read-only player card, used by the Transfer planner (the player is not in a slot, or is going out)
function openPlayerInfo(playerId, swapSlot) {
  const player = playersById[playerId];
  if (!player) return;
  const team = teamsById[player.team_id];
  const availability =
    player.availability >= 1 ? "Available" : `${Math.round(player.availability * 100)}% chance`;
  detailSlot = null;
  detailTitle.textContent = player.name;
  detailBody.innerHTML = `
    <div class="detail-top">
      <img class="photo" src="${photoUrl(player.player_code)}" alt="${escapeHtml(player.name)}">
      <div class="facts">
        <div class="fact"><div class="label">Team</div><div class="value">${team.team_short}</div></div>
        <div class="fact"><div class="label">Position</div><div class="value">${player.position}</div></div>
        <div class="fact"><div class="label">Price</div><div class="value">£${player.price.toFixed(1)}m</div></div>
        <div class="fact"><div class="label">Pick Score</div><div class="value">${scoreText(player)}</div></div>
        <div class="fact"><div class="label">Total points</div><div class="value">${player.total_points}</div></div>
        <div class="fact"><div class="label">${gwLabel()} points</div><div class="value">${player.last_gw_points ?? 0}</div></div>
        <div class="fact"><div class="label">Points per game</div><div class="value">${ppgText(player)}</div></div>
        <div class="fact"><div class="label">Owned by</div><div class="value">${ownedText(player)}</div></div>
        <div class="fact"><div class="label">xPts, next 5</div><div class="value">${xpts(player, 5).toFixed(1)}</div></div>
        <div class="fact"><div class="label">Status</div><div class="value">${availability}</div></div>
      </div>
    </div>
    ${playerPageLink(player)}
    <h3>Next 5 games</h3>
    <div class="fixtures">${fixtureChips(team)}</div>
    ${swapSlot ? `<button class="swap wide" data-info-swap="${playerId}" data-info-swap-slot="${swapSlot}">Swap this player into my team</button>` : ""}`;
  detailOverlay.hidden = false;
}

function closeDetail() {
  detailOverlay.hidden = true;
  detailSlot = null;
}

// ---------- dropdown menu ----------
// A normal <select> cannot show images, so this is our own: a button that opens a list.
// Keyboard: arrows, Home/End, Enter or Space to choose, Escape to close, letters to jump.
function createMenu(root, label, onChange) {
  let options = []; // [{ value, text, image }], for a player also { badge, note, price, xpts },
  // and { info, disabled }: a small text on the right, and a row that can't be chosen
  let active = 0; // the highlighted row while the list is open
  root.innerHTML = `
    <button type="button" class="menu-button" role="combobox" aria-haspopup="listbox"
      aria-expanded="false" aria-controls="${root.id}List" aria-label="${label}"></button>
    <div class="menu-list" id="${root.id}List" role="listbox" aria-label="${label}" hidden></div>`;
  const button = root.querySelector(".menu-button");
  const list = root.querySelector(".menu-list");

  const content = (o) =>
    `${o.image ? `<img src="${o.image}" alt="" onerror="this.style.visibility='hidden'">` : ""}${o.note ? playerContent(o) : `<span>${escapeHtml(o.text)}</span>${o.info ? `<small class="menu-info">${escapeHtml(o.info)}</small>` : ""}`}`;
  const playerContent = (o) => `
    <span class="menu-player"><strong>${escapeHtml(o.text)}</strong>
      <small><img src="${o.badge}" alt="" onerror="this.style.visibility='hidden'">${o.note}</small></span>
    <span class="menu-numbers"><strong>${o.price}</strong><small>${o.xpts}</small></span>`;

  function highlight(index) {
    active = Math.max(0, Math.min(index, options.length - 1));
    [...list.children].forEach((row, i) => row.classList.toggle("active", i === active));
    button.setAttribute("aria-activedescendant", `${root.id}-${active}`);
    list.children[active]?.scrollIntoView({ block: "nearest" });
  }
  function open() {
    list.hidden = false;
    button.focus(); // Safari does not focus a button when it is clicked
    button.setAttribute("aria-expanded", "true");
    highlight(options.findIndex((o) => o.value === menu.value));
  }
  function close() {
    list.hidden = true;
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
  }
  function choose(index) {
    if (options[index].disabled) return;
    menu.value = options[index].value;
    showChoice();
    close();
    onChange();
  }
  function showChoice() {
    const index = options.findIndex((o) => o.value === menu.value);
    button.innerHTML = content(options[index]);
    button.setAttribute("aria-label", `${label}: ${options[index].text}`);
    [...list.children].forEach((row, i) => row.setAttribute("aria-selected", String(i === index)));
  }

  button.addEventListener("click", () => (list.hidden ? open() : close()));
  root.addEventListener("mousedown", (event) => event.preventDefault()); // keep focus on the button
  list.addEventListener("click", (event) => {
    const row = event.target.closest(".menu-option");
    if (row) choose([...list.children].indexOf(row));
  });
  button.addEventListener("blur", close); // moving on with Tab closes the list
  document.addEventListener("pointerdown", (event) => {
    if (!root.contains(event.target)) close(); // and so does a click or tap anywhere else
  });
  button.addEventListener("keydown", (event) => {
    const moves = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: options.length - 1 };
    if (list.hidden) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      open();
    } else if (event.key in moves) {
      highlight(moves[event.key]);
    } else if (event.key === "Enter" || event.key === " ") {
      choose(active);
    } else if (event.key === "Escape") {
      event.stopPropagation(); // close only this list, not the whole picker
      close();
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      const index = options.findIndex((o) => o.text.toLowerCase().startsWith(event.key.toLowerCase()));
      if (index >= 0) highlight(index);
    } else {
      return;
    }
    event.preventDefault();
  });

  const menu = {
    value: "",
    setOptions(newOptions, value = newOptions[0].value) {
      options = newOptions;
      menu.value = value;
      list.innerHTML = options
        .map((o, i) => `<div class="menu-option" role="option" id="${root.id}-${i}" ${o.disabled ? `aria-disabled="true"` : ""}>${content(o)}</div>`)
        .join("");
      showChoice();
      close();
    },
  };
  return menu;
}

// ---------- player picker ----------
const PRICE_STEP = 0.5; // the price menu goes down in steps of £0.5m

// Fill the two menus each time the picker opens, so prices fit the chosen position.
function fillPickerFilters() {
  const teams = [...data.teams].sort((a, b) => a.team_name.localeCompare(b.team_name));
  teamFilter.setOptions([
    { value: "", text: "All teams" },
    ...teams.map((t) => ({ value: t.team_id, text: t.team_name, image: badgeUrl(t.team_code) })),
  ]);

  const prices = data.players.filter((p) => matchesPosition(p, activePosition)).map((p) => p.price);
  const highest = Math.floor(Math.max(...prices) / PRICE_STEP) * PRICE_STEP;
  const lowest = Math.min(...prices);
  const options = [
    { value: "", text: "Any price" },
    { value: "high", text: "High to low" },
    { value: "low", text: "Low to high" },
  ];
  for (let price = highest; price >= lowest; price -= PRICE_STEP) {
    options.push({ value: price, text: `Up to £${price.toFixed(1)}m` });
  }
  priceFilter.setOptions(options);
}

function openPicker(slotId, position) {
  activeSlot = slotId;
  activePosition = position;
  pickerTitle.textContent = position === "OUT" ? "Choose a substitute" : `Choose a ${position}`;
  searchInput.value = "";
  fillPickerFilters();
  overlay.hidden = false;
  renderPickerList();
  searchInput.focus();
}

function closePicker() {
  overlay.hidden = true;
  activeSlot = null;
}

function renderPickerList() {
  const query = searchInput.value.trim().toLowerCase();
  const teamId = Number(teamFilter.value); // 0 means all teams
  const maxPrice = Number(priceFilter.value) || Infinity; // the first three choices have no limit
  const taken = new Set(
    Object.entries(squad).filter(([slot]) => slot !== activeSlot).map(([, id]) => id)
  );
  const matches = data.players
    .filter((p) => matchesPosition(p, activePosition))
    .filter((p) => (!teamId || p.team_id === teamId) && p.price <= maxPrice)
    .filter((p) => {
      const team = teamsById[p.team_id];
      return (
        !query ||
        p.name.toLowerCase().includes(query) ||
        team.team_name.toLowerCase().includes(query) ||
        team.team_short.toLowerCase().includes(query)
      );
    });

  // "Low to high" sorts cheapest first; every other price choice sorts most expensive first
  if (priceFilter.value === "low") matches.sort((a, b) => a.price - b.price);
  else if (priceFilter.value) matches.sort((a, b) => b.price - a.price);

  if (!matches.length) {
    pickerList.innerHTML = `<div class="empty-list">No players found</div>`;
    return;
  }
  pickerList.innerHTML = matches
    .map((p) => {
      const team = teamsById[p.team_id];
      // FPL rule: max 3 per club (the player leaving this slot does not count)
      const clubFull = !taken.has(p.player_id) && clubIsFull(squad, playersById, p, activeSlot);
      const note = clubFull ? `${MAX_PER_CLUB} from ${escapeHtml(team.team_name)} already` : `${escapeHtml(team.team_name)} · ${ownedText(p)} own him`;
      return `
        <div class="player-row ${taken.has(p.player_id) || clubFull ? "taken" : ""} ${clubFull ? "club-full" : ""}"
          data-player="${p.player_id}" aria-disabled="${taken.has(p.player_id) || clubFull}">
          <img src="${shirtUrl(team.team_code)}" alt="">
          <div class="who"><strong>${escapeHtml(p.name)}</strong><span>${note}</span></div>
          <span class="price">£${p.price.toFixed(1)}m</span>
          <span class="badge ${scoreTier(p)}">${scoreText(p)}</span>
        </div>`;
    })
    .join("");
}

// ---------- import my FPL team ----------
function setStatus(message, kind) {
  const element = $("importStatus");
  element.textContent = message;
  element.className = `import-status ${kind || ""}`;
}

async function importTeam(teamId) {
  setStatus("Loading your team...", "");
  let response;
  try {
    response = await fetch(`${window.TEAM_API_BASE || ""}/api/team/${teamId}`, { cache: "no-store" });
  } catch (error) {
    setStatus("Could not reach the helper. Locally, start the app with: python src/server/serve.py", "error");
    return;
  }
  let result = null;
  try {
    result = await response.json();
  } catch (error) {
    /* not JSON */
  }
  if (!response.ok || !result || result.error) {
    const text = result && result.error ? result.error : "The helper is not running. Start it with: python src/server/serve.py";
    setStatus(text, "error");
    return;
  }
  applyImport(result);
}

function applyImport(result) {
  const starters = result.picks
    .filter((pick) => pick.slot <= 11)
    .sort((a, b) => a.slot - b.slot)
    .map((pick) => playersById[pick.player_id])
    .filter(Boolean);
  const counts = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  starters.forEach((p) => counts[p.position]++);
  const formation = `${counts.DEF}-${counts.MID}-${counts.FWD}`;

  const next = {};
  const used = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  starters.forEach((p) => {
    next[`${p.position}-${used[p.position]++}`] = p.player_id;
  });
  result.picks
    .filter((pick) => pick.slot > 11)
    .sort((a, b) => a.slot - b.slot)
    .forEach((pick, i) => {
      if (playersById[pick.player_id]) next[`BEN-${i}`] = pick.player_id;
    });

  if (FORMATIONS[formation]) formationSelect.value = formation;
  squad = next;
  const captainPick = result.picks.find((pick) => pick.captain);
  const vicePick = result.picks.find((pick) => pick.vice);
  captainId = captainPick ? captainPick.player_id : null;
  viceId = vicePick ? vicePick.player_id : null;
  imported = result;
  restartAlerts();
  localStorage.setItem(IMPORT_KEY, JSON.stringify(result));
  save();
  render();
  showPage();
  setStatus(`Loaded ${result.team_name} (gameweek ${result.gameweek}). ${chipsLeftText(nextGameweek(), result.chips)} Check the Leagues page for your ranks.`, "ok");
}

// ---------- leagues page ----------
function movement(rank, lastRank) {
  if (!rank || !lastRank) return `<span class="move same">–</span>`;
  if (rank < lastRank) return `<span class="move up">▲ ${lastRank - rank}</span>`;
  if (rank > lastRank) return `<span class="move down">▼ ${rank - lastRank}</span>`;
  return `<span class="move same">=</span>`;
}

// canOpen: classic leagues are links to their table; head-to-head tables are not supported yet
function leagueGroup(title, leagues, canOpen = true) {
  if (!leagues.length) return "";
  const cards = leagues
    .map((league) => {
      const content = `
        <span class="league-name">${escapeHtml(league.name)}</span>
        <span class="league-rank">${league.rank ? league.rank.toLocaleString() : "–"}</span>
        ${movement(league.rank, league.last_rank)}`;
      return canOpen
        ? `<a class="league-card" href="#/leagues/${league.id}">${content}<span class="league-open" aria-hidden="true">›</span></a>`
        : `<div class="league-card">${content}</div>`;
    })
    .join("");
  return `<div class="league-group"><h2>${title}</h2>${cards}</div>`;
}

function renderLeagues() {
  const view = $("leaguesView");
  if (!imported) {
    view.innerHTML = `<div class="notice">No team imported yet. Go to <a href="#/">My Team</a> and enter your FPL Team ID.</div>`;
    return;
  }
  const classic = imported.leagues.classic;
  const privateLeagues = classic.filter((l) => l.type === "x");
  const publicLeagues = classic.filter((l) => l.type !== "x");
  view.innerHTML = `
    <div class="league-summary">
      <div class="stat"><div class="label">Manager</div><div class="value">${escapeHtml(imported.manager)}</div></div>
      <div class="stat"><div class="label">Team</div><div class="value">${escapeHtml(imported.team_name)}</div></div>
      <div class="stat"><div class="label">Overall rank</div><div class="value">${imported.overall_rank ? imported.overall_rank.toLocaleString() : "–"}</div></div>
      <div class="stat"><div class="label">Total points</div><div class="value">${imported.overall_points ?? "–"}</div></div>
    </div>
    ${leagueGroup("Private leagues", privateLeagues)}
    ${leagueGroup("Public leagues", publicLeagues)}
    ${leagueGroup("Head-to-head leagues", imported.leagues.h2h, false)}`;
}

// ---------- one league's table (issue #84) ----------
// Ask the helper (src/server/serve.py or worker/team-api.js) and remember the answer for 5 minutes,
// so going back and forth does not ask FPL again. Nothing is saved after you close the page.
const HELPER_MEMORY = 5 * 60 * 1000;
const helperAnswers = new Map(); // "league/123" -> { time, answer }

async function askHelper(question, memory = HELPER_MEMORY) {
  const known = helperAnswers.get(question);
  if (known && Date.now() - known.time < memory) return known.answer;
  let response;
  let answer = null;
  try {
    response = await fetch(`${window.TEAM_API_BASE || ""}/api/${question}`, { cache: "no-store" });
    answer = await response.json();
  } catch (error) {
    throw new Error("Could not reach the helper. Check your internet and try again.");
  }
  if (!response.ok || answer.error) throw new Error(answer.error || "The helper did not answer. Try again in a minute.");
  helperAnswers.set(question, { time: Date.now(), answer });
  return answer;
}

// Show "Loading", then what getHtml() returns, or a clear message with a "Try again" button
async function loadIntoLeagues(back, what, getHtml, whenShown = () => {}) {
  const view = $("leaguesView");
  const here = location.hash;
  view.innerHTML = `${back}<div class="notice" role="status">Loading ${what}...</div>`;
  try {
    const html = await getHtml();
    if (location.hash !== here) return; // you left the page meanwhile
    view.innerHTML = back + html;
    whenShown();
  } catch (error) {
    if (location.hash !== here) return;
    view.innerHTML = `${back}<div class="notice" role="alert">${escapeHtml(error.message)} <button type="button" class="ghost" id="leagueRetry">Try again</button></div>`;
    $("leagueRetry").addEventListener("click", () => loadIntoLeagues(back, what, getHtml, whenShown));
  }
}

// The teams of everyone in a league, for the live table (issue #94). The rules are in web/liverank.js.
// Teams can't change after the deadline, so they stay in this browser until the next gameweek.
const LEAGUE_TEAMS_KEY = "fpl-pick-score-league-teams"; // { gameweek, teams: { team_id: team } }

async function leagueTeams(managers, gameweek, onProgress) {
  const old = readJson(LEAGUE_TEAMS_KEY, null);
  const saved = old?.gameweek === gameweek ? old.teams : {};
  const ask = async (id) => {
    const { points, transfers_cost, total_points, chip, picks, ...team } = await askHelper(`rival/${id}`);
    return { gameweek: team.gameweek, points, transfers_cost, total_points, chip, picks }; // only what the rules need
  };
  const teams = await loadTeams({ ids: managers.map((m) => m.team_id), gameweek, saved, ask, onProgress });
  const fresh = [...teams].filter(([, team]) => team.gameweek === gameweek);
  try {
    localStorage.setItem(LEAGUE_TEAMS_KEY, JSON.stringify({ gameweek, teams: { ...saved, ...Object.fromEntries(fresh) } }));
  } catch (error) {
    // the browser's storage is full or off: it still works, it only has to ask again next time
  }
  return teams;
}

function renderLeague(leagueId) {
  const back = `<a class="back-link" href="#/leagues">‹ All my leagues</a>`;
  let league;
  clearTimeout(leagueTimer);
  return loadIntoLeagues(back, "the league", async () => {
    league = await askHelper(`league/${leagueId}`);
    return leagueHtml(league);
  }, () => updateLeague(league));
}

function leagueHtml(league) {
  const mine = imported?.leagues.classic.find((l) => l.id === league.league_id);
  const listed = league.managers.some((m) => m.team_id === imported?.team_id);
  return `
    <h2 class="league-title">${escapeHtml(league.name)}</h2>
    ${mine?.rank && !listed ? `<p class="league-note">You are <b>${mine.rank.toLocaleString()}</b> in this league, so you are not in the list below.</p>` : ""}
    <div id="leagueLive" role="status"></div>
    ${league.managers.length ? `
    <p class="league-note">Click a manager to see their team.</p>
    <div id="leagueTable">${leagueTableHtml(league.league_id, league.managers)}</div>` : `<div class="notice">This league has no table yet.</div>`}
    ${league.has_more ? `<p class="league-note">Only the first ${league.managers.length} managers are shown, because FPL asks apps not to send too many requests.</p>` : ""}`;
}

// rows: FPL's table, or the live one from liveTable() in web/liverank.js
function leagueTableHtml(leagueId, rows, isLive = false) {
  const body = rows.map((m) => {
    const isMe = m.team_id === imported?.team_id;
    const link = `#/leagues/${leagueId}/team/${m.team_id}`;
    const move = !isLive ? movement(m.rank, m.last_rank) : m.known ? movement(m.rank, m.rank + m.move) : "";
    const points = !isLive ? m.gameweek_points : m.known ? m.live : "–";
    return `
    <tr class="${isMe ? "mine" : ""}" data-open="${link}">
      <td class="table-rank"><b>${m.rank.toLocaleString()}</b>${move}</td>
      <td class="table-team"><a href="${link}">${escapeHtml(m.team_name)}</a><small>${escapeHtml(m.manager)}${isMe ? " (you)" : ""}</small></td>
      <td>${points}</td>
      <td><b>${(isLive ? m.total : m.total_points).toLocaleString()}</b></td>
    </tr>`;
  }).join("");
  const gameweek = isLive ? `<abbr title="Live points, after the cost of transfers">Live</abbr>` : `<abbr title="Points in the last gameweek">GW</abbr>`;
  return `
    <table class="league-table">
      <thead><tr><th>Rank</th><th>Team</th><th>${gameweek}</th><th>Total</th></tr></thead>
      <tbody>${body}</tbody>
    </table>`;
}

// ---------- the live table of a league (issue #94) ----------
// FPL's table shows at once. While a gameweek is on, the live one takes its place and updates every minute.
let leagueTimer = null;

async function updateLeague(league) {
  const here = location.hash;
  const isGone = () => location.hash !== here || !$("leagueLive");
  const updateIn = (wait) => {
    clearTimeout(leagueTimer);
    if (wait === null || isGone()) return;
    leagueTimer = setTimeout(() => {
      if (isGone()) return;
      if (document.hidden) return updateIn(LIVE_REFRESH); // nobody is looking, so don't ask FPL
      updateLeague(league);
    }, Math.min(wait, LONGEST_WAIT));
  };
  if (!league.managers.length) return;
  const wasLive = Boolean($("leagueLive").innerHTML);
  try {
    const live = await askLive(await defaultLiveGameweek());
    if (isGone()) return;
    if (!isLeagueLive(live.games)) {
      if (wasLive) return renderLeague(league.league_id); // FPL has confirmed everything: back to its own table
      return updateIn(nextRefresh(live.games, Date.now()));
    }
    const teams = await leagueTeams(league.managers, live.gameweek, (ready, all) => {
      if (!wasLive && !isGone()) $("leagueLive").innerHTML = `<p class="league-note">Loading the live table: ${ready} of ${all} teams...</p>`;
    });
    if (isGone()) return;
    const table = liveTable(league.managers, teams, livePoints(live), live.gameweek);
    if (!table.some((row) => row.known)) throw new Error("no teams");
    $("leagueTable").innerHTML = leagueTableHtml(league.league_id, table, true);
    $("leagueLive").innerHTML = liveRankHtml(table, live.gameweek);
    updateIn(nextRefresh(live.games, Date.now()) ?? LIVE_REFRESH * 10); // all games are over: wait for FPL's last check
  } catch (error) {
    if (isGone()) return;
    const old = $("leagueLive").querySelector(".live-rank");
    const message = old ? "Can't update right now, so these numbers are a bit old." : "The live table can't load right now. This is FPL's own table.";
    $("leagueLive").querySelector(".live-old")?.remove();
    if (!old) $("leagueLive").innerHTML = "";
    $("leagueLive").insertAdjacentHTML("afterbegin", `<p class="live-old">${message} Trying again every minute.</p>`);
    updateIn(LIVE_REFRESH);
  }
}

function liveRankHtml(table, gameweek) {
  const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const gaps = myGaps(table, imported?.team_id);
  const missing = table.filter((row) => !row.known).length;
  const card = (label, value, sub) => `<div class="stat"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
  const points = (number) => `${number.toLocaleString()} <small>${number === 1 ? "point" : "points"}</small>`;
  const name = (row) => escapeHtml(row.team_name);
  const cards = !gaps ? "" : `
    <div class="league-summary">
      ${card("Your live rank", `${gaps.me.rank}${gaps.me.known ? ` ${movement(gaps.me.rank, gaps.me.rank + gaps.me.move)}` : ""}`, "places since this gameweek started")}
      ${gaps.above ? card("To the one above", points(gaps.toAbove), name(gaps.above)) : card("You are", "1st 🏆", "nobody has more points")}
      ${gaps.above && gaps.above !== gaps.leader ? card("To the leader", points(gaps.toLeader), name(gaps.leader)) : ""}
      ${gaps.below ? card("Ahead of the next one", points(gaps.toBelow), name(gaps.below)) : ""}
    </div>`;
  return `
    <section class="live-rank">
      <p class="live-rank-head"><strong>Live estimate</strong> Gameweek ${gameweek} · Updated ${time}</p>
      ${cards}
      <p class="league-note">It can still change. FPL makes the automatic substitutions, and gives the armband to the vice-captain, after the gameweek.${missing ? ` ${missing} ${missing === 1 ? "team" : "teams"} could not load (–), so we use FPL's total there.` : ""}</p>
    </section>`;
}

// ---------- a rival's team (issue #84) ----------
// The rules (lines on the pitch, who has which player) are in web/rival.js.
function renderRival(leagueId, teamId) {
  const back = `<a class="back-link" href="#/leagues/${leagueId}">‹ Back to the league</a>`;
  return loadIntoLeagues(back, "the team", async () => {
    const isMe = Number(teamId) === imported?.team_id;
    // my team is asked in the same way, so both teams are from the same gameweek
    const [rival, me] = await Promise.all([
      askHelper(`rival/${teamId}`),
      imported && !isMe ? askHelper(`rival/${imported.team_id}`) : null,
    ]);
    return rivalHtml(rival, me);
  });
}

function rivalHtml(rival, me) {
  const compared = me && compareTeams(me.picks, rival.picks);
  const onlyTheirs = new Set(compared?.onlyTheirs.map((p) => p.id));
  const lines = teamLines(rival.picks, positionOfPlayer);
  const spots = (picks) => picks.map((pick) => rivalSpotHtml(pick, rival, onlyTheirs.has(pick.player_id))).join("");
  const chip = rival.chip && (CHIPS[rival.chip] || rival.chip);
  const card = (label, value) => `<div class="stat"><div class="label">${label}</div><div class="value">${value}</div></div>`;
  return `
    <h2 class="league-title">${escapeHtml(rival.team_name)}</h2>
    <p class="league-note">${escapeHtml(rival.manager)} · Team from <b>gameweek ${rival.gameweek}</b>. FPL shows the next team only after the deadline.</p>
    <section class="league-summary">
      ${card(`GW${rival.gameweek} points`, `${rival.points}${rival.transfers_cost ? ` <small>-${rival.transfers_cost} for transfers</small>` : ""}`)}
      ${card("Total points", rival.total_points.toLocaleString())}
      ${card("Overall rank", rival.overall_rank ? rival.overall_rank.toLocaleString() : "–")}
      ${card("Chip played", chip ? escapeHtml(chip) : "None")}
    </section>
    ${rival.chip === "freehit" ? `<p class="league-note">Free Hit is for one week only, so next week they go back to their old team.</p>` : ""}
    ${compared ? comparisonHtml(compared, me, rival) : ""}
    <section class="pitch">${["GKP", "DEF", "MID", "FWD"].map((line) => `<div class="row">${spots(lines[line])}</div>`).join("")}</section>
    <section class="bench"><h2>Bench</h2><div class="bench-row">${spots(lines.bench)}</div></section>
    ${compared ? `<p class="league-note rival-key"><span class="only-key"></span> You don't have this player</p>` : ""}`;
}

function rivalSpotHtml(pick, rival, onlyTheirs) {
  const player = playersById[pick.player_id];
  if (!player) return `<div class="spot"><div class="name">Unknown player</div></div>`;
  const team = teamsById[player.team_id];
  const points = data.last_gameweek === rival.gameweek ? gwPoints(player) : team.team_short; // our points can be a day old
  return `
    <div class="spot ${onlyTheirs ? "only-theirs" : ""}" data-info="${player.player_id}">
      ${pick.captain ? `<span class="armband">C</span>` : pick.vice ? `<span class="armband vice">V</span>` : ""}
      <img class="shirt" src="${shirtUrl(team.team_code)}" alt="${team.team_short} shirt">
      <div class="name">${escapeHtml(player.name)}</div>
      <div class="info">${points}</div>
    </div>`;
}

function comparisonHtml({ both, onlyMine, onlyTheirs, captains }, me, rival) {
  const nameOf = (id) => (playersById[id] ? escapeHtml(playersById[id].name) : "Unknown player");
  const names = (list) => list.map((p) =>
    `<li data-info="${p.id}">${nameOf(p.id)}${p.starts === false ? " <small>bench</small>" : ""}</li>`).join("") || "<li>Nobody</li>";
  const gap = rival.total_points - me.total_points;
  const gapText = gap === 0 ? "You have the same points."
    : `${gap > 0 ? "They are" : "You are"} <b>${Math.abs(gap).toLocaleString()}</b> point${Math.abs(gap) === 1 ? "" : "s"} ahead.`;
  const captainText = captains.same ? `You both had <b>${nameOf(captains.theirs)}</b> as captain.`
    : `Captains: you had <b>${nameOf(captains.mine)}</b>, they had <b>${nameOf(captains.theirs)}</b>.`;
  return `
    <section class="versus">
      <h2>You against ${escapeHtml(rival.team_name)}</h2>
      <p>${gapText} ${captainText}</p>
      <div class="versus-lists">
        <div class="only-theirs"><h3>Only they have (${onlyTheirs.length})</h3><ul>${names(onlyTheirs)}</ul></div>
        <div><h3>Only you have (${onlyMine.length})</h3><ul>${names(onlyMine)}</ul></div>
        <div><h3>Both of you (${both.length})</h3><ul>${names(both)}</ul></div>
      </div>
    </section>`;
}

// ---------- pages ----------
function showPage() {
  // "#/leagues/751371/team/851185" -> page "leagues", league 751371, the team of manager 851185
  // "#/live/18/game/176" -> page "live", gameweek 18, game 176
  // "#/player/366" -> page "player", player 366
  const [, name, firstId, , secondId] = location.hash.split("/");
  const isId = (text) => /^\d{1,9}$/.test(text || "");
  document.title = "FPL Pick Score";
  const page = ["live", "leagues", "fixtures", "news", "prices", "compare", "player", "differentials"].includes(name) ? name : "team";
  $("teamView").hidden = page !== "team";
  $("liveView").hidden = page !== "live";
  $("leaguesView").hidden = page !== "leagues";
  $("fixturesView").hidden = page !== "fixtures";
  $("newsView").hidden = page !== "news";
  $("pricesView").hidden = page !== "prices";
  $("compareView").hidden = page !== "compare";
  $("playerView").hidden = page !== "player";
  $("differentialsView").hidden = page !== "differentials";
  $("navCompare").classList.toggle("active", page === "compare");
  $("navDifferentials").classList.toggle("active", page === "differentials");
  $("navPrices").classList.toggle("active", page === "prices");
  $("navTeam").classList.toggle("active", page === "team");
  $("navLive").classList.toggle("active", page === "live");
  $("navLeagues").classList.toggle("active", page === "leagues");
  $("navFixtures").classList.toggle("active", page === "fixtures");
  $("navNews").classList.toggle("active", page === "news");
  const teamName = imported && imported.team_name;
  if (page === "live") {
    $("heroTitle").textContent = "Live";
    $("heroText").textContent = "Scores and goals from every game of the gameweek.";
  } else if (page === "leagues") {
    $("heroTitle").textContent = "Leagues";
    $("heroText").textContent = "Your rank in every league you play in.";
  } else if (page === "fixtures") {
    $("heroTitle").textContent = "Fixtures";
    $("heroText").textContent = "Which teams have a good run coming? Easiest run first.";
  } else if (page === "prices") {
    $("heroTitle").textContent = "Price changes";
    $("heroText").textContent = "Players who may rise or fall in price soon. These are predictions from transfer trends, not facts.";
  } else if (page === "compare") {
    $("heroTitle").textContent = "Compare players";
    $("heroText").textContent = "Pick 2 or 3 players of the same position and see them side by side, or use Captain mode to compare any positions.";
  } else if (page === "differentials") {
    $("heroTitle").textContent = "Differentials";
    $("heroText").textContent = "Good players that few managers own. When they score, you climb.";
  } else if (page === "news") {
    $("heroTitle").textContent = "News";
    $("heroText").textContent = "Press conferences, injury updates and leaks from open sources, each marked by how reliable it is.";
  } else {
    $("heroTitle").textContent = teamName || "My Team";
    if (teamName) {
      const rank = imported.overall_rank ? ` · Overall rank ${Number(imported.overall_rank).toLocaleString()}` : "";
      $("heroText").textContent = `Managed by ${imported.manager}${rank}`;
    } else {
      $("heroText").textContent = "Build your squad, then compare players to decide your next move.";
    }
  }
  $("navTeam").textContent = teamName || "My Team";
  $("forgetTeam").hidden = !imported;
  document.querySelector(".nav a.active")?.scrollIntoView({ block: "nearest", inline: "nearest" }); // the menu scrolls on a phone
  const isGame = page === "live" && isId(firstId) && isId(secondId);
  document.querySelector(".page-head").classList.toggle("compact", isGame || page === "player"); // these pages have their own title
  $("alertsPanel").hidden = page !== "live" || isGame;
  if (page === "live" && !isGame) renderAlertsPanel();
  if (isGame) renderLiveGame(Number(firstId), Number(secondId));
  else if (page === "live") renderLive(isId(firstId) ? Number(firstId) : null);
  if (page === "leagues" && isId(firstId) && isId(secondId)) renderRival(firstId, secondId);
  else if (page === "leagues" && isId(firstId)) renderLeague(firstId);
  else if (page === "leagues") renderLeagues();
  if (page === "fixtures") renderFixtures();
  if (page === "news") renderNews();
  if (page === "prices") renderPrices();
  if (page === "compare") renderCompare();
  if (page === "player") renderPlayer(Number(firstId));
  if (page === "differentials") renderDifferentials();
}

// ---------- differentials page (issue #91) ----------
// The rule is in web/differentials.js, and its test on old gameweeks in src/backtest/differentials.py.
const DIFFERENTIAL_ROWS = 20; // how many you see at first, and how many more each time
const DIFFERENTIAL_PRICES = [5, 6, 7.5];
let differentialFilter = { position: null, maxPrice: null, shown: DIFFERENTIAL_ROWS };

async function renderDifferentials() {
  const view = $("differentialsView");
  const lineups = await loadPredictions();
  const { position, maxPrice, shown } = differentialFilter;
  const gameweeks = planGameweeks();
  const found = findDifferentials({
    players: data.players, position, maxPrice,
    pointsOf: (id) => gameweeks.reduce((sum, gw) => sum + xptsInGameweek(id, gw), 0),
    startOf: (id) => startLabel(playersById[id], lineups, nextGameweek()),
  });
  const mine = new Set(Object.values(squad));
  const button = (name, value, current, text) =>
    `<button type="button" class="${value === current ? "active" : ""}" aria-pressed="${value === current}" data-diff-${name}="${value ?? ""}">${text}</button>`;
  const row = ({ player, points, start }, i) => {
    const team = teamsById[player.team_id];
    return `
      <li><a class="diff-row" href="#/player/${player.player_id}">
        <span class="diff-rank">${i + 1}</span>
        ${facePhoto(player.player_id)}
        <span class="diff-name">
          <strong>${escapeHtml(player.name)}${mine.has(player.player_id) ? ` <em class="mine-tag">In my team</em>` : ""}</strong>
          <span>${team.team_short} · ${player.position} · £${player.price.toFixed(1)}m · ${start === "likely" ? "Likely" : "Probable"} starter</span>
        </span>
        <span class="diff-games">${fixtureChips(team)}</span>
        <span class="diff-number"><strong>${ownedText(player)}</strong><small>own him</small></span>
        <span class="diff-number"><strong>${points.toFixed(1)}</strong><small>xPts</small></span>
      </a></li>`;
  };
  view.innerHTML = `
    <div class="diff-filters">
      <div class="plan-window" role="group" aria-label="Position">
        ${[[null, "All"], ["GKP", "GK"], ["DEF", "DEF"], ["MID", "MID"], ["FWD", "FWD"]].map(([value, text]) => button("position", value, position, text)).join("")}
      </div>
      <div class="plan-window" role="group" aria-label="Highest price">
        ${[null, ...DIFFERENTIAL_PRICES].map((value) => button("price", value, maxPrice, value ? `Up to £${value.toFixed(1)}m` : "Any price")).join("")}
      </div>
    </div>
    <p class="plan-note">Owned by under ${MAX_OWNED}% of all FPL managers, and we think they will start. Most expected points from GW${gameweeks[0]} to GW${gameweeks.at(-1)} first. ${found.length} players.</p>
    ${found.length ? `<ol class="diff-list">${found.slice(0, shown).map(row).join("")}</ol>` : `<div class="notice">No differentials with these filters. Try a higher price or another position.</div>`}
    ${found.length > shown ? `<button type="button" class="secondary" data-diff-more="1">Show more</button>` : ""}
    <details class="diff-proof">
      <summary>Does this list really work?</summary>
      <p>We tested it on gameweeks 6 to 18 of this season, using only what was known before each gameweek. Our top 10 scored <strong>4.5 points</strong> per player and gameweek. The other differentials scored 2.7, and the 10 most popular players 3.7.</p>
      <p>It is not a promise. It is half a season, and a few good players came up again and again. Ownership is for all FPL managers, not for your mini-league.</p>
    </details>`;
}

// ---------- player page (issue #93) ----------
// The rules and the sizes of the chart are in web/player.js.
const POSITION_NAMES = { GKP: "Goalkeeper", DEF: "Defender", MID: "Midfielder", FWD: "Forward" };
let gamesFile = null; // everybody's last games, loaded when you open the first player page
async function loadGames() {
  if (gamesFile) return gamesFile;
  const response = await fetch("data/games.json", { cache: "no-store" }).catch(() => null);
  gamesFile = response?.ok ? await response.json().catch(() => null) : null;
  return gamesFile;
}

async function renderPlayer(id) {
  const view = $("playerView");
  const here = location.hash;
  const player = playersById[id];
  const back = `<button type="button" class="back-link" data-back="1">‹ Back</button>`;
  if (!player) {
    view.innerHTML = `${back}<div class="notice">We don't know this player.</div>`;
    return;
  }
  document.title = `${player.name} · FPL Pick Score`;
  view.innerHTML = `${back}${playerHeadHtml(player)}<section class="player-card" id="playerForm"><div class="notice" role="status">Loading his games...</div></section>`;
  const [file, lineups] = await Promise.all([loadGames(), loadPredictions()]);
  if (location.hash !== here) return; // you left the page meanwhile
  const rows = playerGames(file, id);
  $("playerForm").innerHTML = rows.length ? formHtml(rows) : `<h2>Form</h2><p class="plan-note">${file ? "He has not played this season." : "His games are not here yet. Try again later."}</p>`;
  if (rows.length) drawFormChart(rows);
  $("playerForm").insertAdjacentHTML("afterend", nextGamesHtml(player, lineups) + (rows.length ? trendsHtml(rows) + gamesTableHtml(rows) : ""));
}

// Will he start? The words for every answer of startLabel (web/rate.js)
const START_WORDS = {
  likely: "He will very likely start.",
  probably: "He will probably start.",
  unsure: "He may start, but we are not sure.",
  could: "He could start, but the bench is more likely.",
  bench: "He will probably be on the bench.",
  out: "We don't expect him to start.",
};

function nextGamesHtml(player, lineups) {
  const gameweek = nextGameweek();
  const hasPrediction = lineups?.gameweek === gameweek && lineups.teams?.[player.team_id];
  const answer = !player.availability ? "He is not available: injured, suspended or gone."
    : hasPrediction ? START_WORDS[startLabel(player, lineups, gameweek)]
    : "We have no predicted lineup for his team yet.";
  const chance = player.availability > 0 && player.availability < 1 ? ` FPL gives him a ${Math.round(player.availability * 100)}% chance to play.` : "";
  const games = teamsById[player.team_id].fixtures.map((game, i) => {
    const level = game.diff <= 2 ? "easy" : game.diff >= 4 ? "hard" : "medium";
    const word = { easy: "Easy", medium: "Medium", hard: "Hard" }[level];
    const points = player.xp?.[i] === undefined ? "" : `<small>${player.xp[i].toFixed(1)} xPts</small>`;
    return `<li><span>GW${game.gw}</span><strong>${teamsById[game.opp].team_short} (${game.home ? "H" : "A"})</strong><span class="chip ${level}">${word}</span>${points}</li>`;
  }).join("");
  return `
    <section class="player-card">
      <h2>Next games</h2>
      <p class="form-summary"><strong>Gameweek ${gameweek}: ${answer}</strong>${chance}</p>
      <ol class="next-games">${games}</ol>
    </section>`;
}

function trendsHtml(rows) {
  const [width, height] = [260, 64];
  const trend = (title, name, minSpan, show, showChange = show) => {
    const line = trendLine(rows, name, width, height, minSpan);
    if (!line) return "";
    const [x, y] = line.points.at(-1);
    const change = line.change === 0 ? "No change" : `${line.change > 0 ? "▲ Up" : "▼ Down"} ${showChange(Math.abs(line.change))}`;
    return `
      <div class="trend">
        <h3>${title}</h3>
        <p><strong>${show(line.last)}</strong> <span>${change} since GW${rows[0].gw}</span></p>
        <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}: from ${show(line.first)} to ${show(line.last)}">
          <polyline class="trend-line" points="${line.points.map((point) => point.join(",")).join(" ")}"/>
          <circle class="trend-dot" cx="${x}" cy="${y}" r="5"/>
        </svg>
        <div class="trend-ends"><span>GW${rows[0].gw}: ${show(line.first)}</span><span>GW${rows.at(-1).gw}: ${show(line.last)}</span></div>
      </div>`;
  };
  return `
    <section class="player-card">
      <h2>Price and ownership</h2>
      <div class="trends">
        ${trend("Price", "price", 0.5, (value) => `£${value.toFixed(1)}m`)}
        ${trend("Managers who own him", "owned", 5, (value) => `${value.toFixed(1)}%`,
          (value) => `${value.toFixed(1)} percentage points`) /* from 5% to 33% is +28 points, not +28% */}
      </div>
      <p class="plan-note">Both are from the deadline of each gameweek, so today's numbers can be a little different.</p>
    </section>`;
}

function gamesTableHtml(rows) {
  const columns = [["Pts", "Points", "points"], ["xPts", "Expected points", "xpts"], ["Min", "Minutes", "minutes"], ["G", "Goals", "goals"], ["A", "Assists", "assists"], ["CS", "Clean sheets", "clean_sheets"], ["Bon", "Bonus points", "bonus"]];
  const cell = (row, name) => {
    const value = row[name];
    const text = value === null ? "–" : name === "xpts" ? value.toFixed(1) : value;
    return `<td class="${value ? "" : "zero"}${name === "points" ? " main" : ""}">${text}</td>`;
  };
  return `
    <section class="player-card">
      <h2>Every gameweek</h2>
      <div class="games-scroll" tabindex="0" role="region" aria-label="His last gameweeks">
        <table class="games-table">
          <thead><tr><th scope="col">Game</th>${columns.map(([short, full]) => `<th scope="col"><abbr title="${full}">${short}</abbr></th>`).join("")}</tr></thead>
          <tbody>${[...rows].reverse().map((row) => `
            <tr class="${row.minutes ? "" : "missed"}"><th scope="row"><b>GW${row.gw}</b> ${opponentsText(row.games)}</th>${columns.map(([, , name]) => cell(row, name)).join("")}</tr>`).join("")}
          </tbody>
        </table>
      </div>
      <p class="plan-note">Newest first. G = goals, A = assists, CS = clean sheets, Bon = bonus points. Grey rows: he didn't play.</p>
    </section>`;
}

function playerHeadHtml(player) {
  const team = teamsById[player.team_id];
  const stat = (value, label) => `<div><strong>${value}</strong><span>${label}</span></div>`;
  return `
    <section class="star player-head" style="--club:${clubColor(team)}">
      <img class="star-photo" src="${photoUrl(player.player_code)}" alt="">
      <div class="star-text">
        <span class="star-label">${escapeHtml(team.team_name)} · ${POSITION_NAMES[player.position]}</span>
        <h2>${escapeHtml(player.name)}</h2>
        <div class="star-stats">
          ${stat(`£${player.price.toFixed(1)}m`, "Price")}${stat(player.total_points, "Points")}${stat(ppgText(player), "Per game")}${stat(scoreText(player), "Pick Score")}${stat(ownedText(player), "Own him")}
        </div>
      </div>
    </section>`;
}

const FORM_WORDS = { better: "better than expected", worse: "worse than expected", same: "about as expected" };

function formHtml(rows) {
  const form = formSummary(rows);
  const summary = form ? `<p class="form-summary"><strong>${form.points} points, ${form.expected.toFixed(0)} expected.</strong> In the last ${form.gameweeks} gameweeks he did ${FORM_WORDS[form.verdict]}, and played in ${form.played} of them.</p>` : "";
  return `
    <h2>Points and expected points</h2>
    ${summary}
    <ul class="chart-key"><li><i class="key-bar"></i>Real points</li><li><i class="key-line"></i>Expected points (xPts)</li></ul>
    <div id="formChart"></div>
    <p class="chart-read" id="chartRead" aria-live="polite">Tap a gameweek to see its numbers.</p>
    <p class="plan-note">We worked out the expected points again later, using only the games before each gameweek. They don't know the injury news of that time.</p>`;
}

// "FUL (A)", or both games of a double gameweek
const opponentsText = (games) => games.map(([team, home]) => `${teamsById[team].team_short} (${home ? "H" : "A"})`).join(" + ");

function gameweekText({ gw, games, points, xpts, minutes }) {
  const expected = xpts === null ? "" : `, ${xpts.toFixed(1)} expected`;
  return `Gameweek ${gw}, ${opponentsText(games)}: ${points} point${points === 1 ? "" : "s"}${expected}. ${minutes ? `He played ${minutes} minutes.` : "He didn't play."}`;
}

let chartRows = []; // to draw the chart again when the window changes its size
function drawFormChart(rows = chartRows) {
  const box = $("formChart");
  chartRows = rows;
  if (!box || !box.clientWidth) return;
  const width = box.clientWidth;
  const height = width < 500 ? 230 : 290;
  const { ticks, zero, bars, line, best } = formChart(rows, width, height);
  const column = (bar, i) => {
    const { row } = bar;
    const short = row.games.length > 1 ? "2 games" : teamsById[row.games[0][0]].team_short;
    return `
      <g class="chart-column" tabindex="0" role="img" aria-label="${escapeHtml(gameweekText(row))}" data-column="${i}">
        <rect class="chart-hit" x="${bar.left}" y="0" width="${bar.slot}" height="${height}"/>
        ${bar.height ? `<path class="chart-bar" d="${barPath(bar, row.points < 0)}"/>` : ""}
        ${i === best ? `<text class="chart-best" x="${bar.middle}" y="${bar.y - 7}">${row.points}</text>` : ""}
        <text class="chart-gw" x="${bar.middle}" y="${height - 21}">${width < 500 ? "" : "GW"}${row.gw}</text>
        <text class="chart-opp" x="${bar.middle}" y="${height - 5}">${short}</text>
      </g>`;
  };
  box.innerHTML = `
    <svg class="form-chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="group" aria-label="Points and expected points for each gameweek">
      ${ticks.map((t) => `<line class="chart-grid" x1="28" x2="${width}" y1="${t.y}" y2="${t.y}"/><text class="chart-tick" x="20" y="${t.y + 4}">${t.value}</text>`).join("")}
      ${bars.map(column).join("")}
      <line class="chart-zero" x1="28" x2="${width}" y1="${zero}" y2="${zero}"/>
      <polyline class="chart-line" points="${line.map((point) => point.join(",")).join(" ")}"/>
      ${line.map(([x, y]) => `<circle class="chart-dot" cx="${x}" cy="${y}" r="5"/>`).join("")}
    </svg>`;
}

// Point at, tap or tab to a gameweek: it lights up, and its numbers are under the chart
function readColumn(event) {
  const column = event.target.closest("[data-column]");
  if (!column) return;
  $("playerView").querySelectorAll(".chart-column.on").forEach((c) => c.classList.remove("on"));
  column.classList.add("on");
  $("chartRead").textContent = gameweekText(chartRows[column.dataset.column]);
}

// ---------- live page (issue #86) ----------
// One colour for each club, by its short name. All are dark or strong enough to glow on the dark scoreboard.
const CLUB_COLORS = {
  ARS: "#e2101d", AVL: "#8a1c45", BOU: "#d3142c", BRE: "#e30613", BHA: "#0057b8", CHE: "#1b4bc4", COV: "#4aa3e0",
  CRY: "#c4122e", EVE: "#1a4fc0", FUL: "#8f979d", HUL: "#f5971d", IPS: "#2a4fc7", LEE: "#2350b5", LIV: "#d00a26",
  MCI: "#6cabdd", MUN: "#da291c", NEW: "#77858d", NFO: "#dd0000", TOT: "#3d5a99", SUN: "#eb172b",
};
const clubColor = (team) => CLUB_COLORS[team.team_short] || "#1d7050";
const gameColors = (game) =>
  `--home:${clubColor(teamsById[game.home.team_id])};--away:${clubColor(teamsById[game.away.team_id])}`;

// Alerts for my players (issue #89). The rules are in web/notify.js. The panel is outside #liveView,
// because that part is drawn again every minute and would lose your place.
const ALERTS_KEY = "fpl-pick-score-alerts-v1";
let alertChoices = cleanChoices(readJson(ALERTS_KEY, null));

function renderAlertsPanel() {
  const { on, types } = alertChoices;
  const kinds = Object.entries(ALERT_TYPES).map(([type, [, label]]) =>
    `<label><input type="checkbox" data-alert="${type}"${types[type] ? " checked" : ""}> ${label}</label>`).join("");
  $("alertsPanel").innerHTML = `
    <div class="alerts-head">
      <div><h2>Alerts for my players</h2>
        <p>${imported ? "Only while this app is open. They can come a minute or more after the real moment."
          : `<a href="#/">Import your team</a> first, so we know who your players are.`}</p></div>
      <label class="switch"><input type="checkbox" id="alertsOn" role="switch" aria-label="Alerts for my players"${on && imported ? " checked" : ""}${imported ? "" : " disabled"}><span></span></label>
    </div>
    ${on && imported ? `<div class="alerts-kinds" role="group" aria-label="Kinds of alerts">${kinds}</div>
      <div class="alerts-foot"><p>${PERMISSION_TEXT[notifyPermission()]}</p>
        ${notifyPermission() === "default" ? `<button type="button" class="ghost" id="alertsAllow">Allow notifications</button>` : ""}
        <button type="button" class="ghost" id="alertsTest">Send a test alert</button></div>` : ""}
    ${isInstalled() ? "" : INSTALL_HELP}`;
}

// Is this the app from the home screen, and not a page in the browser?
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const INSTALL_HELP = `
  <details class="install-help"><summary>Put the app on your phone</summary>
    <ul><li><b>iPhone:</b> open this page in Safari and tap Share (if you do not see it, tap ⋯ first). Scroll down and tap Add to Home Screen.</li>
      <li><b>Android:</b> open this page in Chrome, tap the ⋮ menu, then Install app or Add to Home screen.</li></ul>
    <p>Then open the app from your home screen. On an iPhone you import your team there once more.</p>
  </details>`;

// May we show real notifications, outside the page? "granted", "denied", "default" (not asked yet) or "missing"
const notifyPermission = () => (typeof Notification === "undefined" ? "missing" : Notification.permission);
const PERMISSION_TEXT = {
  granted: "You see alerts here, and as notifications when you use something else.",
  default: "You see alerts inside the app. Allow notifications to see them when you use something else too.",
  denied: "You see alerts inside the app only, because this browser blocks our notifications. You can change that in the browser's settings for this site.",
  missing: "You see alerts inside the app only. On an iPhone, notifications need the app on your Home Screen first.",
};

async function onAlertButton(event) {
  if (event.target.id === "alertsTest") {
    return showAlert({ title: "Goal: Test player", body: "This is only a test", tag: "test", href: location.hash }, true);
  }
  if (event.target.id !== "alertsAllow") return;
  await Notification.requestPermission(); // the browser asks you, and remembers your answer
  renderAlertsPanel();
}

// Show one alert: { title, body, tag, href }. Inside the app always, and as a real notification when you are
// not looking at the app. tag: the system shows the same tag only once.
function showAlert(alert, isTest = false) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.innerHTML = `<a><strong></strong><span></span></a><button type="button" aria-label="Close">×</button>`;
  toast.querySelector("a").href = alert.href;
  toast.querySelector("strong").textContent = alert.title;
  toast.querySelector("span").textContent = alert.body;
  toast.addEventListener("click", () => toast.remove());
  $("toasts").append(toast);
  const closeLater = () => setTimeout(() => (document.hidden ? closeLater() : toast.remove()), 12 * 1000);
  closeLater(); // it waits for you when the page is hidden

  if (notifyPermission() !== "granted" || (document.hasFocus() && !isTest)) return;
  showNotification(alert);
}

async function showNotification(alert) {
  const options = { body: alert.body, tag: alert.tag, icon: "icons/icon-192.png", data: { href: alert.href } };
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    if (worker?.active) return await worker.showNotification(alert.title, options); // the only way on a phone
    const note = new Notification(alert.title, options);
    note.onclick = () => {
      window.focus();
      location.hash = alert.href;
      note.close();
    };
  } catch (error) {
    /* the message inside the app is still there */
  }
}

// ---------- watching the games for alerts ----------
// This runs on every page of the app, next to the Live page. Both use askLive(), so FPL is asked only once.
const ALERTS_SEEN_KEY = "fpl-pick-score-alerts-seen-v1"; // lineup alerts you already had: one for each player and game
const ALERTS_LONGEST_WAIT = 60 * 60 * 1000;
let alertsTimer = null;
let alertsRun = 0; // goes up when we start again, so an old run stops
let alertsSnapshot = null;

// Start again from zero: when the app opens, when you use the switch, and when your team changes
function restartAlerts() {
  alertsRun++;
  alertsSnapshot = null;
  clearTimeout(alertsTimer);
  if (alertChoices.on && imported) watchAlerts(alertsRun);
}

async function watchAlerts(run) {
  clearTimeout(alertsTimer);
  let wait = LIVE_REFRESH; // after a problem, try again in a minute
  try {
    wait = Math.min((await checkAlerts(run)) ?? ALERTS_LONGEST_WAIT, ALERTS_LONGEST_WAIT);
  } catch (error) {
    /* no internet or no answer: the next check compares with the same snapshot, so nothing is lost */
  }
  if (run !== alertsRun) return;
  clearTimeout(alertsTimer);
  alertsTimer = setTimeout(() => watchAlerts(run), wait);
}

// The first gameweek with games that are not over
async function alertsGameweek() {
  let gameweek = data.last_gameweek || 1;
  const isOver = (game) => gameState(game) === "over" || !game.kickoff;
  while (gameweek < LAST_GAMEWEEK && (await askLive(gameweek)).games.every(isOver)) gameweek++;
  return gameweek;
}

// Look once, show what is new, and return how long to wait for the next look
async function checkAlerts(run) {
  const gameweek = await alertsGameweek();
  const [live, mine] = await Promise.all([askLive(gameweek), myTeamIn(gameweek)]);
  if (run !== alertsRun) return null;
  const wait = nextRefresh(live.games, Date.now(), true);
  if (!mine) return wait; // FPL shows your team for this gameweek only after the deadline
  const ids = mine.picks.map((pick) => pick.player_id);
  const { alerts, snapshot } = findAlerts(alertsSnapshot, takeSnapshot(live, ids));
  alertsSnapshot = snapshot;
  showAlerts(alerts, live);
  if (alertChoices.types.not_starting) await checkLineups(live, ids, run);
  return wait;
}

async function checkLineups(live, ids, run) {
  const soon = live.games.filter((game) => gameState(game) === "soon" && lineupsMayBeOut(game, Date.now()));
  for (const game of soon) {
    const mineIn = (side) => ids.filter((id) => playersById[id]?.team_id === game[side].team_id);
    if (!mineIn("home").length && !mineIn("away").length) continue;
    const lineups = (await matchExtras(game, live))?.lineups;
    if (run !== alertsRun) return;
    const seen = readJson(ALERTS_SEEN_KEY, []);
    const fresh = ["home", "away"].flatMap((side) => lineupAlerts(game.id, lineups?.[side], mineIn(side)))
      .filter((alert) => !seen.includes(`${game.id}/${alert.player_id}`));
    if (!fresh.length) continue;
    const keys = fresh.map((alert) => `${alert.game_id}/${alert.player_id}`);
    localStorage.setItem(ALERTS_SEEN_KEY, JSON.stringify([...seen, ...keys].slice(-100)));
    showAlerts(fresh, live);
  }
}

function showAlerts(alerts, live) {
  for (const alert of chosenAlerts(alerts, alertChoices.types)) {
    const game = live.games.find((g) => g.id === alert.game_id);
    const [home, away] = [teamsById[game.home.team_id].team_name, teamsById[game.away.team_id].team_name];
    showAlert({
      title: alertText(alert, playersById[alert.player_id]?.name ?? "Your player"),
      body: gameState(game) === "soon" ? `${home} v ${away}` : `${home} ${game.home.score} - ${game.away.score} ${away}`,
      tag: `${alert.type}/${alert.game_id}/${alert.player_id}/${alert.total}`,
      href: `#/live/${live.gameweek}/game/${game.id}`,
    });
  }
}

function onAlertChoice(event) {
  const { id, checked, dataset } = event.target;
  if (id === "alertsOn") alertChoices.on = checked;
  else if (dataset.alert) alertChoices.types[dataset.alert] = checked;
  else return;
  localStorage.setItem(ALERTS_KEY, JSON.stringify(alertChoices));
  if (id === "alertsOn") {
    restartAlerts();
    renderAlertsPanel(); // the list of kinds opens or closes
    $("alertsOn").focus();
  }
}

// The rules (is a game live, who did what, bonus) are in web/live.js. The data comes from /api/live/<gameweek>.
const LIVE_MEMORY = 30 * 1000; // the helper has new data every 30 seconds
const askLive = (gameweek) => askHelper(`live/${gameweek}`, LIVE_MEMORY);
const LAST_GAMEWEEK = 38;

// The gameweek to open first: the next one when it starts within 2 days, otherwise the last one
async function defaultLiveGameweek() {
  const last = data.last_gameweek || 1;
  if (last >= LAST_GAMEWEEK) return last;
  const { games } = await askLive(last + 1);
  const first = Math.min(...games.filter((game) => game.kickoff).map((game) => Date.parse(game.kickoff)));
  return first - Date.now() < 2 * 24 * 60 * 60 * 1000 ? last + 1 : last;
}

// Show a live page and keep it up to date. getPage() returns { html, games, wantLineups }.
// nextRefresh() in web/live.js says when to ask again: every minute during a game, else at the next kickoff.
let liveTimer = null;
let liveHtml = "";
let liveUpdatedAt = null; // when the data on the page is from
const LONGEST_WAIT = 24 * 60 * 60 * 1000; // look again at least once a day (browsers can't wait for very long)

async function loadIntoLive(getPage, isUpdate = false) {
  const view = $("liveView");
  const here = location.hash;
  clearTimeout(liveTimer);
  const updateIn = (wait) => {
    if (wait === null) return;
    liveTimer = setTimeout(() => {
      if (location.hash !== here) return; // you are on another page now
      if (document.hidden) return updateIn(LIVE_REFRESH); // nobody is looking, so don't ask FPL
      loadIntoLive(getPage, true);
    }, Math.min(wait, LONGEST_WAIT));
  };
  if (!view.innerHTML) view.innerHTML = `<div class="notice" role="status">Loading the games...</div>`;
  try {
    const { html, games, wantLineups } = await getPage();
    if (location.hash !== here) return; // you left the page meanwhile
    if (!isUpdate || html !== liveHtml) view.innerHTML = html;
    $("liveOld")?.remove(); // the data is new again
    liveHtml = html;
    liveUpdatedAt = new Date();
    updateIn(nextRefresh(games, Date.now(), wantLineups));
  } catch (error) {
    if (location.hash !== here) return;
    if (isUpdate) {
      // keep what is on the page, say that it is old, and try again in a minute
      const time = liveUpdatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      if (!$("liveOld")) view.insertAdjacentHTML("afterbegin", `<p class="live-old" id="liveOld" role="status">Can't update right now. This is from ${time}. Trying again every minute.</p>`);
      return updateIn(LIVE_REFRESH);
    }
    view.innerHTML = `<div class="notice" role="alert">${escapeHtml(error.message)} <button type="button" class="ghost" id="liveRetry">Try again</button></div>`;
    $("liveRetry").addEventListener("click", () => loadIntoLive(getPage));
  }
}

function renderLive(gameweek) {
  return loadIntoLive(async () => {
    const shown = gameweek || (await defaultLiveGameweek());
    const [live, mine] = await Promise.all([askLive(shown), myTeamIn(shown)]);
    return { html: liveGamesHtml(live, mine), games: live.games };
  });
}

// My real team in a gameweek, or null when I have not imported a team or FPL does not show it (yet)
async function myTeamIn(gameweek) {
  if (!imported) return null;
  const team = await askHelper(`rival/${imported.team_id}`).catch(() => null);
  return team?.gameweek === gameweek ? team : null;
}

function myPointsHtml(live, mine) {
  if (!mine) return "";
  const points = teamLivePoints(mine, livePoints(live)) - mine.transfers_cost;
  const waiting = mine.picks.filter((pick) => pickMultiplier(pick, mine.chip) && live.games.some((game) =>
    gameState(game) === "soon" && [game.home.team_id, game.away.team_id].includes(playersById[pick.player_id]?.team_id))).length;
  const notes = [
    mine.transfers_cost ? `${mine.transfers_cost} points for transfers are taken off` : "",
    waiting ? `${waiting} of your players still ${waiting === 1 ? "has" : "have"} to play` : "",
    live.games.every((game) => game.confirmed) ? "" : "Automatic substitutions are added when the gameweek is over",
  ].filter(Boolean);
  return `<div class="live-mine"><div><span>My points</span><strong>${points}</strong></div><p>${notes.join(". ")}${notes.length ? "." : ""}</p></div>`;
}

function liveGamesHtml(live, mine) {
  const { gameweek, games } = live;
  const link = (gw, text) => (gw >= 1 && gw <= LAST_GAMEWEEK ? `<a class="live-step" href="#/live/${gw}">${text}</a>` : `<span></span>`);
  const dayOf = (game) => (game.kickoff
    ? new Date(game.kickoff).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "No date yet");
  // games that are on come first, then one group for each day
  const groups = new Map();
  const isOn = (game) => gameState(game) === "live";
  for (const game of [...games.filter(isOn), ...games.filter((g) => !isOn(g))]) {
    const title = isOn(game) ? "Live now" : dayOf(game);
    groups.set(title, [...(groups.get(title) || []), game]);
  }
  const lists = [...groups].map(([title, list]) =>
    `<section class="live-day"><h2>${title}</h2><div class="live-games">${list.map((game) => `<a class="live-link" href="#/live/${gameweek}/game/${game.id}">${liveGameHtml(game)}</a>`).join("")}</div></section>`).join("");
  return `
    <div class="live-head">${link(gameweek - 1, `‹ GW${gameweek - 1}`)}<strong>Gameweek ${gameweek}</strong>${link(gameweek + 1, `GW${gameweek + 1} ›`)}</div>
    ${myPointsHtml(live, mine)}
    ${lists || `<div class="notice">There are no games in this gameweek yet.</div>`}`;
}

function liveGameHtml(game) {
  const state = gameState(game);
  const side = (name) => {
    const team = teamsById[game[name].team_id];
    return `<div class="live-team"><img src="${badgeUrl(team.team_code)}" alt=""><b>${escapeHtml(team.team_name)}</b></div>`;
  };
  const time = game.kickoff
    ? new Date(game.kickoff).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "–";
  const status = state === "live" ? `<span class="live-now">${game.minutes}'</span>` : state === "over" ? "Full time" : "Kickoff";
  return `
    <article class="live-game ${state}" style="${gameColors(game)}">
      ${side("home")}
      <div class="live-score"><strong>${state === "soon" ? time : `${game.home.score} – ${game.away.score}`}</strong><small>${status}</small></div>
      ${side("away")}
      ${scorersHtml(game, "home")}${scorersHtml(game, "away")}
    </article>`;
}

// Who scored for one team. An own goal is listed under the team that got the goal.
// With ESPN's minutes when they have the same goals as FPL: "Stach 58', 77'"
function scorersHtml(game, side, extras) {
  const goals = extras && espnGoals(extras.events, side, game[side].score);
  if (goals) {
    const scorers = new Map();
    for (const goal of goals) {
      const name = `${escapeHtml(goal.player.name)}${goal.kind === "own_goal" ? " (own goal)" : ""}`;
      scorers.set(name, [...(scorers.get(name) || []), `${goal.minute}${goal.kind === "penalty" ? " (pen)" : ""}`]);
    }
    return `<ul class="live-scorers ${side}">${[...scorers].map(([name, minutes]) => `<li>${name} <span>${escapeHtml(minutes.join(", "))}</span></li>`).join("")}</ul>`;
  }
  const other = side === "home" ? "away" : "home";
  const list = (rows, note) => rows.map((row) =>
    `<li>${escapeHtml(playersById[row.player_id]?.name ?? "Unknown player")}${note}${row.count > 1 ? ` ×${row.count}` : ""}</li>`).join("");
  return `<ul class="live-scorers ${side}">${list(game.events.goals_scored[side], "")}${list(game.events.own_goals[other], " (own goal)")}</ul>`;
}

// ---------- one live game (issue #86) ----------
// Ask ESPN and remember the answer for a short time. It must answer fast, or we go on without it.
const ESPN_WAIT = 5000;
const espnAnswers = new Map(); // address -> { time, answer }

async function askEspn(path, memory) {
  const known = espnAnswers.get(path);
  if (known && Date.now() - known.time < memory) return known.answer;
  const response = await fetch(`${ESPN}/${path}`, { signal: AbortSignal.timeout(ESPN_WAIT) });
  if (!response.ok) throw new Error(`ESPN answered ${response.status}`);
  const answer = await response.json();
  espnAnswers.set(path, { time: Date.now(), answer });
  return answer;
}

// Minutes, match stats and lineups of a game: { events, stats, lineups }, or null when ESPN does not have them
async function matchExtras(game, live) {
  try {
    const short = (side) => teamsById[game[side].team_id].team_short;
    const day = game.kickoff.slice(0, 10).replaceAll("-", "");
    const id = espnGameId(await askEspn(`scoreboard?dates=${day}`, HELPER_MEMORY), short("home"), short("away"));
    if (!id) return null;
    const summary = await askEspn(`summary?event=${id}`, gameState(game) === "over" ? HELPER_MEMORY : LIVE_MEMORY);
    // look for names in the whole club: before kickoff, and for players who stay on the bench, FPL has no minutes
    const playersOf = (side) => data.players.filter((player) => player.team_id === game[side].team_id);
    const lineups = { home: espnLineup(summary, "home", playersOf("home")), away: espnLineup(summary, "away", playersOf("away")) };
    const extras = { events: espnEvents(summary, playersOf), stats: espnStats(summary), lineups };
    return extras.events.length || extras.stats.length || lineups.home || lineups.away ? extras : null;
  } catch (error) {
    return null; // the page also works without ESPN
  }
}

function renderLiveGame(gameweek, gameId) {
  return loadIntoLive(async () => {
    const [live, mine] = await Promise.all([askLive(gameweek), myTeamIn(gameweek)]);
    const game = live.games.find((g) => g.id === gameId);
    if (!game) throw new Error("This game is not in this gameweek.");
    const extras = lineupsMayBeOut(game, Date.now()) ? await matchExtras(game, live) : null;
    const file = gameState(game) === "soon" ? await loadPredictions() : null;
    const back = `<a class="back-link" href="#/live/${gameweek}">‹ All games of GW${gameweek}</a>`;
    return { html: back + gamePageHtml(game, live, mine, extras, file), games: [game], wantLineups: true };
  });
}

const playerName = (id) => escapeHtml(playersById[id]?.name ?? "Unknown player");

// The predicted lineups, made once a day (src/lineups). The page also works without the file.
let predictions = null;
async function loadPredictions() {
  if (predictions) return predictions;
  const response = await fetch("data/lineups.json", { cache: "no-store" }).catch(() => null);
  predictions = response?.ok ? await response.json().catch(() => null) : null;
  return predictions;
}

// A prediction in the same shape as the real lineup (see espnLineup), or null
function predictedLineup(gameweek, teamId, file) {
  const rows = predictedRows(file, gameweek, teamId, positionOfPlayer);
  if (!rows) return null;
  const person = ({ player_id, sure }) => ({ id: player_id, name: playersById[player_id].name, sure });
  const others = file.teams[teamId].subs.filter((sub) => playersById[sub.player_id]);
  return { predicted: true, formation: null, rows: rows.map((row) => row.map(person)), subs: [], bench: [], others };
}

let lastGameShown = null; // the entrance animation plays once for each game, not on every update

const PREDICTED_NOTE = `
  <div class="guess-note"><strong>Predicted lineups are our guess</strong>
    <p>They come from the last 3 games and FPL's injury news. In our test on old games, about 9 of the 11 players were right, and most of the others were in our list of subs. So look at both. The real lineup replaces the guess when the club announces it, about an hour before kickoff.</p>
  </div>`;
const SURE_TEXT = { likely: "Likely", probably: "Probably", unsure: "Not sure", could: "Could start", bench: "Probably bench" };

// The players just outside the predicted 11, with what they did lately, so you can decide yourself
function predictedSubsHtml(subs, mine) {
  const row = ({ player_id: id, sure, in_form, availability, last }) => `
    <li class="${mine?.picks.some((pick) => pick.player_id === id) ? "mine" : ""}" data-info="${id}">
      ${facePhoto(id)}
      <div><b>${playerName(id)} <i>${playersById[id].position}</i></b>
        ${in_form ? `<strong class="in-form">In form: ${formText(last)}</strong>` : ""}
        <small>${lastGamesText(last)}${availability < 1 ? `. FPL gives him a ${Math.round(availability * 100)}% chance to play` : ""}</small></div>
      <span class="sure-${sure}">${SURE_TEXT[sure]}</span>
    </li>`;
  return `<h3>Predicted subs <small>last games, newest first</small></h3><ul class="guess-subs">${subs.map(row).join("")}</ul>`;
}

function gamePageHtml(game, live, mine, extras, file) {
  const isNew = lastGameShown !== game.id;
  lastGameShown = game.id;
  const scoreboard = scoreboardHtml(game, isNew, extras);
  if (gameState(game) === "soon") {
    const lineupOf = (side) => extras?.lineups[side] ?? predictedLineup(live.gameweek, game[side].team_id, file);
    const lineups = { home: lineupOf("home"), away: lineupOf("away") };
    if (!lineups.home && !lineups.away) {
      return `${scoreboard}<div class="notice">The lineups show here when the clubs announce them, about an hour before kickoff. Everything else starts with the game.</div>`;
    }
    const lineup = (side) => (lineups[side] ? lineupHtml(game, side, lineups[side], mine) : "");
    const isGuess = lineups.home?.predicted || lineups.away?.predicted;
    return `${scoreboard}${isGuess ? PREDICTED_NOTE : ""}<div class="game-lineups">${lineup("home")}${lineup("away")}</div>
      <p class="league-note">${mine ? `<span class="only-key"></span> Your player. ` : ""}${isGuess ? "Players in a predicted lineup stand in their FPL position." : "Lineups come from ESPN."}</p>`;
  }
  const bonus = gameBonus(game);
  const fromFpl = gameLineups(game, live.players, (id) => playersById[id]?.team_id, positionOfPlayer);
  const lineup = (side) => lineupHtml(game, side, extras?.lineups[side] ?? fplLineup(game, fromFpl[side]), mine, pointsIn(game, live, bonus));
  return `
    ${scoreboard}
    <div class="match-stars">${bestPlayerHtml(game, live, bonus)}${bonusHtml(game, bonus)}</div>
    ${matchStatsHtml(game, extras)}
    ${gameEventsHtml(game, extras)}
    <div class="game-lineups">
      ${lineup("home")}
      ${lineup("away")}
    </div>
    <p class="league-note">${mine ? `<span class="only-key"></span> Your player. ` : ""}Points include the bonus${bonus.confirmed ? "" : " so far, which can still change"}. ${extras?.lineups.home && extras.lineups.away ? "Formations and substitution minutes come from ESPN." : "Players stand in their FPL position."}</p>`;
}

// The dark scoreboard at the top: each half glows in the colour of its club
function scoreboardHtml(game, isNew, extras) {
  const state = gameState(game);
  const kickoff = game.kickoff && new Date(game.kickoff);
  const day = kickoff ? kickoff.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "No date yet";
  const time = kickoff ? kickoff.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const club = (side) => {
    const team = teamsById[game[side].team_id];
    return `
      <div class="board-club ${side}"><img src="${badgeUrl(team.team_code)}" alt=""><b>${escapeHtml(team.team_name)}</b></div>`;
  };
  const crest = (side) => `<img class="board-crest ${side}" src="${badgeUrl(teamsById[game[side].team_id].team_code)}" alt="">`;
  const middle = state === "soon"
    ? `<strong class="board-time">${time || "–"}</strong>`
    : `<strong class="board-score"><span>${game.home.score}</span><i>–</i><span>${game.away.score}</span></strong>`;
  const status = state === "live" ? `<span class="board-status live">Live ${game.minutes}'</span>`
    : `<span class="board-status">${state === "over" ? "Full time" : "Kickoff"}</span>`;
  return `
    <section class="board ${isNew ? "arrive" : ""}" style="${gameColors(game)}">
      ${crest("home")}${crest("away")}
      <p class="board-day">${day}${state === "soon" || !time ? "" : ` · ${time}`}</p>
      <div class="board-main">${club("home")}<div class="board-middle">${middle}${status}</div>${club("away")}</div>
      ${state === "soon" ? "" : `<div class="board-scorers">${scorersHtml(game, "home", extras)}${scorersHtml(game, "away", extras)}</div>`}
    </section>`;
}

const facePhoto = (id) => (playersById[id] ? `<span class="face"><img src="${photoUrl(playersById[id].player_code)}" alt="" loading="lazy"></span>` : "");
const allRows = (game, type) => [...game.events[type].home, ...game.events[type].away];
const countOf = (game, type, id) => allRows(game, type).find((row) => row.player_id === id)?.count ?? 0;

function bestPlayerHtml(game, live, bonus) {
  const best = bestPlayers(game);
  if (!best.length) return "";
  const id = best[0].player_id;
  const player = playersById[id];
  if (!player) return "";
  const row = live.players.find((p) => p.game_id === game.id && p.player_id === id);
  const points = (row?.points ?? 0) + (bonus.confirmed ? 0 : bonus.points.get(id) ?? 0);
  const side = game.home.team_id === player.team_id ? "home" : "away";
  const stat = (value, label) => `<div><strong>${value}</strong><span>${label}</span></div>`;
  return `
    <section class="star" style="--club:${clubColor(teamsById[game[side].team_id])}" data-info="${id}">
      <img class="star-photo" src="${photoUrl(player.player_code)}" alt="">
      <div class="star-text">
        <span class="star-label">★ Best player${gameState(game) === "live" ? " so far" : ""}</span>
        <h2>${best.map((p) => playerName(p.player_id)).join(" & ")}</h2>
        <div class="star-stats">
          ${stat(points, "Points")}${stat(countOf(game, "goals_scored", id), "Goals")}${stat(countOf(game, "assists", id), "Assists")}${stat(`${row?.minutes ?? 0}'`, "Played")}
        </div>
        <small>Highest FPL bonus score (${best[0].count}), not the official Man of the Match.</small>
      </div>
    </section>`;
}

function bonusHtml(game, bonus) {
  const rows = [...bonus.points].sort((a, b) => b[1] - a[1]);
  if (!rows.length) return "";
  return `
    <section class="bonus">
      <h2>Bonus points${bonus.confirmed ? "" : " so far"}</h2>
      <ol>${rows.map(([id, points]) => `
        <li class="bonus-${points}" data-info="${id}"><strong>+${points}</strong>${facePhoto(id)}<b>${playerName(id)}</b><small>score ${countOf(game, "bps", id)}</small></li>`).join("")}</ol>
    </section>`;
}

// One line for each kind of event: home players on the left, away players on the right
const EVENT_LINES = [
  ["Goals", ["goals_scored"]], ["Own goals", ["own_goals"]], ["Assists", ["assists"]],
  ["Missed penalties", ["penalties_missed"]], ["Saved penalties", ["penalties_saved"]],
  ["Cards", ["red_cards", "yellow_cards"]], ["Saves", ["saves"]],
];
const CARD_NAMES = { red_cards: "Red card", yellow_cards: "Yellow card" };

// Possession and shots: a bar for each, split between the two clubs
function matchStatsHtml(game, extras) {
  if (!extras?.stats.length) return "";
  const line = ({ label, unit, home, away }) => {
    const share = home + away ? (100 * home) / (home + away) : 50;
    const value = (number) => `<strong>${Math.round(number)}${unit}</strong>`;
    return `
      <div class="stat-line">${value(home)}<h3>${label}</h3>${value(away)}
        <div class="stat-bar" aria-hidden="true"><i style="width:${share}%"></i><i></i></div></div>`;
  };
  const club = (side) => {
    const team = teamsById[game[side].team_id];
    return `<span><img src="${badgeUrl(team.team_code)}" alt="">${escapeHtml(team.team_name)}</span>`;
  };
  return `
    <section class="match-stats" style="${gameColors(game)}">
      <div class="stat-clubs">${club("home")}<h2>Match stats</h2>${club("away")}</div>
      ${extras.stats.map(line).join("")}
    </section>`;
}

// Goals and cards in order, with the minute in the middle
const MOMENTS = {
  goal: ["⚽", ""], penalty: ["⚽", "Penalty"], own_goal: ["⚽", "Own goal"], penalty_missed: ["✕", "Penalty missed"],
  yellow_card: [`<i class="card-mark yellow_cards" role="img" aria-label="Yellow card"></i>`, ""],
  red_card: [`<i class="card-mark red_cards" role="img" aria-label="Red card"></i>`, ""],
};

function timelineHtml(events) {
  const moment = ({ kind, minute, side, player, assist }) => {
    const [mark, label] = MOMENTS[kind];
    const note = assist ? `Assist: ${escapeHtml(assist.name)}` : label;
    const info = player.id ? `data-info="${player.id}"` : `class="unknown"`;
    const card = `<ul class="${side}"><li ${info}>${player.id ? facePhoto(player.id) : ""}<div><b>${escapeHtml(player.name)}</b>${note ? `<small>${note}</small>` : ""}</div><span class="moment">${mark}</span></li></ul>`;
    return `<div class="fact-line minute-line ${kind}">${side === "home" ? card : "<ul></ul>"}<h3>${escapeHtml(minute)}</h3>${side === "away" ? card : "<ul></ul>"}</div>`;
  };
  return events.map(moment).join("");
}

// With ESPN: a timeline, then FPL's assists and saves. Without ESPN: only FPL's lines, without minutes.
const TIMELINE_HAS = ["goals_scored", "own_goals", "penalties_missed", "red_cards"];

function gameEventsHtml(game, extras) {
  const people = (types, side) => types.flatMap((type) => game.events[type][side].map((row) => {
    const card = CARD_NAMES[type] ? `<i class="card-mark ${type}" role="img" aria-label="${CARD_NAMES[type]}"></i>` : "";
    const count = type === "saves" || row.count > 1 ? `<em>${type === "saves" ? row.count : `×${row.count}`}</em>` : "";
    return `<li data-info="${row.player_id}">${facePhoto(row.player_id)}<b>${playerName(row.player_id)}</b>${count}${card}</li>`;
  })).join("");
  const lines = EVENT_LINES
    .filter(([, types]) => types.some((type) => allRows(game, type).length))
    .filter(([, types]) => !extras?.events.length || !TIMELINE_HAS.includes(types[0]))
    .map(([label, types]) => `
      <div class="fact-line"><ul class="home">${people(types, "home")}</ul><h3>${label}</h3><ul class="away">${people(types, "away")}</ul></div>`);
  return `
    <section class="match-facts" style="${gameColors(game)}">
      <h2>What happened</h2>
      ${timelineHtml(extras?.events ?? []) + lines.join("") || `<p class="league-note">Nothing yet.</p>`}
      <p class="source-note">${extras
        ? "Minutes and match stats come from ESPN. The score, the Assists line and all points come from FPL, which gives more assists than ESPN."
        : "ESPN is not answering for this game, so there are no minutes or match stats. Everything here comes from FPL."}</p>
    </section>`;
}

// The points of a player in this game, with the bonus so far. null when FPL has nothing for him.
function pointsIn(game, live, bonus) {
  const rows = new Map(live.players.filter((row) => row.game_id === game.id).map((row) => [row.player_id, row.points]));
  return (id) => (rows.has(id) ? rows.get(id) + (bonus.confirmed ? 0 : bonus.points.get(id) ?? 0) : null);
}

// FPL's lineup in the same shape as ESPN's (see espnLineup), for when ESPN has none.
// FPL knows how long somebody played, but not who replaced whom.
function fplLineup(game, lineup) {
  const person = (row) => ({ id: row.player_id, name: playersById[row.player_id].name, off: null, on: null, replaced: null });
  // He started and has fewer minutes than the game. During a game the two clocks can differ a little.
  const wentOff = (row) => row.minutes < game.minutes - (gameState(game) === "live" ? 3 : 0);
  return {
    formation: null,
    rows: ["GKP", "DEF", "MID", "FWD"].map((line) =>
      lineup[line].map((row) => ({ ...person(row), off: wentOff(row) ? `${row.minutes}'` : null }))),
    subs: lineup.subs.map((row) => ({ ...person(row), played: `${row.minutes} min` })),
    bench: [],
  };
}

// One team: the pitch, who came on and who is on the bench. pointsOf is only there when the game has started.
function lineupHtml(game, side, lineup, mine, pointsOf) {
  const team = teamsById[game[side].team_id];
  const myPick = (id) => (id ? mine?.picks.find((pick) => pick.player_id === id) : null);
  const info = (id) => (id ? `data-info="${id}"` : "");
  const points = (id) => (pointsOf ? `${pointsOf(id) ?? "–"} pts` : "");
  const spot = ({ id, name, off, sure }) => {
    const pick = myPick(id);
    return `
      <div class="spot ${pick ? "only-theirs" : ""}" ${info(id)}>
        ${pick?.captain ? `<span class="armband">C</span>` : pick?.vice ? `<span class="armband vice">V</span>` : ""}
        ${off ? `<span class="went-off" title="Went off after ${escapeHtml(off)}">↓${escapeHtml(off)}</span>` : ""}
        <img class="shirt" src="${shirtUrl(team.team_code)}" alt="">
        <div class="name">${escapeHtml(name)}</div>
        ${pointsOf ? `<div class="info">${points(id)}</div>` : ""}
        ${sure ? `<div class="info sure-${sure}">${SURE_TEXT[sure]}</div>` : ""}
      </div>`;
  };
  const sub = ({ id, name, on, replaced, played }) => `
    <li class="${myPick(id) ? "mine" : ""}" ${info(id)}><span class="came-on">↑${escapeHtml(on ?? "")}</span><b>${escapeHtml(name)}</b>
      <small>${replaced ? `for ${escapeHtml(replaced)}` : played ?? ""}</small><strong>${points(id)}</strong></li>`;
  const bench = ({ id, name }) => `<span class="${myPick(id) ? "mine" : ""}" ${info(id)}>${escapeHtml(name)}</span>`;
  return `
    <section class="game-lineup">
      <h2><img src="${badgeUrl(team.team_code)}" alt="">${escapeHtml(team.team_name)}${lineup.formation ? `<em>${escapeHtml(lineup.formation)}</em>` : ""}${lineup.predicted ? `<em class="guess">Predicted</em>` : ""}</h2>
      <div class="pitch ${lineup.predicted ? "guess" : ""}">${lineup.rows.map((line) => `<div class="row">${line.map(spot).join("")}</div>`).join("")}</div>
      ${lineup.rows.flat().length < 11 ? `<p class="league-note">Some players are missing here, for example because they have changed club since.</p>` : ""}
      ${lineup.others?.length ? predictedSubsHtml(lineup.others, mine) : ""}
      ${pointsOf ? `<h3>Came on</h3><ul class="game-subs">${lineup.subs.map(sub).join("") || "<li>Nobody yet</li>"}</ul>` : ""}
      ${lineup.bench.length ? `<h3>${pointsOf ? "Stayed on the bench" : "On the bench"}</h3><div class="game-bench">${lineup.bench.map(bench).join("")}</div>` : ""}
    </section>`;
}

// ---------- fixtures page (issue #78) ----------
let ticker = null; // the content of ticker.json, loaded the first time the page opens
let tickerKind = "diff"; // "diff" (overall), "att" (attack) or "def" (defence)
let tickerCount = 8; // how many gameweeks to show
const TICKER_KINDS = {
  diff: { label: "Overall", note: "FPL's own difficulty rating for each game." },
  att: { label: "Attack", note: "How hard it is to score. Green is good for your midfielders and forwards." },
  def: { label: "Defence", note: "How hard it is to keep a clean sheet. Green is good for your goalkeeper and defenders." },
};
const TICKER_COUNTS = [5, 8];
const LEVEL_NAMES = ["", "Very easy", "Easy", "Medium", "Hard", "Very hard"];

async function renderFixtures() {
  const view = $("fixturesView");
  if (!ticker) {
    view.innerHTML = `<div class="notice">Loading fixtures...</div>`;
    try {
      const response = await fetch("data/ticker.json", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      ticker = await response.json();
    } catch (error) {
      view.innerHTML = `<div class="notice">No fixture data yet. Run <code>python src/ticker/build_ticker.py</code> or wait for the daily refresh.</div>`;
      return;
    }
  }
  if (!ticker.gameweeks.length) {
    view.innerHTML = `<div class="notice">No gameweeks left this season.</div>`;
    return;
  }
  const button = (name, value, active, label) =>
    `<button type="button" data-ticker-${name}="${value}" class="${active ? "active" : ""}" aria-pressed="${active}">${label}</button>`;
  view.innerHTML = `
    <section class="ticker-card">
      <div class="ticker-controls">
        <div class="plan-window" role="group" aria-label="Difficulty">
          ${Object.entries(TICKER_KINDS).map(([kind, { label }]) => button("kind", kind, kind === tickerKind, label)).join("")}
        </div>
        <div class="plan-window" role="group" aria-label="Gameweeks to show">
          ${TICKER_COUNTS.map((count) => button("count", count, count === tickerCount, `Next ${count}`)).join("")}
        </div>
      </div>
      <p class="plan-note">${TICKER_KINDS[tickerKind].note}</p>
      <div class="ticker-legend">
        ${[1, 2, 3, 4, 5].map((level) => `<span><i class="level-${level}"></i>${LEVEL_NAMES[level]}</span>`).join("")}
      </div>
      <div class="ticker-scroll" tabindex="0" role="region" aria-label="Fixture grid">
        <table class="ticker">
          <thead><tr><th scope="col">Team</th>${ticker.gameweeks.slice(0, tickerCount).map((gw) => `<th scope="col">GW${gw}</th>`).join("")}</tr></thead>
          <tbody>${tickerRows(ticker, tickerKind, tickerCount).map(tickerRowHtml).join("")}</tbody>
        </table>
      </div>
    </section>`;
}

function tickerRowHtml(row) {
  const team = teamsById[row.team_id];
  return `<tr>
    <th scope="row" title="${escapeHtml(team.team_name)}"><span class="ticker-team"><img src="${badgeUrl(team.team_code)}" alt="" loading="lazy">${escapeHtml(team.team_short)}</span></th>
    ${row.cells.map((games) => `<td>${games.map(tickerGameHtml).join("") || `<span class="ticker-blank" title="No game">–</span>`}</td>`).join("")}
  </tr>`;
}

function tickerGameHtml(game) {
  const opponent = teamsById[game.opp];
  const level = game[tickerKind];
  const label = `${opponent.team_name} ${game.home ? "at home" : "away"}: ${LEVEL_NAMES[level]}`;
  return `<span class="ticker-game level-${level}" title="${escapeHtml(label)}">${escapeHtml(opponent.team_short)} (${game.home ? "H" : "A"})</span>`;
}

// ---------- compare page ----------
const COMPARE_MAX = 3;
let comparePosition = "MID"; // GKP, DEF, MID, FWD, or CAPTAIN (any position, issue #72)
let compareIds = []; // the chosen players, in the order they were picked
const COMPARE_MODES = { GKP: "GKP", DEF: "DEF", MID: "MID", FWD: "FWD", CAPTAIN: "Captain" };
const captainMode = () => comparePosition === "CAPTAIN";

// The page frame is drawn once; the chips and the search results are redrawn on their own,
// so the search box keeps its text and focus while you type.
function renderCompare() {
  $("compareView").innerHTML = `
    <section class="compare-card">
      <div class="plan-window" role="group" aria-label="What to compare">
        ${Object.entries(COMPARE_MODES).map(([mode, label]) => `
          <button type="button" data-compare-pos="${mode}" class="${mode === comparePosition ? "active" : ""}"
            aria-pressed="${mode === comparePosition}">${label}</button>`).join("")}
      </div>
      ${captainMode() ? `<p class="plan-note">Captain mode: pick 2 or 3 players from any position to see who should wear the armband next gameweek.</p>` : ""}
      <div class="compare-chips" id="compareChips"></div>
      <label class="compare-search">
        <span>Add a player</span>
        <input id="compareSearch" type="search" placeholder="${captainMode() ? "Search any player by name or team" : "Search by name or team"}" autocomplete="off">
      </label>
      <div class="compare-results" id="compareResults"></div>
    </section>
    <section class="compare-card captain-pick-card" id="compareCaptain" hidden></section>
    <section class="compare-card compare-radar-card" id="compareRadar" hidden></section>
    <section class="compare-card compare-table-card" id="compareTable" hidden></section>`;
  renderCompareChips();
  renderCompareResults();
}

// One row per stat. value() is the number used to find the best; text() is what is shown.
// better: "high" = more is better, "low" = less is better, null = no best (just information).
const COMPARE_ROWS = [
  { label: "Team", better: null, text: (p) => escapeHtml(teamsById[p.team_id].team_name) },
  { label: "Price", better: "low", value: (p) => p.price, text: (p) => `£${p.price.toFixed(1)}m` },
  { label: "Owned by", better: null, text: (p) => ownedText(p) },
  { label: "Next 5 games", better: "low", value: (p) => avgDifficulty(p, 5),
    text: (p) => `<div class="fixtures">${fixtureChips(teamsById[p.team_id])}</div>` },
  { label: "xPts (next 5)", better: "high", value: (p) => xpts(p, 5), text: (p) => xpts(p, 5).toFixed(1) },
  { label: "Pick Score", better: "high", value: (p) => p.pick_score, text: (p) => scoreText(p) },
  { label: "Points per game", better: "high", value: (p) => Number(p.points_per_game || 0), text: (p) => ppgText(p) },
  { label: "Minutes", better: "high", value: (p) => p.minutes, text: (p) => p.minutes.toLocaleString() },
  { label: "Last gameweek points", better: "high", value: (p) => p.last_gw_points ?? 0, text: (p) => p.last_gw_points ?? 0 },
];

// ---------- radar ("diamond") chart, issue #63 ----------
// [name in the table, unit, decimals, short name on the chart (short so it stays readable on a phone)]
const RADAR_LABELS = {
  xpts: ["xPts (next 5)", "pts", 1, "xPts"], goals: ["Goal threat", "xG/90", 2, "Goals"],
  chances: ["Chances created", "xA/90", 2, "Chances"], bonus: ["Bonus", "per 90", 2, "Bonus"],
  minutes: ["Minutes", "last 5 avg", 0, "Minutes"], form: ["Form", "pts last 5", 1, "Form"],
  defence: ["Defensive work", "per 90", 1, "Defence"], value: ["Value", "xPts per £m", 2, "Value"],
};
// one colour AND one line style per player, so the layers can be told apart without colour
const RADAR_STYLES = [
  { color: "#0b3d2e", dash: "" },
  { color: "#c2410c", dash: "8 5" },
  { color: "#2563eb", dash: "2 5" },
];
const RADAR = { cx: 380, cy: 300, r: 200 }; // room around the circle for the corner names
let radarHidden = new Set(); // player ids whose layer is switched off

function radarSvg(chosen) {
  const stats = data.radar_stats;
  const n = stats.length;
  const { cx, cy, r } = RADAR;
  const rings = [25, 50, 75, 100].map((v) =>
    `<polygon points="${radarPolygon(stats.map(() => v), cx, cy, r)}" class="radar-ring"></polygon>`).join("");
  const spokes = stats.map((_, i) => {
    const [x, y] = radarPoint(i, n, 100, cx, cy, r);
    return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" class="radar-ring"></line>`;
  }).join("");
  const labels = stats.map((stat, i) => {
    const [x, y0] = radarPoint(i, n, 112, cx, cy, r);
    const side = Math.abs(x - cx) < 5 ? "middle" : x > cx ? "start" : "end";
    const y = side === "middle" ? y0 + (y0 < cy ? -14 : 14) : y0; // top and bottom names a bit further out
    return `<text x="${x}" y="${y}" text-anchor="${side}" dominant-baseline="middle" class="radar-label">${RADAR_LABELS[stat][3]}</text>`;
  }).join("");
  const layers = chosen.map((p, i) => ({ p, style: RADAR_STYLES[i] })).filter(({ p }) => !radarHidden.has(p.player_id));
  const shapes = layers.map(({ p, style }) => `
    <polygon points="${radarPolygon(p.radar[1], cx, cy, r)}" fill="${style.color}" fill-opacity="0.14"
      stroke="${style.color}" stroke-width="3" stroke-dasharray="${style.dash}" stroke-linejoin="round"></polygon>`).join("");
  const dots = layers.map(({ p, style }) => p.radar[1].map((score, i) => {
    const [x, y] = radarPoint(i, n, score, cx, cy, r);
    return `<circle cx="${x}" cy="${y}" r="4.5" fill="${style.color}"></circle>`;
  }).join("")).join("");
  return `
    <svg viewBox="0 0 760 600" class="radar-svg" role="img"
      aria-label="Radar chart comparing ${chosen.map((p) => escapeHtml(p.name)).join(", ")} on ${n} stats; the table next to it has the numbers">
      ${rings}${spokes}${shapes}${dots}${labels}
      <text x="${cx + 8}" y="${cy - r / 2 + 16}" class="radar-scale">50</text>
      <text x="${cx + 8}" y="${cy - r + 18}" class="radar-scale">100</text>
    </svg>`;
}

function renderCompareRadar(chosen) {
  const box = $("compareRadar");
  // no radar in captain mode: its 0-100 scale compares a player with his own position only
  box.hidden = captainMode() || chosen.length < 2 || !data.radar_stats || chosen.some((p) => !p.radar);
  if (box.hidden) return;
  const stats = data.radar_stats;
  const legend = chosen.map((p, i) => {
    const on = !radarHidden.has(p.player_id);
    const team = teamsById[p.team_id];
    return `
      <button type="button" class="radar-player ${on ? "" : "off"}" data-radar-toggle="${p.player_id}"
        aria-pressed="${on}" style="--layer:${RADAR_STYLES[i].color}">
        <svg viewBox="0 0 36 12" class="radar-swatch" aria-hidden="true"><line x1="2" y1="6" x2="34" y2="6"
          stroke="${RADAR_STYLES[i].color}" stroke-width="4" stroke-dasharray="${RADAR_STYLES[i].dash}"></line></svg>
        <span class="who"><strong>${escapeHtml(p.name)}</strong><span>${team.team_short} · £${p.price.toFixed(1)}m</span></span>
        <span class="state">${on ? "Shown" : "Hidden"}</span>
      </button>`;
  }).join("");
  const rows = stats.map((stat, s) => {
    const [label, unit, decimals] = RADAR_LABELS[stat];
    const best = bestIndexes(chosen.map((p) => p.radar[0][s]), "high");
    return `<tr><th scope="row">${label} <span>${unit}</span></th>${chosen.map((p, i) =>
      `<td class="${best.includes(i) ? "best" : ""}">${p.radar[0][s].toFixed(decimals)}</td>`).join("")}</tr>`;
  }).join("");
  box.innerHTML = `
    <h2>Shape of each player</h2>
    <p class="plan-note">Each layer is one player. Further out is better: 100 on a corner = the best ${comparePosition} in the league on that stat (players with 450+ minutes).</p>
    <div class="radar-layout">
      ${radarSvg(chosen)}
      <div class="radar-side">
        <p class="radar-hint">Tap a player to show or hide their layer</p>
        <div class="radar-legend">${legend}</div>
      </div>
      <div class="compare-scroll radar-numbers">
        <table class="compare-table radar-table">
          <thead><tr><td></td>${chosen.map((p, i) => `<th scope="col" style="color:${RADAR_STYLES[i].color}">${escapeHtml(p.name)}</th>`).join("")}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

function renderCompareTable() {
  const box = $("compareTable");
  const chosen = compareIds.map((id) => playersById[id]).filter(Boolean);
  renderCaptainCard(chosen);
  renderCompareRadar(chosen);
  box.hidden = chosen.length < 2;
  if (box.hidden) return;
  const rows = COMPARE_ROWS.map((row) => {
    const best = row.better ? bestIndexes(chosen.map(row.value), row.better) : [];
    const cells = chosen.map((p, i) =>
      `<td class="${best.includes(i) ? "best" : ""}">${row.text(p)}</td>`).join("");
    return `<tr><th scope="row">${row.label}</th>${cells}</tr>`;
  }).join("");
  box.innerHTML = `
    <div class="compare-scroll">
      <table class="compare-table">
        <thead><tr><td></td>${chosen.map((p) => `
          <th scope="col">
            <img src="${photoUrl(p.player_code)}" alt="" onerror="this.style.visibility='hidden'">
            <span>${escapeHtml(p.name)}</span>
          </th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="plan-note">Bold = best of these players. For price and fixtures, lower is better.</p>`;
}

// ---------- captain card, issue #72 ----------
// The next gameweek = the earliest gameweek any team still has to play.
function nextGameweek() {
  return Math.min(...data.teams.flatMap((t) => t.fixtures.map((f) => f.gw)));
}

// One radar stat for a player, e.g. "minutes" or "form" (both averages per game over the last 5).
// null when the player has no radar numbers (too few minutes this season).
function radarStat(player, stat) {
  const i = (data.radar_stats || []).indexOf(stat);
  return player.radar && i >= 0 ? player.radar[0][i] : null;
}

// Turn players.json players into what captainPicks() in compare.js expects.
function captainCandidate(p) {
  return {
    id: p.player_id,
    xp: p.xp || [],
    fixtures: teamsById[p.team_id].fixtures.map((f) => ({ ...f, oppName: teamsById[f.opp]?.team_short ?? "?" })),
    availability: p.availability ?? 1,
    minutes: radarStat(p, "minutes"),
    form: radarStat(p, "form"),
  };
}

function renderCaptainCard(chosen) {
  const box = $("compareCaptain");
  box.hidden = !captainMode() || chosen.length < 2;
  if (box.hidden) return;
  const gw = nextGameweek();
  const picks = captainPicks(chosen.map(captainCandidate), gw);
  const rows = picks.map((pick) => {
    const p = playersById[pick.id];
    const team = teamsById[p.team_id];
    const badge = pick.role
      ? `<span class="captain-role ${pick.role === "V" ? "vice" : ""}" aria-label="${pick.role === "C" ? "Captain" : "Vice-captain"}">${pick.role}</span>`
      : `<span class="captain-role none" aria-hidden="true"></span>`;
    const form = pick.form == null ? "" : ` · Form ${pick.form.toFixed(1)} pts a game (last 5)`;
    return `
      <li class="captain-pick ${pick.role ? `role-${pick.role}` : ""}">
        ${badge}
        <img src="${photoUrl(p.player_code)}" alt="" onerror="this.style.visibility='hidden'">
        <div class="captain-who">
          <strong>${escapeHtml(p.name)}</strong>
          <span>${team.team_short} · ${p.position}${form}</span>
          <ul class="captain-reasons">${pick.reasons.map((r) =>
            `<li class="${r.startsWith("⚠") ? "warn" : ""}">${escapeHtml(r)}</li>`).join("")}</ul>
        </div>
        <div class="captain-xpts"><strong>${pick.xpts.toFixed(1)}</strong><span>xPts GW${gw}</span></div>
      </li>`;
  }).join("");
  box.innerHTML = `
    <h2>Who to captain in GW${gw}</h2>
    <p class="plan-note">Ranked by expected points next gameweek (both games in a double gameweek). The captain scores double; the vice takes over if the captain doesn't play.</p>
    <ol class="captain-list">${rows}</ol>`;
}

function renderCompareChips() {
  const chosen = compareIds.map((id) => playersById[id]).filter(Boolean);
  const hint = chosen.length < 2
    ? `<span class="compare-hint">Pick ${2 - chosen.length} more to compare (up to ${COMPARE_MAX}).</span>`
    : "";
  $("compareChips").innerHTML = chosen.map((p) => {
    const team = teamsById[p.team_id];
    return `
      <span class="compare-chip">
        <img src="${shirtUrl(team.team_code)}" alt="">
        <a class="chip-name" href="#/player/${p.player_id}">${escapeHtml(p.name)}</a><span>${team.team_short} · £${p.price.toFixed(1)}m</span>
        <button type="button" data-compare-remove="${p.player_id}" aria-label="Remove ${escapeHtml(p.name)}">×</button>
      </span>`;
  }).join("") + hint;
  renderCompareTable();
}

function renderCompareResults() {
  const box = $("compareResults");
  if (compareIds.length >= COMPARE_MAX) {
    box.innerHTML = `<div class="none">You picked ${COMPARE_MAX} players. Remove one to add another.</div>`;
    return;
  }
  const query = $("compareSearch").value.trim().toLowerCase();
  const matches = data.players
    .filter((p) => (captainMode() || p.position === comparePosition) && !compareIds.includes(p.player_id))
    .filter((p) => {
      const team = teamsById[p.team_id];
      return !query || p.name.toLowerCase().includes(query) ||
        team.team_name.toLowerCase().includes(query) || team.team_short.toLowerCase().includes(query);
    })
    .slice(0, 8); // players.json is already sorted best Pick Score first
  box.innerHTML = matches.length
    ? matches.map((p) => {
        const team = teamsById[p.team_id];
        return `
        <button type="button" class="player-row" data-compare-add="${p.player_id}"
          aria-label="Add ${escapeHtml(p.name)}, ${escapeHtml(team.team_name)}, £${p.price.toFixed(1)}m">
          <img src="${shirtUrl(team.team_code)}" alt="">
          <span class="who"><strong>${escapeHtml(p.name)}</strong><span>${escapeHtml(team.team_name)}${captainMode() ? ` · ${p.position}` : ""}</span></span>
          <span class="price">£${p.price.toFixed(1)}m</span>
          <span class="badge ${scoreTier(p)}">${scoreText(p)}</span>
        </button>`;
      }).join("")
    : `<div class="empty-list">No players found</div>`;
}

// ---------- price changes page ----------
let prices = null;
let priceDirection = "rise";
let pricePosition = "all";

async function renderPrices() {
  const view = $("pricesView");
  if (!prices) {
    view.innerHTML = `<div class="notice">Loading price predictions...</div>`;
    try {
      const response = await fetch("data/prices.json", { cache: "no-store" });
      if (!response.ok) throw new Error("missing");
      prices = await response.json();
    } catch (error) {
      view.innerHTML = `<div class="notice">No price data yet. Run <code>python src/prices/build_prices.py</code> or wait for the daily refresh.</div>`;
      return;
    }
  }
  const items = prices.items
    .filter((i) => i.direction === priceDirection)
    .filter((i) => pricePosition === "all" || (playersById[i.player_id] && playersById[i.player_id].position === pricePosition));
  const button = (attr, value, current, text) =>
    `<button type="button" class="${value === current ? "active" : ""}" data-${attr}="${value}">${text}</button>`;
  const rows = items.map((i) => {
    const p = playersById[i.player_id];
    if (!p) return "";
    const team = teamsById[p.team_id];
    const sign = i.net_transfers > 0 ? "+" : "";
    const label = i.label === "likely" ? "Likely" : "Unverified";
    return `
      <div class="price-row" data-info="${p.player_id}">
        <img src="${shirtUrl(team.team_code)}" alt="">
        <div class="price-name"><strong>${escapeHtml(p.name)}</strong><span>${team.team_short} · ${p.position} · £${i.price.toFixed(1)}m · owned ${i.owned_pct}%</span></div>
        <div class="price-net ${i.direction}">${sign}${i.net_transfers.toLocaleString()}<span>net transfers</span></div>
        <span class="reliability ${i.label === "likely" ? "likely" : "unverified"}">${label}</span>
      </div>`;
  }).join("");
  view.innerHTML = `
    <div class="plan-window" role="group" aria-label="Direction">
      ${button("price-dir", "rise", priceDirection, "Likely to rise")}
      ${button("price-dir", "fall", priceDirection, "Likely to fall")}
    </div>
    <div class="plan-window" role="group" aria-label="Position">
      ${["all", "GKP", "DEF", "MID", "FWD"].map((pos) => button("price-pos", pos, pricePosition, pos === "all" ? "All" : pos)).join("")}
    </div>
    <p class="plan-note">Ranked by net transfers this gameweek as a share of all ${prices.total_managers.toLocaleString()} managers. "Likely" means strong one-sided pressure; "Unverified" means a weaker signal. FPL's real price rule is secret, so nothing here is guaranteed. Updated ${new Date(prices.generated_at).toLocaleString()}.</p>
    <div class="price-list">${rows || `<div class="none">No players match right now.</div>`}</div>`;
}

// ---------- news page ----------
let news = null;
let newsUi = null;
let newsFilter = "all";
let newsLang = localStorage.getItem("fpl-pick-score-news-lang") === "ar" ? "ar" : "en";

// Interface phrases come from i18n/news-ui.json. Arabic must be written by a human translator,
// so an empty Arabic phrase falls back to English.
function t(key, vars) {
  const entry = (newsUi && newsUi[key]) || {};
  let text = (newsLang === "ar" && entry.ar) || entry.en || key;
  Object.entries(vars || {}).forEach(([name, value]) => (text = text.replace(`{${name}}`, value)));
  return text;
}

function timeAgo(iso) {
  const minutes = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return t("ago_min", { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("ago_hour", { n: hours });
  return t("ago_day", { n: Math.round(hours / 24) });
}

function updateNewsHero() {
  if (location.hash !== "#/news") return;
  $("heroTitle").textContent = t("page_title");
  $("heroText").textContent = t("page_subtitle");
}

async function renderNews() {
  const view = $("newsView");
  if (!news) {
    view.innerHTML = `<div class="notice">Loading news...</div>`;
    try {
      const [newsResponse, uiResponse] = await Promise.all([
        fetch("data/news.json", { cache: "no-store" }),
        fetch("i18n/news-ui.json", { cache: "no-store" }),
      ]);
      if (!newsResponse.ok) throw new Error("missing");
      news = await newsResponse.json();
      newsUi = uiResponse.ok ? await uiResponse.json() : {};
    } catch (error) {
      view.innerHTML = `<div class="notice">No news yet. Run <code>python src/news/collect_news.py</code> or wait for the daily refresh.</div>`;
      return;
    }
  }
  updateNewsHero();
  const rtl = newsLang === "ar";
  const pool = news.items.filter((i) => (i.lang || "en") === newsLang);
  const items = pool.filter((i) => newsFilter === "all" || i.category === newsFilter);
  const categoryKey = { injury: "filter_injury", press: "filter_press", leak: "filter_leak" };
  const chips = ["all", "injury", "press", "leak"]
    .map((key) => {
      const count = key === "all" ? pool.length : pool.filter((i) => i.category === key).length;
      const label = key === "all" ? t("filter_all") : t(categoryKey[key]);
      return `<button class="filter-chip ${newsFilter === key ? "active" : ""}" data-news-filter="${key}">${escapeHtml(label)} <span>${count}</span></button>`;
    })
    .join("");
  const cards = items
    .map((item) => {
      const players = item.players
        .map((id) => playersById[id])
        .filter(Boolean)
        .slice(0, 4)
        .map((p) => `<button class="mention" data-news-player="${p.player_id}">${escapeHtml(p.name)}</button>`)
        .join("");
      const teamsText = item.teams
        .map((id) => teamsById[id])
        .filter(Boolean)
        .slice(0, 3)
        .map((team) => team.team_short)
        .join(" · ");
      const link = item.url.startsWith("http") ? item.url : "#";
      return `
      <article class="news-card">
        <div class="news-top">
          <span class="reliability ${item.reliability}" title="${escapeHtml(item.why)}">${escapeHtml(t("rel_" + item.reliability))}</span>
          <span class="news-cat">${escapeHtml(t(categoryKey[item.category]))}</span>
          <span class="news-time">${timeAgo(item.published)}</span>
        </div>
        <h3><a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a></h3>
        ${item.summary ? `<p>${escapeHtml(item.summary)}</p>` : ""}
        <div class="news-meta">
          <span class="news-source">${escapeHtml(item.source)}</span>
          ${teamsText ? `<span>${teamsText}</span>` : ""}
          ${rtl ? "" : `<span class="news-why">${escapeHtml(item.why)}</span>`}
        </div>
        ${players ? `<div class="mentions">${players}</div>` : ""}
      </article>`;
    })
    .join("");
  view.innerHTML = `
    <div class="lang-switch" role="group" aria-label="Language">
      <button class="lang-btn ${rtl ? "" : "active"}" data-news-lang="en">English</button>
      <button class="lang-btn ${rtl ? "active" : ""}" data-news-lang="ar">العربية</button>
    </div>
    <div class="news-body ${rtl ? "news-rtl" : ""}" ${rtl ? 'dir="rtl" lang="ar"' : ""}>
      <div class="news-legend">
        <div><span class="reliability confirmed">${escapeHtml(t("rel_confirmed"))}</span><span>${escapeHtml(t("legend_confirmed"))}</span></div>
        <div><span class="reliability likely">${escapeHtml(t("rel_likely"))}</span><span>${escapeHtml(t("legend_likely"))}</span></div>
        <div><span class="reliability unverified">${escapeHtml(t("rel_unverified"))}</span><span>${escapeHtml(t("legend_unverified"))}</span></div>
      </div>
      <div class="filter-row">${chips}</div>
      ${cards || `<div class="notice">${escapeHtml(t("empty"))}</div>`}
      <p class="news-foot">${escapeHtml(t("footnote"))}</p>
    </div>`;
}

// ---------- events ----------
function onSlotClick(event) {
  if (swapFrom) {
    const spot = event.target.closest(".spot");
    if (!spot) return;
    if (spot.dataset.slot === swapFrom) return cancelSwap(); // tap the same player again to cancel
    const state = swapState({ id: spot.dataset.slot });
    if (state.cls === "swap-ok") finishSwap(trySwap(spot.dataset.slot));
    else { swapMessage = state.why; renderSwapBar(); }
    return;
  }
  const removeButton = event.target.closest("[data-remove]");
  if (removeButton) {
    delete squad[removeButton.dataset.remove];
    save();
    render();
    return;
  }
  const spot = event.target.closest(".spot");
  if (!spot) return;
  if (squad[spot.dataset.slot]) openDetail(spot.dataset.slot, spot.dataset.position);
  else openPicker(spot.dataset.slot, spot.dataset.position);
}

function forgetTeam() {
  if (!confirm("Forget your saved team? This clears your squad and imported team from this browser.")) return;
  localStorage.removeItem(IMPORT_KEY);
  localStorage.removeItem(SAVE_KEY);
  localStorage.removeItem(PLAN_KEY);
  aheadPlan = { startFree: 1, transfers: {}, chips: {} };
  aheadDraft = null;
  imported = null;
  restartAlerts();
  squad = {};
  captainId = null;
  viceId = null;
  $("teamId").value = "";
  setStatus("", "");
  render();
  showPage();
}

function setupEvents() {
  $("forgetTeam").addEventListener("click", forgetTeam);
  pitchElement.addEventListener("click", onSlotClick);
  $("swapBar").addEventListener("click", (event) => {
    if (event.target.closest("[data-swap-cancel]")) cancelSwap();
  });
  benchElement.addEventListener("click", onSlotClick);
  formationSelect.addEventListener("change", () => {
    save();
    render();
  });
  $("clear").addEventListener("click", () => {
    squad = {};
    save();
    render();
  });
  $("importForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const teamId = $("teamId").value.trim();
    if (!/^\d{1,9}$/.test(teamId)) {
      setStatus("Enter your Team ID: digits only.", "error");
      return;
    }
    importTeam(teamId);
  });
  $("pickerClose").addEventListener("click", closePicker);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closePicker();
  });
  $("detailClose").addEventListener("click", closeDetail);
  detailOverlay.addEventListener("click", (event) => {
    if (event.target === detailOverlay) closeDetail();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (swapFrom) cancelSwap();
    if (!overlay.hidden) closePicker();
    if (!detailOverlay.hidden) closeDetail();
  });
  searchInput.addEventListener("input", () => {
    if (activeSlot) renderPickerList();
  });
  pickerList.addEventListener("click", (event) => {
    const row = event.target.closest(".player-row");
    if (!row || row.classList.contains("taken")) return;
    squad[activeSlot] = Number(row.dataset.player);
    save();
    closePicker();
    render();
  });
  detailBody.addEventListener("click", (event) => {
    const subStart = event.target.closest("[data-sub-start]");
    if (subStart) {
      const slot = subStart.dataset.subStart;
      closeDetail();
      startSwap(slot);
      return;
    }
    const infoSwap = event.target.closest("[data-info-swap]");
    if (infoSwap) {
      squad[infoSwap.dataset.infoSwapSlot] = Number(infoSwap.dataset.infoSwap);
      save();
      closeDetail();
      render();
      return;
    }
    const swap = event.target.closest("[data-swap]");
    if (swap) {
      squad[detailSlot] = Number(swap.dataset.swap);
      save();
      closeDetail();
      render();
      return;
    }
    const captainButton = event.target.closest("[data-captain]");
    if (captainButton) {
      setCaptain(Number(captainButton.dataset.captain));
      save();
      closeDetail();
      render();
      return;
    }
    const viceButton = event.target.closest("[data-vice]");
    if (viceButton) {
      setVice(Number(viceButton.dataset.vice));
      save();
      closeDetail();
      render();
      return;
    }
    if (event.target.closest("[data-change]")) {
      const slot = detailSlot;
      const position = detailPosition;
      closeDetail();
      openPicker(slot, position);
    }
  });
  $("pricesView").addEventListener("click", (event) => {
    const dir = event.target.closest("[data-price-dir]");
    const pos = event.target.closest("[data-price-pos]");
    const info = event.target.closest("[data-info]");
    if (dir) priceDirection = dir.dataset.priceDir;
    else if (pos) pricePosition = pos.dataset.pricePos;
    else if (info) return openPlayerInfo(Number(info.dataset.info), null);
    else return;
    renderPrices();
  });
  $("alertsPanel").addEventListener("change", onAlertChoice);
  $("alertsPanel").addEventListener("click", onAlertButton);
  document.addEventListener("visibilitychange", () => {
    // phones stop our timer while you are away, so look at once when you come back
    if (!document.hidden && alertChoices.on && imported) watchAlerts(alertsRun);
  });
  $("liveView").addEventListener("click", (event) => {
    const info = event.target.closest("[data-info]");
    if (info) openPlayerInfo(Number(info.dataset.info), null);
  });
  $("leaguesView").addEventListener("click", (event) => {
    const info = event.target.closest("[data-info]");
    if (info) return openPlayerInfo(Number(info.dataset.info), null);
    const row = event.target.closest("tr[data-open]"); // anywhere on a manager's row opens their team
    if (row && !event.target.closest("a")) location.hash = row.dataset.open;
  });
  $("fixturesView").addEventListener("click", (event) => {
    const kind = event.target.closest("[data-ticker-kind]");
    const count = event.target.closest("[data-ticker-count]");
    if (kind) tickerKind = kind.dataset.tickerKind;
    else if (count) tickerCount = Number(count.dataset.tickerCount);
    else return;
    renderFixtures();
    const pressed = kind ? `[data-ticker-kind="${tickerKind}"]` : `[data-ticker-count="${tickerCount}"]`;
    $("fixturesView").querySelector(pressed).focus(); // keep keyboard focus
  });
  $("compareView").addEventListener("click", (event) => {
    const pos = event.target.closest("[data-compare-pos]");
    const add = event.target.closest("[data-compare-add]");
    const remove = event.target.closest("[data-compare-remove]");
    const toggle = event.target.closest("[data-radar-toggle]");
    if (toggle) {
      const id = Number(toggle.dataset.radarToggle);
      if (radarHidden.has(id)) radarHidden.delete(id);
      else radarHidden.add(id);
      renderCompareTable();
      $("compareRadar").querySelector(`[data-radar-toggle="${id}"]`)?.focus(); // keep keyboard focus
      return;
    }
    if (pos) {
      if (pos.dataset.comparePos === comparePosition) return;
      comparePosition = pos.dataset.comparePos;
      compareIds = []; // a position tab only compares one position; captain mode starts fresh too
      renderCompare();
    } else if (add && compareIds.length < COMPARE_MAX) {
      compareIds.push(Number(add.dataset.compareAdd));
      $("compareSearch").value = "";
      renderCompareChips();
      renderCompareResults();
      $("compareSearch").focus();
    } else if (remove) {
      compareIds = compareIds.filter((id) => id !== Number(remove.dataset.compareRemove));
      renderCompareChips();
      renderCompareResults();
    }
  });
  $("compareView").addEventListener("input", (event) => {
    if (event.target.id === "compareSearch") renderCompareResults();
  });
  $("newsView").addEventListener("click", (event) => {
    const langButton = event.target.closest("[data-news-lang]");
    if (langButton) {
      newsLang = langButton.dataset.newsLang === "ar" ? "ar" : "en";
      localStorage.setItem("fpl-pick-score-news-lang", newsLang);
      newsFilter = "all";
      renderNews();
      return;
    }
    const filter = event.target.closest("[data-news-filter]");
    if (filter) {
      newsFilter = filter.dataset.newsFilter;
      renderNews();
      return;
    }
    const mention = event.target.closest("[data-news-player]");
    if (mention) openPlayerInfo(Number(mention.dataset.newsPlayer), null);
  });
  $("planAhead").addEventListener("click", onAheadClick);
  $("planAhead").addEventListener("toggle", (event) => { // remember which lists are open
    const { gw, out } = event.target.dataset;
    const [openList, key] = out ? [aheadOthersOpen, Number(out)] : [aheadOpen, Number(gw)];
    if (event.target.open) openList.add(key);
    else openList.delete(key);
  }, true);
  plannerElement.addEventListener("click", (event) => {
    const windowButton = event.target.closest("[data-plan-window]");
    if (windowButton) {
      plannerWindow = Number(windowButton.dataset.planWindow);
      renderPlanner();
      return;
    }
    const info = event.target.closest("[data-info]");
    if (info && !event.target.closest("[data-plan-swap]")) {
      openPlayerInfo(Number(info.dataset.info), info.dataset.infoIn ? info.dataset.infoSlot : null);
      return;
    }
    const button = event.target.closest("[data-plan-swap]");
    if (!button) return;
    squad[button.dataset.planSwap] = Number(button.dataset.planIn);
    save();
    render();
  });
  $("differentialsView").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const { diffPosition, diffPrice, diffMore } = button.dataset;
    if (diffMore) differentialFilter.shown += DIFFERENTIAL_ROWS;
    else differentialFilter.shown = DIFFERENTIAL_ROWS;
    if (diffPosition !== undefined) differentialFilter.position = diffPosition || null;
    if (diffPrice !== undefined) differentialFilter.maxPrice = Number(diffPrice) || null;
    renderDifferentials();
  });
  for (const type of ["mouseover", "focusin", "click"]) $("playerView").addEventListener(type, readColumn);
  $("playerView").addEventListener("click", (event) => {
    if (!event.target.closest("[data-back]")) return;
    if (history.length > 1) history.back();
    else location.hash = "#/";
  });
  window.addEventListener("resize", () => drawFormChart());
  $("rateTeam").addEventListener("click", (event) => {
    const button = event.target.closest("[data-fix]");
    if (button) useFix(button.dataset);
  });
  statsElement.addEventListener("click", (event) => {
    if (event.target.closest("[data-go-rate]")) return $("rateTeam").scrollIntoView({ behavior: "smooth" });
    if (!event.target.closest("[data-apply-captain]")) return;
    const [first, second] = suggestedCaptains().map((pick) => pick.player);
    if (first) captainId = first.player_id;
    viceId = second ? second.player_id : null;
    save();
    render();
  });
  window.addEventListener("hashchange", () => {
    closeDetail(); // the card stays behind when you open his page
    showPage();
    if (/^#\/(leagues|live|player)/.test(location.hash)) window.scrollTo(0, 0); // a new table or game starts at the top
  });
}

// ---------- start ----------
async function start() {
  for (const name of Object.keys(FORMATIONS)) formationSelect.add(new Option(name, name));
  formationSelect.value = FORMATIONS[saved.formation] ? saved.formation : "4-4-2";
  $("teamId").value = saved.teamId || "";

  const response = await fetch("data/players.json", { cache: "no-store" });
  data = await response.json();
  teamsById = Object.fromEntries(data.teams.map((t) => [t.team_id, t]));
  playersById = Object.fromEntries(data.players.map((p) => [p.player_id, p]));

  if (data.generated_at) {
    $("updated").textContent =
      "Data last updated: " + new Date(data.generated_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  setupEvents();
  render();
  showPage();
  restartAlerts();
  loadPredictions().then(renderRateTeam); // who will probably start
  // for notifications on a phone; the app also works without it
  navigator.serviceWorker?.register("sw.js").catch(() => {});
  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.data?.goTo) location.hash = event.data.goTo;
  });
}

start();
