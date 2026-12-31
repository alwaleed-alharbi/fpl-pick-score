// Extra match data from ESPN (issue #86): minutes of goals and cards, possession and shots.
// This is free but not official, so ESPN can change it any day. Every function here answers with
// null or an empty list when something is missing, and the page then shows only FPL's data.
//
// FPL decides scores, assists and points. ESPN only adds what FPL does not have.
// The functions do not need the page, so they are tested on their own (tests/espn.test.js).

const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1";
// ESPN uses the same short team names as FPL, except for these two
const ESPN_TEAMS = { MAN: "MUN", MNC: "MCI" };
const ESPN_STATS = [
  ["possessionPct", "Possession", "%"], ["totalShots", "Shots", ""],
  ["shotsOnTarget", "Shots on target", ""], ["wonCorners", "Corners", ""],
];

// ESPN's id for a game, from its list of games on that day. home and away are FPL's short names.
function espnGameId(scoreboard, home, away) {
  const teamOn = (event, side) => {
    const code = event.competitions?.[0]?.competitors?.find((c) => c.homeAway === side)?.team?.abbreviation;
    return ESPN_TEAMS[code] || code;
  };
  return scoreboard?.events?.find((event) => teamOn(event, "home") === home && teamOn(event, "away") === away)?.id ?? null;
}

// "Bruno Guimarães" -> ["bruno", "guimaraes"], so names with and without accents are equal
function nameWords(name) {
  const letters = { ø: "o", ß: "ss", ı: "i", đ: "d", ł: "l", æ: "ae" }; // these are not letter + accent
  return name.toLowerCase().replace(/[øßıđłæ]/g, (letter) => letters[letter])
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z]+/).filter(Boolean)
    .map((word) => (word === "junior" ? "jr" : word));
}

