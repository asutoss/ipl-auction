/**
 * Zombie Apocalypse pack: the pool, the themed power copy, the flex Drifter slot,
 * and the Seven Nights gauntlet played through a real room. IPL behaviour is
 * covered by the golden snapshots; nothing here touches it.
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
const { resolve } = require("../server/finale/gauntlet");
const { themeText } = require("../public/vocab");
const { CHARACTERS } = require("../public/characters");
const Nights = require("../public/seven-nights");
const IplState = require("../public/state");

const pack = getPack("zombie");
const { meta, players } = loadPlayers("zombie");
const byRole = (role) => players.filter((p) => p.role === role);
const PHOTOS = path.join(__dirname, "..", "public", "packs", "zombie");

function roomWith(names, opts = {}) {
  const room = new GameRoom({
    code: "ZMB",
    packId: "zombie",
    mode: opts.mode || "safehouse",
    purseLakhs: opts.purseLakhs,
    timers: { lotStartMs: 15_000, bidMs: 15_000, captainMs: 90_000, soldRevealMs: 0, slotChoiceMs: 10_000, lastTeamFillMs: 0, playerIntroMs: 0, resultsRevealStepMs: 0, powerRevealMs: 0, formBoostRevealMs: 0, finalMatchMs: 0, autofillRevealMs: 0, ...(opts.timers || {}) },
    allPlayers: players,
    meta,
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

describe("zombie pool", () => {
  test("the pool supports six camps in every mode (quota x 6 plus the auction buffer per role)", () => {
    for (const modeId of ["last-stand", "safehouse", "convoy"]) {
      const m = rules.getMode(modeId, "zombie");
      for (const role of ["FGT", "SCT", "MED", "ENG"]) {
        if (!m.quota[role]) continue;
        assert.ok(byRole(role).length >= m.quota[role] * 6 + 3, `${modeId} ${role}: ${byRole(role).length}`);
      }
      assert.ok(byRole("FGT").length + byRole("SCT").length + byRole("DRF").length >= (m.quota.FGT + m.quota.SCT) * 6 + 6, `${modeId} flex`);
    }
  });

  test("99 survivors (62 real, 37 fictional) with stats, photos and the planned role split", () => {
    assert.equal(players.length, 99);
    assert.equal(new Set(players.map((p) => p.id)).size, 99);
    const counts = Object.fromEntries(["FGT", "SCT", "MED", "ENG", "DRF"].map((r) => [r, byRole(r).length]));
    assert.deepEqual(counts, { FGT: 24, SCT: 19, MED: 14, ENG: 17, DRF: 25 });
    assert.equal(players.filter((p) => p.marquee).length, 14);
    for (const p of players) {
      assert.deepEqual(Object.keys(p.stats), ["combat", "stealth", "medic", "tech", "grit"], p.id);
      for (const v of Object.values(p.stats)) assert.ok(Number.isInteger(v) && v >= 5 && v <= 100, `${p.id} stat ${v}`);
      assert.match(p.photo, /^\/packs\/zombie\/[a-z0-9-]+\.webp$/, p.id);
      assert.equal(p.overseas, false);
    }
    assert.ok(players.some((p) => p.id === "bruce-lee"));
  });

  test("each survivor leads with the stat their role implies", () => {
    const top = (p) => Object.entries(p.stats).sort((a, b) => b[1] - a[1])[0][0];
    const share = (role, stat) => byRole(role).filter((p) => top(p) === stat).length / byRole(role).length;
    assert.ok(share("FGT", "combat") >= 0.6, "fighters lead with combat");
    assert.ok(share("MED", "medic") >= 0.6, "medics lead with medic");
    assert.ok(share("ENG", "tech") >= 0.6, "engineers lead with tech");
  });

  test("every survivor has a cut-out on disk and a row in SOURCES.md", () => {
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
    assert.deepEqual(pub.roles.map((r) => r.id), ["FGT", "SCT", "MED", "ENG", "DRF"]);
    assert.equal(pub.modes.find((m) => m.id === "safehouse").flexNoun, "Drifter");
    assert.equal(pub.finale.leaderBoost, 1.15);
    const bad = JSON.parse(JSON.stringify(pack));
    bad.modes.safehouse.roleIds.push("GHOST");
    assert.match(validateManifest(bad).join(), /unknown role GHOST/);
    const badCopy = JSON.parse(JSON.stringify(pack));
    badCopy.powerCopy.not_a_power = "x";
    assert.match(validateManifest(badCopy).join(), /unknown power not_a_power/);
  });
});

describe("zombie powers: same mechanics, themed copy", () => {
  const ids = CHARACTERS.map((c) => c.power.id);

  test("powerCopy covers all 15 powers and reads like the apocalypse", () => {
    assert.deepEqual(Object.keys(pack.powerCopy).sort(), [...ids].sort());
    for (const id of ids) {
      const text = pack.powerCopy[id];
      assert.ok(text.length > 30, id);
      assert.doesNotMatch(text, /\b(points?|players?|teams?|IPL)\b/i, `${id} still uses cricket words`);
    }
  });

  test("co-owners, powers and their uses are unchanged in a zombie room", () => {
    const room = roomWith(["A", "B"]);
    setChar(room, "A", "narendra-modi");
    setChar(room, "B", "dolly-chaiwala");
    assert.equal(room.startAuction("A").ok, true);
    const you = room.getState("A").you;
    assert.equal(you.power.id, "demonetisation");
    assert.equal(you.power.uses, CHARACTERS.find((c) => c.id === "narendra-modi").power.uses);
    assert.equal(room.getState("A").pack.powerCopy.demonetisation, pack.powerCopy.demonetisation);
  });

  test("Demonetisation moves rations exactly as it moves points", () => {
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
    assert.match(wired.message, /rations?/i);
  });

  test("Orry copies a power under the zombie pack too", () => {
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
    assert.equal(themeText("Narendra gained 5 points", pack, []), "Narendra gained 5 rations");
    assert.equal(themeText("No player is on the block", pack, []), "No survivor is on the block");
    assert.equal(themeText("Team Sold", pack, ["Team Sold"]), "Team Sold");
    assert.equal(themeText("SOLD to the Captain", pack, []), "RECRUITED to the Leader");
    assert.equal(themeText("Net purse 3 points", getPack("ipl"), []), "Net purse 3 points");
  });

  test("the room words acks and state for zombie, and leaves IPL alone", () => {
    const room = roomWith(["A", "B"]);
    assert.match(room.wire({ error: "Your purse is 0 points." }).error, /ration stash is 0 rations/);
    const { GameRoom: G } = require("../server/game");
    const ipl = new G({ code: "IPLX", allPlayers: loadPlayers().players, meta: {}, mode: "rapid" });
    const msg = { error: "Your purse is 0 points." };
    assert.equal(ipl.wire(msg), msg);
  });
});

describe("zombie modes and the Drifter flex slot", () => {
  const safehouse = rules.getMode("safehouse", "zombie");

  test("three modes with the planned squads and purses", () => {
    const m = (id) => rules.getMode(id, "zombie");
    assert.deepEqual([m("last-stand").squadSize, m("safehouse").squadSize, m("convoy").squadSize], [3, 5, 8]);
    assert.deepEqual([m("last-stand").purse, m("safehouse").purse, m("convoy").purse], [30, 50, 100]);
    assert.equal(rules.getMode("safehouse"), null, "mode ids are looked up per pack");
    for (const id of ["last-stand", "safehouse", "convoy"]) {
      const mode = m(id);
      assert.equal(Object.values(mode.quota).reduce((a, b) => a + b, 0), mode.squadSize, id);
      assert.deepEqual(rules.flexAROf(mode), { max: 1, slots: ["FGT", "SCT"] }, id);
      assert.equal(rules.flexRoleOf(mode), "DRF");
    }
  });

  test("a Drifter fills the Fighter or Scout spot he is placed in, and only one is allowed", () => {
    const [f1] = byRole("FGT");
    const [d1, d2] = byRole("DRF");
    const squad = [{ player: f1, priceLakhs: 3 }, { player: d1, priceLakhs: 3, slot: "SCT" }];
    const counts = rules.roleCounts(squad, safehouse);
    assert.equal(counts.FGT, 1);
    assert.equal(counts.SCT, 1);
    assert.equal(counts.DRF, 1);
    assert.deepEqual(rules.remainingQuota(squad, safehouse), { FGT: 1, SCT: 0, MED: 1, ENG: 1, DRF: 0 });
    assert.equal(rules.pendingSlots(squad, safehouse), 3);
    assert.equal(rules.canAddToSquad(squad, d2, safehouse).ok, false, "second drifter refused");
    assert.match(rules.canAddToSquad(squad, d2, safehouse).reason, /already have your one drifter/i);
  });

  test("default slot follows the stronger of combat and stealth", () => {
    const fighterish = { ...byRole("DRF")[0], stats: { combat: 90, stealth: 20, medic: 20, tech: 20, grit: 20 } };
    const sneaky = { ...byRole("DRF")[1], stats: { combat: 20, stealth: 90, medic: 20, tech: 20, grit: 20 } };
    assert.equal(rules.defaultArSlot([], fighterish, safehouse), "FGT");
    assert.equal(rules.defaultArSlot([], sneaky, safehouse), "SCT");
  });

  test("selling a Drifter offers the buyer the Fighter or Scout slots, then places him", () => {
    const room = roomWith(["A", "B"], { seed: 8, timers: { soldRevealMs: 5000 } }); // seed 8 opens on a non-Drifter lot
    assert.equal(room.startAuction("A").ok, true);
    if (room.playerIntro) room.finishPlayerIntro();
    const drifter = byRole("DRF").find((p) => !p.marquee && !(room.auction && room.auction.nominee && room.auction.nominee.id === p.id));
    room.queue = [drifter, ...room.queue.filter((p) => p.id !== drifter.id)];
    if (room.auction) room.sellCurrent();
    if (room.revealUntil) room.finishReveal();
    assert.equal(room.auction.nominee.id, drifter.id);
    const team = room.findByName("B");
    room.auction.currentBidderKey = team.key;
    room.auction.currentBidLakhs = 4;
    room.sellCurrent();
    assert.ok(room.slotChoice, "buyer is asked where he stands");
    assert.deepEqual([...room.slotChoice.openSlots].sort(), ["FGT", "SCT"]);
    assert.match(room.chooseSlot("B", "ENG").error, /fighter or scout/i);
    assert.equal(room.chooseSlot("B", "SCT").ok, true);
    const entry = team.squad.find((s) => s.player.id === drifter.id);
    assert.equal(entry.slot, "SCT");
    const you = room.getState("B").you;
    assert.equal(you.roleCounts.SCT, 1);
    assert.equal(you.arOpen, false);
    assert.equal(you.hasAR, true);
    room.clearTimer();
  });

  test("the shared client logic reads the same roles and wording", () => {
    IplState.configure(rules.publicMode(safehouse), { id: "zombie", currency: pack.currency });
    try {
      const you = { purseLakhs: 50, remainingQuota: { FGT: 2, SCT: 1, MED: 1, ENG: 1, DRF: 0 }, squad: [], arOpen: false, hasAR: true, arSlots: [], roleCounts: {} };
      const auction = { nominee: { id: "d", role: "DRF" }, minBidLakhs: 2, currentBidLakhs: 1 };
      assert.match(IplState.bidBlockReason(you, auction, 2), /already have your one drifter/);
      const rec = IplState.recomputeTeam({ squad: [{ player: { id: "x", role: "FGT" } }, { player: { id: "d", role: "DRF", stats: { combat: 10, stealth: 80 } } }] }, safehouse.quota, 5, safehouse.flexAR);
      assert.equal(rec.squad[1].slot, "SCT");
      assert.equal(rec.hasAR, true);
    } finally {
      IplState.configure(null, null);
    }
  });
});

describe("Seven Nights gauntlet through a room", () => {
  function playToResults(seed, mode = "safehouse") {
    const room = roomWith(["A", "B", "C"], { seed, mode });
    assert.equal(room.startAuction("A").ok, true);
    room.autoFill();
    room.beginCaptainPhase();
    assert.equal(room.phase, "captains");
    room.finishCaptains();
    assert.equal(room.phase, "results");
    return room;
  }

  test("no boosters or form swings, and the results are a gauntlet", () => {
    const room = roomWith(["A", "B", "C"]);
    assert.equal(room.startAuction("A").ok, true);
    assert.deepEqual(room.getState("A").boosterPreview, []);
    room.autoFill();
    room.beginCaptainPhase();
    assert.deepEqual(room.getState("A").boosterCatalog, []);
    assert.equal(room.buyBooster("A", "cheerleaders").ok, false);
    room.finishCaptains();
    const st = room.wire(room.getState("A"));
    const t = st.tournament;
    assert.equal(t.family, "gauntlet");
    assert.equal(t.deck.length, 7);
    assert.equal(t.beats.length, 7);
    assert.equal(t.beats[6].type, "boss");
    assert.equal(st.resultsReveal, null);
    assert.equal(st.phase, "results");
    assert.equal(st.squadSize, 5);
    assert.ok(room.getMatches().teams.length === 3);
  });

  test("ranking: survivors first, then more nights cleared, then HP; HP never exceeds the start", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const t = playToResults(seed).tournament;
      assert.equal(t.positions.length, 3);
      const rank = (p) => [p.survived ? 0 : 1, -p.cleared, -p.hp];
      for (let i = 1; i < t.positions.length; i++) {
        const a = rank(t.positions[i - 1]);
        const b = rank(t.positions[i]);
        const cmp = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
        assert.ok(cmp <= 0, `seed ${seed}: position ${i} is ranked above a stronger result`);
      }
      assert.deepEqual(t.positions.map((p) => p.position), [1, 2, 3]);
      for (const p of t.positions) {
        assert.ok(p.hp >= 0 && p.hp <= p.startHp, `${p.name} hp ${p.hp}/${p.startHp}`);
        assert.ok(p.alive >= 0 && p.alive <= 5);
        assert.equal(p.survived, !p.fellAt && p.fellAt !== 0);
        assert.equal(typeof p.finish, "string");
      }
      assert.equal(t.champion, t.positions[0].name);
    }
  });

  test("leftover rations become starting HP, up to the cap", () => {
    const cfg = pack.finale.config;
    const mk = (name, purse) => ({ name, franchise: { color: "#fff" }, purseLakhs: purse, squad: byRole("FGT").slice(0, 2).concat(byRole("SCT").slice(0, 1), byRole("MED").slice(0, 1), byRole("ENG").slice(0, 1)).map((player) => ({ player })), captainId: byRole("FGT")[0].id });
    const r = resolve([mk("Poor", 0), mk("Mid", 20), mk("Rich", 500)], 11, { config: cfg, mode: rules.getMode("safehouse", "zombie") });
    const by = Object.fromEntries(r.positions.map((p) => [p.name, p]));
    assert.equal(by.Poor.startHp, cfg.startHp);
    assert.equal(by.Mid.startHp, cfg.startHp + Math.floor(20 * cfg.rationHp.perRation));
    assert.equal(by.Rich.startHp, cfg.startHp + cfg.rationHp.cap);
  });

  test("the same seed replays the same nights", () => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("convoy", "zombie");
    const teams = ["X", "Y", "Z", "W"].map((name, i) => ({
      name, franchise: { color: "#fff" }, purseLakhs: i * 3,
      squad: [].concat(byRole("FGT").slice(i, i + 3), byRole("SCT").slice(i, i + 2), byRole("MED").slice(i, i + 1), byRole("ENG").slice(i, i + 2)).map((player) => ({ player })),
      captainId: byRole("FGT")[i].id,
    }));
    const a = resolve(teams, 99, { config: cfg, mode });
    const b = resolve(teams, 99, { config: cfg, mode });
    assert.deepEqual(a, b);
    assert.notDeepEqual(a.deck.map((d) => d.id), resolve(teams, 100, { config: cfg, mode }).deck.map((d) => d.id));
  });

  test("balance: average squads usually reach the later nights, and not everyone lives", () => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("safehouse", "zombie");
    let survived = 0;
    let teamsTotal = 0;
    let wipes = 0;
    const games = 160;
    for (let g = 0; g < games; g++) {
      const teams = [0, 1, 2, 3].map((i) => {
        const pick = (role, n) => byRole(role).slice().sort((a, b) => ((a.id.charCodeAt(0) * (g + 3 + i)) % 17) - ((b.id.charCodeAt(0) * (g + 3 + i)) % 17)).slice(0, n);
        const squad = [].concat(pick("FGT", 2), pick("SCT", 1), pick("MED", 1), pick("ENG", 1)).map((player) => ({ player }));
        return { name: `T${i}`, franchise: { color: "#fff" }, squad, captainId: squad[0].player.id, purseLakhs: 0 };
      });
      const r = resolve(teams, g + 1, { config: cfg, mode });
      survived += r.survivors.length;
      teamsTotal += teams.length;
      if (!r.survivors.length) wipes += 1;
    }
    const rate = survived / teamsTotal;
    assert.ok(rate > 0.2 && rate < 0.85, `survival rate ${rate}`);
    assert.ok(wipes / games < 0.35, `wipe rate ${wipes / games}`);
  });
});

describe("Seven Nights renderer", () => {
  const t = (() => {
    const cfg = pack.finale.config;
    const mode = rules.getMode("safehouse", "zombie");
    const teams = ["Ana", "Bo"].map((name, i) => ({
      name, franchise: { color: "#f0f" }, purseLakhs: 5,
      squad: [].concat(byRole("FGT").slice(i, i + 2), byRole("SCT").slice(i, i + 1), byRole("MED").slice(i, i + 1), byRole("ENG").slice(i, i + 1)).map((player) => ({ player })),
      captainId: byRole("FGT")[i].id,
    }));
    return resolve(teams, 5, { config: cfg, mode });
  })();
  const teams = [{ name: "Ana", color: "#f0f" }, { name: "Bo", color: "#0ff" }];

  test("standings after each night match the beats", () => {
    assert.equal(Nights.nightCount(t), 7);
    const after = Nights.standingsAfter(t, 3, 5);
    for (const name of ["Ana", "Bo"]) {
      const last = [0, 1, 2].map((i) => t.beats[i].results.find((r) => r.team === name)).filter(Boolean).pop();
      assert.equal(after.get(name).hp, last.hp);
    }
  });

  test("night, intro and final views render HP, casualties and the ranking without overflowing markup", () => {
    const base = { t, teams, squadSize: 5, mark: () => "" };
    const intro = Nights.introHtml(base);
    assert.match(intro, /nights-next/);
    const night = Nights.nightHtml({ ...base, shown: 1 });
    assert.match(night, /Night 1 of 7/);
    assert.match(night, /nights-hp/);
    assert.equal((night.match(/nights-row /g) || []).length, 2);
    const boss = Nights.nightHtml({ ...base, shown: 7 });
    assert.match(boss, /is-boss/);
    const final = Nights.finalHtml(base);
    assert.equal((final.match(/nights-rank /g) || []).length, 2);
    assert.match(final, /nights-replay/);
    assert.doesNotMatch(night + final, /undefined|NaN/);
  });
});
