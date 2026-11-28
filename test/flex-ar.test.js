/**
 * Rapid (5) and Bullet (3): each team may own ONE all-rounder, who fills either
 * an open batting or an open bowling spot. His buyer picks the spot; the sim
 * rates him on both batting and bowling. Classical is unchanged.
 */
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { loadPlayers } = require("../server/players");
const { GameRoom } = require("../server/game");
const rules = require("../server/rules");
const { buildAuctionList } = require("../server/auction-pool");
const { teamStrength } = require("../server/simulate");
const { POWERS } = require("../server/powers");
const IplState = require("../public/state");

const { meta, players } = loadPlayers();
const ars = players.filter((p) => p.role === "AR");
const bats = players.filter((p) => p.role === "BAT");
const bowls = players.filter((p) => p.role === "BOWL");
const wks = players.filter((p) => p.role === "WK");
const NO_REVEAL = { soldRevealMs: 0 };

function roomWith(names, timers, opts = {}) {
  const room = new GameRoom({
    code: "FAR",
    purseLakhs: opts.purseLakhs != null ? opts.purseLakhs : 50,
    mode: opts.mode || "rapid",
    timers: { lotStartMs: 15_000, bidMs: 15_000, captainMs: 90_000, soldRevealMs: 0, slotChoiceMs: 10_000, lastTeamFillMs: 0, playerIntroMs: 0, resultsRevealStepMs: 0, powerRevealMs: 0, formBoostRevealMs: 0, finalMatchMs: 0, autofillRevealMs: 0, ...(timers || {}) },
    allPlayers: players,
    meta,
    seed: opts.seed || 5,
  });
  names.forEach((n, i) => room.addPlayer(n, `sock-${i}`));
  room.forcedStartBid = 2;
  return room;
}

function started(room) {
  const res = room.startAuction("A");
  assert.equal(res.ok, true, res.error);
  // Keep the opening lots free of all-rounders so each test controls who owns one.
  room.queue = room.queue.filter((p) => p.role !== "AR");
  if (room.auction && room.auction.nominee.role === "AR") room.auction.nominee = bats[10];
  return room;
}

function entry(player, slot, price = 2) {
  return { player, priceLakhs: price, ...(slot ? { slot } : {}) };
}

/** Make `player` the live lot and award it to `teamName` at `price`. */
function sellTo(room, teamName, player, price = 3) {
  room.queue = [player, ...room.queue.filter((p) => p.id !== player.id)];
  if (room.auction) room.sellCurrent(); // sells the current lot, then moves on
  if (room.revealUntil) room.finishReveal();
  assert.equal(room.auction && room.auction.nominee.id, player.id, "AR is on the block");
  const team = room.findByName(teamName);
  room.auction.currentBidderKey = team.key;
  room.auction.currentBidLakhs = price;
  room.sellCurrent();
  return team;
}

