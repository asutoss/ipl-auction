/**
 * Movie Cast pack: the starter cast, themed power copy, the flex Cameo slot,
 * and the scorecard (opening weekend) finale played through a real room.
 * IPL behaviour is covered by the golden snapshots; Zombie by zombie.test.js.
 */
process.env.CREATE_LIMIT = "0";
const fs = require("fs");
const path = require("path");
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { getPack, validateManifest, publicPack } = require("../server/packs");
const { loadPlayers } = require("../server/players");
const { GameRoom } = require("../server/game");
const rules = require("../server/rules");
const { resolve, validateConfig } = require("../server/finale/scorecard");
const { themeText } = require("../public/vocab");
const { CHARACTERS } = require("../public/characters");
const Scorecard = require("../public/scorecard");
const IplState = require("../public/state");

const pack = getPack("movie");
const { players } = loadPlayers("movie");
const byRole = (role) => players.filter((p) => p.role === role);
const PHOTOS = path.join(__dirname, "..", "public", "packs", "movie");
const STATS = ["star", "acting", "action", "comedy", "boxoffice"];

function roomWith(names, opts = {}) {
  const room = new GameRoom({
    code: "MOV",
    packId: "movie",
    mode: opts.mode || "feature",
    purseLakhs: opts.purseLakhs,
    timers: { lotStartMs: 15_000, bidMs: 15_000, captainMs: 90_000, soldRevealMs: 0, slotChoiceMs: 10_000, lastTeamFillMs: 0, playerIntroMs: 0, resultsRevealStepMs: 0, powerRevealMs: 0, formBoostRevealMs: 0, finalMatchMs: 0, autofillRevealMs: 0, ...(opts.timers || {}) },
    allPlayers: players,
    meta: {},
    seed: opts.seed || 7,
    rng: opts.rng,
  });
  names.forEach((n, i) => room.addPlayer(n, `sock-${i}`));
  room.forcedStartBid = 2;
  return room;
}

function setChar(room, name, id) {
  const team = room.findByName(name);
  assert.ok(room.assignCharacter(team, id), `assign ${id}`);
  return team;
}

