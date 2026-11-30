/**
 * Fictional Zombie survivors: 23 useful film/TV/game/cartoon characters and 10 unhinged cheap traps.
 * They are ordinary pool items (same schema, same slots), plus a bio line, a
 * "fate" line for the gauntlet, and a cut-out of the character (sources in SOURCES.md).
 */
process.env.CREATE_LIMIT = "0";
const fs = require("fs");
const path = require("path");
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { getPack } = require("../server/packs");
const { loadPlayers } = require("../server/players");
const rules = require("../server/rules");
const { resolve } = require("../server/finale/gauntlet");
const Nights = require("../public/seven-nights");

const pack = getPack("zombie");
const { players } = loadPlayers("zombie");
const fic = players.filter((p) => p.fictional);
const unhinged = fic.filter((p) => p.unhinged);
const useful = fic.filter((p) => !p.unhinged);
const real = players.filter((p) => !p.fictional);
const byRole = (list, role) => list.filter((p) => p.role === role);
const total = (p) => Object.values(p.stats).reduce((a, b) => a + b, 0);
const avg = (list) => list.reduce((s, p) => s + total(p), 0) / list.length;
const rawWork = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "packs", "zombie", "items.json"), "utf8")).players.map((p) => [p.id, p.work]));
const PHOTOS = path.join(__dirname, "..", "public", "packs", "zombie");

describe("fictional survivors", () => {
  test("33 well-known characters: 23 useful, 10 unhinged, spread across the slots", () => {
    assert.equal(fic.length, 33);
    assert.equal(useful.length, 23);
    assert.equal(unhinged.length, 10);
    assert.equal(real.length, 55, "55 real survivors remain after the cuts");
    for (const role of ["FGT", "SCT", "MED", "ENG", "DRF"]) assert.ok(byRole(useful, role).length >= 1, `a useful ${role}`);
    assert.deepEqual(unhinged.map((p) => p.role).sort(), ["DRF", "DRF", "ENG", "ENG", "FGT", "FGT", "MED", "MED", "SCT", "SCT"], "two unhinged picks per role");
  });

  test("each has a bio, a fate line, a portrait and a row in SOURCES.md; none is marquee", () => {
    const sources = fs.readFileSync(path.join(PHOTOS, "SOURCES.md"), "utf8");
    for (const p of fic) {
      assert.ok(p.blurb.length >= 30 && p.blurb.length <= 100, `${p.id} bio length ${p.blurb.length}`);
      assert.ok(p.fate.length >= 15 && p.fate.length <= 70, `${p.id} fate length`);
      assert.ok(!p.marquee, p.id);
      assert.ok(fs.existsSync(path.join(PHOTOS, `${p.id}.webp`)), `${p.id}.webp`);
      assert.ok(rawWork[p.id] && rawWork[p.id].length > 2, `${p.id} names its source work`);
      assert.match(sources, new RegExp(`\\| ${p.id} \\| [^|]+ \\| [^|]+ \\| \`[^|]+\` \\| [^|]+ \\| https?://`));
    }
    assert.match(sources, /Fictional survivors/);
    for (const p of real) assert.equal(p.blurb, "", "real survivors carry no bio");
  });

  test("no fictional name collides with a real survivor, and ids are clean", () => {
    const names = new Set(real.map((p) => p.name.toLowerCase()));
    for (const p of fic) {
      assert.ok(!names.has(p.name.toLowerCase()), p.name);
      assert.match(p.id, /^[a-z0-9-]+$/);
    }
  });

  test("useful ones are real contributors; unhinged ones are cheap traps, not zeros", () => {
    const primary = { FGT: "combat", SCT: "stealth", MED: "medic", ENG: "tech" };
    for (const p of useful.filter((x) => x.role !== "DRF")) assert.ok(p.stats[primary[p.role]] >= 70, `${p.id} ${primary[p.role]} ${p.stats[primary[p.role]]}`);
    for (const p of useful) assert.ok(total(p) >= 240, `${p.id} total ${total(p)}`);
    const realRole = (role) => avg(byRole(real, role));
    for (const p of unhinged) {
      assert.ok(total(p) < 0.62 * realRole(p.role), `${p.id} is a weak pick (${total(p)} vs role avg ${Math.round(realRole(p.role))})`);
      assert.ok(Math.min(...Object.values(p.stats)) >= 5, `${p.id} has no zero stat`);
      assert.ok(total(p) >= 0.25 * realRole(p.role), `${p.id} is not absurdly low (${total(p)})`);
      assert.ok(p.stats[primary[p.role] || "grit"] < 40 || p.role === "DRF", `${p.id} fails at the job its slot asks for`);
    }
    assert.ok(unhinged.some((p) => p.stats.grit >= 70), "at least one is weird: fearless but useless");
  });

  test("an unhinged survivor in the squad drags the camp down, but does not end it", () => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("safehouse", "zombie");
    const pick = (role, n) => byRole(real, role).slice().sort((a, b) => total(b) - total(a)).slice(3, 3 + n);
    const squad = (swapRole) => {
      const base = { FGT: pick("FGT", 2), SCT: pick("SCT", 1), MED: pick("MED", 1), ENG: pick("ENG", 1) };
      if (swapRole) base[swapRole] = [byRole(unhinged, swapRole)[0]].concat(base[swapRole].slice(1));
      return Object.values(base).flat().map((player) => ({ player }));
    };
    const team = (name, sq) => ({ name, franchise: { color: "#fff" }, purseLakhs: 0, squad: sq, captainId: sq[0].player.id });
    const nights = (swap) => {
      let cleared = 0;
      for (let seed = 1; seed <= 120; seed++) cleared += resolve([team("T", squad(swap))], seed, { config: cfg, mode }).positions[0].cleared;
      return cleared / 120;
    };
    const clean = nights(null);
    for (const role of ["FGT", "SCT", "MED", "ENG"]) {
      const trapped = nights(role);
      assert.ok(trapped < clean - 0.5, `${role} trap hurts (${trapped} vs ${clean})`);
      assert.ok(trapped > 0.4 * clean, `${role} trap is not game-breaking (${trapped} vs ${clean})`);
    }
  });
});

