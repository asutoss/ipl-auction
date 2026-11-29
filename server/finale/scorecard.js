/**
 * Scorecard finale: every team's cast makes one film, and the room watches the
 * film's numbers come in: opening Friday, the critics, the weekend, the final
 * gross. A seeded genre card (one per game) decides which stats count most,
 * and each film may draw a release-week event (rain on Friday, a viral meme).
 * Ranked by final gross. Used by Movie Cast (and later Cooking, Music).
 *
 * Pure and deterministic: same teams, seed and config give the same result,
 * independent of the order the teams are passed in.
 *
 * Config (from the pack manifest's finale.config):
 *   stats          stat names every item carries in item.stats
 *   leaderBoost    multiplier on the team leader's stats (default 1)
 *   squadSize      divisor for team averages (mode overrides)
 *   variance       +-fraction of luck on each number (default 0.08)
 *   opening        { base, star, boxoffice }: Friday gross scale and the stats behind it
 *   critics        { acting }: share of the critics' score that is acting (rest is genre fit)
 *   (mode.finaleScale optionally scales every gross for that mode)
 *   legs           { base, span }: how many weekends' worth the final gross is
 *   curve, anchor  >1 stretches the gap between strong and weak casts around the anchors
 *   marketing      { perCrore, cap }: unspent budget lifts the opening
 *   eventChance    chance a film draws a release-week event (default 0.7)
 *   verdicts[]     { min, label } by final gross, highest first
 *   genres[]       { id, name, text, weights:{stat:n} }
 *   events[]       { id, name, text, beat: opening|critics|legs, mult | add, tone }
 */
const { mulberry32, hashSeed } = require("../random");

const BEATS = ["opening", "critics", "weekend", "verdict"];
const DEFAULTS = {
  leaderBoost: 1,
  variance: 0.08,
  eventChance: 0.7,
  opening: { base: 55, star: 0.55, boxoffice: 0.45 },
  critics: { acting: 0.55 },
  legs: { base: 1.8, span: 3 },
  curve: 1,
  anchor: { hype: 0.62, quality: 0.65 },
};

function validateConfig(config) {
  const errs = [];
  if (!config || typeof config !== "object") return ["config is required"];
  if (!Array.isArray(config.stats) || !config.stats.length) errs.push("stats are required");
  const stats = new Set(config.stats || []);
  for (const need of ["star", "acting", "boxoffice"]) if (!stats.has(need)) errs.push(`stat ${need} is required`);
  if (!Array.isArray(config.genres) || !config.genres.length) errs.push("genres are required");
  const ids = new Set();
  (config.genres || []).forEach((g, i) => {
    const label = `genre ${i + 1}`;
    if (!g.id || ids.has(g.id)) errs.push(`${label}: unique id is required`);
    ids.add(g.id);
    if (!g.name || !g.text) errs.push(`${label}: name and text are required`);
    const keys = Object.keys(g.weights || {});
    if (!keys.length) errs.push(`${label}: weights are required`);
    for (const k of keys) {
      if (!stats.has(k)) errs.push(`${label}: unknown stat ${k}`);
      if (!(Number(g.weights[k]) > 0)) errs.push(`${label}: weight ${k} must be positive`);
    }
  });
  const eids = new Set();
  (config.events || []).forEach((e, i) => {
    const label = `event ${i + 1}`;
    if (!e.id || eids.has(e.id)) errs.push(`${label}: unique id is required`);
    eids.add(e.id);
    if (!e.name || !e.text) errs.push(`${label}: name and text are required`);
    if (!["opening", "critics", "legs"].includes(e.beat)) errs.push(`${label}: beat must be opening, critics or legs`);
    if (e.mult == null && e.add == null) errs.push(`${label}: mult or add is required`);
  });
  if (!Array.isArray(config.verdicts) || !config.verdicts.length) errs.push("verdicts are required");
  if (!(Number(config.squadSize) >= 1)) errs.push("squadSize is required");
  return errs;
}

function cfg(config) {
  return {
    ...DEFAULTS,
    ...config,
    opening: { ...DEFAULTS.opening, ...(config.opening || {}) },
    critics: { ...DEFAULTS.critics, ...(config.critics || {}) },
    legs: { ...DEFAULTS.legs, ...(config.legs || {}) },
    anchor: { ...DEFAULTS.anchor, ...(config.anchor || {}) },
  };
}

function drawGenre(config, seed) {
  const rand = mulberry32(hashSeed(`${seed}:genre`));
  return config.genres[Math.floor(rand() * config.genres.length)];
}

