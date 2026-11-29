/**
 * Server-side character power registry.
 * Catalogue entries in data/characters.json point at a power id; this
 * module supplies canUse() / apply() so each character has a distinct effect.
 */

const { remainingQuota, isSquadComplete, canAddToSquad, addToSquad, nextBidAmount, canBidFor, neededAfterPurchase, ROLES, BASE_PRICE_POINTS } = require("./rules");
const { CHARACTERS } = require("../public/characters");

const POWER_REVEAL_MS = 5000;
const POWER_PICK_MS = 30000;
const RAKHI_CHOICE_MS = 15000;
const DOLLY_DISCONNECT_MS = 30000;
const CHAI_BREAK_MS = 90000;
const POWER_RIVAL_TAKE_CAP = 15;
const MUTE_MARKUP = 3;
const BROADCAST_LOTS = 2;
const CHAI_PEEK_COUNT = 5;
const BIG_RED_WIPE = 2;

function characterIdOf(pack) {
  if (!pack) return null;
  return pack.characterId || pack.id || null;
}

function displayName(team) {
  if (!team) return "Unknown";
  const pack = team.franchise || {};
  return pack.character || pack.name || team.name;
}

function hiddenNomineePlaceholder() {
  return {
    id: "vfx-hidden",
    name: "VFX loading…",
    role: "???",
    overseas: false,
    batting: null,
    bowling: null,
    fielding: null,
    basePriceLakhs: null,
    hidden: true,
    vfxHidden: true,
  };
}

function isBanned(team) {
  return Boolean(team && (team.banned || (team.eliminated && team.eliminatedReason === "match_fixing")));
}

function isOut(team) {
  return Boolean(!team || team.eliminated || team.banned);
}

function liveTeams(room) {
  return (room.franchises || []).filter((f) => !isOut(f));
}

function rivals(room, team) {
  return liveTeams(room).filter((f) => f.key !== team.key);
}

function isBidBlocked(room, team, lotId) {
  if (!team) return false;
  const lot = lotId != null ? lotId : room.lotId;
  if (team.bidBlockedUntilLot != null && lot < team.bidBlockedUntilLot) return true;
  if (team.rakhiBlockLot != null && lot === team.rakhiBlockLot) return true;
  if (Array.isArray(team.bidBlockedLots) && team.bidBlockedLots.includes(lot)) return true;
  return false;
}

function credit(room, team, amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  if (!team || n <= 0) return 0;
  team.purseLakhs = (Number(team.purseLakhs) || 0) + n;
  if (team.purseLakhs > 0) team.skipBrokeBan = false;
  return n;
}

function maybeBanBrokeIncomplete(room, team) {
  if (!room || !team) return false;
  if (isOut(team)) return false;
  if ((Number(team.purseLakhs) || 0) > 0) {
    team.skipBrokeBan = false;
    return false;
  }
  if (team.skipBrokeBan) return false;
  if (isSquadComplete(team.squad, room.mode)) return false;
  if (typeof room.banForMatchFixing === "function") room.banForMatchFixing(team);
  return true;
}

function banBrokeIncompleteTeams(room) {
  if (!room || !Array.isArray(room.franchises)) return 0;
  let n = 0;
  for (const team of room.franchises) {
    if (maybeBanBrokeIncomplete(room, team)) n += 1;
  }
  return n;
}

function debit(room, team, amount, opts = {}) {
  const want = Math.max(0, Math.round(Number(amount) || 0));
  if (!team || want <= 0) return 0;
  const have = Math.max(0, Number(team.purseLakhs) || 0);
  const paid = Math.min(have, want);
  team.purseLakhs = have - paid;
  if (opts.skipBan) team.skipBrokeBan = true;
  else maybeBanBrokeIncomplete(room, team);
  return paid;
}

function transfer(room, from, to, amount) {
  const paid = debit(room, from, amount);
  credit(room, to, paid);
  return paid;
}


function samePlayerId(a, b) {
  return a != null && b != null && String(a) === String(b);
}

function removePlayerFromSquad(team, playerId) {
  if (!team) return null;
  const squad = Array.isArray(team.squad) ? team.squad : [];
  const idx = squad.findIndex((s) => s && s.player && samePlayerId(s.player.id, playerId));
  if (idx < 0) return null;
  const slot = squad[idx];
  team.squad = squad.filter((_, i) => i !== idx);
  if (samePlayerId(team.captainId, playerId)) team.captainId = null;
  return slot;
}

function retagSoldLog(room, playerId, patch = {}) {
  for (const entry of room && room.soldLog || []) {
    if (!entry || !entry.player || !samePlayerId(entry.player.id, playerId)) continue;
    if (Object.prototype.hasOwnProperty.call(patch, "buyerName")) {
      entry.buyerName = patch.buyerName;
      entry.short = patch.short != null ? patch.short : patch.buyerName;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "characterId")) entry.characterId = patch.characterId;
    if (patch.wiped) entry.wiped = true;
  }
}

function lastSoldEntries(room, n = 10) {
  const log = (room.soldLog || []).filter((e) => e && e.player && !e.wiped);
  return log.slice(-n).reverse();
}