// The FPL player with this full name, or null when we are not sure. players: [{ player_id, name }] of his team.
// FPL's name is short ("B.Fernandes"), so all its words must be in the full name.
// The longest match wins, then the last name: "James Justin" is Justin, not his teammate James.
function findPlayer(fullName, players) {
  const full = nameWords(fullName);
  const isIn = (word) => full.some((other) => other === word || (word.length === 1 && other.startsWith(word)));
  const matches = players
    .map((player) => ({ player, words: nameWords(player.name) }))
    .filter(({ words }) => words.length && words.every(isIn))
    .map(({ player, words }) => ({ player, score: 2 * words.length + (words.includes(full.at(-1)) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score);
  if (!matches.length || matches[1]?.score === matches[0].score) return null;
  return matches[0].player;
}

// "45'+4'" -> "45+4'"
const espnMinute = (clock) => (clock?.displayValue ? `${clock.displayValue.replaceAll("'", "")}'` : "");

// What kind of event this is for our page, or null for events we do not show (kickoff, injuries, ...)
function espnKind(event) {
  const type = event.type?.type ?? "";
  if (event.scoringPlay) return type === "own-goal" ? "own_goal" : type.startsWith("penalty") ? "penalty" : "goal";
  if (type === "yellow-card" || type === "red-card") return type.replace("-", "_");
  if (type === "penalty---saved" || type === "penalty---missed") return "penalty_missed";
  return null;
}

// Goals, cards and missed penalties in order: [{ kind, minute, side, player, assist }].
// player and assist: { id, name }. id is null when we could not find him in FPL.
// side is the team that got the event. For an own goal that is the team that got the goal.
function espnEvents(summary, playersOf) {
  const teams = summary?.header?.competitions?.[0]?.competitors ?? [];
  const sideOf = (event) => teams.find((team) => team.team?.id === event.team?.id)?.homeAway;
  const person = (participant, side) => {
    const name = participant?.athlete?.displayName;
    if (!name) return null;
    const found = findPlayer(name, playersOf(side));
    return { id: found?.player_id ?? null, name: found?.name ?? name };
  };
  return (summary?.keyEvents ?? []).flatMap((event) => {
    const kind = espnKind(event);
    const side = sideOf(event);
    if (!kind || !side) return [];
    const playersSide = kind === "own_goal" ? (side === "home" ? "away" : "home") : side;
    const [first, second] = event.participants ?? [];
    const player = person(first, playersSide);
    if (!player) return [];
    return [{ kind, minute: espnMinute(event.clock), side, player, assist: kind === "goal" ? person(second, side) : null }];
  });
}

// Possession, shots, ...: [{ label, unit, home, away }], only the ones ESPN has for both teams
function espnStats(summary) {
  const valueOf = (side, name) => {
    const team = summary?.boxscore?.teams?.find((t) => t.homeAway === side);
    return Number.parseFloat(team?.statistics?.find((stat) => stat.name === name)?.displayValue);
  };
  return ESPN_STATS
    .map(([name, label, unit]) => ({ label, unit, home: valueOf("home", name), away: valueOf("away", name) }))
    .filter(({ home, away }) => Number.isFinite(home) && Number.isFinite(away));
}

// The goals of one team, or null when ESPN does not have the same number of goals as FPL's score
function espnGoals(events, side, score) {
  const goals = events.filter((event) => event.side === side && ["goal", "penalty", "own_goal"].includes(event.kind));
  return goals.length === score ? goals : null;
}

// How far forward a position is: goalkeeper 0, defenders 1, ... striker 6
const POSITION_DEPTH = {
  G: 0, CD: 1, LB: 1, RB: 1, LWB: 1, RWB: 1, SW: 2, DM: 2, CM: 3, LM: 3, RM: 3, AM: 4, CF: 5, LF: 5, RF: 5, F: 6,
};
// How far to the right: "LB" -2, "CD-L" -1, "CD" 0, "CD-R" 1, "RB" 2
const positionSide = (code) =>
  (code.startsWith("L") ? -2 : code.startsWith("R") ? 2 : code.endsWith("-L") ? -1 : code.endsWith("-R") ? 1 : 0);

// The real lineup of one team, or null when ESPN does not have it (yet) or it looks wrong.
// { formation: "4-2-3-1", rows: [[goalkeeper], [defenders], ...], subs, bench }
// Every player: { id, name, off, on, replaced }. id is null when we could not find him in FPL. off and on are minutes.
// Our pitch has the goalkeeper at the top, so the team plays towards you: its right side is on your left.
function espnLineup(summary, side, players) {
  const team = summary?.rosters?.find((roster) => roster.homeAway === side);
  const starters = (team?.roster ?? []).filter((entry) => entry.starter);
  const sizes = (team?.formation ?? "").split("-").map(Number);
  if (starters.length !== 11 || sizes.reduce((sum, size) => sum + size, 0) !== 10) return null;

  const swaps = (summary.keyEvents ?? [])
    .filter((event) => event.type?.type === "substitution" && event.participants?.length === 2)
    .map((event) => ({ minute: espnMinute(event.clock), on: event.participants[0].athlete, off: event.participants[1].athlete }));
  const nameOf = (athlete) => findPlayer(athlete.displayName, players)?.name ?? athlete.displayName;
  const person = ({ athlete }) => {
    const cameOn = swaps.find((swap) => swap.on.id === athlete.id);
    return {
      id: findPlayer(athlete.displayName, players)?.player_id ?? null,
      name: nameOf(athlete),
      off: swaps.find((swap) => swap.off.id === athlete.id)?.minute ?? null,
      on: cameOn?.minute ?? null,
      replaced: cameOn ? nameOf(cameOn.off) : null,
    };
  };

  const code = (entry) => entry.position?.abbreviation ?? "";
  const depth = (entry) => POSITION_DEPTH[code(entry).split("-")[0]] ?? 3;
  const inOrder = [...starters].sort((a, b) => depth(a) - depth(b));
  const rows = [1, ...sizes].map((size) =>
    inOrder.splice(0, size).sort((a, b) => positionSide(code(b)) - positionSide(code(a))).map(person));
  const others = team.roster.filter((entry) => !entry.starter).map(person);
  const order = swaps.map((swap) => nameOf(swap.on));
  return {
    formation: team.formation,
    rows,
    subs: others.filter((p) => p.on !== null).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)),
    bench: others.filter((p) => p.on === null),
  };
}

if (typeof module !== "undefined") {
  module.exports = { espnGameId, findPlayer, espnEvents, espnStats, espnGoals, espnLineup };
}
