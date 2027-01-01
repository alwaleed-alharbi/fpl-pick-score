// Rules for the player page (issue #93) that do not need the page: reading the file with his last games,
// and working out where everything in the chart goes. Tested in tests/player.test.js.
// The file is web/data/games.json, made every day by src/export/player_games.py.

// A player's rows as objects, oldest first: [{ gw, games, points, xpts, ... }]. Empty when he has none.
function playerGames(file, playerId) {
  const rows = file?.players?.[playerId] || [];
  return rows.map((row) => Object.fromEntries(file.columns.map((name, i) => [name, row[i]])));
}

// Real points against expected points over all his gameweeks, also the ones he missed.
// Leaving those out would make him look better: xPts already counts on him missing some games.
// verdict: "better", "worse" or "same" (less than half a point per gameweek apart)
function formSummary(rows) {
  const known = rows.filter((row) => row.xpts !== null);
  if (!known.length) return null;
  const sum = (name) => known.reduce((total, row) => total + row[name], 0);
  const [points, expected] = [sum("points"), sum("xpts")];
  const perGame = (points - expected) / known.length;
  const verdict = perGame >= 0.5 ? "better" : perGame <= -0.5 ? "worse" : "same";
  return { gameweeks: known.length, played: known.filter((row) => row.minutes > 0).length, points, expected, perGame, verdict };
}

// ---------- the chart ----------
const CHART_STEPS = [2, 5, 10, 20]; // the grid lines are this many points apart
const CHART_SPACE = { top: 22, right: 8, bottom: 40, left: 28 }; // room for the numbers and names around it
const MAX_BAR = 24;

// Where everything goes, in pixels, for a chart of this size. One scale for both: points and xPts.
// Returns { ticks: [{ value, y }], zero, bars: [{ x, y, width, height, middle, left, slot, row }], line: [[x, y]], best }
// best: the index of the bar with the most points, the only one that gets its number
function formChart(rows, width, height) {
  const { top, right, bottom, left } = CHART_SPACE;
  const values = rows.flatMap((row) => [row.points, row.xpts ?? 0]);
  const highest = Math.max(4, ...values);
  const lowest = Math.min(0, ...values); // a red card can give less than 0 points
  const step = CHART_STEPS.find((s) => (highest - lowest) / s <= 5) || CHART_STEPS.at(-1);
  const max = Math.ceil(highest / step) * step;
  const min = Math.floor(lowest / step) * step;
  const y = (value) => top + ((max - value) / (max - min)) * (height - top - bottom);
  const slot = (width - left - right) / rows.length;
  const barWidth = Math.min(MAX_BAR, slot * 0.6);

  const ticks = [];
  for (let value = min; value <= max; value += step) ticks.push({ value, y: y(value) });
  const bars = rows.map((row, i) => {
    const middle = left + slot * (i + 0.5);
    return {
      row, middle, slot, left: left + slot * i, x: middle - barWidth / 2, width: barWidth,
      y: Math.min(y(row.points), y(0)), height: Math.abs(y(row.points) - y(0)),
    };
  });
  const line = bars.filter((bar) => bar.row.xpts !== null).map((bar) => [bar.middle, y(bar.row.xpts)]);
  const most = Math.max(...rows.map((row) => row.points));
  return { ticks, zero: y(0), bars, line, best: most > 0 ? rows.findIndex((row) => row.points === most) : -1 };
}

// The shape of a bar: round at the end, straight at the zero line
function barPath({ x, y, width, height }, isNegative = false) {
  const r = Math.min(4, height, width / 2);
  const [start, end] = isNegative ? [y, y + height] : [y + height, y];
  const turn = isNegative ? -r : r;
  const sweep = isNegative ? 0 : 1;
  return `M${x} ${start}V${end + turn}A${r} ${r} 0 0 ${sweep} ${x + r} ${end}H${x + width - r}A${r} ${r} 0 0 ${sweep} ${x + width} ${end + turn}V${start}Z`;
}

// A small line for one value over time, for example his price. name: "price" or "owned".
// Price and ownership get a chart each: two different scales in one chart would mislead.
// minSpan: a change smaller than this does not fill the chart, so £0.1m does not look like a big jump.
// Returns { points: [[x, y]], first, last, change }, or null with fewer than 2 values
function trendLine(rows, name, width, height, minSpan) {
  const known = rows.filter((row) => row[name] !== null);
  if (known.length < 2) return null;
  const values = known.map((row) => row[name]);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const span = Math.max(high - low, minSpan);
  const bottom = (low + high - span) / 2;
  const space = 8; // so that the dot at the end is not cut off
  const points = values.map((value, i) => [
    space + (i / (values.length - 1)) * (width - 2 * space),
    height - space - ((value - bottom) / span) * (height - 2 * space),
  ]);
  const [first, last] = [values[0], values.at(-1)];
  return { points, first, last, change: Math.round((last - first) * 10) / 10 };
}

if (typeof module !== "undefined") {
  module.exports = { playerGames, formSummary, formChart, barPath, trendLine };
}