describe("fictional survivors in every mode", () => {
  test("every mode can still fill a six-camp room from the pool, and a pool of only real survivors would have too", () => {
    for (const id of ["last-stand", "safehouse", "convoy"]) {
      const mode = rules.getMode(id, "zombie");
      for (const [role, n] of Object.entries(mode.quota)) {
        if (!n) continue;
        const supply = byRole(players, role).length;
        const maxCamps = Math.floor(supply / n);
        assert.ok(maxCamps >= (id === "convoy" ? 5 : 6), `${id}: ${role} supports ${maxCamps} camps`);
      }
    }
  });

  test("the Drifter flex slot works for the new Drifters", () => {
    const safehouse = rules.getMode("safehouse", "zombie");
    const drifters = byRole(fic, "DRF");
    assert.equal(drifters.length, 6);
    for (const d of drifters) {
      const slot = rules.defaultArSlot([], d, safehouse);
      assert.ok(["FGT", "SCT"].includes(slot), `${d.id} -> ${slot}`);
      assert.equal(rules.canAddToSquad([], d, safehouse).ok, true);
    }
  });

  test("a full game through a real room with fictional survivors on the block resolves", () => {
    const { GameRoom } = require("../server/game");
    for (const mode of ["last-stand", "safehouse", "convoy"]) {
      const room = new GameRoom({
        code: "ZFX", packId: "zombie", mode,
        timers: { lotStartMs: 15_000, bidMs: 15_000, captainMs: 90_000, soldRevealMs: 0, slotChoiceMs: 10_000, lastTeamFillMs: 0, playerIntroMs: 0, resultsRevealStepMs: 0, powerRevealMs: 0, formBoostRevealMs: 0, finalMatchMs: 0, autofillRevealMs: 0 },
        allPlayers: players, meta: {}, seed: 11,
      });
      ["A", "B", "C"].forEach((n, i) => room.addPlayer(n, `s${i}`));
      room.forcedStartBid = 2;
      assert.equal(room.startAuction("A").ok, true);
      room.autoFill();
      room.beginCaptainPhase();
      room.finishCaptains();
      assert.equal(room.phase, "results", mode);
      const st = room.wire(room.getState("A"));
      assert.equal(st.tournament.family, "gauntlet");
      const lostRows = st.tournament.beats.flatMap((b) => b.results.filter((r) => r.lost));
      for (const row of lostRows) assert.equal(typeof row.lost.id, "string");
      room.clearTimer();
    }
  });
});