function playerStillOnSquad(room, playerId) {
  for (const f of room.franchises || []) {
    const slot = (f.squad || []).find((s) => s.player && s.player.id === playerId);
    if (slot) return { team: f, slot };
  }
  return null;
}

function lastSoldRivalTargets(room, actor, opts = {}) {
  const needOpenSlot = Boolean(opts.requireOpenSlot);
  const out = [];
  const seen = new Set();
  for (const entry of lastSoldEntries(room, 10)) {
    const id = entry.player.id;
    if (seen.has(id)) continue;
    const found = playerStillOnSquad(room, id);
    if (!found) continue;
    if (found.team.key === actor.key) continue;
    if (isOut(found.team)) continue;
    if (needOpenSlot) {
      if (!canAddToSquad(actor.squad, entry.player, room.mode).ok) continue;
    }
    seen.add(id);
    out.push({
      playerId: id,
      player: entry.player,
      priceLakhs: entry.priceLakhs,
      fromName: found.team.name,
      fromTeamName: found.team.name,
      fromKey: found.team.key,
    });
  }
  return out;
}

function affordableStealTargets(room, team) {
  const purse = Math.max(0, Number(team && team.purseLakhs) || 0);
  return lastSoldRivalTargets(room, team, { requireOpenSlot: true })
    .filter((t) => purse >= (Number(t.priceLakhs) || 0));
}

function peekNextPlayers(room, n = 3) {
  const seen = new Set(room.soldIds || []);
  const out = [];
  for (const p of room.queue || []) {
    if (!p || seen.has(p.id)) continue;
    if (room.isRetired && room.isRetired(p.id)) continue;
    if (room.unaffordableIds && room.unaffordableIds.has(p.id)) continue;
    out.push(p);
    seen.add(p.id);
    if (out.length >= n) break;
  }
  return out;
}

function maskPeekPreview(room, raw) {
  const vfxNext = Boolean(room.pendingLotEffects && room.pendingLotEffects.vfxSeerKey);
  return (raw || []).map((p, i) => {
    if (i === 0 && vfxNext) {
      return { hidden: true, name: "??? (VFX)", role: "???", id: "vfx-hidden" };
    }
    return {
      id: p.id,
      name: p.name,
      role: p.role,
      overseas: Boolean(p.overseas),
      batting: p.batting,
      bowling: p.bowling,
      fielding: p.fielding,
      ...(p.stats ? { stats: p.stats, photo: p.photo } : {}),
    };
  });
}

function comparePurseDesc(a, b) {
  const pa = Number(a && a.purseLakhs) || 0;
  const pb = Number(b && b.purseLakhs) || 0;
  if (pb !== pa) return pb - pa;
  return String((a && a.name) || "").localeCompare(String((b && b.name) || ""));
}

/** Split `cap` across teams as evenly as possible, never more than `perMax` or purse. Remainder to richest first. */
function allocateEvenShares(teams, cap, perMax) {
  const list = [...(teams || [])].sort(comparePurseDesc);
  const shares = new Map();
  const n = list.length;
  const want = Math.max(0, Math.round(Number(cap) || 0));
  const maxEach = Math.max(0, Math.round(Number(perMax) || 0));
  if (!n || want <= 0 || maxEach <= 0) return shares;
  const roomFor = (f) => Math.min(maxEach, Math.max(0, Math.round(Number(f.purseLakhs) || 0)));
  let left = Math.min(want, list.reduce((s, f) => s + roomFor(f), 0));
  const baseline = Math.min(maxEach, Math.floor(want / n));
  for (const f of list) {
    const take = Math.min(baseline, roomFor(f), left);
    shares.set(f.key, take);
    left -= take;
  }
  let guard = 0;
  while (left > 0 && guard++ < 1000) {
    let progressed = false;
    for (const f of list) {
      if (left <= 0) break;
      const have = shares.get(f.key) || 0;
      if (have >= roomFor(f)) continue;
      shares.set(f.key, have + 1);
      left -= 1;
      progressed = true;
    }
    if (!progressed) break;
  }
  return shares;
}

/** Take up to `perMax` from each team, richest first, until `cap` is collected. */
function allocateRichestFirst(teams, cap, perMax) {
  const list = [...(teams || [])].sort(comparePurseDesc);
  const shares = new Map();
  let left = Math.max(0, Math.round(Number(cap) || 0));
  const maxEach = Math.max(0, Math.round(Number(perMax) || 0));
  for (const f of list) {
    if (left <= 0) break;
    const take = Math.min(maxEach, Math.max(0, Math.round(Number(f.purseLakhs) || 0)), left);
    if (take > 0) {
      shares.set(f.key, take);
      left -= take;
    }
  }
  return shares;
}

function rakhiPayAmount(nRivals) {
  const n = Math.max(1, Math.round(Number(nRivals) || 1));
  return Math.max(1, Math.min(3, Math.floor(POWER_RIVAL_TAKE_CAP / n)));
}

function mutePrice(room) {
  return (Number(room && room.auction && room.auction.currentBidLakhs) || 0) + MUTE_MARKUP;
}