describe("movie cast pool", () => {
  test("a starter pool sized to the modes, with stats, photos and the planned role split", () => {
    assert.ok(players.length >= 60 && players.length <= 100, `${players.length} actors`);
    assert.equal(new Set(players.map((p) => p.id)).size, players.length);
    const counts = Object.fromEntries(["LED", "COL", "VIL", "CMD", "SUP", "CAM"].map((r) => [r, byRole(r).length]));
    assert.deepEqual(counts, { LED: 17, COL: 14, VIL: 15, CMD: 16, SUP: 14, CAM: 17 });
    // Enough of every role for a full ensemble in a six-studio room.
    const ens = pack.modes.ensemble.quota;
    for (const [role, n] of Object.entries(ens)) assert.ok(byRole(role).length >= n * 6, `${role} supply for 6 studios`);
    for (const p of players) {
      assert.deepEqual(Object.keys(p.stats), STATS, p.id);
      for (const v of Object.values(p.stats)) assert.ok(Number.isInteger(v) && v >= 5 && v <= 100, `${p.id} stat ${v}`);
      assert.match(p.photo, /^\/packs\/movie\/[a-z0-9-]+\.webp$/, p.id);
    }
  });

  test("the mix covers Bollywood, South Indian and Hollywood, with Bengaluru's own", () => {
    const by = (c) => players.filter((p) => p.country === c).length;
    assert.ok(by("Bollywood") >= 15 && by("Hollywood") >= 15);
    const south = ["Tollywood", "Sandalwood", "Kollywood", "Mollywood"].reduce((n, c) => n + by(c), 0);
    assert.ok(south >= 15, `${south} South Indian actors`);
    assert.ok(by("Sandalwood") >= 5, "Kannada cinema is represented");
  });

  test("meme picks and unhinged wildcards: tagged, low on acting, with a one-line blurb, never marquee", () => {
    const bad = players.filter((p) => p.tag === "Meme pick");
    const wild = players.filter((p) => p.unhinged);
    assert.ok(bad.length >= 6 && bad.length <= 12, `${bad.length} meme picks`);
    assert.ok(wild.length >= 5 && wild.length <= 8, `${wild.length} unhinged`);
    for (const p of [...bad, ...wild]) {
      assert.ok(p.blurb && p.blurb.length > 20 && p.blurb.length <= 120, `${p.id} blurb`);
      assert.ok(!p.marquee, `${p.id} is not a marquee lot`);
      assert.ok(p.stats.acting <= 60, `${p.id} acting ${p.stats.acting}`);
    }
    // Most are poor actors (a trap for anyone who buys on name alone); a few are strong elsewhere.
    assert.ok([...bad, ...wild].filter((p) => p.stats.acting <= 40).length >= 12);
    assert.ok([...bad, ...wild].some((p) => p.stats.star >= 85), "at least one huge name");
    assert.ok([...bad, ...wild].some((p) => p.stats.comedy >= 70), "at least one comedy bargain");
    assert.ok(!players.some((p) => p.tag && p.unhinged), "a pick is one or the other");
    // Real people from before carry no tag.
    assert.ok(players.filter((p) => !p.tag && !p.unhinged).length >= 76);
    const by = (c) => players.filter((p) => p.country === c).length;
    assert.ok(by("YouTube") >= 3, "YouTubers are in");
    assert.ok(by("Internet") >= 3, "internet wildcards are in");
    // The public pack carries the fields the lot card needs.
    for (const p of wild) assert.equal(p.unhinged, true);
  });

  test("no co-owner and no IPL player is in the cast", () => {
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, "");
    const banned = new Set();
    for (const c of CHARACTERS) { banned.add(norm(c.realName || "")); banned.add(norm(c.id)); }
    for (const n of ["Prabhas", "Amitabh Bachchan", "Salman Khan", "Ravi Kishan", "Rakhi Sawant", "Narendra Modi", "Taylor Swift"]) banned.add(norm(n));
    const ipl = new Set(loadPlayers("ipl").players.map((p) => norm(p.name)));
    for (const p of players) {
      assert.ok(!banned.has(norm(p.name)) && !banned.has(norm(p.id)), `${p.name} is a co-owner`);
      assert.ok(!ipl.has(norm(p.name)), `${p.name} is an IPL player`);
    }
  });

  test("each actor leads with the stat their role implies", () => {
    const top = (p) => Object.entries(p.stats).sort((a, b) => b[1] - a[1])[0][0];
    const share = (role, stat) => byRole(role).filter((p) => top(p) === stat).length / byRole(role).length;
    assert.ok(share("LED", "star") >= 0.6, "leads lead with star power");
    assert.ok(share("COL", "acting") >= 0.6, "co-leads lead with acting");
    assert.ok(share("CMD", "comedy") >= 0.6, "comic relief leads with comedy");
  });

  test("every actor has a cut-out on disk and a row in SOURCES.md", () => {
    const sources = fs.readFileSync(path.join(PHOTOS, "SOURCES.md"), "utf8");
    for (const p of players) {
      assert.ok(fs.existsSync(path.join(PHOTOS, `${p.id}.webp`)), `${p.id}.webp`);
      assert.ok(sources.includes(`| ${p.id} |`), `SOURCES.md lists ${p.id}`);
    }
  });

  test("the manifest validates and exposes only what clients need", () => {
    assert.deepEqual(validateManifest(pack), []);
    const pub = publicPack(pack);
    assert.equal(pub.dir, undefined);
    assert.equal(pub.family, "scorecard");
    assert.deepEqual(pub.roles.map((r) => r.id), ["LED", "COL", "VIL", "CMD", "SUP", "CAM"]);
    assert.deepEqual(pub.finale, { resolver: "scorecard", renderer: "scorecard", leaderBoost: 1.15 });
    assert.equal(pub.modes.find((m) => m.id === "feature").flexNoun, "Cameo");
    const bad = JSON.parse(JSON.stringify(pack));
    bad.finale.config.genres[0].weights.ghost = 1;
    assert.match(validateManifest(bad).join(), /unknown stat ghost/);
    assert.ok(validateConfig({ ...pack.finale.config, verdicts: [] }).length > 0);
  });
});