describe("rules: one flexible all-rounder", () => {
  test("only Rapid and Bullet are flexible", () => {
    assert.deepEqual(rules.flexAROf("rapid"), { max: 1, slots: ["BAT", "BOWL"] });
    assert.deepEqual(rules.flexAROf("bullet"), { max: 1, slots: ["BAT", "BOWL"] });
    assert.equal(rules.flexAROf("classical"), null);
    assert.deepEqual(rules.publicMode("rapid").flexAR, { max: 1, slots: ["BAT", "BOWL"] });
    assert.equal(rules.publicMode("classical").flexAR, null);
  });

  test("an AR fills the batting or bowling spot he is slotted into", () => {
    const squad = [entry(bats[0]), entry(ars[0], "BOWL")];
    const counts = rules.roleCounts(squad, "rapid");
    assert.equal(counts.BAT, 1);
    assert.equal(counts.BOWL, 1);
    assert.equal(counts.AR, 1);
    assert.deepEqual(rules.remainingQuota(squad, "rapid"), { BAT: 1, WK: 1, AR: 0, BOWL: 1 });
    assert.equal(rules.pendingSlots(squad, "rapid"), 3);
  });

  test("at most one AR per squad", () => {
    const squad = [entry(ars[0], "BAT")];
    const check = rules.canAddToSquad(squad, ars[1], "rapid");
    assert.equal(check.ok, false);
    assert.match(check.reason, /one all-rounder/);
    assert.equal(rules.neededAfterPurchase(squad, ars[1], "rapid"), null);
    const team = { squad, purseLakhs: 50 };
    assert.equal(rules.canBidFor(team, ars[1], 2, [], { mode: "rapid" }).ok, false);
  });

  test("an AR needs a free batting or bowling spot", () => {
    const full = [entry(bats[0]), entry(bats[1]), entry(wks[0]), entry(bowls[0]), entry(bowls[1])].slice(0, 4);
    // BAT, BAT, WK, BOWL, BOWL is a full squad; with four of five the last spot is BOWL.
    assert.equal(rules.arStateOf(full, "rapid").canTake, true);
    assert.deepEqual(rules.arStateOf(full, "rapid").open, ["BOWL"]);
    const noSpot = [entry(bats[0]), entry(bats[1]), entry(bowls[0]), entry(bowls[1])];
    // WK is the only open spot, which an AR cannot take.
    const check = rules.canAddToSquad(noSpot, ars[0], "rapid");
    assert.equal(check.ok, false);
    assert.match(check.reason, /No batting or bowling spot/);
    assert.equal(rules.canBidFor({ squad: noSpot, purseLakhs: 50 }, ars[0], 2, [], { mode: "rapid" }).ok, false);
  });

  test("an AR bid keeps a reserve for every spot still to fill", () => {
    const team = { squad: [], purseLakhs: 6 };
    // 5 spots, the AR takes one: 4 left to reserve => up to 2 pts of bid on 6.
    assert.equal(rules.canBidFor(team, ars[0], 2, [], { mode: "rapid" }).ok, true);
    assert.equal(rules.canBidFor(team, ars[0], 3, [], { mode: "rapid" }).ok, false);
  });

  test("default slot: the only open spot, else his stronger skill", () => {
    const batty = { ...ars[0], batting: 80, bowling: 40 };
    const bowly = { ...ars[0], batting: 40, bowling: 80 };
    assert.equal(rules.defaultArSlot([], batty, "rapid"), "BAT");
    assert.equal(rules.defaultArSlot([], bowly, "rapid"), "BOWL");
    const onlyBowlOpen = [entry(bats[0]), entry(bats[1]), entry(wks[0]), entry(bowls[0])];
    assert.equal(rules.defaultArSlot(onlyBowlOpen, batty, "rapid"), "BOWL");
    const team = { squad: onlyBowlOpen.slice(), purseLakhs: 50 };
    const added = rules.addToSquad(team, batty, 3, "rapid");
    assert.equal(added.ok, true);
    assert.equal(added.choice, false, "one open spot means no choice");
    assert.equal(added.slot, "BOWL");
  });

  test("classical keeps its two fixed AR spots", () => {
    const squad = [entry(ars[0]), entry(ars[1])];
    assert.equal(rules.canAddToSquad(squad, ars[2], "classical").ok, false);
    assert.equal(rules.canAddToSquad([entry(ars[0])], ars[1], "classical").ok, true);
    assert.equal(rules.roleCounts(squad, "classical").AR, 2);
  });
});

describe("auction list", () => {
  test("Rapid and Bullet lots include all-rounders, Classical is unchanged", () => {
    for (const mode of ["rapid", "bullet"]) {
      const list = buildAuctionList(players, mode, 4, 9);
      assert.ok(list.filter((p) => p.role === "AR").length >= 2, `${mode} has ARs`);
    }
    const classical = buildAuctionList(players, "classical", 4, 9);
    assert.equal(classical.filter((p) => p.role === "AR").length, 2 * 4 + 2);
  });
});