/** Stat averages for a team, the leader's stats boosted. */
function averages(team, c, count) {
  const sums = Object.fromEntries(c.stats.map((s) => [s, 0]));
  for (const m of team.squad || []) {
    const stats = (m.player && m.player.stats) || {};
    const lead = team.captainId && m.player && m.player.id === team.captainId ? Number(c.leaderBoost) || 1 : 1;
    for (const s of c.stats) sums[s] += (Number(stats[s]) || 0) * lead;
  }
  const n = Math.max(1, count || (team.squad || []).length);
  return Object.fromEntries(c.stats.map((s) => [s, sums[s] / n]));
}

/** Stat totals for a team (what the team sheet shows). */
function profile(team, config) {
  const c = cfg(config);
  const totals = Object.fromEntries(c.stats.map((s) => [s, 0]));
  for (const m of team.squad || []) {
    const stats = (m.player && m.player.stats) || {};
    const lead = team.captainId && m.player && m.player.id === team.captainId ? Number(c.leaderBoost) || 1 : 1;
    for (const s of c.stats) totals[s] += (Number(stats[s]) || 0) * lead;
  }
  return totals;
}

function fitOf(avg, genre) {
  let sum = 0;
  let w = 0;
  for (const [stat, weight] of Object.entries(genre.weights)) {
    sum += weight * (avg[stat] || 0);
    w += weight;
  }
  return w ? sum / w : 0;
}

const round1 = (n) => Math.round(n * 10) / 10;

function verdictFor(gross, verdicts) {
  for (const v of verdicts) if (gross >= v.min) return v.label;
  return verdicts[verdicts.length - 1].label;
}