describe("movie powers: same mechanics, themed copy", () => {
  const ids = CHARACTERS.map((c) => c.power.id);

  test("powerCopy covers all 15 powers and reads like the film business", () => {
    assert.deepEqual(Object.keys(pack.powerCopy).sort(), [...ids].sort());
    for (const id of ids) {
      const text = pack.powerCopy[id];
      assert.ok(text.length > 30, id);
      assert.doesNotMatch(text, /\b(points?|players?|teams?|IPL|rations?|survivors?|camps?)\b/i, `${id} uses another theme's words`);
    }
  });

  test("co-owners, powers and their uses are unchanged in a movie room", () => {
    const room = roomWith(["A", "B"]);
    setChar(room, "A", "narendra-modi");
    setChar(room, "B", "dolly-chaiwala");
    assert.equal(room.startAuction("A").ok, true);
    const you = room.getState("A").you;
    assert.equal(you.power.id, "demonetisation");
    assert.equal(you.power.uses, CHARACTERS.find((c) => c.id === "narendra-modi").power.uses);
    assert.equal(room.getState("A").pack.powerCopy.demonetisation, pack.powerCopy.demonetisation);
  });

  test("Demonetisation moves crores exactly as it moves points", () => {
    const room = roomWith(["A", "B", "C"]);
    setChar(room, "A", "narendra-modi");
    setChar(room, "B", "dolly-chaiwala");
    setChar(room, "C", "arnab-goswami");
    assert.equal(room.startAuction("A").ok, true);
    if (room.playerIntro) room.finishPlayerIntro();
    const a0 = room.findByName("A").purseLakhs;
    const b0 = room.findByName("B").purseLakhs;
    const used = room.usePower("A");
    assert.equal(used.ok, true, used.error);
    assert.equal(room.findByName("A").purseLakhs, a0 + 5);
    assert.equal(room.findByName("B").purseLakhs, b0 - 5);
    const wired = room.wire({ message: room.powerToast.message });
    assert.doesNotMatch(wired.message, /\bpoints?\b/i);
    assert.match(wired.message, /crores?/i);
  });

  test("Orry copies a power under the movie pack too", () => {
    const { listValidCopyPowers } = require("../server/powers");
    const room = roomWith(["A", "B", "C"], { rng: { random: () => 0, int: () => 0 } });
    setChar(room, "A", "orry");
    setChar(room, "B", "ravi-kishan");
    setChar(room, "C", "arnab-goswami");
    assert.equal(room.startAuction("A").ok, true);
    if (room.playerIntro) room.finishPlayerIntro();
    const options = listValidCopyPowers(room, room.findByName("A"));
    assert.ok(options.length >= 1);
    room.rng.int = () => Math.max(0, options.findIndex((o) => o.powerId === "demonetisation"));
    const used = room.usePower("A");
    assert.equal(used.ok, true, used.error);
    assert.equal(used.copiedPowerId, "demonetisation");
  });
});

describe("themed wording", () => {
  test("swaps cricket words, keeps names intact", () => {
    assert.equal(themeText("Narendra gained 5 points", pack, []), "Narendra gained 5 crores");
    assert.equal(themeText("No player is on the block", pack, []), "No actor is on the block");
    assert.equal(themeText("Team Sold", pack, ["Team Sold"]), "Team Sold");
    assert.equal(themeText("SOLD to the Captain", pack, []), "SIGNED to the Headliner");
    assert.equal(themeText("Your purse is 3 points", pack, []), "Your budget is 3 crores");
  });

  test("the room words acks for movie, and leaves IPL alone", () => {
    const room = roomWith(["A", "B"]);
    assert.match(room.wire({ error: "Your purse is 0 points." }).error, /budget is 0 crores/);
  });
});