function catPowerDefs() {
  return CHARACTERS.map((c) => {
    const p = c.power || {};
    return {
      characterId: c.id,
      characterName: c.name || c.character,
      powerId: p.id,
      powerName: p.name,
      description: p.description,
      uses: p.uses,
      params: p.params,
    };
  }).filter((d) => d.powerId);
}

const POWERS = {};

function definePower(spec) {
  POWERS[spec.id] = spec;
  return spec;
}


/** Max this leader can legally pay for the nominee while keeping the 1-pt-per-remaining-slot reserve. May be below the current bid. */
function lockBidCeiling(room, leader) {
  if (!room || !leader || !room.auction || !room.auction.nominee) return 0;
  const purse = Math.max(0, Number(leader.purseLakhs) || 0);
  const after = neededAfterPurchase(leader.squad || [], room.auction.nominee, room.mode);
  const reserve = after
    ? Object.values(after.needed).reduce((sum, n) => sum + (n || 0), 0) * BASE_PRICE_POINTS
    : 0;
  return purse - reserve;
}

/** Immediately double the standing bid, capped at the leader's legal reserve ceiling. Never lowers the bid. Never bans. */
function doubleStandingBid(room) {
  const current = Number(room.auction.currentBidLakhs) || 0;
  const doubled = current * 2;
  const leaderKey = room.auction.currentBidderKey || room.auction.defaultBidderKey;
  const leader = leaderKey && typeof room.findByKey === "function" ? room.findByKey(leaderKey) : null;
  let next = doubled;
  if (leader) {
    const ceiling = lockBidCeiling(room, leader);
    if (ceiling >= current) next = Math.min(doubled, ceiling);
    else {
      // Leader already stands at a bid they cannot legally raise (or even hold
      // with reserve). Leave the bid, and do not ban them if this lot then sells.
      next = current;
      room.auction.lockSkipBrokeBan = true;
    }
  }
  if (next < 0) next = 0;
  room.auction.currentBidLakhs = next;
  return next;
}

definePower({
  id: "demonetisation",
  name: "Demonetisation",
  description: "You gain 5 points. Every other live team loses 5 points, with the total taken from rivals capped at 15.",
  canUse(room, team) {
    if (!rivals(room, team).length) return { ok: false, error: "There is no other team to demonetise." };
    return { ok: true };
  },
  apply(room, team) {
    const others = rivals(room, team);
    const shares = allocateEvenShares(others, POWER_RIVAL_TAKE_CAP, 5);
    const hits = [];
    const gained = credit(room, team, 5);
    for (const f of others) {
      const paid = debit(room, f, shares.get(f.key) || 0);
      hits.push({ name: f.name, lost: paid, purseLakhs: f.purseLakhs, banned: isBanned(f) });
    }
    const taken = hits.reduce((s, h) => s + (Number(h.lost) || 0), 0);
    const lostVals = hits.map((h) => Number(h.lost) || 0);
    const same = hits.length && lostVals.every((n) => n === lostVals[0]);
    // 2-4 teams (1-3 rivals): keep the classic toast even if a poor team paid less than 5.
    const lossText = others.length <= 3
      ? "everyone else lost 5"
      : same
        ? `everyone else lost ${lostVals[0]}`
        : `others lost ${taken} in total`;
    return {
      ok: true,
      effect: "demonetisation",
      message: `${displayName(team)} used Demonetisation, gained 5 points and ${lossText}`,
      gained,
      hits,
      taken,
    };
  },
});

definePower({
  id: "adipurush_vfx",
  name: "Adipurush VFX",
  description: "Hide the next lot from everyone but you.",
  usesNextLotSlot: true,
  canUse(room, team) {
    if (room.phase !== "auction") return { ok: false, error: "Powers can only be used during the auction." };
    if (room.pendingLotEffects && room.pendingLotEffects.powerLocked) {
      return { ok: false, error: "The next lot's power slot is already taken." };
    }
    return { ok: true };
  },
  apply(room, team) {
    room.pendingLotEffects = room.pendingLotEffects || {};
    room.pendingLotEffects.vfxSeerKey = team.key;
    room.pendingLotEffects.powerLocked = true;
    return {
      ok: true,
      effect: "adipurush_vfx",
      usesNextLotSlot: true,
      message: `${displayName(team)} used Adipurush VFX, the next player will be hidden from everyone else`,
    };
  },
});

definePower({
  id: "what_do_you_even_do",
  name: "What Do You Even Do?",
  description: "Copy a random other valid power.",
  canUse(room, team) {
    const options = listValidCopyPowers(room, team);
    if (!options.length) return { ok: false, error: "No other power is valid right now." };
    return { ok: true };
  },
  apply(room, team, params = {}) {
    const options = listValidCopyPowers(room, team);
    let pick = null;
    if (params.forcedPowerId) {
      pick = options.find((o) => o.powerId === params.forcedPowerId) || catPowerDefs().find((o) => o.powerId === params.forcedPowerId);
    }
    if (!pick) {
      if (!options.length) return { ok: false, error: "No other power is valid right now." };
      pick = options[room.rng.int(options.length)];
    }
    const impl = getPowerImpl(pick.powerId);
    const inner = impl.apply(room, team, pick.params || {});
    if (!inner.ok) return inner;
    const copiedName = pick.powerName || impl.name;
    const innerMsg = inner.message ? ` — ${inner.message}` : "";
    return {
      ...inner,
      effect: "what_do_you_even_do",
      copiedPowerId: pick.powerId,
      copiedPowerName: copiedName,
      copiedFrom: pick.characterName,
      usesNextLotSlot: Boolean(inner.usesNextLotSlot || impl.usesNextLotSlot),
      message: `${displayName(team)} used What Do You Even Do? and got ${copiedName}${innerMsg}`,
    };
  },
});

