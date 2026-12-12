const FORMATIONS = {
  "3-4-3": [3, 4, 3],
  "3-5-2": [3, 5, 2],
  "4-4-2": [4, 4, 2],
  "4-3-3": [4, 3, 3],
  "4-5-1": [4, 5, 1],
  "5-3-2": [5, 3, 2],
  "5-4-1": [5, 4, 1],
};
const BUDGET = 100;
const STORAGE_KEY = "fpl-pick-score-squad-v1";
const scoreText = (p) => (p.pick_score == null ? "–" : Math.round(p.pick_score));
const shirtUrl = (teamCode) =>
  `https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${teamCode}-110.png`;

const formationSelect = document.getElementById("formation");
const pitchElement = document.getElementById("pitch");
const benchElement = document.getElementById("bench");
const statsElement = document.getElementById("stats");
const overlay = document.getElementById("overlay");
const searchInput = document.getElementById("search");
const pickerList = document.getElementById("pickerList");
const pickerTitle = document.getElementById("pickerTitle");
const detailOverlay = document.getElementById("detailOverlay");
const detailBody = document.getElementById("detailBody");
const detailTitle = document.getElementById("detailTitle");
const photoUrl = (code) =>
  `https://resources.premierleague.com/premierleague25/photos/players/110x140/${code}.png`;

let data = null;
let teamsById = {};
let playersById = {};
let saved = loadSaved();
let squad = saved.squad;
let activeSlot = null;
let detailSlot = null;

function loadSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (raw && raw.squad) return raw;
  } catch (error) {
    /* ignore a broken save */
  }
  return { formation: "4-4-2", squad: {} };
}

function save() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ formation: formationSelect.value, squad })
  );
}

function visibleSlots() {
  const [defenders, midfielders, forwards] = FORMATIONS[formationSelect.value];
  const counts = [["GKP", 1], ["DEF", defenders], ["MID", midfielders], ["FWD", forwards]];
  const rows = counts.map(([position, count]) =>
    Array.from({ length: count }, (_, i) => ({ id: `${position}-${i}`, position }))
  );
  const bench = ["GKP", "DEF", "MID", "FWD"].map((position) => ({
    id: `BEN-${position}`,
    position,
  }));
  return { rows, bench };
}

function nextFixture(team) {
  const fixture = team.fixtures[0];
  if (!fixture) return null;
  const opponent = teamsById[fixture.opp];
  const level = fixture.diff <= 2 ? "easy" : fixture.diff >= 4 ? "hard" : "";
  return { text: `${opponent.team_short} (${fixture.home ? "H" : "A"})`, level };
}

function spotHtml(slot) {
  const player = playersById[squad[slot.id]];
  if (!player) {
    return `
      <div class="spot" data-slot="${slot.id}" data-position="${slot.position}">
        <div class="empty"><span class="plus">+</span><span class="pos">${slot.position}</span></div>
      </div>`;
  }
  const team = teamsById[player.team_id];
  const fixture = nextFixture(team);
  return `
    <div class="spot" data-slot="${slot.id}" data-position="${slot.position}">
      <button class="remove" data-remove="${slot.id}" aria-label="Remove ${player.name}">&times;</button>
      <span class="score">${scoreText(player)}</span>
      <img class="shirt" src="${shirtUrl(team.team_code)}" alt="${team.team_short} shirt">
      <div class="name">${player.name}</div>
      <div class="info ${fixture ? fixture.level : ""}">${fixture ? fixture.text : team.team_short}</div>
    </div>`;
}

function render() {
  const { rows, bench } = visibleSlots();
  pitchElement.innerHTML = rows
    .map((row) => `<div class="row">${row.map(spotHtml).join("")}</div>`)
    .join("");
  benchElement.innerHTML = bench.map(spotHtml).join("");
  renderStats([...rows.flat(), ...bench]);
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
    <div class="stat"><div class="label">Avg Pick Score</div><div class="value">${average}</div></div>`;
}

function squadSlots() {
  const { rows, bench } = visibleSlots();
  return [...rows.flat(), ...bench];
}

function spentExcluding(slotId) {
  return squadSlots()
    .filter((s) => s.id !== slotId)
    .map((s) => playersById[squad[s.id]])
    .filter(Boolean)
    .reduce((sum, p) => sum + p.price, 0);
}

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
  const player = playersById[squad[slotId]];
  const team = teamsById[player.team_id];
  const budgetForSlot = BUDGET - spentExcluding(slotId);
  const taken = new Set(
    Object.entries(squad).filter(([slot]) => slot !== slotId).map(([, id]) => id)
  );
  const better = data.players
    .filter(
      (p) =>
        p.position === position &&
        p.player_id !== player.player_id &&
        !taken.has(p.player_id) &&
        p.pick_score != null &&
        p.pick_score > (player.pick_score ?? 0) &&
        p.price <= budgetForSlot
    )
    .sort((a, b) => b.pick_score - a.pick_score)
    .slice(0, 6);

  const availability =
    player.availability >= 1 ? "Available" : `${Math.round(player.availability * 100)}% chance`;

  detailTitle.textContent = player.name;
  detailBody.innerHTML = `
    <div class="detail-top">
      <img class="photo" src="${photoUrl(player.player_code)}" alt="${player.name}">
      <div class="facts">
        <div class="fact"><div class="label">Team</div><div class="value">${team.team_short}</div></div>
        <div class="fact"><div class="label">Price</div><div class="value">£${player.price.toFixed(1)}m</div></div>
        <div class="fact"><div class="label">Pick Score</div><div class="value">${scoreText(player)}</div></div>
        <div class="fact"><div class="label">Total points</div><div class="value">${player.total_points}</div></div>
        <div class="fact"><div class="label">Status</div><div class="value">${availability}</div></div>
        <div class="fact"><div class="label">Budget for swap</div><div class="value">£${budgetForSlot.toFixed(1)}m</div></div>
      </div>
    </div>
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
          <div class="who"><strong>${p.name}</strong><span>${t.team_name}</span></div>
          <div class="money">£${p.price.toFixed(1)}m (${sign}${priceDiff.toFixed(1)})</div>
          <div class="up">+${Math.round(p.pick_score - (player.pick_score ?? 0))}</div>
          <button class="swap" data-swap="${p.player_id}">Swap</button>
        </div>`;
            })
            .join("")
        : `<div class="none">No better player fits your budget. This pick looks strong.</div>`
    }
    <button class="secondary" data-change="${position}">Choose another player</button>`;
  detailOverlay.hidden = false;
}