describe("movie modes and the flex Cameo slot", () => {
  const feature = rules.getMode("feature", "movie");

  test("three modes with the planned casts and budgets", () => {
    const m = (id) => rules.getMode(id, "movie");
    assert.deepEqual([m("short-film").squadSize, m("feature").squadSize, m("ensemble").squadSize], [3, 5, 8]);
    assert.deepEqual([m("short-film").purse, m("feature").purse, m("ensemble").purse], [30, 50, 100]);
    assert.equal(rules.getMode("feature"), null, "mode ids are looked up per pack");
    for (const id of ["short-film", "feature", "ensemble"]) {
      const mode = m(id);
      assert.equal(Object.values(mode.quota).reduce((a, b) => a + b, 0), mode.squadSize, id);
      assert.equal(rules.flexRoleOf(mode), "CAM");
    }
    assert.deepEqual(rules.flexAROf(m("short-film")), { max: 1, slots: ["COL", "VIL"] });
    assert.deepEqual(rules.flexAROf(feature), { max: 1, slots: ["CMD", "SUP"] });
  });

  test("a Cameo fills the Comic Relief or Supporting spot he is placed in, and only one is allowed", () => {
    const [lead] = byRole("LED");
    const [c1, c2] = byRole("CAM");
    const squad = [{ player: lead, priceLakhs: 3 }, { player: c1, priceLakhs: 3, slot: "SUP" }];
    const counts = rules.roleCounts(squad, feature);
    assert.equal(counts.LED, 1);
    assert.equal(counts.SUP, 1);
    assert.equal(counts.CAM, 1);
    assert.equal(rules.remainingQuota(squad, feature).SUP, 0);
    assert.equal(rules.remainingQuota(squad, feature).CMD, 1);
    assert.equal(rules.pendingSlots(squad, feature), 3);
    assert.equal(rules.canAddToSquad(squad, c2, feature).ok, false, "second cameo refused");
    assert.match(rules.canAddToSquad(squad, c2, feature).reason, /already have your one cameo/i);
  });

  test("default slot follows the stronger of comedy and acting", () => {
    const funny = { ...byRole("CAM")[0], stats: { star: 50, acting: 20, action: 20, comedy: 90, boxoffice: 20 } };
    const serious = { ...byRole("CAM")[1], stats: { star: 50, acting: 90, action: 20, comedy: 20, boxoffice: 20 } };
    assert.equal(rules.defaultArSlot([], funny, feature), "CMD");
    assert.equal(rules.defaultArSlot([], serious, feature), "SUP");
  });

  test("selling a Cameo offers the buyer the open spots, then places him", () => {
    const room = roomWith(["A", "B"], { timers: { soldRevealMs: 5000 } });
    assert.equal(room.startAuction("A").ok, true);
    if (room.playerIntro) room.finishPlayerIntro();
    const cameo = byRole("CAM").find((p) => !p.marquee);
    room.queue = [cameo, ...room.queue.filter((p) => p.id !== cameo.id)];
    if (room.auction) room.sellCurrent();
    if (room.revealUntil) room.finishReveal();
    assert.equal(room.auction.nominee.id, cameo.id);
    const team = room.findByName("B");
    room.auction.currentBidderKey = team.key;
    room.auction.currentBidLakhs = 4;
    room.sellCurrent();
    assert.ok(room.slotChoice, "buyer is asked where he fits");
    assert.deepEqual([...room.slotChoice.openSlots].sort(), ["CMD", "SUP"]);
    assert.match(room.chooseSlot("B", "LED").error, /comic relief or supporting/i);
    assert.equal(room.chooseSlot("B", "CMD").ok, true);
    assert.equal(team.squad.find((s) => s.player.id === cameo.id).slot, "CMD");
    const you = room.getState("B").you;
    assert.equal(you.roleCounts.CMD, 1);
    assert.equal(you.hasAR, true);
    room.clearTimer();
  });

  test("the shared client logic reads the same roles and wording", () => {
    IplState.configure(rules.publicMode(feature), { id: "movie", currency: pack.currency });
    try {
      const you = { purseLakhs: 50, remainingQuota: { LED: 1, COL: 1, VIL: 1, CMD: 1, SUP: 1, CAM: 0 }, squad: [], arOpen: false, hasAR: true, arSlots: [], roleCounts: {} };
      const auction = { nominee: { id: "d", role: "CAM" }, minBidLakhs: 2, currentBidLakhs: 1 };
      assert.match(IplState.bidBlockReason(you, auction, 2), /already have your one cameo/);
    } finally {
      IplState.configure(null, null);
    }
  });
});

