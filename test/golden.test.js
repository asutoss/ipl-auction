/**
 * Golden snapshots for the IPL game. They pin the behaviour that the theme-pack
 * refactor must not change: mode rules, seeded lot lists, seeded tournament
 * results, the content catalogues, and a seeded auction's delta stream.
 *
 * Regenerate deliberately with:  UPDATE_GOLDEN=1 node --test test/golden.test.js
 * (only when a gameplay change is intended; the diff is the review).
 */
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { loadPlayers } = require("../server/players");
const { GameRoom } = require("../server/game");
const rules = require("../server/rules");
const { buildAuctionList } = require("../server/auction-pool");
const { simulateTournament } = require("../server/simulate");
const { CHARACTERS } = require("../public/characters");
const { BOOSTERS } = require("../server/boosters");
const { POWERS } = require("../server/powers");

const GOLDEN = path.join(__dirname, "golden", "ipl.json");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const { players, meta } = loadPlayers();

const sha = (x) => crypto.createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex").slice(0, 16);
const MODES = ["classical", "rapid", "bullet"];

/** Strip wall-clock and secret fields so a delta stream is comparable across runs. */
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (/(At|Until|Ms)$/.test(k) || k === "rejoinKey" || k === "key" || k === "createdAt" || k === "disconnectedAt") continue;
      // `pack` was added after the snapshot (additive theme info); skipping it keeps the IPL snapshot byte-for-byte.
      if (k === "pack") continue;
      out[k] = stable(value[k]);
    }
    return out;
  }
  return value;
}

function computeModes() {
  const out = {};
  for (const id of MODES) {
    out[id] = { mode: rules.getMode(id), public: rules.publicMode(id) };
  }
  out.roles = rules.ROLES;
  return out;
}

function computeContent() {
  return {
    players: { count: players.length, hash: sha(players), metaHash: sha(meta) },
    characters: { count: CHARACTERS.length, hash: sha(CHARACTERS), ids: CHARACTERS.map((c) => c.id) },
    boosters: { count: BOOSTERS.length, hash: sha(BOOSTERS), ids: BOOSTERS.map((b) => b.id) },
    powers: Object.keys(POWERS).sort().map((id) => ({ id, name: POWERS[id].name, description: POWERS[id].description })),
  };
}

function computeLists() {
  const out = {};
  for (const mode of MODES) {
    for (const n of [2, 4, 10]) {
      const list = buildAuctionList(players, mode, n, 42);
      out[`${mode}-${n}`] = { length: list.length, hash: sha(list.map((p) => p.id)), head: list.slice(0, 5).map((p) => p.id) };
    }
  }
  return out;
}

function franchisesFor(mode, n) {
  const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"].slice(0, n);
  const m = rules.getMode(mode);
  const list = buildAuctionList(players, mode, n, 99);
  const used = new Set();
  return names.map((name, i) => {
    const team = { name, key: `k${i}`, purseLakhs: 10, squad: [], boosters: [], mode, franchise: { color: "#fff" }, formPct: 100 };
    for (const p of list) {
      if (used.has(p.id)) continue;
      if (team.squad.length >= m.squadSize) break;
      if (!rules.canAddToSquad(team.squad, p, mode).ok) continue;
      used.add(p.id);
      rules.addToSquad(team, p, 3, mode);
    }
    team.captainId = team.squad[0] && team.squad[0].player.id;
    return team;
  });
}

function computeSims() {
  const out = {};
  for (const [mode, n, seed] of [["classical", 4, 11], ["rapid", 4, 12], ["bullet", 3, 13], ["rapid", 6, 14]]) {
    const result = simulateTournament(franchisesFor(mode, n), seed, { mode });
    out[`${mode}-${n}-${seed}`] = {
      hash: sha(result),
      champion: (result.playoffs && result.playoffs.championName) || null,
      positions: result.positions.map((p) => `${p.position}:${p.name}`),
      table: (result.table || []).map((r) => `${r.name}:${r.won}-${r.lost}:${r.points}`),
    };
  }
  return out;
}

/** A whole auction (to the end of the lots) driven deterministically; the delta stream is hashed. */
function runAuction(mode, names, seed) {
  const room = new GameRoom({
    code: "GOLD",
    purseLakhs: rules.getMode(mode).purse,
    mode,
    seed,
    timers: { lotStartMs: 60_000, bidMs: 60_000, captainMs: 60_000, soldRevealMs: 0, lastTeamFillMs: 0, playerIntroMs: 0, resultsRevealStepMs: 0, powerRevealMs: 0, formBoostRevealMs: 0, finalMatchMs: 0, autofillRevealMs: 0 },
    allPlayers: players,
    meta,
    characterOrder: CHARACTERS.map((c) => c.id),
  });
  names.forEach((n, i) => room.addPlayer(n, `sock-${i}`));
  const ids = CHARACTERS.slice(0, names.length).map((c) => c.id);
  names.forEach((n, i) => room.assignCharacter(room.findByName(n), ids[i]));
  // Start bids roll Math.random in the engine; seed them so the stream is reproducible.
  const bidRng = require("../server/random").mulberry32(seed * 7 + 1);
  room.startBidFn = () => 1 + Math.floor(bidRng() * 5);
  const deltas = [];
  room.on("delta", (e) => deltas.push(stable(e)));
  const res = room.startAuction(names[0]);
  assert.equal(res.ok, true, res.error);
  let guard = 0;
  while (room.phase === "auction" && guard++ < 400) {
    if (room.revealUntil && !room.auction) { room.finishReveal(); continue; }
    if (room.playerIntro) { room.finishPlayerIntro(); continue; }
    if (!room.auction) break;
    const turn = names[guard % names.length];
    const a = room.auction;
    const amount = (a.currentBidLakhs != null ? a.currentBidLakhs : a.startBidLakhs) + 1;
    if (guard % 3 !== 0) room.bid(turn, amount);
    room.sellCurrent();
  }
  const state = stable(room.getState(names[0]));
  room.clearTimer();
  return {
    phase: room.phase,
    deltas: deltas.length,
    deltaHash: sha(deltas),
    types: [...new Set(deltas.map((d) => d.type))].sort(),
    squads: room.franchises.map((f) => `${f.name}:${f.purseLakhs}:${f.squad.map((s) => s.player.id).join(",")}`),
    stateHash: sha(state),
  };
}

function computeGames() {
  return {
    classical: runAuction("classical", ["A", "B", "C"], 21),
    rapid: runAuction("rapid", ["A", "B", "C", "D"], 22),
    bullet: runAuction("bullet", ["A", "B"], 23),
  };
}

const COMPUTE = { modes: computeModes, content: computeContent, lists: computeLists, sims: computeSims, games: computeGames };

describe("golden snapshots (IPL behaviour must not change)", () => {
  const stored = !UPDATE && fs.existsSync(GOLDEN) ? JSON.parse(fs.readFileSync(GOLDEN, "utf8")) : null;
  const fresh = {};

  for (const [name, fn] of Object.entries(COMPUTE)) {
    test(`${name} match the golden snapshot`, () => {
      const a = fn();
      const b = fn();
      assert.deepEqual(a, b, `${name} must be deterministic before it can be pinned`);
      fresh[name] = JSON.parse(JSON.stringify(a));
      if (UPDATE) return;
      assert.ok(stored, "test/golden/ipl.json is missing; run with UPDATE_GOLDEN=1");
      assert.deepEqual(fresh[name], stored[name], `${name} drifted from test/golden/ipl.json`);
    });
  }

  test("write snapshot when updating", () => {
    if (!UPDATE) return;
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, JSON.stringify(fresh, null, 2) + "\n");
  });
});