definePower({
  id: "chai_break",
  name: "Chai Break",
  description: "Pause the auction for up to 90 seconds. Only Dolly can end it early. During the break Dolly privately sees the next 5 players.",
  canUse() {
    return { ok: true };
  },
  apply(room, team) {
    const preview = maskPeekPreview(room, peekNextPlayers(room, CHAI_PEEK_COUNT));
    return {
      ok: true,
      effect: "chai_break",
      wait: {
        kind: "chai",
        actorKey: team.key,
        actorName: team.name,
        powerId: "chai_break",
        powerName: "Chai Break",
        preview,
        prompt: "Only Dolly can end this break early. It auto-resumes after 90 seconds.",
      },
      message: `${displayName(team)} used Chai Break, the auction is paused for chai (90 seconds, or until they end it)`,
    };
  },
});

definePower({
  id: "lock_kiya_jaaye",
  name: "Lock Kiya Jaaye",
  description: "KBC prize ladder: the standing bid doubles, and you sit out of this lot. The host doesn't play.",
  canUse(room, team) {
    if (!room.auction || !room.auction.nominee) {
      return { ok: false, error: "No player is on the block." };
    }
    const leader = room.auction.currentBidderKey || room.auction.defaultBidderKey;
    if (team && leader === team.key) {
      return { ok: false, error: "You cannot lock this lot while you have the leading bid." };
    }
    return { ok: true };
  },
  apply(room, team) {
    if (!room.auction || !room.auction.nominee) {
      return { ok: false, error: "No player is on the block." };
    }
    const leader = room.auction.currentBidderKey || room.auction.defaultBidderKey;
    if (leader === team.key) {
      return { ok: false, error: "You cannot lock this lot while you have the leading bid." };
    }
    doubleStandingBid(room);
    if (room.auction.optedOut) room.auction.optedOut.add(team.key);
    const sellNow = typeof room.lotWouldResolveNow === "function" && room.lotWouldResolveNow();
    return {
      ok: true,
      effect: "lock_kiya_jaaye",
      sellNow,
      message: `${displayName(team)} used Lock Kiya Jaaye — the bid is doubled, and ${team.name} is out of this lot`,
    };
  },
});

definePower({
  id: "broadcast_rights",
  name: "It's Scripted",
  description: "You wrote this auction. On the next 2 lots, each bid by a rival costs them 1 extra point, paid to you.",
  canUse(room, team) {
    if (!rivals(room, team).length) return { ok: false, error: "There is no rival to tax." };
    return { ok: true };
  },
  apply(room, team) {
    room.pendingLotEffects = room.pendingLotEffects || {};
    room.pendingLotEffects.broadcastKey = team.key;
    room.pendingLotEffects.broadcastLots = BROADCAST_LOTS;
    return {
      ok: true,
      effect: "broadcast_rights",
      message: `${displayName(team)} used It's Scripted, rival bids on the next 2 lots will cost +1 point paid to them`,
    };
  },
});

definePower({
  id: "chess_blundermaster",
  name: "Guest List",
  description: "Privately see the next 3 guests in auction order. A VFX-hidden player shows as ??? (VFX).",
  canUse(room) {
    const next = peekNextPlayers(room, 3);
    if (!next.length) return { ok: false, error: "There are no upcoming players to preview." };
    return { ok: true };
  },
  apply(room, team) {
    const preview = maskPeekPreview(room, peekNextPlayers(room, 3));
    team.samayPreview = preview;
    return {
      ok: true,
      effect: "chess_blundermaster",
      preview,
      privateTo: team.key,
      message: `${displayName(team)} used Guest List and peeked at the next ${preview.length} guests`,
    };
  },
});