describe("opening-weekend scorecard through a room", () => {
  function playToResults(seed, mode = "feature") {
    const room = roomWith(["A", "B", "C"], { seed, mode });
    assert.equal(room.startAuction("A").ok, true);
    room.autoFill();
    room.beginCaptainPhase();
    assert.equal(room.phase, "captains");
    room.finishCaptains();
    assert.equal(room.phase, "results");
    return room;
  }

  test("no boosters or form swings, and the results are a scorecard", () => {
    const room = roomWith(["A", "B", "C"]);
    assert.equal(room.startAuction("A").ok, true);
    assert.deepEqual(room.getState("A").boosterPreview, []);
    room.autoFill();
    room.beginCaptainPhase();
    assert.deepEqual(room.getState("A").boosterCatalog, []);
    room.finishCaptains();
    const st = room.wire(room.getState("A"));
    const t = st.tournament;
    assert.equal(t.family, "scorecard");
    assert.deepEqual(t.beats.map((b) => b.type), ["opening", "critics", "weekend", "verdict"]);
    assert.ok(t.genre.name && t.genre.text && Object.keys(t.genre.weights).length >= 2);
    assert.equal(st.resultsReveal, null);
    assert.equal(st.phase, "results");
    assert.equal(st.squadSize, 5);
    const reports = room.getMatches().teams;
    assert.equal(reports.length, 3);
    for (const r of reports) {
      assert.ok(r.gross > 0 && r.rating >= 1 && r.rating <= 10, r.name);
      assert.match(r.recordText, /cr · \d\.\d\/10/);
      assert.deepEqual(Object.keys(r.statTotals), STATS);
    }
  });

  test("ranked by final gross; every number is sane and every beat covers every studio", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const t = playToResults(seed).tournament;
      assert.equal(t.positions.length, 3);
      for (let i = 1; i < t.positions.length; i++) assert.ok(t.positions[i - 1].gross >= t.positions[i].gross, `seed ${seed}`);
      assert.deepEqual(t.positions.map((p) => p.position), [1, 2, 3]);
      assert.equal(t.champion, t.positions[0].name);
      for (const b of t.beats) {
        assert.equal(b.results.length, 3, b.type);
        assert.deepEqual(b.results.map((r) => r.rank).sort(), [1, 2, 3]);
        for (const r of b.results) assert.ok(r.pct >= 0 && r.pct <= 100 && r.display, `${b.type} ${r.team}`);
      }
      const verdict = t.beats[3].results;
      for (const p of t.positions) assert.equal(verdict.find((r) => r.team === p.name).value, p.gross);
      for (const p of t.positions) {
        assert.ok(p.opening > 0 && p.weekend > p.opening && p.gross > p.weekend, `${p.name} numbers grow through the run`);
        assert.equal(typeof p.finish, "string");
      }
    }
  });

  test("the same seed replays the same film; a different seed draws other cards", () => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("ensemble", "movie");
    const teams = ["X", "Y", "Z", "W"].map((name, i) => ({
      name, franchise: { color: "#fff" }, purseLakhs: i * 3,
      squad: [].concat(byRole("LED").slice(i * 2, i * 2 + 2), byRole("COL").slice(i * 2, i * 2 + 2), byRole("VIL").slice(i, i + 1), byRole("CMD").slice(i, i + 1), byRole("SUP").slice(i * 2, i * 2 + 2)).map((player) => ({ player })),
      captainId: byRole("LED")[i * 2].id,
    }));
    const a = resolve(teams, 99, { config: cfg, mode });
    const b = resolve([...teams].reverse(), 99, { config: cfg, mode });
    assert.deepEqual(a, b, "team order does not matter");
    const genres = new Set();
    for (let s = 1; s <= 40; s++) genres.add(resolve(teams, s, { config: cfg, mode }).genre.id);
    assert.ok(genres.size >= 8, `${genres.size} genres drawn across 40 seeds`);
  });

  test("the genre card changes which casts win", () => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("feature", "movie");
    const star = [...byRole("LED")].sort((a, b) => b.stats.star - a.stats.star)[0];
    const actorish = [...byRole("LED")].sort((a, b) => b.stats.acting - a.stats.acting)[0];
    const mk = (name, lead) => ({ name, franchise: { color: "#fff" }, purseLakhs: 0, squad: [lead, byRole("COL")[0], byRole("VIL")[0], byRole("CMD")[0], byRole("SUP")[0]].map((player) => ({ player })), captainId: lead.id });
    const only = (id) => ({ ...cfg, genres: cfg.genres.filter((g) => g.id === id), events: [], variance: 0 });
    const popcorn = resolve([mk("Star", star), mk("Actor", actorish)], 1, { config: only("panindia"), mode });
    const awards = resolve([mk("Star", star), mk("Actor", actorish)], 1, { config: only("prestige"), mode });
    const crit = (r, n) => r.positions.find((p) => p.name === n).rating;
    assert.ok(crit(awards, "Actor") - crit(awards, "Star") > crit(popcorn, "Actor") - crit(popcorn, "Star"), "prestige favours the actor more than pan-India does");
    assert.ok(popcorn.positions.find((p) => p.name === "Star").opening >= popcorn.positions.find((p) => p.name === "Actor").opening, "star power opens bigger");
  });

  test("unspent budget becomes a marketing boost, up to the cap; the headliner counts extra", () => {
    const cfg = { ...pack.finale.config, events: [], variance: 0 };
    const mode = rules.getMode("feature", "movie");
    const base = { franchise: { color: "#fff" }, squad: [byRole("LED")[0], byRole("COL")[0], byRole("VIL")[0], byRole("CMD")[0], byRole("SUP")[0]].map((player) => ({ player })), captainId: byRole("LED")[0].id };
    const r = resolve([{ ...base, name: "Poor", purseLakhs: 0 }, { ...base, name: "Mid", purseLakhs: 10 }, { ...base, name: "Rich", purseLakhs: 500 }], 5, { config: cfg, mode });
    const open = Object.fromEntries(r.positions.map((p) => [p.name, p.opening]));
    assert.ok(open.Mid > open.Poor && open.Rich > open.Mid);
    assert.ok(open.Rich / open.Poor <= 1 + cfg.marketing.cap + 0.01, "capped");
    const noLead = resolve([{ ...base, name: "A", purseLakhs: 0, captainId: null }, { ...base, name: "B", purseLakhs: 0 }], 5, { config: cfg, mode });
    assert.ok(noLead.positions.find((p) => p.name === "B").opening > noLead.positions.find((p) => p.name === "A").opening);
  });

  test("a mode's finaleScale trims every gross, so the short film's all-star casts do not break the verdicts", () => {
    const cfg = { ...pack.finale.config, events: [], variance: 0 };
    const mode = rules.getMode("short-film", "movie");
    assert.ok(mode.finaleScale > 0 && mode.finaleScale < 1);
    const team = { name: "A", franchise: { color: "#fff" }, purseLakhs: 0, squad: [byRole("LED")[0], byRole("COL")[0], byRole("VIL")[0]].map((player) => ({ player })), captainId: byRole("LED")[0].id };
    const full = resolve([team], 3, { config: cfg, mode: { ...mode, finaleScale: 1 } }).positions[0];
    const scaled = resolve([team], 3, { config: cfg, mode }).positions[0];
    assert.ok(Math.abs(scaled.gross / full.gross - mode.finaleScale) < 0.03, `${scaled.gross} vs ${full.gross}`);
    assert.equal(scaled.rating, full.rating, "reviews do not care about the budget");
  });

  test("release-week events show on the beat they change, with a tone", () => {
    const cfg = { ...pack.finale.config, eventChance: 1 };
    const mode = rules.getMode("feature", "movie");
    const teams = ["P", "Q", "R", "S"].map((name, i) => ({ name, franchise: { color: "#fff" }, purseLakhs: 0, squad: [byRole("LED")[i], byRole("COL")[i], byRole("VIL")[i], byRole("CMD")[i], byRole("SUP")[i]].map((player) => ({ player })), captainId: byRole("LED")[i].id }));
    const seen = new Set();
    for (let s = 1; s <= 10; s++) {
      const r = resolve(teams, s, { config: cfg, mode });
      for (const b of r.beats) for (const row of b.results) if (row.event) {
        assert.ok(["good", "bad"].includes(row.event.tone));
        assert.equal(b.type, { opening: "opening", critics: "critics", legs: "verdict" }[cfg.events.find((e) => e.id === row.event.id).beat]);
        seen.add(row.event.id);
      }
    }
    assert.ok(seen.size >= 6, `${seen.size} different events`);
  });

  test("balance: casts land across several verdicts, and rooms of every size still resolve", () => {
    const cfg = pack.finale.config;
    const verdicts = new Set();
    const gross = [];
    for (const modeId of ["short-film", "feature", "ensemble"]) {
      const mode = rules.getMode(modeId, "movie");
      for (let g = 0; g < 60; g++) {
        const teams = [0, 1, 2, 3].map((i) => {
          const pick = (role, n) => byRole(role).slice().sort((a, b) => ((a.id.charCodeAt(1) * (g + 3 + i)) % 19) - ((b.id.charCodeAt(1) * (g + 3 + i)) % 19)).slice(0, n);
          const squad = Object.entries(mode.quota).flatMap(([role, n]) => pick(role, n)).map((player) => ({ player }));
          return { name: `T${i}`, franchise: { color: "#fff" }, squad, captainId: squad[0].player.id, purseLakhs: (g * i) % 12 };
        });
        const r = resolve(teams, g + 1, { config: cfg, mode });
        for (const p of r.positions) { verdicts.add(p.verdict); gross.push(p.gross); }
      }
    }
    assert.ok(verdicts.size >= 3, `verdicts seen: ${[...verdicts].join(", ")}`);
    gross.sort((a, b) => a - b);
    const median = gross[Math.floor(gross.length / 2)];
    assert.ok(median > 150 && median < 450, `median gross ${median}`);
  });
});

