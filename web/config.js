// Where the Team ID helper lives.
// Locally ("") the page uses python src/server/serve.py on the same address.
// Online, the Cloudflare Worker answers the Team ID requests.
const onLocalComputer = ["localhost", "127.0.0.1"].includes(location.hostname) || /^192\.168\./.test(location.hostname);
window.TEAM_API_BASE = onLocalComputer ? "" : "https://fpl-team-helper.alwaleedibrahim47.workers.dev";
