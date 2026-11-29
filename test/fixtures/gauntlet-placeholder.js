/** Placeholder gauntlet data for engine tests. Not real content: no pack uses it. */
const STATS = ["combat", "stealth", "medic", "grit"];

const config = {
  stats: STATS,
  startHp: 100,
  squadSize: 5,
  deckSize: 5,
  escalation: 0.05,
  variance: 0.1,
  leaderBoost: 1.2,
  scenarios: [
    { id: "s1", name: "Alley sweep", text: "Placeholder scenario one.", weights: { stealth: 2, combat: 1 }, difficulty: 40, damage: 15, lethality: 0.3 },
    { id: "s2", name: "Broken bridge", text: "Placeholder scenario two.", weights: { grit: 2, medic: 1 }, difficulty: 45, damage: 15, lethality: 0.3 },
    { id: "s3", name: "Supply raid", text: "Placeholder scenario three.", weights: { combat: 2, stealth: 1 }, difficulty: 50, damage: 20, lethality: 0.4 },
    { id: "s4", name: "Night watch", text: "Placeholder scenario four.", weights: { grit: 1, stealth: 1, medic: 1 }, difficulty: 55, damage: 20, lethality: 0.4 },
    { id: "s5", name: "Open field", text: "Placeholder scenario five.", weights: { combat: 1, grit: 1 }, difficulty: 60, damage: 25, lethality: 0.5 },
    { id: "s6", name: "Flooded tunnel", text: "Placeholder scenario six.", weights: { medic: 1, stealth: 1 }, difficulty: 65, damage: 25, lethality: 0.5 },
  ],
  boss: { id: "boss", name: "The horde", text: "Placeholder boss.", weights: { combat: 1, grit: 1, medic: 1, stealth: 1 }, difficulty: 70, damage: 40, lethality: 0.6 },
};

function member(id, level) {
  return { player: { id, name: id, stats: { combat: level, stealth: level, medic: level, grit: level } } };
}

function team(name, level, { size = 5, captain = true } = {}) {
  const squad = Array.from({ length: size }, (_, i) => member(`${name}-${i}`, level));
  return { name, franchise: { color: "#123456" }, squad, captainId: captain ? squad[0].player.id : null };
}

module.exports = { config, team, member, STATS };