describe("slot choice after winning an all-rounder", () => {
  test("the winner is asked while both spots are open, others see who is choosing", () => {
    const room = roomWith(["A", "B", "C"], { soldRevealMs: 5000 });
    started(room);
    const ar = { ...ars[0], batting: 50, bowling: 70 };
    const deltas = [];
    room.on("delta", (e) => deltas.push(e));
    const team = sellTo(room, "B", ar);
    const sc = room.getState("A").slotChoice;
    assert.ok(sc, "prompt is part of the state");
    assert.equal(sc.teamName, "B");
    assert.deepEqual(sc.openSlots, ["BAT", "BOWL"]);
    assert.equal(sc.defaultSlot, "BOWL");
    assert.equal(sc.ms, 10_000);
    const sold = deltas.find((d) => d.type === "sold" && d.player.id === ar.id);
    assert.equal(sold.slot, "BOWL");
    assert.equal(sold.slotChoice.teamName, "B");
    assert.ok(room.revealUntil - Date.now() <= 10_000 && room.revealUntil - Date.now() > 9_000);
    assert.equal(team.squad.find((e) => e.player.id === ar.id).slot, "BOWL", "default is already applied");
    room.clearTimer();
  });

  test("the winner places him; only the winner may, and only into an open spot", () => {
    const room = roomWith(["A", "B", "C"], { soldRevealMs: 5000 });
    started(room);
    const ar = { ...ars[0], batting: 50, bowling: 70 };
    const team = sellTo(room, "B", ar);
    const deltas = [];
    room.on("delta", (e) => deltas.push(e));
    assert.equal(room.chooseSlot("C", "BAT").ok, false, "a rival cannot choose");
    assert.equal(room.chooseSlot("B", "WK").ok, false, "WK is not a legal spot for an AR");
    assert.ok(room.slotChoice, "still pending");
    const res = room.chooseSlot("B", "BAT");
    assert.equal(res.ok, true);
    assert.equal(team.squad.find((e) => e.player.id === ar.id).slot, "BAT");
    assert.equal(room.slotChoice, null);
    const chosen = deltas.find((d) => d.type === "slotChosen");
    assert.equal(chosen.slot, "BAT");
    assert.equal(chosen.slotChoice, null);
    assert.equal(chosen.teams[0].name, "B");
    assert.equal(chosen.teams[0].squad.find((e) => e.player.id === ar.id).slot, "BAT");
    assert.deepEqual(rules.remainingQuota(team.squad, "rapid"), { BAT: 1, WK: 1, AR: 0, BOWL: 2 });
    assert.ok(room.auction || room.revealUntil === null, "the auction moved on");
    room.clearTimer();
  });

  test("Continue cannot skip the choice", () => {
    const room = roomWith(["A", "B"], { soldRevealMs: 5000 });
    started(room);
    sellTo(room, "B", ars[0]);
    const res = room.continueReveal("A");
    assert.equal(res.ok, true);
    assert.ok(room.slotChoice, "still waiting for the winner");
    assert.ok(room.revealUntil, "reveal still running");
    room.clearTimer();
  });

  test("a timeout applies the default and the auction continues", async () => {
    const room = roomWith(["A", "B"], { soldRevealMs: 5000, slotChoiceMs: 40 });
    started(room);
    const batty = { ...ars[0], batting: 80, bowling: 40 };
    const team = sellTo(room, "B", batty);
    assert.ok(room.slotChoice);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(room.slotChoice, null);
    assert.equal(team.squad.find((e) => e.player.id === batty.id).slot, "BAT");
    assert.ok(room.auction, "next lot is live");
    room.clearTimer();
  });

  test("the winner disconnecting settles the default at once", () => {
    const room = roomWith(["A", "B"], { soldRevealMs: 5000 });
    started(room);
    const bowly = { ...ars[0], batting: 40, bowling: 80 };
    const team = sellTo(room, "B", bowly);
    const deltas = [];
    room.on("delta", (e) => deltas.push(e));
    room.disconnect("sock-1");
    assert.equal(room.slotChoice, null);
    assert.equal(team.squad.find((e) => e.player.id === bowly.id).slot, "BOWL");
    const chosen = deltas.find((d) => d.type === "slotChosen");
    assert.equal(chosen.auto, true);
    assert.equal(chosen.reason, "disconnect");
    assert.ok(room.auction, "next lot is live");
    room.clearTimer();
  });

  test("a winner who is already offline gets the default with no prompt", () => {
    const room = roomWith(["A", "B"], { soldRevealMs: 5000 });
    started(room);
    room.findByName("B").connected = false;
    sellTo(room, "B", ars[0]);
    assert.equal(room.slotChoice, null);
    room.clearTimer();
  });

  test("pausing keeps the prompt; resuming lets the timer settle it", () => {
    const room = roomWith(["A", "B"], { soldRevealMs: 5000 });
    started(room);
    sellTo(room, "B", ars[0]);
    assert.equal(room.pause("A").ok, true);
    assert.ok(room.slotChoice, "paused mid-choice");
    assert.equal(room.resume("A").ok, true);
    assert.ok(room.slotChoice);
    assert.ok(room.revealUntil > Date.now());
    room.clearTimer();
  });

  test("one open spot is auto-assigned without a prompt", () => {
    const room = roomWith(["A", "B"], { soldRevealMs: 5000 });
    started(room);
    const team = room.findByName("B");
    team.squad.push(entry(bats[0]), entry(bats[1]), entry(wks[0]), entry(bowls[0]));
    team.squad.forEach((e) => room.soldIds.add(e.player.id));
    const ar = { ...ars[0], batting: 90, bowling: 30 };
    sellTo(room, "B", ar, 2);
    assert.equal(room.slotChoice, null);
    assert.equal(team.squad.find((e) => e.player.id === ar.id).slot, "BOWL", "only bowling was open");
    room.clearTimer();
  });

  test("with no reveal delay (tests) the default applies with no prompt", () => {
    const room = roomWith(["A", "B"], NO_REVEAL);
    started(room);
    const team = sellTo(room, "B", ars[0]);
    assert.equal(room.slotChoice, null);
    assert.ok(["BAT", "BOWL"].includes(team.squad.find((e) => e.player.id === ars[0].id).slot));
  });

  test("a team with an AR cannot win or bid on a second one", () => {
    const room = roomWith(["A", "B", "C"], NO_REVEAL);
    started(room);
    const team = room.findByName("B");
    team.squad.push(entry(ars[0], "BAT"));
    room.soldIds.add(ars[0].id);
    assert.equal(room.neededRoles().has("AR"), true, "A and C can still take one");
    room.queue = [ars[1], ...room.queue];
    room.sellCurrent();
    assert.equal(room.auction.nominee.id, ars[1].id);
    assert.notEqual(room.pickDefaultTeam(ars[1], 2).name, "B");
    const bid = room.bid("B", room.auction.currentBidLakhs + 1);
    assert.equal(bid.ok, false);
  });
});