definePower({
  id: "mute_the_room",
  name: "Elvish Bhai Ke Aage Koi Bol Sakta Hai Kya.. Elvish Bhaiiii",
  description: "Win the current lot at current bid + 3. Nobody can bid against you.",
  canUse(room, team) {
    if (!room.auction || !room.auction.nominee) {
      return { ok: false, error: "No player is on the block." };
    }
    if (isBidBlocked(room, team)) {
      return { ok: false, error: "You are blocked from bidding, so you cannot mute the room." };
    }
    const price = mutePrice(room);
    const pool = typeof room.remainingPool === "function" ? room.remainingPool(room.auction.nominee.id) : [];
    const check = canBidFor(team, room.auction.nominee, price, pool, { mode: room.mode });
    if (!check.ok) return { ok: false, error: check.reason };
    return { ok: true };
  },
  apply(room, team) {
    if (!room.auction || !room.auction.nominee) {
      return { ok: false, error: "No player is on the block." };
    }
    if (isBidBlocked(room, team)) {
      return { ok: false, error: "You are blocked from bidding, so you cannot mute the room." };
    }
    const price = mutePrice(room);
    const pool = typeof room.remainingPool === "function" ? room.remainingPool(room.auction.nominee.id) : [];
    const check = canBidFor(team, room.auction.nominee, price, pool, { mode: room.mode });
    if (!check.ok) return { ok: false, error: check.reason };
    room.auction.currentBidLakhs = price;
    room.auction.currentBidderKey = team.key;
    room.auction.muteByKey = team.key;
    for (const f of room.franchises || []) {
      if (f.key !== team.key) room.auction.optedOut.add(f.key);
    }
    return {
      ok: true,
      effect: "mute_the_room",
      sellNow: true,
      priceLakhs: price,
      message: `${displayName(team)} used Mute the Room, nobody can bid against them and they win at ${price} points`,
    };
  },
});

definePower({
  id: "parents_wala_sawaal",
  name: "Parents Wala Sawaal",
  description: "A picked rival cannot bid for the next 2 lots (this one and the next).",
  canUse(room, team) {
    const opts = rivals(room, team);
    if (!opts.length) return { ok: false, error: "There is no rival to question." };
    return { ok: true };
  },
  apply(room, team) {
    const options = rivals(room, team).map((f) => ({
      key: f.key,
      name: f.name,
      character: displayName(f),
    }));
    return {
      ok: true,
      effect: "parents_wala_sawaal",
      wait: {
        kind: "pick_team",
        actorKey: team.key,
        actorName: team.name,
        powerId: "parents_wala_sawaal",
        powerName: "Parents Wala Sawaal",
        endsAfterMs: POWER_PICK_MS,
        options,
        prompt: "Pick a rival to block this lot and the next.",
      },
      message: `${displayName(team)} used Parents Wala Sawaal and is picking a rival`,
    };
  },
  resolve(room, team, payload = {}) {
    const target = room.findByKey(payload.targetKey || payload.targetId);
    if (!target || target.key === team.key || isOut(target)) {
      return { ok: false, error: "Pick a live rival." };
    }
    const until = (room.lotId || 0) + 2;
    target.bidBlockedUntilLot = Math.max(target.bidBlockedUntilLot || 0, until);
    if (room.auction) {
      if (target.key !== room.auction.currentBidderKey) {
        room.auction.optedOut.add(target.key);
      }
    }
    return {
      ok: true,
      effect: "parents_wala_sawaal",
      message: `${displayName(team)} used Parents Wala Sawaal on ${target.name}, they cannot bid for 2 lots`,
    };
  },
});

definePower({
  id: "kala_hiran",
  name: "Kala Hiran",
  description: "Steal a recently sold rival player at the sold price.",
  canUse(room, team) {
    const open = lastSoldRivalTargets(room, team, { requireOpenSlot: true });
    if (!open.length) {
      return { ok: false, error: "No recently sold rival player fits an open role slot." };
    }
    const targets = affordableStealTargets(room, team);
    if (!targets.length) {
      return { ok: false, error: "You cannot afford any recently sold rival player." };
    }
    return { ok: true };
  },
  apply(room, team) {
    const options = affordableStealTargets(room, team);
    return {
      ok: true,
      effect: "kala_hiran",
      wait: {
        kind: "pick_player",
        actorKey: team.key,
        actorName: team.name,
        powerId: "kala_hiran",
        powerName: "Kala Hiran",
        endsAfterMs: POWER_PICK_MS,
        options,
        prompt: "Pick a rival player to take.",
      },
      message: `${displayName(team)} used Kala Hiran and is stalking a player`,
    };
  },
  resolve(room, team, payload = {}) {
    const options = lastSoldRivalTargets(room, team, { requireOpenSlot: true });
    const choice = options.find((o) => o.playerId === payload.playerId);
    if (!choice) return { ok: false, error: "That player is not available." };
    const price = Number(choice.priceLakhs) || 0;
    if ((Number(team.purseLakhs) || 0) < price) {
      return { ok: false, error: `You cannot afford ${price} points.` };
    }
    const found = playerStillOnSquad(room, choice.playerId);
    if (!found) return { ok: false, error: "That player is no longer on a squad." };
    const add = canAddToSquad(team.squad, found.slot.player, room.mode);
    if (!add.ok) return { ok: false, error: add.reason };
    const rival = found.team;
    const taken = removePlayerFromSquad(rival, choice.playerId) || found.slot;
    const added = addToSquad(team, taken.player, price, room.mode);
    const slotNote = added && added.slot ? ` (placed in the ${added.slot === "BOWL" ? "bowling" : "batting"} spot)` : "";
    const paid = debit(room, team, price);
    credit(room, rival, paid);
    if (team.spentLakhs != null) team.spentLakhs += paid;
    if (rival.spentLakhs != null) rival.spentLakhs = Math.max(0, rival.spentLakhs - paid);
    retagSoldLog(room, choice.playerId, {
      buyerName: team.name,
      short: team.name,
      characterId: characterIdOf(team.franchise),
    });
    return {
      ok: true,
      effect: "kala_hiran",
      message: `${displayName(team)} used Kala Hiran and took ${found.slot.player.name} from ${rival.name} for ${paid} points${slotNote}`,
    };
  },
});

