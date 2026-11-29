#!/usr/bin/env node
/** Balance harness for the Movie Cast scorecard: random casts, spread of numbers and verdicts. */
const { loadPack } = require("../server/packs");
const { loadPlayers } = require("../server/players");
const { getResolver } = require("../server/finale");
const { mulberry32 } = require("../server/random");
const pack = loadPack("movie");
const { players } = loadPlayers("movie");
const res = getResolver(pack.finale.resolver);
const modeId = process.argv[2] || "feature";
const teamsN = Number(process.argv[3] || 4);
const games = Number(process.argv[4] || 400);
const mode = pack.modes[modeId];
const rand = mulberry32(12345);
const byRole = {};
for (const p of players) (byRole[p.role] = byRole[p.role] || []).push(p);
const verdicts = {}, gross = [], open = [], rate = [], spreadTop = [];
let genres = {};
for (let g = 0; g < games; g++) {
  const taken = new Set();
  const teams = [];
  for (let t = 0; t < teamsN; t++) {
    const squad = [];
    for (const [role, n] of Object.entries(mode.quota)) {
      for (let k = 0; k < n; k++) {
        const pool = byRole[role].filter((p) => !taken.has(p.id));
        const p = pool[Math.floor(rand() * pool.length)];
        taken.add(p.id); squad.push({ player: p });
      }
    }
    teams.push({ name: "T" + t, franchise: { color: "#fff" }, squad, captainId: squad[0].player.id, purseLakhs: Math.floor(rand() * 20) });
  }
  const r = res.resolve(teams, 1000 + g, { mode, pack });
  genres[r.genre.id] = (genres[r.genre.id] || 0) + 1;
  for (const p of r.positions) { verdicts[p.verdict] = (verdicts[p.verdict] || 0) + 1; gross.push(p.gross); open.push(p.opening); rate.push(p.rating); }
  spreadTop.push(r.positions[0].gross / r.positions[r.positions.length - 1].gross);
}
const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(f * (s.length - 1))]; };
console.log(modeId, teamsN, "teams", games, "games");
console.log("gross p10/50/90", q(gross, .1), q(gross, .5), q(gross, .9), "opening", q(open, .1), q(open, .5), q(open, .9), "rating", q(rate, .1), q(rate, .5), q(rate, .9));
console.log("verdicts", Object.fromEntries(Object.entries(verdicts).map(([k, v]) => [k, Math.round(v / gross.length * 100) + "%"])));
console.log("best/worst gross ratio median", q(spreadTop, .5).toFixed(2));