describe("powers stay legal", () => {
  function twoTeamRoom() {
    const room = roomWith(["A", "B"], NO_REVEAL, { purseLakhs: 100 });
    started(room);
    return room;
  }

  test("Kala Hiran cannot steal an AR for a team that has one", () => {
    const room = twoTeamRoom();
    const a = room.findByName("A");
    const b = room.findByName("B");
    a.squad.push(entry(ars[0], "BAT"));
    b.squad.push(entry(ars[1], "BOWL"));
    room.soldLog.push({ player: ars[1], priceLakhs: 2, buyerName: "B", short: "B" });
    const check = POWERS.kala_hiran.canUse(room, a);
    assert.equal(check.ok, false);
  });

  test("Kala Hiran steals an AR into a legal spot and says which", () => {
    const room = twoTeamRoom();
    const a = room.findByName("A");
    const b = room.findByName("B");
    const stolen = { ...ars[1], batting: 30, bowling: 85 };
    b.squad.push(entry(stolen, "BAT", 4));
    room.soldIds.add(stolen.id);
    room.soldLog.push({ player: stolen, priceLakhs: 4, buyerName: "B", short: "B" });
    const res = POWERS.kala_hiran.resolve(room, a, { playerId: stolen.id });
    assert.equal(res.ok, true, res.error);
    const mine = a.squad.find((e) => e.player.id === stolen.id);
    assert.equal(mine.slot, "BOWL");
    assert.match(res.message, /bowling spot/);
    assert.equal(b.squad.length, 0);
    assert.equal(rules.arStateOf(a.squad, "rapid").has, true);
  });

  test("Travis Kelce Trade swaps ARs and each takes over the outgoing slot", () => {
    const room = twoTeamRoom();
    const a = room.findByName("A");
    const b = room.findByName("B");
    const mine = { ...ars[0] };
    const theirs = { ...ars[1] };
    a.squad.push(entry(mine, "BAT"));
    b.squad.push(entry(theirs, "BOWL"));
    room.soldIds.add(mine.id); room.soldIds.add(theirs.id);
    room.soldLog.push({ player: theirs, priceLakhs: 2, buyerName: "B", short: "B" });
    const res = POWERS.travis_kelce_trade.resolve(room, a, { playerId: theirs.id, swapPlayerId: mine.id });
    assert.equal(res.ok, true, res.error);
    assert.equal(a.squad.find((e) => e.player.id === theirs.id).slot, "BAT");
    assert.equal(b.squad.find((e) => e.player.id === mine.id).slot, "BOWL");
    assert.equal(rules.roleCounts(a.squad, "rapid").BAT, 1);
    assert.equal(rules.roleCounts(b.squad, "rapid").BOWL, 1);
  });

  test("Kelce cannot swap an AR for a non-AR (same role only)", () => {
    const room = twoTeamRoom();
    const a = room.findByName("A");
    const b = room.findByName("B");
    a.squad.push(entry(ars[0], "BAT"), entry(bats[0]));
    b.squad.push(entry(bats[1]));
    room.soldLog.push({ player: bats[1], priceLakhs: 2, buyerName: "B", short: "B" });
    const res = POWERS.travis_kelce_trade.resolve(room, a, { playerId: bats[1].id, swapPlayerId: ars[0].id });
    assert.equal(res.ok, false);
  });

  test("a wiped AR reopens his spot and the team can buy another", () => {
    const squad = [entry(ars[0], "BAT"), entry(bowls[0])];
    assert.equal(rules.canAddToSquad(squad, ars[1], "rapid").ok, false);
    const after = squad.filter((e) => e.player.id !== ars[0].id);
    assert.equal(rules.canAddToSquad(after, ars[1], "rapid").ok, true);
    assert.equal(rules.remainingQuota(after, "rapid").BAT, 2);
  });

  test("Mute the Room is refused when the user already owns an AR", () => {
    const room = roomWith(["A", "B", "C"], NO_REVEAL, { purseLakhs: 100 });
    started(room);
    const a = room.findByName("A");
    a.squad.push(entry(ars[0], "BAT"));
    room.soldIds.add(ars[0].id);
    room.queue = [ars[1], ...room.queue];
    room.sellCurrent();
    assert.equal(room.auction.nominee.id, ars[1].id);
    const res = POWERS.mute_the_room.apply(room, a);
    assert.equal(res.ok, false);
  });

  test("auto-fill gives each team at most one AR and still completes squads", () => {
    for (const mode of ["rapid", "bullet"]) {
      const room = roomWith(["A", "B", "C"], NO_REVEAL, { mode, purseLakhs: 100 });
      started(room);
      room.queue = [...ars.slice(0, 6), ...room.queue];
      const entries = room.autoFill();
      assert.ok(entries.length > 0);
      for (const f of room.franchises) {
        const n = f.squad.filter((e) => e.player.role === "AR").length;
        assert.ok(n <= 1, `${mode} ${f.name} has ${n} ARs`);
        for (const e of f.squad.filter((x) => x.player.role === "AR")) assert.ok(["BAT", "BOWL"].includes(e.slot));
        assert.equal(rules.isSquadComplete(f.squad, mode), true, `${mode} ${f.name} complete`);
        assert.equal(f.squad.length, rules.getMode(mode).squadSize);
      }
    }
  });
});

