// Fixture ticker rules (issue #78) that do not need the page, so they can be tested on their own
// (tests/ticker.test.js runs them with Node's built-in test runner).
// A game: { gw, opp, home, diff, att, def }. The last three are levels from 1 (easy) to 5 (hard).

// One list of games per gameweek: 1 game normally, 2 in a double gameweek, none in a blank one.
function gamesByGameweek(fixtures, gameweeks) {
  return gameweeks.map((gw) => fixtures.filter((f) => f.gw === gw));
}

// How good a run is: each game gives 5 points (very easy) down to 1 (very hard).
// So a double gameweek counts twice, and a blank gameweek gives 0.
// kind: "diff" (overall), "att" (attack) or "def" (defence).
function runEase(cells, kind) {
  return cells.flat().reduce((sum, game) => sum + (6 - game[kind]), 0);
}

// The rows of the grid, easiest run first: [{ team_id, cells, ease }].
// ticker: the content of ticker.json; count: how many gameweeks to show.
// Teams with an equal run keep their order from the file (alphabetical).
function tickerRows(ticker, kind, count) {
  const gameweeks = ticker.gameweeks.slice(0, count);
  return ticker.teams
    .map((team) => {
      const cells = gamesByGameweek(team.fixtures, gameweeks);
      return { team_id: team.team_id, cells, ease: runEase(cells, kind) };
    })
    .sort((a, b) => b.ease - a.ease);
}

if (typeof module !== "undefined") {
  module.exports = { gamesByGameweek, runEase, tickerRows };
}