function resolve(teams, seed, opts = {}) {
  const config = opts.config || (opts.pack && opts.pack.finale && opts.pack.finale.config);
  const errs = validateConfig(config);
  if (errs.length) throw new Error(`Invalid scorecard config: ${errs.join("; ")}`);
  const c = cfg(config);
  const size = opts.mode && Number(opts.mode.squadSize) > 0 ? Number(opts.mode.squadSize) : Number(c.squadSize);
  // A mode may scale the money (a three-actor short film is all stars, so it is trimmed to keep the verdicts honest).
  const modeScale = opts.mode && Number(opts.mode.finaleScale) > 0 ? Number(opts.mode.finaleScale) : 1;
  const genre = drawGenre(config, seed);
  const sorted = [...teams].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const luck = (key) => 1 + (mulberry32(hashSeed(`${seed}:${key}`))() * 2 - 1) * c.variance;

  const films = sorted.map((team) => {
    const avg = averages(team, c, size);
    const fit = fitOf(avg, genre);
    const rand = mulberry32(hashSeed(`${seed}:event:${team.name}`));
    let event = null;
    if (c.events && c.events.length && rand() < c.eventChance) event = c.events[Math.floor(rand() * c.events.length)];
    const ev = (beat) => (event && event.beat === beat ? event : null);
    const mult = (beat) => (ev(beat) && ev(beat).mult != null ? ev(beat).mult : 1);
    const add = (beat) => (ev(beat) && ev(beat).add != null ? ev(beat).add : 0);

    const unspent = Math.max(0, Number(team.purseLakhs) || 0);
    const mk = c.marketing ? Math.min(Number(c.marketing.cap) || 0, unspent * (Number(c.marketing.perCrore) || 0)) : 0;
    const hype = (c.opening.star * avg.star + c.opening.boxoffice * avg.boxoffice) / 100;
    // The curve stretches the gap between a stacked cast and a thin one.
    const hypeC = Math.pow(Math.max(0.05, hype) / c.anchor.hype, c.curve) * c.anchor.hype;
    const opening = round1(c.opening.base * modeScale * hypeC * (1 + mk) * mult("opening") * luck(`open:${team.name}`));

    const criticsRaw = (c.critics.acting * avg.acting + (1 - c.critics.acting) * fit) / 10;
    const rating = Math.round(Math.max(1, Math.min(9.8, criticsRaw * luck(`crit:${team.name}`) + add("critics"))) * 10) / 10;

    const audience = Math.max(0, Math.min(1, (fit / 100) * luck(`aud:${team.name}`)));
    const wom = 0.85 + 0.5 * audience;
    const saturday = round1(opening * wom * 1.15);
    const sunday = round1(saturday * 1.05);
    const weekend = round1(opening + saturday + sunday);

    const quality = 0.6 * audience + 0.4 * (rating / 10);
    const qualityC = Math.pow(Math.max(0.05, quality) / c.anchor.quality, c.curve) * c.anchor.quality;
    const legsFactor = (c.legs.base + c.legs.span * qualityC) * mult("legs");
    const gross = Math.round(weekend * legsFactor);
    return { team, avg, fit, event, mk, opening, rating, audience, saturday, sunday, weekend, gross, verdict: verdictFor(gross, c.verdicts) };
  });

  const tie = new Map(sorted.map((t) => [t.name, mulberry32(hashSeed(`${seed}:tie:${t.name}`))()]));
  const ranked = [...films].sort((a, b) => (b.gross - a.gross) || (b.rating - a.rating) || (tie.get(a.team.name) - tie.get(b.team.name)));
  const rankBy = (key) => {
    const order = [...films].sort((a, b) => (b[key] - a[key]) || (tie.get(a.team.name) - tie.get(b.team.name)));
    return new Map(order.map((f, i) => [f.team.name, i + 1]));
  };
  const rOpen = rankBy("opening");
  const rCrit = rankBy("rating");
  const rWeek = rankBy("weekend");
  const rGross = new Map(ranked.map((f, i) => [f.team.name, i + 1]));
  const top = (key) => Math.max(...films.map((f) => f[key]), 1);
  const eventRow = (f, beat) => (f.event && f.event.beat === beat ? { id: f.event.id, name: f.event.name, text: f.event.text, tone: f.event.tone || (f.event.mult > 1 || f.event.add > 0 ? "good" : "bad") } : null);

  const beats = [
    {
      type: "opening",
      index: 0,
      title: "Opening Friday",
      text: "The first day's collection, from star power and box-office pull.",
      unit: "cr",
      results: films.map((f) => ({
        team: f.team.name,
        value: f.opening,
        display: `${f.opening} cr`,
        pct: Math.round((f.opening / top("opening")) * 100),
        rank: rOpen.get(f.team.name),
        event: eventRow(f, "opening"),
        note: f.mk > 0.005 ? `Marketing +${Math.round(f.mk * 100)}%` : null,
      })),
    },
    {
      type: "critics",
      index: 1,
      title: "The critics",
      text: `Reviews are in. Acting and the ${genre.name.toLowerCase()} fit decide them.`,
      unit: "/10",
      results: films.map((f) => ({
        team: f.team.name,
        value: f.rating,
        display: `${f.rating.toFixed(1)} / 10`,
        pct: Math.round((f.rating / 10) * 100),
        rank: rCrit.get(f.team.name),
        event: eventRow(f, "critics"),
      })),
    },
    {
      type: "weekend",
      index: 2,
      title: "Opening weekend",
      text: "Friday, Saturday, Sunday. Word of mouth moves the numbers.",
      unit: "cr",
      results: films.map((f) => ({
        team: f.team.name,
        value: f.weekend,
        display: `${Math.round(f.weekend)} cr`,
        pct: Math.round((f.weekend / top("weekend")) * 100),
        rank: rWeek.get(f.team.name),
        detail: `Fri ${Math.round(f.opening)} · Sat ${Math.round(f.saturday)} · Sun ${Math.round(f.sunday)}`,
        event: null,
      })),
    },
    {
      type: "verdict",
      index: 3,
      title: "Final gross",
      text: "Weeks later, the lifetime collection and the trade's verdict.",
      unit: "cr",
      results: films.map((f) => ({
        team: f.team.name,
        value: f.gross,
        display: `${f.gross} cr`,
        pct: Math.round((f.gross / top("gross")) * 100),
        rank: rGross.get(f.team.name),
        verdict: f.verdict,
        event: eventRow(f, "legs"),
      })),
    },
  ];

  const positions = ranked.map((f, i) => ({
    position: i + 1,
    name: f.team.name,
    short: f.team.name,
    color: f.team.franchise && f.team.franchise.color,
    color2: (f.team.franchise && f.team.franchise.color2) || null,
    text: f.team.franchise && (f.team.franchise.text || f.team.franchise.color),
    franchiseName: f.team.name,
    gross: f.gross,
    opening: f.opening,
    weekend: f.weekend,
    rating: f.rating,
    verdict: f.verdict,
    event: f.event ? { id: f.event.id, name: f.event.name, tone: f.event.tone || (f.event.mult > 1 || f.event.add > 0 ? "good" : "bad") } : null,
    title: f.verdict,
    points: f.gross,
  }));
  return {
    family: "scorecard",
    seed,
    genre: { id: genre.id, name: genre.name, text: genre.text, weights: genre.weights },
    deck: [{ id: genre.id, name: genre.name, text: genre.text }],
    beats,
    positions,
    champion: positions[0] ? positions[0].name : null,
  };
}

function script(result) {
  return [...result.beats, { type: "standings", positions: result.positions.map((p) => ({ position: p.position, name: p.name, gross: p.gross, verdict: p.verdict })) }];
}

const resolver = { family: "scorecard", validateConfig, profile, resolve, script };

module.exports = { resolver, validateConfig, profile, resolve, script, drawGenre, BEATS };