describe("simulation", () => {
  test("the AR counts with both his batting and his bowling rating", () => {
    const mk = (b, w) => ({ id: `x${b}${w}`, name: "X", role: "AR", batting: b, bowling: w, fielding: 60, overseas: false });
    const base = [entry(bats[0]), entry(wks[0]), entry(bowls[0]), entry(bowls[1])];
    const withAr = (ar, slot) => ({ name: "T", squad: [...base, { player: ar, priceLakhs: 2, slot }], mode: "rapid" });
    const weak = teamStrength(withAr(mk(30, 30), "BAT"), "rapid");
    const goodBat = teamStrength(withAr(mk(95, 30), "BAT"), "rapid");
    const goodBowl = teamStrength(withAr(mk(30, 95), "BOWL"), "rapid");
    assert.ok(goodBat.batting > weak.batting, "batting rating lifts batting");
    assert.ok(goodBowl.bowling > weak.bowling, "bowling rating lifts bowling");
    const both = teamStrength(withAr(mk(95, 95), "BAT"), "rapid");
    assert.ok(both.batting > weak.batting && both.bowling > weak.bowling);
  });

  test("a mediocre AR does not drag down a side that already has its batters and bowlers", () => {
    const a = { name: "T", squad: [entry(bats[0]), entry(bats[1]), entry(wks[0]), entry(bowls[0]), entry(bowls[1])], mode: "rapid" };
    const meh = { id: "meh", name: "M", role: "AR", batting: 1, bowling: 1, fielding: 50, overseas: false };
    const b = { name: "T", squad: [entry(bats[0]), entry(wks[0]), entry(bowls[0]), entry(bowls[1]), { player: meh, priceLakhs: 2, slot: "BAT" }], mode: "rapid" };
    const sa = teamStrength(a, "rapid");
    const sb = teamStrength(b, "rapid");
    // b swaps one BAT for a very weak AR, so batting drops, but bowling cannot be diluted by him.
    assert.ok(sb.bowling >= sa.bowling - 1e-9);
  });
});