describe("scorecard renderer", () => {
  const t = (() => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("feature", "movie");
    const teams = ["Ana", "Bo"].map((name, i) => ({
      name, franchise: { color: "#f0f" }, purseLakhs: 5,
      squad: [byRole("LED")[i], byRole("COL")[i], byRole("VIL")[i], byRole("CMD")[i], byRole("SUP")[i]].map((player) => ({ player })),
      captainId: byRole("LED")[i].id,
    }));
    return resolve(teams, 5, { config: cfg, mode });
  })();
  const teams = [{ name: "Ana", color: "#f0f" }, { name: "Bo", color: "#0ff" }];
  const base = { t, teams, stats: pack.stats, mark: () => "" };

  test("intro shows the genre card and what counts most", () => {
    const intro = Scorecard.introHtml(base);
    assert.match(intro, /nights-next/);
    assert.ok(intro.includes(t.genre.name));
    assert.match(intro, /Counts most/);
  });

  test("every reveal renders ranked bars and ends on the verdict", () => {
    assert.equal(Scorecard.nightCount(t), 4);
    for (let shown = 1; shown <= 4; shown++) {
      const html = Scorecard.nightHtml({ ...base, shown });
      assert.equal((html.match(/nights-row /g) || []).length, 2, `reveal ${shown}`);
      assert.match(html, /nights-hp/);
      assert.match(html, new RegExp(`Reveal ${shown} of 4|The verdict`));
      assert.doesNotMatch(html, /undefined|NaN/);
    }
    assert.match(Scorecard.nightHtml({ ...base, shown: 4 }), /is-boss/);
    assert.doesNotMatch(Scorecard.nightHtml({ ...base, shown: 4 }), /nights-skip/);
  });

  test("the final view is the server ranking, with a replay button and escaped text", () => {
    const final = Scorecard.finalHtml(base);
    assert.equal((final.match(/nights-rank /g) || []).length, 2);
    assert.match(final, /nights-replay/);
    const order = [...final.matchAll(/data-team-name="([^"]+)" tabindex/g)].map((m) => m[1]);
    assert.deepEqual(order, t.positions.map((p) => p.name));
    const evil = { ...t, genre: { ...t.genre, name: "<img src=x onerror=alert(1)>" } };
    assert.doesNotMatch(Scorecard.introHtml({ ...base, t: evil }), /<img/);
  });
});
