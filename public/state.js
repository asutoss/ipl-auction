(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.IplState = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const DEFAULT_QUOTA = { BAT: 4, WK: 1, AR: 2, BOWL: 4 };
  const DEFAULT_CFG = Object.freeze({
    roles: ["BAT", "WK", "AR", "BOWL"],
    flex: "AR",
    noun: "all-rounder",
    slotsText: "batting or bowling",
    slotStat: null,
    plural: "pts",
    singular: "pt",
  });
  let cfg = DEFAULT_CFG;

  /**
   * Roles, the flex role and the currency words come from the room's mode and
   * theme pack. Without a pack mode (IPL) everything stays as it always was.
   */
  function configure(mode, pack) {
    const roles = mode && Array.isArray(mode.roleIds) && mode.roleIds.length ? mode.roleIds.slice() : DEFAULT_CFG.roles;
    const cur = pack && pack.id !== "ipl" && pack.currency ? pack.currency : null;
    cfg = {
      roles,
      flex: (mode && mode.flexRole) || DEFAULT_CFG.flex,
      noun: mode && mode.flexNoun ? String(mode.flexNoun).toLowerCase() : DEFAULT_CFG.noun,
      slotsText: mode && mode.flexSlotsText ? String(mode.flexSlotsText).toLowerCase() : DEFAULT_CFG.slotsText,
      slotStat: (mode && mode.slotStat) || null,
      plural: cur ? (cur.short || cur.name) : DEFAULT_CFG.plural,
      singular: cur ? cur.singular : DEFAULT_CFG.singular,
    };
    return cfg;
  }

  function zeroRoles() {
    return Object.fromEntries(cfg.roles.map((r) => [r, 0]));
  }

  /** Rapid and Bullet: one all-rounder can fill a batting or bowling spot (server sends arOpen for those modes only). */
  function isFlexAR(you) {
    return Boolean(you && you.arOpen !== undefined);
  }

  function flexOf(state) {
    const f = state && state.mode && state.mode.flexAR;
    return f && Array.isArray(f.slots) && f.slots.length ? f : null;
  }

  function slotCounts(you, role) {
    const have = (you && you.roleCounts && role) ? (you.roleCounts[role] || 0) : 0;
    const flexAr = role === cfg.flex && isFlexAR(you);
    const remaining = flexAr
      ? (you.arOpen ? 1 : 0)
      : ((you && you.remainingQuota && role) ? (you.remainingQuota[role] || 0) : 0);
    const cap = have + remaining;
    const squadHave = you && you.squad ? you.squad.length : 0;
    const squadLeft = you && you.remainingQuota
      ? Object.values(you.remainingQuota).reduce((s, v) => s + (Number(v) || 0), 0)
      : 0;
    const squadCap = squadHave + squadLeft;
    return { have, cap, remaining, squadHave, squadCap, squadLeft };
  }

  function formatPoints(n) {
    const v = Number(n) || 0;
    return `${v} ${v === 1 ? cfg.singular : cfg.plural}`;
  }

  /**
   * The nominee's role, or null when the client cannot know it: Prabhas's
   * Adipurush VFX masks the player (role "???") for everyone but him. The
   * server still enforces role quotas, so the client must not guess.
   */
  function knownRole(auction) {
    const role = auction && auction.nominee && auction.nominee.role;
    return cfg.roles.includes(role) ? role : null;
  }

  /** Points to keep back after this bid: 1 per slot still needed after this player. */
  function reserveAfter(you, auction) {
    const needed = { ...zeroRoles(), ...((you && you.remainingQuota) || {}) };
    const role = knownRole(auction);
    if (role === cfg.flex && isFlexAR(you)) {
      const open = (you.arSlots || []).find((r) => (needed[r] || 0) > 0);
      if (open) needed[open] -= 1;
    } else if (role) needed[role] = Math.max(0, (needed[role] || 0) - 1);
    const total = cfg.roles.reduce((sum, r) => sum + Math.max(0, needed[r] || 0), 0);
    return role ? total : Math.max(0, total - 1);
  }

  function bidBlockReason(you, auction, amount) {
    if (!you || !auction) return "You cannot bid right now.";
    if (you.banned) return "You are banned for match fixing.";
    if (you.eliminated) return "You are eliminated.";
    const role = knownRole(auction);
    const slots = slotCounts(you, role);
    if (you.complete || slots.squadLeft <= 0) {
      return `Squad full (${slots.squadHave}/${slots.squadCap} spots)`;
    }
    if (role === cfg.flex && isFlexAR(you) && slots.remaining <= 0) {
      return you.hasAR ? `You already have your one ${cfg.noun}.` : `No ${cfg.slotsText} spot is free for ${/^[aeiou]/.test(cfg.noun) ? "an" : "a"} ${cfg.noun}.`;
    }
    if (role && slots.remaining <= 0) {
      return `Squad full (${slots.have}/${slots.cap} ${role} spots)`;
    }
    const bid = amount != null ? Number(amount) : Number(auction.minBidLakhs != null ? auction.minBidLakhs : auction.currentBidLakhs);
    const purse = Number(you.purseLakhs) || 0;
    if (Number.isFinite(bid) && bid > purse) {
      return `Not enough balance (need ${formatPoints(bid)}, have ${formatPoints(purse)})`;
    }
    const reserve = reserveAfter(you, auction);
    if (Number.isFinite(bid) && purse - bid < reserve) {
      return `Not enough balance (need ${formatPoints(bid + reserve)} to bid and fill remaining spots, have ${formatPoints(purse)})`;
    }
    if (auction.currentBidderName === you.name) return "You have the leading bid.";
    return null;
  }

  function decorateAuctionYou(state) {
    const a = state.auction;
    const you = state.you;
    if (!a) return;
    a.stillIn = (a.stillIn || []).map((t) => ({ ...t, isYou: Boolean(you && t.name === you.name) }));
    // Mirror the server: nobody can bid or opt out while a power is on screen.
    if (state.powerReveal || state.powerWait) {
      a.youCanBid = false;
      a.youCanOptOut = false;
      a.youReason = state.powerReveal ? "A power is being revealed." : "A power is waiting for a choice.";
      return;
    }
    if (state.playerIntro || a.playerIntro || state.playerIntroUntil) {
      a.youCanBid = false;
      a.youCanOptOut = false;
      a.youReason = "Wait for the player to be introduced.";
      if (!you) return;
      return;
    }
    if (!you) return;
    const mine = a.stillIn.find((t) => t.isYou);
    if (a.currentBidderName === you.name) {
      a.youCanBid = false;
      a.youCanOptOut = false;
      a.youReason = "You have the leading bid.";
    } else if (!mine) {
      a.youCanBid = false;
      a.youCanOptOut = false;
      const lockedSelf = Boolean(a.lockFlip && (a.lockFlip.byName === you.name || a.lockFlip.byKey === you.key));
      const blocked = bidBlockReason(you, a, a.minBidLakhs);
      if (lockedSelf) a.youReason = "You locked this lot and are out of bidding.";
      else if (blocked && !/leading bid/i.test(blocked)) a.youReason = blocked;
      else a.youReason = "You are not in the running for this player.";
    } else {
      const amount = a.minBidLakhs != null ? a.minBidLakhs : (Number(a.currentBidLakhs) || 0) + 1;
      const blocked = bidBlockReason(you, a, amount);
      const canVol = canVoluntaryBid(you, a);
      const canPay = canVol && canAffordAmount(you, a, amount);
      a.youCanBid = canPay;
      a.youCanOptOut = true;
      a.youReason = canPay ? null : (blocked || a.youReason || "You cannot bid right now.");
    }
  }

  function recomputeTeam(team, quotas, squadSize, flex) {
    if (!team) return team;
    const q = quotas || DEFAULT_QUOTA;
    const have = zeroRoles();
    let overseas = 0;
    const loose = [];
    for (const s of team.squad || []) {
      if (have[s.player.role] != null) have[s.player.role] += 1;
      if (flex && s.player.role === cfg.flex) {
        if (flex.slots.includes(s.slot)) have[s.slot] += 1;
        else loose.push(s);
      }
      if (s.player.overseas) overseas += 1;
      s.isCaptain = team.captainId && s.player.id === team.captainId;
    }
    // An all-rounder with no slot yet (older delta) takes the default spot, as the server does.
    for (const s of loose) {
      const open = flex.slots.filter((r) => (q[r] || 0) - (have[r] || 0) > 0);
      if (!open.length) continue;
      let slot = open[0];
      if (open.length > 1 && cfg.slotStat) {
        const stat = (r) => Number(s.player.stats && s.player.stats[cfg.slotStat[r]]) || 0;
        const best = [...open].sort((a, b) => stat(b) - stat(a) || ((q[b] || 0) - (have[b] || 0)) - ((q[a] || 0) - (have[a] || 0)));
        slot = best[0];
      } else if (open.length > 1) {
        const bat = Number(s.player.batting) || 0;
        const bowl = Number(s.player.bowling) || 0;
        if (bat !== bowl) slot = bowl > bat ? "BOWL" : "BAT";
        else {
          const lb = (q.BAT || 0) - (have.BAT || 0);
          const lw = (q.BOWL || 0) - (have.BOWL || 0);
          slot = lb !== lw ? (lb > lw ? "BAT" : "BOWL") : "BOWL";
        }
      }
      s.slot = slot;
      have[slot] += 1;
    }
    if (flex) {
      const hasAR = have[cfg.flex] > 0;
      const open = flex.slots.filter((r) => (q[r] || 0) - (have[r] || 0) > 0);
      team.hasAR = hasAR;
      team.arSlots = open;
      team.arOpen = have[cfg.flex] < (flex.max || 1) && open.length > 0;
    }
    team.roleCounts = have;
    team.overseasCount = overseas;
    team.remainingQuota = {};
    for (const k of Object.keys(q)) team.remainingQuota[k] = Math.max(0, q[k] - (have[k] || 0));
    const need = Object.keys(q).reduce((s, k) => s + Math.max(0, q[k] - (have[k] || 0)), 0);
    team.complete = need === 0;
    return team;
  }

  function findTeam(state, name) {
    if (!name) return null;
    const list = state.franchises || [];
    return list.find((f) => f.name === name || f.key === name) || null;
  }

  function syncYou(state) {
    if (!state.you) return;
    const live = findTeam(state, state.you.name);
    if (live) state.you = { ...live, isYou: true };
  }

  function appendPrepFeed(state, entry) {
    if (!state || !entry) return;
    state.prepFeed = state.prepFeed || [];
    const key = `${entry.at || ""}:${entry.message || ""}:${entry.kind || ""}:${entry.name || ""}`;
    if (state.prepFeed.some((e) => `${e.at || ""}:${e.message || ""}:${e.kind || ""}:${e.name || ""}` === key)) return;
    state.prepFeed.push(entry);
    if (state.prepFeed.length > 40) state.prepFeed = state.prepFeed.slice(-40);
  }

  const BID_STEPS = [1, 2, 5];
  const ROLE_ORDER = ["BAT", "WK", "AR", "BOWL"];

  function canVoluntaryBid(you, auction) {
    if (!you || !auction) return false;
    if (you.eliminated || you.complete) return false;
    const role = knownRole(auction);
    if (role === cfg.flex && isFlexAR(you)) return Boolean(you.arOpen);
    if (role && you.remainingQuota && (you.remainingQuota[role] || 0) <= 0) return false;
    return true;
  }

  function canAffordAmount(you, auction, amount) {
    if (!canVoluntaryBid(you, auction)) return false;
    const bid = Number(amount);
    if (!Number.isFinite(bid) || bid > you.purseLakhs) return false;
    return you.purseLakhs - bid >= reserveAfter(you, auction);
  }

  function bidChoices(state) {
    const a = state && state.auction;
    const you = state && state.you;
    const paused = Boolean(state && (state.paused || state.powerReveal || state.playerIntro || (state.auction && state.auction.playerIntro)));
    const steps = (a && a.bidSteps && a.bidSteps.length) ? a.bidSteps : BID_STEPS;
    const current = a ? Number(a.currentBidLakhs) || 0 : 0;
    const canBid = Boolean(a && you && a.youCanBid && canVoluntaryBid(you, a));
    const options = steps.map((step) => {
      const amount = current + step;
      const affordable = canBid && canAffordAmount(you, a, amount);
      return {
        step,
        amount,
        label: `${amount} ${amount === 1 ? cfg.singular : cfg.plural}`,
        affordable,
        show: affordable,
        enabled: affordable && !paused,
      };
    });
    return {
      current,
      options,
      canBid,
      canOptOut: Boolean(a && a.youCanOptOut && !paused),
      youReason: (a && a.youReason) || null,
      paused,
    };
  }

  function applyTeamPatches(state, evt) {
    if (!state || !evt) return;
    const quotas = state.quotas || DEFAULT_QUOTA;
    const squadSize = state.squadSize || 11;
    if (Array.isArray(evt.teams)) {
      for (const patch of evt.teams) {
        if (!patch || !patch.name) continue;
        const team = findTeam(state, patch.name);
        if (!team) continue;
        if (patch.purseLakhs != null) team.purseLakhs = patch.purseLakhs;
        if (Array.isArray(patch.squad)) team.squad = patch.squad;
        if (Object.prototype.hasOwnProperty.call(patch, "captainId")) team.captainId = patch.captainId;
        if (Object.prototype.hasOwnProperty.call(patch, "formPct")) team.formPct = patch.formPct;
        if (patch.eliminated != null) team.eliminated = Boolean(patch.eliminated);
        if (patch.banned != null) team.banned = Boolean(patch.banned);
        recomputeTeam(team, quotas, squadSize, flexOf(state));
        if (patch.roleCounts) team.roleCounts = patch.roleCounts;
        if (patch.remainingQuota) team.remainingQuota = patch.remainingQuota;
        if (patch.arOpen !== undefined) team.arOpen = Boolean(patch.arOpen);
        if (patch.arSlots) team.arSlots = patch.arSlots;
        if (patch.hasAR !== undefined) team.hasAR = Boolean(patch.hasAR);
        if (patch.complete != null) team.complete = Boolean(patch.complete);
        if (patch.overseasCount != null) team.overseasCount = patch.overseasCount;
      }
    }
    if (evt.lotSnapshot && state.auction) {
      state.auction.lotSnapshot = evt.lotSnapshot;
    }
    if (Array.isArray(evt.wipedPlayerIds) && evt.wipedPlayerIds.length && Array.isArray(state.soldLog)) {
      const ids = new Set(evt.wipedPlayerIds);
      for (const entry of state.soldLog) {
        if (entry && entry.player && ids.has(entry.player.id)) entry.wiped = true;
      }
    }
    if (Array.isArray(evt.soldLogUpdates) && evt.soldLogUpdates.length && Array.isArray(state.soldLog)) {
      const byId = new Map();
      for (const u of evt.soldLogUpdates) {
        if (u && u.playerId) byId.set(String(u.playerId), u);
      }
      for (const entry of state.soldLog) {
        const id = entry && entry.player && entry.player.id;
        const u = id != null ? byId.get(String(id)) : null;
        if (!u) continue;
        if (Object.prototype.hasOwnProperty.call(u, "buyerName")) entry.buyerName = u.buyerName;
        if (Object.prototype.hasOwnProperty.call(u, "short")) entry.short = u.short;
        if (Object.prototype.hasOwnProperty.call(u, "characterId")) entry.characterId = u.characterId;
        if (u.wiped) entry.wiped = true;
      }
    }
    syncYou(state);
  }

  function applyDelta(state, evt) {
    if (!state || !evt) return state;
    const quotas = state.quotas || DEFAULT_QUOTA;
    const squadSize = state.squadSize || 11;
    switch (evt.type) {
      case "bid": {
        if (!state.auction) state.auction = {};
        state.auction.currentBidLakhs = evt.currentBidLakhs != null ? evt.currentBidLakhs : evt.amountLakhs;
        state.auction.currentBidderName = evt.currentBidderName || evt.bidderName;
        state.auction.currentBidderShort = evt.currentBidderShort || evt.bidderShort;
        state.auction.currentBidderColor = evt.currentBidderColor || evt.bidderColor;
        state.auction.hasBidder = true;
        state.auction.endsAt = evt.endsAt;
        state.auction.stillIn = evt.stillIn || state.auction.stillIn;
        if (evt.minBidLakhs != null) state.auction.minBidLakhs = evt.minBidLakhs;
        if (evt.incrementLakhs != null) state.auction.incrementLakhs = evt.incrementLakhs;
        state.auction.isDefaultBidLeading = Boolean(evt.isDefaultBidLeading);
        // Jay Shah's script fee moves a point between two purses on a bid.
        if (Array.isArray(evt.teams)) {
          applyTeamPatches(state, evt);
          syncYou(state);
        }
        decorateAuctionYou(state);
        break;
      }
      case "optOut": {
        if (state.auction) {
          state.auction.stillIn = evt.stillIn || state.auction.stillIn;
          decorateAuctionYou(state);
        }
        break;
      }
      case "lotStart": {
        state.phase = "auction";
        const next = { ...evt };
        delete next.type;
        state.auction = next;
        state.soldRevealUntil = null;
        state.lastTeamFill = null;
        state.lastTeamFillUntil = null;
        state.playerIntro = evt.playerIntro || null;
        state.playerIntroUntil = evt.playerIntro && evt.playerIntro.endsAt ? evt.playerIntro.endsAt : null;
        decorateAuctionYou(state);
        break;
      }
      case "playerIntroEnded": {
        state.playerIntro = null;
        state.playerIntroUntil = null;
        if (state.auction) {
          state.auction.playerIntro = null;
          if (evt.endsAt || evt.auctionEndsAt) state.auction.endsAt = evt.auctionEndsAt || evt.endsAt;
          if (evt.timerMs != null) state.auction.timerMs = evt.timerMs;
        }
        decorateAuctionYou(state);
        break;
      }
      case "resultsReveal": {
        state.phase = "results";
        state.resultsReveal = {
          ...(state.resultsReveal || {}),
          revealedCount: evt.revealedCount,
          total: evt.total,
          complete: Boolean(evt.complete),
          skipped: Boolean(evt.skipped),
          nextAt: evt.nextAt || null,
          stage: evt.stage || (evt.complete ? "done" : (state.resultsReveal && state.resultsReveal.stage) || "standings"),
          holdCount: evt.holdCount != null ? evt.holdCount : (state.resultsReveal && state.resultsReveal.holdCount),
          final: evt.final !== undefined ? evt.final : (state.resultsReveal && state.resultsReveal.final) || null,
        };
        break;
      }
      case "sold": {
        const team = findTeam(state, evt.buyerName);
        if (team) {
          team.purseLakhs = evt.purseLakhs;
          team.squad = team.squad || [];
          const already = evt.player && team.squad.some((s) => s.player && s.player.id === evt.player.id);
          if (!already) team.squad.push({ player: evt.player, priceLakhs: evt.priceLakhs, isCaptain: false, ...(evt.slot ? { slot: evt.slot } : {}) });
          recomputeTeam(team, quotas, squadSize, flexOf(state));
        }
        syncYou(state);
        state.lastEvent = evt;
        state.auction = null;
        state.playerIntro = null;
        state.playerIntroUntil = null;
        state.soldRevealUntil = evt.revealUntil || null;
        state.slotChoice = evt.slotChoice || null;
        state.soldLog = state.soldLog || [];
        state.soldLog.push(evt);
        break;
      }
      case "unsold":
      case "skipped":
        state.lastEvent = evt;
        state.auction = null;
        state.playerIntro = null;
        state.playerIntroUntil = null;
        if (evt.revealUntil) state.soldRevealUntil = evt.revealUntil;
        break;
      case "eliminated": {
        const team = findTeam(state, evt.name);
        if (team) {
          team.eliminated = true;
          team.eliminatedReason = evt.reason;
        }
        if (state.you && state.you.name === evt.name) {
          state.you.eliminated = true;
          state.you.eliminatedReason = evt.reason;
        }
        state.eliminationLog = state.eliminationLog || [];
        state.eliminationLog.push(evt);
        state.lastEvent = evt;
        break;
      }
      case "captain": {
        const team = findTeam(state, evt.name);
        if (team) {
          team.captainId = evt.captainId;
          if (Object.prototype.hasOwnProperty.call(evt, "captainBonus")) team.captainBonus = evt.captainBonus;
          if (Object.prototype.hasOwnProperty.call(evt, "captainBonusPct")) team.captainBonusPct = evt.captainBonusPct;
          if (Object.prototype.hasOwnProperty.call(evt, "captainBonusLabel")) team.captainBonusLabel = evt.captainBonusLabel;
          recomputeTeam(team, quotas, squadSize, flexOf(state));
        }
        syncYou(state);
        state.captainsPending = (state.captainsPending || []).filter((p) => p.name !== evt.name);
        if (evt.feed) appendPrepFeed(state, evt.feed);
        else if (evt.message) appendPrepFeed(state, evt);
        break;
      }
      case "presence": {
        const team = findTeam(state, evt.name);
        if (team) team.connected = evt.connected;
        if (evt.hostName) state.hostName = evt.hostName;
        syncYou(state);
        break;
      }
      case "booster": {
        const team = findTeam(state, evt.name);
        if (team) {
          if (evt.purseLakhs != null) team.purseLakhs = evt.purseLakhs;
          team.boosters = team.boosters || [];
          if (evt.booster && !team.boosters.some((b) => b.id === evt.booster.id)) {
            team.boosters.push(evt.booster);
          }
        }
        syncYou(state);
        if (evt.feed) appendPrepFeed(state, evt.feed);
        else if (evt.message) appendPrepFeed(state, evt);
        break;
      }
      case "paused": {
        state.paused = true;
        state.pausedBy = evt.byName;
        state.pauseRemainingMs = evt.remainingMs;
        break;
      }
      case "slotChosen": {
        // The all-rounder's buyer placed him (or the default applied): the squad patch carries the final slot.
        state.slotChoice = null;
        state.soldRevealUntil = evt.soldRevealUntil || null;
        applyTeamPatches(state, evt);
        break;
      }
      case "revealContinued": {
        state.soldRevealUntil = null;
        state.lastTeamFill = null;
        state.lastTeamFillUntil = null;
        break;
      }
      case "resumed": {
        state.paused = false;
        state.pausedBy = null;
        state.pauseRemainingMs = null;
        if (state.auction && (evt.auctionEndsAt || evt.endsAt)) {
          state.auction.endsAt = evt.auctionEndsAt || evt.endsAt;
        }
        if (evt.captainEndsAt) state.captainEndsAt = evt.captainEndsAt;
        if (Object.prototype.hasOwnProperty.call(evt, "soldRevealUntil")) {
          state.soldRevealUntil = evt.soldRevealUntil || null;
        } else if (!state.auction && evt.endsAt && !state.lastTeamFill) {
          state.soldRevealUntil = evt.endsAt;
        }
        if (Object.prototype.hasOwnProperty.call(evt, "lastTeamFillUntil")) {
          state.lastTeamFillUntil = evt.lastTeamFillUntil || null;
          if (state.lastTeamFill) state.lastTeamFill.endsAt = state.lastTeamFillUntil;
        } else if (evt.endsAt && state.lastTeamFill && !state.auction) {
          state.lastTeamFillUntil = evt.endsAt;
          state.lastTeamFill.endsAt = evt.endsAt;
        }
        if (Object.prototype.hasOwnProperty.call(evt, "playerIntroUntil")) {
          state.playerIntroUntil = evt.playerIntroUntil || null;
          if (state.playerIntro) state.playerIntro.endsAt = state.playerIntroUntil;
          if (state.auction && state.auction.playerIntro) state.auction.playerIntro.endsAt = state.playerIntroUntil;
        } else if (evt.endsAt && (state.playerIntro || (state.auction && state.auction.playerIntro))) {
          state.playerIntroUntil = evt.endsAt;
          if (state.playerIntro) state.playerIntro.endsAt = evt.endsAt;
          if (state.auction && state.auction.playerIntro) state.auction.playerIntro.endsAt = evt.endsAt;
        }
        if (evt.resultsReveal) state.resultsReveal = evt.resultsReveal;
        break;
      }
      case "powerReveal": {
        state.powerReveal = {
          teamId: evt.teamId,
          name: evt.name,
          characterId: evt.characterId,
          powerId: evt.powerId,
          powerName: evt.powerName,
          description: evt.description,
          color: evt.color,
          image: evt.image,
          endsAt: evt.endsAt,
          revealMs: evt.revealMs,
          message: evt.message || null,
          copiedPowerName: evt.copiedPowerName || null,
        };
        const revealTeam = findTeam(state, evt.name) || findTeam(state, evt.teamId);
        if (revealTeam) {
          if (evt.powerUsesLeft != null) revealTeam.powerUsesLeft = evt.powerUsesLeft;
          revealTeam.powerUsed = true;
          if (revealTeam.power) {
            revealTeam.power.usesLeft = revealTeam.powerUsesLeft;
            revealTeam.power.used = true;
          }
        }
        syncYou(state);
        break;
      }
      case "powerApplied": {
        state.powerReveal = null;
        applyTeamPatches(state, evt);
        applyLotEffects(state, evt);
        const appliedTeam = findTeam(state, evt.name) || findTeam(state, evt.teamId);
        if (appliedTeam) {
          if (evt.purseLakhs != null) appliedTeam.purseLakhs = evt.purseLakhs;
          if (evt.powerUsesLeft != null) appliedTeam.powerUsesLeft = evt.powerUsesLeft;
          appliedTeam.powerUsed = Boolean(evt.powerUsed) || appliedTeam.powerUsesLeft === 0;
          if (appliedTeam.power) {
            appliedTeam.power.usesLeft = appliedTeam.powerUsesLeft;
            appliedTeam.power.used = appliedTeam.powerUsed;
          }
        }
        if (state.auction && state.auction.lotSnapshot && appliedTeam) {
          const row = state.auction.lotSnapshot.find((r) => r.name === appliedTeam.name);
          if (row) {
            if (evt.purseLakhs != null) row.purseLakhs = evt.purseLakhs;
            row.powerUsed = true;
          }
        }
        if (state.auction && (evt.auctionEndsAt || evt.endsAt)) {
          state.auction.endsAt = evt.auctionEndsAt || evt.endsAt;
        }
        if (evt.captainEndsAt) state.captainEndsAt = evt.captainEndsAt;
        if (Object.prototype.hasOwnProperty.call(evt, "soldRevealUntil")) {
          state.soldRevealUntil = evt.soldRevealUntil || null;
        }
        if (evt.preview && state.you) state.you.samayPreview = evt.preview;
        if (evt.toast) state.powerToast = evt.toast;
        if (evt.message) {
          state.powerLog = state.powerLog || [];
          state.powerLog.push({ message: evt.message, at: Date.now() });
        }
        if (evt.waiting) {
          /* full powerWait arrives on the following powerWait / state snapshot */
        }
        syncYou(state);
        break;
      }
      case "powerWait": {
        state.powerReveal = null;
        state.powerWait = evt;
        if (evt.kind === "chai") {
          state.paused = true;
          state.pausedBy = evt.actorName;
          state.chaiBreak = true;
        }
        break;
      }
      case "powerChoice": {
        if (state.powerWait) {
          state.powerWait.youChoice = state.you && evt.name === state.you.name ? evt.choice : state.powerWait.youChoice;
        }
        break;
      }
      case "powerWaitEnded":
      case "chaiEnded": {
        state.powerWait = null;
        state.chaiBreak = false;
        applyTeamPatches(state, evt);
        applyLotEffects(state, evt);
        if (evt.type === "chaiEnded") {
          state.paused = false;
          state.pausedBy = null;
          state.pauseRemainingMs = null;
        }
        if (evt.toast) state.powerToast = evt.toast;
        if (state.auction && (evt.auctionEndsAt || evt.endsAt)) {
          state.auction.endsAt = evt.auctionEndsAt || evt.endsAt;
        }
        if (evt.captainEndsAt) state.captainEndsAt = evt.captainEndsAt;
        if (Object.prototype.hasOwnProperty.call(evt, "soldRevealUntil")) {
          state.soldRevealUntil = evt.soldRevealUntil || null;
        }
        break;
      }
      case "lastTeamFill": {
        state.phase = "auction";
        state.auction = null;
        state.soldRevealUntil = null;
        state.lastTeamFill = {
          buyerName: evt.buyerName,
          buyerShort: evt.buyerShort,
          characterId: evt.characterId,
          color: evt.color,
          color2: evt.color2,
          text: evt.text,
          entries: evt.entries || [],
          endsAt: evt.endsAt || null,
          revealMs: evt.revealMs,
          purseLakhs: evt.purseLakhs,
        };
        state.lastTeamFillUntil = evt.endsAt || evt.lastTeamFillUntil || null;
        state.lastEvent = evt;
        const team = findTeam(state, evt.buyerName);
        if (team) {
          team.squad = team.squad || [];
          for (const row of evt.entries || []) {
            const id = row.player && row.player.id;
            if (!id) continue;
            if (!team.squad.some((s) => s.player && s.player.id === id)) {
              team.squad.push({ player: row.player, priceLakhs: row.priceLakhs, isCaptain: false });
            }
          }
          if (evt.purseLakhs != null) team.purseLakhs = evt.purseLakhs;
          recomputeTeam(team, quotas, squadSize, flexOf(state));
        }
        state.soldLog = state.soldLog || [];
        for (const row of evt.entries || []) {
          if (!row.player) continue;
          if (!state.soldLog.some((s) => s.player && row.player && s.player.id === row.player.id)) {
            state.soldLog.push({ player: row.player, priceLakhs: row.priceLakhs, buyerName: evt.buyerName });
          }
        }
        syncYou(state);
        break;
      }
      case "lastTeamFillEnded": {
        state.lastTeamFill = null;
        state.lastTeamFillUntil = null;
        break;
      }
      case "poolTopUp":
      case "poolExhausted": {
        state.lastEvent = evt;
        break;
      }
      case "teamForm": {
        const formTeam = findTeam(state, evt.name);
        if (formTeam && evt.formPct != null) formTeam.formPct = evt.formPct;
        if (state.you && state.you.name === evt.name && evt.formPct != null) state.you.formPct = evt.formPct;
        if (state.auction && state.auction.lotSnapshot && evt.formPct != null) {
          const row = state.auction.lotSnapshot.find((r) => r.name === evt.name);
          if (row) row.formPct = evt.formPct;
        }
        syncYou(state);
        if (!evt.keepLastEvent) state.lastEvent = evt;
        break;
      }
      case "banned": {
        const bannedTeam = findTeam(state, evt.name);
        if (bannedTeam) {
          bannedTeam.banned = true;
          bannedTeam.eliminated = true;
          bannedTeam.eliminatedReason = "Banned for match fixing";
          bannedTeam.purseLakhs = 0;
        }
        if (state.auction && state.auction.lotSnapshot) {
          const row = state.auction.lotSnapshot.find((r) => r.name === evt.name);
          if (row) {
            row.banned = true;
            row.eliminated = true;
            row.purseLakhs = 0;
          }
        }
        break;
      }
      default:
        break;
    }
    if (Object.prototype.hasOwnProperty.call(evt, "lotPowerUsed")) {
      state.lotPowerUsed = Boolean(evt.lotPowerUsed);
    }
    if (evt.youPower && state.you) {
      state.you.canUsePower = Boolean(evt.youPower.canUsePower);
      state.you.canUsePowerReason = evt.youPower.canUsePowerReason || null;
      state.you.canUsePowerHint = evt.youPower.canUsePowerHint || null;
      if (evt.youPower.powerUsesLeft != null) state.you.powerUsesLeft = evt.youPower.powerUsesLeft;
      if (evt.youPower.powerUsed != null) state.you.powerUsed = Boolean(evt.youPower.powerUsed);
    }
    if (Array.isArray(evt.stillIn) && state.auction && evt.type !== "lotStart") {
      state.auction.stillIn = evt.stillIn;
    }
    // Any event can change who may bid (powers start or end, purses or squads
    // change), so re-derive your bid/opt-out eligibility after every delta.
    // Otherwise each client keeps whatever it last computed and players drift.
    if (state.phase === "auction" && state.auction) decorateAuctionYou(state);
    return state;
  }


  const LOW_BUDGET_FLOOR_PTS = 5;
  const MIN_START_BID_PTS = 1;

  function remainingOpenSpots(you) {
    if (!you || !you.remainingQuota) return 0;
    return Object.values(you.remainingQuota).reduce((s, v) => s + (Number(v) || 0), 0);
  }

  function isLowBudget(you) {
    if (!you || you.eliminated || you.banned || you.complete) return false;
    const purse = Number(you.purseLakhs) || 0;
    const left = remainingOpenSpots(you);
    if (left <= 0 || purse <= 0) return false;
    return purse <= Math.max(LOW_BUDGET_FLOOR_PTS, left * MIN_START_BID_PTS);
  }

  function lotEffectLines(auction) {
    const lines = [];
    if (auction && auction.broadcastActive) {
      const host = auction.broadcastHostName;
      const left = Number(auction.broadcastLotsLeft) || 0;
      const suffix = left > 1 ? ` (${left} lots)` : left === 1 ? " (last lot)" : "";
      lines.push({
        kind: "broadcast",
        text: (host ? `+1/bid to ${host}` : "+1/bid script fee") + suffix,
      });
    }
    return lines;
  }

  function applyLotEffects(state, evt) {
    if (!state || !state.auction || !evt) return;
    if (Object.prototype.hasOwnProperty.call(evt, "lockFlip")) state.auction.lockFlip = evt.lockFlip || null;
    if (Object.prototype.hasOwnProperty.call(evt, "broadcastActive")) state.auction.broadcastActive = Boolean(evt.broadcastActive);
    if (Object.prototype.hasOwnProperty.call(evt, "broadcastHostName")) state.auction.broadcastHostName = evt.broadcastHostName || null;
    if (Object.prototype.hasOwnProperty.call(evt, "broadcastLotsLeft")) state.auction.broadcastLotsLeft = Number(evt.broadcastLotsLeft) || 0;
    if (evt.currentBidLakhs != null) state.auction.currentBidLakhs = evt.currentBidLakhs;
    if (Object.prototype.hasOwnProperty.call(evt, "currentBidderName")) state.auction.currentBidderName = evt.currentBidderName || null;
    if (Object.prototype.hasOwnProperty.call(evt, "currentBidderShort")) state.auction.currentBidderShort = evt.currentBidderShort || null;
    if (Object.prototype.hasOwnProperty.call(evt, "currentBidderColor")) state.auction.currentBidderColor = evt.currentBidderColor || null;
    if (evt.hasBidder != null) state.auction.hasBidder = Boolean(evt.hasBidder);
    if (evt.minBidLakhs != null) state.auction.minBidLakhs = evt.minBidLakhs;
    if (evt.incrementLakhs != null) state.auction.incrementLakhs = evt.incrementLakhs;
    if (evt.stillIn) state.auction.stillIn = evt.stillIn;
    if (evt.isDefaultBidLeading != null) state.auction.isDefaultBidLeading = Boolean(evt.isDefaultBidLeading);
  }

  return { configure, applyDelta, decorateAuctionYou, recomputeTeam, flexOf, isFlexAR, canAffordAmount, canVoluntaryBid, bidChoices, bidBlockReason, slotCounts, findTeam, isLowBudget, remainingOpenSpots, lotEffectLines, applyLotEffects, LOW_BUDGET_FLOOR_PTS, MIN_START_BID_PTS };

});