definePower({
  id: "ghamand_tax",
  name: "Ghamand Tax",
  description: "Richer teams pay you 5 points, richest first, until 15 points have been collected.",
  canUse(room, team) {
    const mine = Number(team.purseLakhs) || 0;
    if (!rivals(room, team).some((f) => (Number(f.purseLakhs) || 0) > mine)) {
      return { ok: false, error: "No team has more points than you." };
    }
    return { ok: true };
  },
  apply(room, team) {
    const mine = Number(team.purseLakhs) || 0;
    const richer = rivals(room, team).filter((f) => (Number(f.purseLakhs) || 0) > mine);
    const shares = allocateRichestFirst(richer, POWER_RIVAL_TAKE_CAP, 5);
    const hits = [];
    let total = 0;
    for (const f of richer) {
      const paid = transfer(room, f, team, shares.get(f.key) || 0);
      if (paid > 0) {
        total += paid;
        hits.push({ name: f.name, paid, banned: isBanned(f) });
      }
    }
    return {
      ok: true,
      effect: "ghamand_tax",
      total,
      hits,
      message: `${displayName(team)} used Ghamand Tax, richer teams paid them ${total} points`,
    };
  },
});

definePower({
  id: "rakhi_ka_swayamvar",
  name: "Rakhi Ka Swayamvar",
  description: "Rivals pay 3 points (or less in bigger games, total asked at most 15) or sit out the next lot. Timeout defaults to refuse.",
  canUse(room, team) {
    if (!rivals(room, team).length) return { ok: false, error: "There is no rival to invite." };
    return { ok: true };
  },
  apply(room, team) {
    const others = rivals(room, team);
    const payAmount = rakhiPayAmount(others.length);
    const options = others.map((f) => ({
      key: f.key,
      name: f.name,
      character: displayName(f),
    }));
    return {
      ok: true,
      effect: "rakhi_ka_swayamvar",
      wait: {
        kind: "rakhi_choices",
        actorKey: team.key,
        actorName: team.name,
        powerId: "rakhi_ka_swayamvar",
        powerName: "Rakhi Ka Swayamvar",
        endsAfterMs: RAKHI_CHOICE_MS,
        options,
        payAmount,
        defaultOnTimeout: "refuse",
        prompt: `Pay ${payAmount} points, or refuse and sit out the next lot.`,
      },
      message: `${displayName(team)} used Rakhi Ka Swayamvar, rivals must pay ${payAmount} points or refuse`,
    };
  },
  resolve(room, team, payload = {}) {
    const choosers = payload.choices || {};
    const paidNames = [];
    const refusedNames = [];
    const others = rivals(room, team);
    const payAmount = Number((room.powerWait && room.powerWait.payAmount) || payload.payAmount) || rakhiPayAmount(others.length);
    for (const f of others) {
      const choice = choosers[f.key] || "refuse";
      const canPay = (Number(f.purseLakhs) || 0) >= payAmount;
      if (choice === "pay" && canPay) {
        transfer(room, f, team, payAmount);
        paidNames.push(f.name);
      } else {
        // Timeout, explicit refuse, and "pay" with fewer than the asked points
        // all sit out the NEXT lot only (never a match-fixing ban).
        f.rakhiBlockLot = (room.lotId || 0) + 1;
        refusedNames.push(f.name);
      }
    }
    const bits = [];
    if (paidNames.length) bits.push(`${paidNames.join(", ")} paid ${payAmount} points`);
    if (refusedNames.length) bits.push(`${refusedNames.join(", ")} refused and will miss the next lot`);
    return {
      ok: true,
      effect: "rakhi_ka_swayamvar",
      message: `${displayName(team)} used Rakhi Ka Swayamvar, ${bits.join("; ") || "no one answered"}`,
    };
  },
});

