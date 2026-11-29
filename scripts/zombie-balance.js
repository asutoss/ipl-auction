#!/usr/bin/env node
/**
 * Balance harness for the Zombie gauntlet: plays many seeded finales with
 * random squads and prints how far teams get. Not part of the test suite.
 *   node scripts/zombie-balance.js [teams=4] [games=400] [mode=safehouse]
 */
const { getPack } = require("../server/packs");
const { loadPlayers } = require("../server/players");
const { resolve } = require("../server/finale/gauntlet");
const { mulberry32 } = require("../server/random");

const teamsN = Number(process.argv[2] || 4);
const games = Number(process.argv[3] || 400);
const modeId = process.argv[4] || "safehouse";
const pack = getPack("zombie");
// Try values without editing the manifest: DIFF=+4 DMG=1.5 LETH=1.2 node scripts/zombie-balance.js
const dd = Number(process.env.DIFF || 0), dk = Number(process.env.DMG || 1), lk = Number(process.env.LETH || 1);
const tweak = (sc) => ({ ...sc, difficulty: sc.difficulty + dd, damage: Math.round(sc.damage * dk), lethality: Math.min(1, sc.lethality * lk) });
const config = { ...pack.finale.config, scenarios: pack.finale.config.scenarios.map(tweak), boss: tweak(pack.finale.config.boss) };
const mode = pack.modes[modeId];
const { players } = loadPlayers("zombie");
const byRole = {};
for (const p of players) (byRole[p.role] = byRole[p.role] || []).push(p);

function squadFor(rand, skill) {
  // skill 0..1 biases picks toward better survivors (a stand-in for auction wins)
  const squad = [];
  const used = new Set();
  const take = (role) => {
    const pool = byRole[role].filter((p) => !used.has(p.id)).sort((a, b) => b.stats.combat + b.stats.stealth + b.stats.medic + b.stats.tech + b.stats.grit - (a.stats.combat + a.stats.stealth + a.stats.medic + a.stats.tech + a.stats.grit));
    const idx = Math.min(pool.length - 1, Math.floor(Math.pow(rand(), 0.6 + skill * 2.2) * pool.length));
    const p = pool[idx];
    used.add(p.id);
    squad.push({ player: p });
  };
  for (const [role, n] of Object.entries(mode.quota)) for (let i = 0; i < n; i++) take(role);
  return squad;
}

const nights = [];
let wins7 = 0, allDead = 0, rows = 0;
const clearedHist = Array(10).fill(0);
for (let g = 0; g < games; g++) {
  const rand = mulberry32(g * 7919 + 13);
  const teams = Array.from({ length: teamsN }, (_, i) => {
    const squad = squadFor(rand, rand());
    return { name: `T${i}`, franchise: { color: "#fff" }, squad, captainId: squad[0].player.id, purseLakhs: Math.floor(rand() * mode.purse * 0.25) };
  });
  const r = resolve(teams, g + 1, { config, mode });
  const survivors = r.positions.filter((p) => p.survived).length;
  if (survivors === 0) allDead++;
  for (const p of r.positions) { clearedHist[p.cleared]++; rows++; if (p.survived) wins7++; }
  nights.push(r.beats.filter((b) => b.results.length).length);
}
console.log(`${modeId}, ${teamsN} teams, ${games} games`);
console.log("team finished with N nights cleared:", clearedHist.map((n, i) => `${i}:${(100 * n / rows).toFixed(0)}%`).slice(0, 8).join("  "));
console.log(`survived all seven: ${(100 * wins7 / rows).toFixed(0)}% of teams; games where nobody survived: ${(100 * allDead / games).toFixed(0)}%; avg nights played ${(nights.reduce((a, b) => a + b, 0) / games).toFixed(1)}`);