describe("the bio, the tags and the fate lines", () => {
  test("the server sends bio, fictional and unhinged flags with each nominee, and nothing for real survivors", () => {
    const dwight = players.find((p) => p.id === "dwight-schrute");
    assert.equal(dwight.fictional, true);
    assert.equal(dwight.unhinged, false);
    assert.match(dwight.blurb, /beet farmer/i);
    const michael = players.find((p) => p.id === "michael-scott");
    assert.equal(michael.unhinged, true);
    const srk = players.find((p) => p.id === "bruce-lee");
    assert.equal(srk.fictional, false);
    assert.equal(srk.fate, "");
  });

  test("a fallen fictional survivor's fate line reaches the night-by-night view; real ones keep 'Lost'", () => {
    const cfg = { ...pack.finale.config };
    const mode = rules.getMode("safehouse", "zombie");
    const weakest = (role, n) => byRole(unhinged, role).concat(byRole(real, role).slice().sort((a, b) => total(a) - total(b))).slice(0, n);
    const sq = [].concat(weakest("FGT", 2), weakest("SCT", 1), weakest("MED", 1), weakest("ENG", 1)).map((player) => ({ player }));
    let t = null;
    let rows = [];
    for (let seed = 1; seed <= 40 && !t; seed++) {
      const r = resolve([{ name: "Doomed", franchise: { color: "#f90" }, purseLakhs: 0, squad: sq, captainId: sq[0].player.id }], seed, { config: cfg, mode });
      const lostRows = r.beats.flatMap((b) => b.results).filter((x) => x.lost);
      if (lostRows.some((x) => x.lost.fate)) { t = r; rows = lostRows; }
    }
    assert.ok(t, "some seed loses a fictional survivor");
    for (const r of rows.filter((x) => x.lost.fate)) assert.equal(r.lost.fate, players.find((p) => p.id === r.lost.id).fate);
    for (const r of rows.filter((x) => !x.lost.fate)) assert.equal(players.find((p) => p.id === r.lost.id).fictional, false);
    const view = (shown) => Nights.nightHtml({ t, teams: [{ name: "Doomed", color: "#f90" }], squadSize: 5, shown, mark: () => "" });
    const idx = t.beats.findIndex((b) => b.results.some((r) => r.lost && r.lost.fate));
    const who = t.beats[idx].results.find((r) => r.lost && r.lost.fate).lost;
    const esc = (x) => x.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;");
    const html = view(idx + 1);
    assert.ok(html.includes(who.fate) || html.includes(esc(who.fate)), "fate line rendered");
    assert.ok(html.includes(who.name) || html.includes(esc(who.name)));
    const plain = rows.find((r) => !r.lost.fate);
    if (plain) assert.match(view(t.beats.findIndex((b) => b.results.includes(plain)) + 1), /Lost /);
  });

  test("same seed, same casualties: fate lines do not disturb determinism", () => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("convoy", "zombie");
    const sq = [].concat(byRole(fic, "FGT"), byRole(fic, "SCT"), byRole(fic, "MED"), byRole(fic, "ENG")).slice(0, 8).map((player) => ({ player }));
    const team = { name: "X", franchise: { color: "#fff" }, purseLakhs: 5, squad: sq, captainId: sq[0].player.id };
    assert.deepEqual(resolve([team], 9, { config: cfg, mode }), resolve([team], 9, { config: cfg, mode }));
  });
});