definePower({
  id: "travis_kelce_trade",
  name: "Travis Kelce Trade",
  description: "Swap a recently sold rival player with one of yours in the same role.",
  canUse(room, team) {
    const targets = lastSoldRivalTargets(room, team);
    const rolesIHave = new Set((team.squad || []).map((s) => s.player.role));
    const options = targets.filter((t) => rolesIHave.has(t.player.role));
    if (!options.length) {
      return { ok: false, error: "No recently sold rival player matches a role you already have." };
    }
    return { ok: true };
  },
  apply(room, team) {
    const rolesIHave = new Set((team.squad || []).map((s) => s.player.role));
    const options = lastSoldRivalTargets(room, team).filter((t) => rolesIHave.has(t.player.role));
    const own = (team.squad || []).map((s) => ({
      playerId: s.player.id,
      player: s.player,
      priceLakhs: s.priceLakhs,
    }));
    return {
      ok: true,
      effect: "travis_kelce_trade",
      wait: {
        kind: "pick_swap",
        actorKey: team.key,
        actorName: team.name,
        powerId: "travis_kelce_trade",
        powerName: "Travis Kelce Trade",
        endsAfterMs: POWER_PICK_MS,
        options,
        own,
        prompt: "Pick a rival, then your player in the same role.",
      },
      message: `${displayName(team)} used Travis Kelce Trade and is arranging a swap`,
    };
  },
  resolve(room, team, payload = {}) {
    const rolesIHave = new Set((team.squad || []).map((s) => s.player.role));
    const options = lastSoldRivalTargets(room, team).filter((t) => rolesIHave.has(t.player.role));
    const choice = options.find((o) => o.playerId === payload.playerId);
    if (!choice) return { ok: false, error: "That rival player is not available." };
    const mine = (team.squad || []).find((s) => s.player.id === payload.swapPlayerId);
    if (!mine) return { ok: false, error: "Pick one of your own players." };
    if (mine.player.role !== choice.player.role) {
      return { ok: false, error: "The swap must be the same role." };
    }
    const found = playerStillOnSquad(room, choice.playerId);
    if (!found) return { ok: false, error: "That player is no longer on a squad." };
    const rival = found.team;
    const theirSlot = removePlayerFromSquad(rival, choice.playerId) || found.slot;
    const mySlot = removePlayerFromSquad(team, mine.player.id) || mine;
    team.squad = team.squad || [];
    rival.squad = rival.squad || [];
    // An all-rounder (Rapid, Bullet) takes over the batting or bowling spot of the player he replaces.
    team.squad.push({ player: theirSlot.player, priceLakhs: theirSlot.priceLakhs, ...(mySlot.slot ? { slot: mySlot.slot } : {}) });
    rival.squad.push({ player: mySlot.player, priceLakhs: mySlot.priceLakhs, ...(theirSlot.slot ? { slot: theirSlot.slot } : {}) });
    retagSoldLog(room, theirSlot.player.id, { buyerName: team.name, short: team.name, characterId: characterIdOf(team.franchise) });
    retagSoldLog(room, mySlot.player.id, { buyerName: rival.name, short: rival.name, characterId: characterIdOf(rival.franchise) });
    return {
      ok: true,
      effect: "travis_kelce_trade",
      message: `${displayName(team)} used Travis Kelce Trade and swapped ${mine.player.name} for ${theirSlot.player.name} with ${rival.name}`,
    };
  },
});

definePower({
  id: "kahan_hai_points",
  name: "Aap Points Dijiye",
  description: "The richest rival (random tie-break) hands you 10 points.",
  canUse(room, team) {
    if (!rivals(room, team).length) return { ok: false, error: "There is no other team to ask." };
    return { ok: true };
  },
  apply(room, team) {
    const others = rivals(room, team);
    if (!others.length) return { ok: false, error: "There is no other team to ask." };
    let max = Math.max(...others.map((f) => Number(f.purseLakhs) || 0));
    const tied = others.filter((f) => (Number(f.purseLakhs) || 0) === max);
    const donor = tied[room.rng.int(tied.length)];
    const paid = transfer(room, donor, team, 10);
    return {
      ok: true,
      effect: "kahan_hai_points",
      donorName: donor.name,
      paid,
      message: `${displayName(team)} used Aap Points Dijiye, ${donor.name} gave them ${paid} points`,
    };
  },
});

