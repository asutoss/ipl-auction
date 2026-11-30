/**
 * Gauntlet finale: every team faces the same seeded deck of scenarios (stat
 * checks). Teams lose HP and squad members when they fail a check, and the
 * last squads standing win. Used by Zombie Apocalypse (and later Heist, Dungeon).
 *
 * Pure and deterministic: same teams, seed and config give the same result,
 * independent of the order the teams are passed in.
 *
 * Config (from the pack manifest's finale.config):
 *   stats          stat names every item carries in item.stats
 *   startHp        HP each team starts with (default 100)
 *   deckSize       scenarios drawn from `scenarios`, easiest first (default all)
 *   escalation     difficulty rise per step through the deck (default 0.04)
 *   variance       +-fraction of luck on each roll (default 0.12)
 *   leaderBoost    multiplier on the team leader's stats (default 1)
 *   rationHp       { perRation, cap }: unspent purse becomes extra starting HP
 *   squadSize      divisor for team strength, so losing people hurts
 *   scenarios[]    { id, name, text, weights:{stat:n}, difficulty, damage, lethality }
 *   boss           optional last scenario, same shape, always played
 *
 * Team input: { name, franchise:{color,...}, squad:[{player:{id,name,stats}}], captainId }
 */
const { mulberry32, hashSeed } = require("../random");

const DEFAULTS = { startHp: 100, escalation: 0.04, variance: 0.12, leaderBoost: 1 };

function validateConfig(config, opts = {}) {
  const errs = [];
  if (!config || typeof config !== "object") return ["config is required"];
  if (!Array.isArray(config.stats) || !config.stats.length) errs.push("stats are required");
  const stats = new Set(config.stats || []);
  if (!Array.isArray(config.scenarios) || !config.scenarios.length) errs.push("scenarios are required");
  const ids = new Set();
  const checkScenario = (sc, label) => {
    if (!sc || typeof sc !== "object") return errs.push(`${label} is not an object`);
    if (!sc.id) errs.push(`${label}: id is required`);
    if (ids.has(sc.id)) errs.push(`${label}: duplicate id ${sc.id}`);
    ids.add(sc.id);
    if (!sc.name || !sc.text) errs.push(`${label}: name and text are required`);
    const w = sc.weights || {};
    const keys = Object.keys(w);
    if (!keys.length) errs.push(`${label}: weights are required`);
    for (const k of keys) {
      if (!stats.has(k)) errs.push(`${label}: unknown stat ${k}`);
      if (!(Number(w[k]) > 0)) errs.push(`${label}: weight ${k} must be positive`);
    }
    if (!(Number(sc.difficulty) > 0)) errs.push(`${label}: difficulty must be positive`);
    if (!(Number(sc.damage) >= 0)) errs.push(`${label}: damage must be 0 or more`);
    const l = sc.lethality == null ? 0 : Number(sc.lethality);
    if (!(l >= 0 && l <= 1)) errs.push(`${label}: lethality must be 0 to 1`);
  };
  (config.scenarios || []).forEach((sc, i) => checkScenario(sc, `scenario ${i + 1}`));
  if (config.boss) checkScenario(config.boss, "boss");
  const draw = config.deckSize == null ? (config.scenarios || []).length : Number(config.deckSize);
  if (!Number.isInteger(draw) || draw < 1 || draw > (config.scenarios || []).length) errs.push("deckSize must be between 1 and the number of scenarios");
  if (!(Number(config.squadSize) >= 1)) errs.push("squadSize is required");
  if (opts.items) {
    const bad = opts.items.filter((it) => !it.stats || config.stats.some((s) => !Number.isFinite(Number(it.stats[s]))));
    if (bad.length) errs.push(`${bad.length} item(s) are missing stats (first: ${bad[0].id})`);
  }
  return errs;
}

function cfg(config) {
  return { ...DEFAULTS, ...config, deckSize: config.deckSize == null ? config.scenarios.length : config.deckSize };
}

/** The shared deck: a seeded pick of scenarios, easiest first, boss last. */
function drawDeck(config, seed) {
  const c = cfg(config);
  const rand = mulberry32(hashSeed(`${seed}:deck`));
  const pool = c.scenarios.map((sc, i) => ({ sc, i }));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, c.deckSize).sort((a, b) => a.sc.difficulty - b.sc.difficulty || a.i - b.i).map((x) => x.sc);
  if (c.boss) picked.push(c.boss);
  return picked;
}

function memberStats(member, team, c) {
  const stats = (member.player && member.player.stats) || {};
  const lead = team.captainId && member.player && member.player.id === team.captainId ? Number(c.leaderBoost) || 1 : 1;
  return { id: member.player.id, name: member.player.name, stats, lead, fate: member.player.fate || "" };
}

/** Stat totals for a team (before the squad-size divisor). Handy for UIs and tests. */
function profile(team, config) {
  const c = cfg(config);
  const totals = Object.fromEntries(c.stats.map((s) => [s, 0]));
  for (const m of team.squad || []) {
    const ms = memberStats(m, team, c);
    for (const s of c.stats) totals[s] += (Number(ms.stats[s]) || 0) * ms.lead;
  }
  return totals;
}

function contribution(ms, sc) {
  let sum = 0;
  let wsum = 0;
  for (const [stat, w] of Object.entries(sc.weights)) {
    sum += w * (Number(ms.stats[stat]) || 0) * ms.lead;
    wsum += w;
  }
  return wsum ? sum / wsum : 0;
}