describe("client state", () => {
  function clientState() {
    return {
      mode: rules.publicMode("rapid"),
      quotas: rules.getMode("rapid").quota,
      squadSize: 5,
      phase: "auction",
      franchises: [{ name: "B", purseLakhs: 50, squad: [], captainId: null }],
      you: { name: "B" },
      soldLog: [],
    };
  }

  test("a sold AR counts toward his slot and shows the one-AR rule", () => {
    const st = clientState();
    IplState.applyDelta(st, { type: "sold", buyerName: "B", player: ars[0], priceLakhs: 3, purseLakhs: 47, slot: "BOWL", revealUntil: Date.now() + 10_000, slotChoice: { teamName: "B", playerId: ars[0].id, playerName: "X", openSlots: ["BAT", "BOWL"], defaultSlot: "BOWL", ms: 10000 } });
    const b = st.franchises[0];
    assert.equal(b.roleCounts.BOWL, 1);
    assert.equal(b.roleCounts.AR, 1);
    assert.equal(b.remainingQuota.BOWL, 1);
    assert.equal(b.arOpen, false);
    assert.equal(b.hasAR, true);
    assert.ok(st.slotChoice);
    const you = { ...b, name: "B" };
    const reason = IplState.bidBlockReason(you, { nominee: ars[1], minBidLakhs: 2 }, 2);
    assert.match(reason, /one all-rounder/);
    assert.equal(IplState.canVoluntaryBid(you, { nominee: ars[1] }), false);
    assert.equal(IplState.canVoluntaryBid(you, { nominee: bats[0] }), true);
  });

  test("slotChosen clears the prompt and carries the final slot", () => {
    const st = clientState();
    IplState.applyDelta(st, { type: "sold", buyerName: "B", player: ars[0], priceLakhs: 3, purseLakhs: 47, slot: "BOWL", revealUntil: Date.now() + 10_000, slotChoice: { teamName: "B", playerId: ars[0].id, openSlots: ["BAT", "BOWL"], defaultSlot: "BOWL", ms: 10000 } });
    const squad = [{ player: ars[0], priceLakhs: 3, slot: "BAT" }];
    IplState.applyDelta(st, { type: "slotChosen", slotChoice: null, soldRevealUntil: null, teams: [{ name: "B", squad }] });
    assert.equal(st.slotChoice, null);
    assert.equal(st.soldRevealUntil, null);
    const b = st.franchises[0];
    assert.equal(b.roleCounts.BAT, 1);
    assert.equal(b.roleCounts.BOWL, 0);
    assert.equal(b.arOpen, false);
  });

  test("the lot bid check reserves one spot for an AR in a flexible mode", () => {
    const st = clientState();
    const you = { name: "B", purseLakhs: 6, squad: [], complete: false };
    IplState.recomputeTeam(you, st.quotas, 5, rules.flexAROf("rapid"));
    assert.equal(you.arOpen, true);
    // 5 spots: an AR takes one, 4 are reserved => 2 pts max on 6.
    assert.equal(IplState.canAffordAmount(you, { nominee: ars[0], minBidLakhs: 2 }, 2), true);
    assert.equal(IplState.canAffordAmount(you, { nominee: ars[0], minBidLakhs: 3 }, 3), false);
  });
});

