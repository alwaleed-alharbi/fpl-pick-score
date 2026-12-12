const FORMATIONS = {
  "3-4-3": [3, 4, 3],
  "3-5-2": [3, 5, 2],
  "4-4-2": [4, 4, 2],
  "4-3-3": [4, 3, 3],
  "4-5-1": [4, 5, 1],
  "5-3-2": [5, 3, 2],
  "5-4-1": [5, 4, 1],
};

const formationSelect = document.getElementById("formation");
const pitchElement = document.getElementById("pitch");
const benchElement = document.getElementById("bench");
const statsElement = document.getElementById("stats");

let data = null;

function spotHtml(position) {
  return `
    <div class="spot">
      <div class="empty"><span class="plus">+</span><span class="pos">${position}</span></div>
    </div>`;
}

function rowHtml(position, count) {
  let spots = "";
  for (let i = 0; i < count; i++) spots += spotHtml(position);
  return `<div class="row">${spots}</div>`;
}

function render() {
  const [defenders, midfielders, forwards] = FORMATIONS[formationSelect.value];
  pitchElement.innerHTML =
    rowHtml("GKP", 1) +
    rowHtml("DEF", defenders) +
    rowHtml("MID", midfielders) +
    rowHtml("FWD", forwards);
  benchElement.innerHTML = spotHtml("GKP") + spotHtml("DEF") + spotHtml("MID") + spotHtml("FWD");
  statsElement.textContent = data
    ? `${data.players.length} players loaded`
    : "Loading players...";
}

function setupFormations() {
  for (const name of Object.keys(FORMATIONS)) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    formationSelect.appendChild(option);
  }
  formationSelect.value = "4-4-2";
  formationSelect.addEventListener("change", render);
}

async function start() {
  setupFormations();
  render();
  const response = await fetch("data/players.json");
  data = await response.json();
  console.log("Loaded", data.players.length, "players and", data.teams.length, "teams");
  render();
}

start();