function closeDetail() {
  detailOverlay.hidden = true;
  detailSlot = null;
}

function openPicker(slotId, position) {
  activeSlot = slotId;
  pickerTitle.textContent = `Choose a ${position}`;
  searchInput.value = "";
  overlay.hidden = false;
  renderPickerList(position);
  searchInput.focus();
}

function closePicker() {
  overlay.hidden = true;
  activeSlot = null;
}

function renderPickerList(position) {
  const query = searchInput.value.trim().toLowerCase();
  const taken = new Set(
    Object.entries(squad).filter(([slot]) => slot !== activeSlot).map(([, id]) => id)
  );
  const matches = data.players
    .filter((p) => p.position === position)
    .filter((p) => {
      const team = teamsById[p.team_id];
      return (
        !query ||
        p.name.toLowerCase().includes(query) ||
        team.team_name.toLowerCase().includes(query) ||
        team.team_short.toLowerCase().includes(query)
      );
    });

  if (!matches.length) {
    pickerList.innerHTML = `<div class="empty-list">No players found</div>`;
    return;
  }
  pickerList.innerHTML = matches
    .map((p) => {
      const team = teamsById[p.team_id];
      return `
        <div class="player-row ${taken.has(p.player_id) ? "taken" : ""}" data-player="${p.player_id}">
          <img src="${shirtUrl(team.team_code)}" alt="">
          <div class="who"><strong>${p.name}</strong><span>${team.team_name}</span></div>
          <span class="price">£${p.price.toFixed(1)}m</span>
          <span class="badge">${scoreText(p)}</span>
        </div>`;
    })
    .join("");
}

function onSlotClick(event) {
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

function setupEvents() {
  pitchElement.addEventListener("click", onSlotClick);
  benchElement.addEventListener("click", onSlotClick);
  formationSelect.addEventListener("change", () => {
    save();
    render();
  });
  document.getElementById("clear").addEventListener("click", () => {
    squad = {};
    save();
    render();
  });
  document.getElementById("pickerClose").addEventListener("click", closePicker);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closePicker();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!overlay.hidden) closePicker();
    if (!detailOverlay.hidden) closeDetail();
  });
  document.getElementById("detailClose").addEventListener("click", closeDetail);
  detailOverlay.addEventListener("click", (event) => {
    if (event.target === detailOverlay) closeDetail();
  });
  detailBody.addEventListener("click", (event) => {
    const swap = event.target.closest("[data-swap]");
    if (swap) {
      squad[detailSlot] = Number(swap.dataset.swap);
      save();
      closeDetail();
      render();
      return;
    }
    const change = event.target.closest("[data-change]");
    if (change) {
      const slot = detailSlot;
      closeDetail();
      openPicker(slot, change.dataset.change);
    }
  });
  searchInput.addEventListener("input", () => {
    if (activeSlot) renderPickerList(activeSlot.split("-")[1]);
  });
  pickerList.addEventListener("click", (event) => {
    const row = event.target.closest(".player-row");
    if (!row || row.classList.contains("taken")) return;
    squad[activeSlot] = Number(row.dataset.player);
    save();
    closePicker();
    render();
  });
}

async function start() {
  for (const name of Object.keys(FORMATIONS)) {
    formationSelect.add(new Option(name, name));
  }
  formationSelect.value = FORMATIONS[saved.formation] ? saved.formation : "4-4-2";

  const response = await fetch("data/players.json", { cache: "no-store" });
  data = await response.json();
  teamsById = Object.fromEntries(data.teams.map((t) => [t.team_id, t]));
  playersById = Object.fromEntries(data.players.map((p) => [p.player_id, p]));

  setupEvents();
  render();
}

start();