function resolve(teams, seed, opts = {}) {
  const config = opts.config || (opts.pack && opts.pack.finale && opts.pack.finale.config);
  const errs = validateConfig(config);
  if (errs.length) throw new Error(`Invalid gauntlet config: ${errs.join("; ")}`);
  const c = cfg(config);
  if (opts.mode && Number(opts.mode.squadSize) > 0) c.squadSize = Number(opts.mode.squadSize);
  const deck = drawDeck(config, seed);
  const sorted = [...teams].sort((a, b) => String(a.name).localeCompare(String(b.name)));

  // Unspent purse becomes extra starting HP, so saving rations pays (config.rationHp).
  const rationHp = (team) => {
    const r = c.rationHp;
    if (!r) return 0;
    return Math.min(Number(r.cap) || 0, Math.floor((Math.max(0, Number(team.purseLakhs) || 0)) * (Number(r.perRation) || 0)));
  };

  const state = sorted.map((team) => ({
    team,
    bonusHp: rationHp(team),
    hp: Number(c.startHp) + rationHp(team),
    alive: (team.squad || []).map((m) => memberStats(m, team, c)),
    cleared: 0,
    out: false,
    outAt: null,
    lost: [],
    history: [],
  }));

  const beats = [];
  deck.forEach((sc, idx) => {
    const need = sc.difficulty * (1 + c.escalation * idx);
    const wsum = Object.values(sc.weights).reduce((s, w) => s + w, 0);
    const results = [];
    for (const st of state) {
      if (st.out) continue;
      const rand = mulberry32(hashSeed(`${seed}:${idx}:${st.team.name}`));
      let score = 0;
      for (const ms of st.alive) score += contribution(ms, sc);
      score = score / (Number(c.squadSize) || 1);
      const roll = score * (1 + (rand() * 2 - 1) * c.variance);
      const pass = roll >= need;
      const deficit = pass ? 0 : (need - roll) / need;
      let lostMember = null;
      let damage = 0;
      if (pass) {
        st.cleared += 1;
      } else {
        damage = Math.round(sc.damage * (1 + deficit * 2));
        st.hp = Math.max(0, st.hp - damage);
        const lethal = Math.min(1, (sc.lethality || 0) * (0.5 + deficit));
        if (st.alive.length && rand() < lethal) {
          // Weak links go first: the odds of being lost fall as a member's relevant stats rise.
          const weights = st.alive.map((ms) => 1 / (1 + contribution(ms, sc)));
          const total = weights.reduce((s, w) => s + w, 0);
          let pick = rand() * total;
          let k = 0;
          while (k < weights.length - 1 && pick >= weights[k]) pick -= weights[k++];
          lostMember = st.alive.splice(k, 1)[0];
          st.lost.push({ id: lostMember.id, name: lostMember.name, at: idx, ...(lostMember.fate ? { fate: lostMember.fate } : {}) });
        }
        if (st.hp <= 0 || st.alive.length === 0) {
          st.out = true;
          st.outAt = idx;
        }
      }
      const row = {
        team: st.team.name,
        score: Math.round(roll * 10) / 10,
        need: Math.round(need * 10) / 10,
        pass,
        damage,
        hp: st.hp,
        lost: lostMember ? { id: lostMember.id, name: lostMember.name, ...(lostMember.fate ? { fate: lostMember.fate } : {}) } : null,
        alive: st.alive.length,
        out: st.out,
      };
      st.history.push(row);
      results.push(row);
    }
    beats.push({
      type: sc === c.boss ? "boss" : "scenario",
      index: idx,
      scenario: { id: sc.id, name: sc.name, text: sc.text, difficulty: Math.round(need * 10) / 10 },
      results,
    });
  });

  const strength = (st) => Object.values(profile({ ...st.team, squad: st.alive.map((m) => ({ player: { id: m.id, stats: m.stats } })) }, config)).reduce((s, n) => s + n, 0);
  const tie = new Map(sorted.map((t) => [t.name, mulberry32(hashSeed(`${seed}:tie:${t.name}`))()]));
  const ranked = [...state].sort((a, b) =>
    (a.out - b.out) ||
    (b.cleared - a.cleared) ||
    (b.hp - a.hp) ||
    (b.alive.length - a.alive.length) ||
    (strength(b) - strength(a)) ||
    (tie.get(a.team.name) - tie.get(b.team.name))
  );
  const positions = ranked.map((st, i) => ({
    position: i + 1,
    name: st.team.name,
    short: st.team.name,
    color: st.team.franchise && st.team.franchise.color,
    color2: (st.team.franchise && st.team.franchise.color2) || null,
    text: st.team.franchise && (st.team.franchise.text || st.team.franchise.color),
    franchiseName: st.team.name,
    survived: !st.out,
    hp: st.hp,
    startHp: Number(c.startHp) + st.bonusHp,
    bonusHp: st.bonusHp,
    cleared: st.cleared,
    alive: st.alive.length,
    lost: st.lost,
    fellAt: st.outAt,
    title: !st.out ? "Survived" : `Fell at ${deck[st.outAt].name}`,
    points: st.cleared,
  }));
  return {
    family: "gauntlet",
    seed,
    deck: deck.map((sc) => ({ id: sc.id, name: sc.name, text: sc.text })),
    beats,
    positions,
    champion: positions[0] ? positions[0].name : null,
    survivors: positions.filter((p) => p.survived).map((p) => p.name),
  };
}

/** Ordered beats for a UI to play back: each scenario, then the standings. */
function script(result) {
  return [
    ...result.beats,
    { type: "standings", positions: result.positions.map((p) => ({ position: p.position, name: p.name, survived: p.survived, hp: p.hp, title: p.title })) },
  ];
}

const resolver = { family: "gauntlet", validateConfig, profile, resolve, script };

module.exports = { resolver, validateConfig, profile, resolve, script, drawDeck };