definePower({
  id: "big_red_button",
  name: "Big Red Button",
  description: "Wipe 2 random players from a rival (or fewer if the squad is smaller) and refund half their purchase prices.",
  canUse(room, team) {
    const opts = rivals(room, team).filter((f) => (f.squad || []).length >= 1);
    if (!opts.length) return { ok: false, error: "No rival has a player to wipe." };
    return { ok: true };
  },
  apply(room, team) {
    const options = rivals(room, team)
      .filter((f) => (f.squad || []).length >= 1)
      .map((f) => ({
        key: f.key,
        name: f.name,
        teamName: f.name,
        character: displayName(f),
        squadSize: (f.squad || []).length,
        wipe: Math.min(BIG_RED_WIPE, (f.squad || []).length),
      }));
    return {
      ok: true,
      effect: "big_red_button",
      wait: {
        kind: "pick_team",
        actorKey: team.key,
        actorName: team.name,
        powerId: "big_red_button",
        powerName: "Big Red Button",
        endsAfterMs: POWER_PICK_MS,
        options,
        prompt: "Pick a rival to wipe. Two random players (or fewer if the squad is smaller) will be removed.",
      },
      message: `${displayName(team)} used Big Red Button and is choosing a target`,
    };
  },
  resolve(room, team, payload = {}) {
    const target = room.findByKey(payload.targetKey || payload.targetId);
    if (!target || target.key === team.key || isOut(target)) return { ok: false, error: "Pick a live rival." };
    const squad = [...(target.squad || [])];
    const wipeN = Math.min(BIG_RED_WIPE, squad.length);
    if (wipeN <= 0) return { ok: false, error: "That squad is too small to wipe." };
    const shuffled = [...squad];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = room.rng.int(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const wiped = shuffled.slice(0, wipeN);
    const wipeIds = new Set(wiped.map((s) => s.player.id));
    for (const id of wipeIds) removePlayerFromSquad(target, id);
    const names = [];
    for (const slot of wiped) {
      names.push(slot.player.name);
      retagSoldLog(room, slot.player.id, { wiped: true });
      if (typeof room.returnPlayerToPool === "function") {
        room.returnPlayerToPool(slot.player);
      } else if (typeof room.retirePlayer === "function") {
        room.retirePlayer(slot.player);
      } else {
        if (room.soldIds && room.soldIds.delete) room.soldIds.delete(slot.player.id);
        if (!room.retiredIds) room.retiredIds = new Set();
        room.retiredIds.add(slot.player.id);
        room.queue = (room.queue || []).filter((p) => p && p.id !== slot.player.id);
      }
    }
    const wipedCost = wiped.reduce((s, slot) => s + (Number(slot.priceLakhs) || 0), 0);
    const refund = Math.round(wipedCost / 2);
    credit(room, target, refund);
    return {
      ok: true,
      effect: "big_red_button",
      wiped: names,
      refund,
      message: `${displayName(team)} used Big Red Button on ${target.name}, wiped ${names.join(", ") || "nobody"} and refunded ${refund} points`,
    };
  },
});

function publicPower(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = raw.id || raw.powerId;
  if (!id) return null;
  const impl = POWERS[id];
  if (!impl) return null;
  const usesRaw = Number(raw.uses);
  const uses = Number.isFinite(usesRaw) ? Math.max(0, Math.round(usesRaw)) : 1;
  const params = raw.params && typeof raw.params === "object" ? { ...raw.params } : {};
  return {
    id: impl.id,
    name: String(raw.name || impl.name || impl.id),
    description: String(raw.description || impl.description || ""),
    shortDesc: String(raw.shortDesc || impl.shortDesc || ""),
    funnyDesc: String(raw.funnyDesc || impl.funnyDesc || ""),
    uses,
    params,
    usesNextLotSlot: Boolean(impl.usesNextLotSlot),
  };
}

function getPowerImpl(id) {
  return (id && POWERS[id]) || null;
}

function canUsePower(room, team, power) {
  if (!team) return { ok: false, error: "No team." };
  const def = publicPower(power) || publicPower(team.franchise && team.franchise.power);
  if (!def) return { ok: false, error: "This character has no power." };
  const impl = getPowerImpl(def.id);
  if (!impl) return { ok: false, error: "Unknown power." };
  if (typeof impl.canUse === "function") return impl.canUse(room, team, def.params || {});
  return { ok: true };
}

function applyPower(room, team, power) {
  if (!team) return { ok: false, error: "No team." };
  const def = publicPower(power) || publicPower(team.franchise && team.franchise.power);
  if (!def) return { ok: false, error: "This character has no power." };
  const impl = getPowerImpl(def.id);
  if (!impl || typeof impl.apply !== "function") {
    return { ok: false, error: "Unknown power." };
  }
  return impl.apply(room, team, def.params || {});
}

function resolvePower(room, team, powerId, payload) {
  const impl = getPowerImpl(powerId);
  if (!impl || typeof impl.resolve !== "function") {
    return { ok: false, error: "This power does not need a follow-up." };
  }
  return impl.resolve(room, team, payload || {});
}

function slotOpen(room, powerId) {
  if (usesNextLotSlot(powerId)) {
    return !(room.pendingLotEffects && room.pendingLotEffects.powerLocked);
  }
  return !room.lotPowerUsed;
}

function listValidCopyPowers(room, team) {
  const myId = (team.franchise && (team.franchise.power && team.franchise.power.id)) || "what_do_you_even_do";
  const out = [];
  for (const def of catPowerDefs()) {
    if (!def.powerId || def.powerId === myId || def.powerId === "what_do_you_even_do") continue;
    if (!slotOpen(room, def.powerId)) continue;
    const gate = canUsePower(room, team, def);
    if (gate.ok) out.push(def);
  }
  return out;
}

function usesNextLotSlot(powerId) {
  const impl = getPowerImpl(powerId);
  return Boolean(impl && impl.usesNextLotSlot);
}

module.exports = {
  POWER_REVEAL_MS,
  POWER_PICK_MS,
  RAKHI_CHOICE_MS,
  DOLLY_DISCONNECT_MS,
  CHAI_BREAK_MS,
  POWER_RIVAL_TAKE_CAP,
  MUTE_MARKUP,
  BROADCAST_LOTS,
  CHAI_PEEK_COUNT,
  BIG_RED_WIPE,
  rakhiPayAmount,
  mutePrice,
  maskPeekPreview,
  POWERS,
  publicPower,
  getPowerImpl,
  applyPower,
  canUsePower,
  resolvePower,
  listValidCopyPowers,
  usesNextLotSlot,
  slotOpen,
  hiddenNomineePlaceholder,
  displayName,
  isBanned,
  isOut,
  isBidBlocked,
  credit,
  debit,
  maybeBanBrokeIncomplete,
  banBrokeIncompleteTeams,
  transfer,
  removePlayerFromSquad,
  retagSoldLog,
  lastSoldRivalTargets,
  peekNextPlayers,
  liveTeams,
  rivals,
  characterIdOf,
};