describe("results squad", () => {
  test("the results squad keeps his slot so the page can show he is an AR", () => {
    const room = roomWith(["A", "B"], NO_REVEAL);
    started(room);
    const team = room.findByName("A");
    team.squad.push(entry(ars[0], "BOWL"), entry(bats[0]));
    room.tournament = { table: [], positions: [], playerStats: {}, moments: [], playoffs: {} };
    const report = room.packTeamReports().find((r) => r.name === "A");
    const row = report.squad.find((s) => s.player.id === ars[0].id);
    assert.equal(row.player.role, "AR");
    assert.equal(row.slot, "BOWL");
  });
});

describe("delta sync", () => {
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const view = (st, name) => {
    const f = st.franchises.find((x) => x.name === name);
    return {
      slotChoice: st.slotChoice || null,
      soldRevealUntil: Boolean(st.soldRevealUntil),
      squad: f.squad.map((e) => `${e.player.id}:${e.slot || ""}`),
      roleCounts: f.roleCounts,
      remainingQuota: f.remainingQuota,
      arOpen: f.arOpen,
      hasAR: f.hasAR,
    };
  };

  test("a client built from deltas matches a fresh snapshot through the whole choice", () => {
    const room = roomWith(["A", "B", "C"], { soldRevealMs: 5000 });
    started(room);
    const client = clone(room.getState("A"));
    const deltas = [];
    room.on("delta", (e) => deltas.push(clone(e)));
    const apply = () => { while (deltas.length) IplState.applyDelta(client, deltas.shift()); };
    const bowly = { ...ars[0], batting: 40, bowling: 80 };
    sellTo(room, "B", bowly);
    apply();
    assert.deepEqual(view(client, "B"), view(clone(room.getState("A")), "B"));
    assert.equal(client.slotChoice.teamName, "B");
    room.chooseSlot("B", "BAT");
    apply();
    const fresh = clone(room.getState("A"));
    assert.deepEqual(view(client, "B"), view(fresh, "B"));
    assert.equal(client.slotChoice, null);
    assert.equal(view(fresh, "B").squad.find((s) => s.startsWith(bowly.id)), `${bowly.id}:BAT`);
    room.clearTimer();
  });

  test("the timeout path syncs the same way", async () => {
    const room = roomWith(["A", "B"], { soldRevealMs: 5000, slotChoiceMs: 30 });
    started(room);
    const client = clone(room.getState("A"));
    const deltas = [];
    room.on("delta", (e) => deltas.push(clone(e)));
    sellTo(room, "B", ars[0]);
    await new Promise((r) => setTimeout(r, 100));
    while (deltas.length) IplState.applyDelta(client, deltas.shift());
    assert.deepEqual(view(client, "B"), view(clone(room.getState("A")), "B"));
    assert.equal(client.slotChoice, null);
    room.clearTimer();
  });
});
