const { getPack, listPackIds, DEFAULT_PACK_ID } = require("./packs");

// Roles and modes come from the default theme pack (IPL). Other packs bring their own.
const DEFAULT_PACK = getPack(DEFAULT_PACK_ID);
const ROLES = DEFAULT_PACK.roles.map((r) => r.id);
const DEFAULT_ROLES = ROLES;
const ROLE_LABELS = Object.fromEntries(DEFAULT_PACK.roles.map((r) => [r.id, r.label]));

// Role labels for every ready pack, so messages name roles right in any theme.
for (const id of listPackIds()) {
  const pk = getPack(id);
  if (pk && pk.status === "ready") for (const r of pk.roles) if (!ROLE_LABELS[r.id]) ROLE_LABELS[r.id] = r.label;
}

function roleLabel(role) {
  return ROLE_LABELS[role] || "player";
}

function roleArticle(role) {
  const label = roleLabel(role);
  return /^[aeiou]/i.test(label) ? "an" : "a";
}

const QUOTA = { BAT: 4, WK: 1, AR: 2, BOWL: 4 };
const SQUAD_SIZE = 11;
const MAX_OVERSEAS = 4;
const MIN_START_BID = 1;
const MAX_START_BID = 5;
const BASE_PRICE_POINTS = MIN_START_BID; // reserve uses the minimum possible starting bid
const DEFAULT_PURSE_POINTS = 100;
const BID_STEPS = [1, 2, 5];
const DEFAULT_PURSE_LAKHS = DEFAULT_PURSE_POINTS; // amounts are in points
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 10;

const MODES = DEFAULT_PACK.modes;
const DEFAULT_MODE = DEFAULT_PACK.defaultMode;

/**
 * Role ids for a mode. IPL modes carry none and use the default four; other
 * packs list their own in `roleIds`, and name their flexible role in `flexRole`.
 */
function rolesOf(mode) {
  const m = mode == null ? null : resolveMode(mode);
  return (m && m.roleIds) || ROLES;
}

function flexRoleOf(mode) {
  const m = mode == null ? null : resolveMode(mode);
  return (m && m.flexRole) || "AR";
}

/** Words for the flexible role, so messages read right in each theme. */
function flexWords(mode) {
  const m = mode == null ? null : resolveMode(mode);
  const noun = (m && m.flexNoun) || "all-rounder";
  return { noun, article: /^[aeiou]/i.test(noun) ? "an" : "a", slots: (m && m.flexSlotsText) || "batting or bowling" };
}

/** Currency words for a mode ("points" by default). */
function currencyWords(mode) {
  const m = mode == null ? null : resolveMode(mode);
  const c = (m && m.currency) || {};
  return { plural: c.plural || "points", singular: c.singular || "point" };
}

function compositionLabel(mode) {
  const m = resolveMode(mode);
  return rolesOf(m)
    .filter((r) => (m.quota[r] || 0) > 0)
    .map((r) => `${m.quota[r]} ${r}`)
    .join(" · ");
}

/**
 * Small modes (Rapid, Bullet) let each team own one all-rounder, who fills
 * either a batting (BAT) or a bowling (BOWL) spot. Classical keeps its fixed
 * AR quota and returns null here.
 */
function flexAROf(mode) {
  const m = resolveMode(mode);
  if (!m || !m.flexAR || !(Number(m.flexAR.max) > 0)) return null;
  return { max: Math.floor(Number(m.flexAR.max)), slots: [...(m.flexAR.slots || ["BAT", "BOWL"])] };
}

function getMode(id, packId) {
  const key = String(id || "").toLowerCase().trim();
  if (packId && packId !== DEFAULT_PACK_ID) {
    const pack = getPack(packId);
    return (pack && pack.modes && pack.modes[key]) || null;
  }
  return MODES[key] || null;
}

function resolveModeId(mode) {
  if (typeof mode === "string" && MODES[mode]) return mode;
  if (mode && typeof mode === "object") {
    if (mode.id && MODES[mode.id]) return mode.id;
  }
  return DEFAULT_MODE;
}

function resolveMode(mode) {
  if (mode && typeof mode === "object" && mode.quota && mode.squadSize) return mode;
  return getMode(typeof mode === "string" ? mode : resolveModeId(mode)) || MODES[DEFAULT_MODE];
}

function publicMode(mode) {
  const m = resolveMode(mode);
  return {
    id: m.id,
    name: m.name,
    blurb: m.blurb,
    squadSize: m.squadSize,
    quota: { ...m.quota },
    purse: m.purse,
    purseOptions: [...m.purseOptions],
    overs: matchShapeForSquadSize(m.squadSize).overs,
    compositionLabel: compositionLabel(m),
    flexAR: flexAROf(m),
    summary: `${m.name} · ${m.squadSize}-player squad`,
    ...(m.roleIds ? { roleIds: [...m.roleIds], flexRole: flexRoleOf(m), slotStat: m.slotStat || null, flexNoun: m.flexNoun || null, flexSlotsText: m.flexSlotsText || null } : {}),
  };
}

function listModes() {
  return Object.keys(MODES).map((id) => publicMode(id));
}

/**
 * Match length is keyed on squad size, not the mode label.
 * Modes in this game only use 3, 5 and 11. Other sizes get a nearby
 * rule so an incomplete side can still be simulated.
 *
 *  3 →  2 overs, 1 bowler × 2 (consecutive overs allowed)
 *  5 → 10 overs, 2 bowlers × 5 (no consecutive)
 * 11 → 20 overs, 5 bowlers × 4 (no consecutive)
 */
const SQUAD_MATCH_FORMATS = {
  3: { overs: 2, bowlerCount: 1, oversPerBowler: 2, allowConsecutive: true },
  5: { overs: 10, bowlerCount: 2, oversPerBowler: 5, allowConsecutive: false },
  11: { overs: 20, bowlerCount: 5, oversPerBowler: 4, allowConsecutive: false },
};

function matchShapeForSquadSize(size) {
  const n = Math.max(1, Math.round(Number(size) || 0) || 11);
  if (SQUAD_MATCH_FORMATS[n]) return { squadSize: n, ...SQUAD_MATCH_FORMATS[n] };
  if (n <= 2) return { squadSize: n, overs: 2, bowlerCount: 1, oversPerBowler: 2, allowConsecutive: true };
  if (n === 4) return { squadSize: n, overs: 8, bowlerCount: 2, oversPerBowler: 4, allowConsecutive: false };
  if (n <= 7) return { squadSize: n, overs: 12, bowlerCount: 3, oversPerBowler: 4, allowConsecutive: false };
  if (n <= 10) return { squadSize: n, overs: 16, bowlerCount: 4, oversPerBowler: 4, allowConsecutive: false };
  return { squadSize: n, overs: 20, bowlerCount: 5, oversPerBowler: 4, allowConsecutive: false };
}

function buildInningsFormat(shape, mode) {
  const overs = shape.overs;
  const scale = overs / 20;
  const m = mode || null;
  return {
    id: m && m.id || null,
    squadSize: shape.squadSize,
    overs,
    balls: overs * 6,
    maxWickets: Math.max(1, shape.squadSize - 1),
    bowlerCount: shape.bowlerCount,
    oversPerBowler: shape.oversPerBowler,
    maxOversPerBowler: shape.oversPerBowler,
    maxBallsPerBowler: shape.oversPerBowler * 6,
    allowConsecutive: Boolean(shape.allowConsecutive),
    expectedBatters: m && m.expectedBatters || Math.max(1, shape.squadSize - shape.bowlerCount + Math.min(1, shape.bowlerCount)),
    expectedBowlers: m && m.expectedBowlers || shape.bowlerCount,
    expectedRuns: Math.round(155 * scale),
    sd: Math.max(6, Math.round(16 * Math.sqrt(scale))),
    edgeScale: 0.85 * scale,
    minScore: Math.round(95 * scale),
    maxScore: Math.round(265 * scale),
  };
}

function matchFormatForSquadSize(size) {
  return buildInningsFormat(matchShapeForSquadSize(size), null);
}

function inningsFormat(mode) {
  if (typeof mode === "number" && Number.isFinite(mode)) {
    return matchFormatForSquadSize(mode);
  }
  const m = resolveMode(mode);
  return buildInningsFormat(matchShapeForSquadSize(m.squadSize), m);
}

const { IDENTITIES } = require("../public/identities");
const FRANCHISES = IDENTITIES;

/**
 * Role counts for a squad. In a flex-AR mode (Rapid, Bullet) an all-rounder
 * counts toward the BAT or BOWL spot he was slotted into (`entry.slot`), and
 * also shows up in `AR` as an informational count (AR has no quota there).
 */
function roleCounts(squad, mode) {
  const counts = Object.fromEntries(rolesOf(mode).map((r) => [r, 0]));
  const flex = mode != null ? flexAROf(mode) : null;
  const flexRole = flexRoleOf(mode);
  for (const slot of squad || []) {
    const role = slot.player.role;
    if (counts[role] != null) counts[role] += 1;
    if (flex && role === flexRole && counts[slot.slot] != null && flex.slots.includes(slot.slot)) {
      counts[slot.slot] += 1;
    }
  }
  return counts;
}

/** The all-rounder state of a squad in a flex-AR mode: has one already, which spots are open, and whether another can be added. */
function arStateOf(squad, mode) {
  const flex = flexAROf(mode);
  if (!flex) return { flex: false, has: false, count: 0, open: [], canTake: false };
  const flexRole = flexRoleOf(mode);
  const count = (squad || []).filter((s) => s.player && s.player.role === flexRole).length;
  const left = remainingQuota(squad, mode);
  const open = flex.slots.filter((r) => (left[r] || 0) > 0);
  return { flex: true, has: count > 0, count, open, canTake: count < flex.max && open.length > 0 };
}

/**
 * Which spot an all-rounder takes when his buyer has not chosen (or timed
 * out): the only open one, otherwise the discipline he is better at, then the
 * one with more spots still to fill, then bowling.
 */
function defaultArSlot(squad, player, mode, open) {
  const options = open || arStateOf(squad, mode).open;
  if (options.length <= 1) return options[0] || null;
  const m = resolveMode(mode);
  if (m.slotStat) {
    // Other packs: each flex slot is judged by one stat; ties go to the slot with more spots left, then the last slot.
    const stats = (player && player.stats) || {};
    const slots = options.filter((r) => m.slotStat[r]);
    const score = (r) => Number(stats[m.slotStat[r]]) || 0;
    const best = Math.max(...slots.map(score));
    const top = slots.filter((r) => score(r) === best);
    if (top.length === 1) return top[0];
    const left = remainingQuota(squad, mode);
    const most = Math.max(...top.map((r) => left[r] || 0));
    const roomy = top.filter((r) => (left[r] || 0) === most);
    return roomy[roomy.length - 1];
  }
  const bat = Number(player && player.batting) || 0;
  const bowl = Number(player && player.bowling) || 0;
  if (bat !== bowl) return bowl > bat ? "BOWL" : "BAT";
  const left = remainingQuota(squad, mode);
  if ((left.BAT || 0) !== (left.BOWL || 0)) return (left.BAT || 0) > (left.BOWL || 0) ? "BAT" : "BOWL";
  return "BOWL";
}

/**
 * How many more players of `role` this squad can still take. For an
 * all-rounder in a flex-AR mode that is 1 when he fits (no AR yet and a free
 * BAT or BOWL spot), else 0; everywhere else it is the plain role quota left.
 */
function roleStillNeeded(squad, mode, role) {
  if (role === flexRoleOf(mode) && flexAROf(mode)) return arStateOf(squad, mode).canTake ? 1 : 0;
  return remainingQuota(squad, mode)[role] || 0;
}

function overseasCount(squad) {
  return squad.filter((s) => s.player.overseas).length;
}

function remainingQuota(squad, mode) {
  const have = roleCounts(squad, mode);
  const left = {};
  const quota = resolveMode(mode).quota;
  for (const role of rolesOf(mode)) left[role] = Math.max(0, (quota[role] || 0) - have[role]);
  return left;
}

function hasMinSquad(squad, mode) {
  return (squad || []).length >= resolveMode(mode).squadSize;
}

function slotsLeft(squad, mode) {
  return resolveMode(mode).squadSize - (squad || []).length;
}

function isSquadComplete(squad, mode) {
  const have = roleCounts(squad || [], mode);
  const quota = resolveMode(mode).quota;
  return rolesOf(mode).every((r) => (have[r] || 0) >= (quota[r] || 0));
}

/** Remaining role slots a team still needs to complete the mode's squad. */
function pendingSlots(squad, mode) {
  const left = remainingQuota(squad || [], mode);
  return rolesOf(mode).reduce((s, r) => s + (left[r] || 0), 0);
}

/** Minimum raise is +1 point. Buttons offer +1, +2 or +5. */
function bidIncrement(_currentPoints) {
  return BID_STEPS[0];
}

/**
 * Next legal minimum bid. If nobody has bid yet, the first bid is the base price.
 * After a standing bid, the cheapest raise is +1.
 */
function nextBidAmount(currentPoints, hasBidder) {
  if (!hasBidder) return currentPoints;
  return currentPoints + BID_STEPS[0];
}

function isLegalRaise(currentPoints, amount, hasBidder) {
  if (!Number.isInteger(amount)) return false;
  if (!hasBidder) return amount === currentPoints;
  return BID_STEPS.includes(amount - currentPoints);
}

function formatPoints(points) {
  const n = Number(points) || 0;
  return `${n} pt${n === 1 ? "" : "s"}`;
}

const formatLakhs = formatPoints;

/**
 * Minimum purse needed to fill remaining role quotas from `available`.
 * Returns Infinity if the remaining pool cannot fill the quotas.
 */
function minCostToFill(needed, overseasLeft, available) {
  const need = { ...needed };
  // The default roles, plus any others the caller's quota names (other packs).
  const ROLES = [...new Set([...DEFAULT_ROLES, ...Object.keys(need)])];
  const totalNeed = ROLES.reduce((s, r) => s + Math.max(0, need[r] || 0), 0);
  if (totalNeed === 0) return 0;

  const byRole = Object.fromEntries(ROLES.map((r) => [r, []]));
  for (const p of available) {
    if (byRole[p.role]) byRole[p.role].push(p);
  }
  for (const r of ROLES) {
    byRole[r].sort((a, b) => a.basePriceLakhs - b.basePriceLakhs);
  }

  const roleCosts = {};
  for (const role of ROLES) {
    const k = Math.max(0, need[role] || 0);
    const costs = {};
    if (k === 0) {
      costs[0] = 0;
      roleCosts[role] = costs;
      continue;
    }
    const domestic = byRole[role].filter((p) => !p.overseas);
    const overseas = byRole[role].filter((p) => p.overseas);
    for (let o = 0; o <= k; o++) {
      const d = k - o;
      if (o > overseas.length || d > domestic.length) continue;
      let cost = 0;
      for (let i = 0; i < o; i++) cost += overseas[i].basePriceLakhs;
      for (let i = 0; i < d; i++) cost += domestic[i].basePriceLakhs;
      costs[o] = cost;
    }
    roleCosts[role] = costs;
  }

  let best = Infinity;
  function rec(index, overseasUsed, cost) {
    if (cost >= best) return;
    if (index === ROLES.length) {
      if (overseasUsed <= overseasLeft) best = cost;
      return;
    }
    const role = ROLES[index];
    const costs = roleCosts[role];
    const keys = Object.keys(costs).map(Number);
    if (keys.length === 0) return;
    for (const o of keys) {
      rec(index + 1, overseasUsed + o, cost + costs[o]);
    }
  }
  rec(0, 0, 0);
  return best;
}

function minCostBestEffort(needed, overseasLeft, available) {
  const full = minCostToFill(needed, overseasLeft, available);
  if (Number.isFinite(full)) return full;

  const left = { ...needed };
  let ovLeft = overseasLeft;
  let cost = 0;
  const pool = [...available].sort((a, b) => a.basePriceLakhs - b.basePriceLakhs);
  const used = new Set();
  let added = true;
  while (added) {
    added = false;
    for (const p of pool) {
      if (used.has(p.id)) continue;
      if ((left[p.role] || 0) <= 0) continue;
      if (p.overseas && ovLeft <= 0) continue;
      used.add(p.id);
      left[p.role] -= 1;
      if (p.overseas) ovLeft -= 1;
      cost += p.basePriceLakhs;
      added = true;
      break;
    }
  }
  return cost;
}

function neededAfterPurchase(squad, player, mode) {
  const needed = remainingQuota(squad, mode);
  if (player.role === flexRoleOf(mode) && flexAROf(mode)) {
    const ar = arStateOf(squad, mode);
    if (!ar.canTake) return null;
    const slot = defaultArSlot(squad, player, mode, ar.open);
    needed[slot] -= 1;
    return { needed, slot };
  }
  if ((needed[player.role] || 0) <= 0) return null;
  needed[player.role] -= 1;
  return { needed };
}

/** Cheapest cost to buy `count` more players from `available` (any role). */
function minCostToReachSize(available, count) {
  const n = Math.max(0, count);
  if (n === 0) return 0;
  const sorted = [...available].sort((a, b) => a.basePriceLakhs - b.basePriceLakhs);
  if (sorted.length < n) return Infinity;
  return sorted.slice(0, n).reduce((s, p) => s + p.basePriceLakhs, 0);
}

function reserveToReachSize(squadSizeAfterPurchase, mode) {
  const slotsAfter = Math.max(0, resolveMode(mode).squadSize - squadSizeAfterPurchase);
  return slotsAfter * BASE_PRICE_POINTS;
}

function canTakeRole(squad, player, mode) {
  if (!player) return false;
  return Boolean(neededAfterPurchase(squad, player, mode));
}

function isSquadFull(squad, mode) {
  return (squad || []).length >= resolveMode(mode).squadSize;
}

/**
 * Whether `player` can be added to `squad` without exceeding the mode's
 * squad size or a role quota. This is the single choke point for every
 * path that grows a squad.
 */
function canAddToSquad(squad, player, mode) {
  if (!player) return { ok: false, reason: "No player on the block." };
  if (isSquadFull(squad, mode)) {
    return { ok: false, reason: "Your squad is already full." };
  }
  if (!canTakeRole(squad, player, mode)) {
    if (player.role === flexRoleOf(mode) && flexAROf(mode)) {
      const ar = arStateOf(squad, mode);
      const w = flexWords(mode);
      if (ar.has) return { ok: false, reason: `You already have your one ${w.noun}.` };
      return { ok: false, reason: `No ${w.slots} spot is free for ${w.article} ${w.noun}.` };
    }
    return { ok: false, reason: `Your ${player.role} quota is full.` };
  }
  return { ok: true };
}

/**
 * A squad entry for `player`. In a flex-AR mode an all-rounder is slotted
 * into `opts.slot` when that spot is open, otherwise into the default spot.
 * `choice` is true when both spots were open, i.e. his buyer could pick.
 */
function makeSquadEntry(squad, player, priceLakhs, mode, opts = {}) {
  const entry = { player, priceLakhs };
  let choice = false;
  let open = [];
  if (player && player.role === flexRoleOf(mode) && flexAROf(mode)) {
    const ar = arStateOf(squad, mode);
    open = ar.open;
    choice = open.length > 1;
    const wanted = opts.slot && open.includes(opts.slot) ? opts.slot : null;
    entry.slot = wanted || defaultArSlot(squad, player, mode, open);
  }
  return { entry, choice, open };
}

function addToSquad(team, player, priceLakhs, mode, opts = {}) {
  if (!team) return { ok: false, reason: "You are not in this room." };
  const check = canAddToSquad(team.squad, player, mode);
  if (!check.ok) return check;
  if (!Array.isArray(team.squad)) team.squad = [];
  const made = makeSquadEntry(team.squad, player, priceLakhs, mode, opts);
  team.squad.push(made.entry);
  return { ok: true, slot: made.entry.slot || null, choice: made.choice, open: made.open };
}

/**
 * Whether a franchise can legally bid `amountLakhs` (points) for `player`.
 * Voluntary bids must leave 1 point per remaining role slot to complete the squad.
 * The automatic default bid checks that the team can add this player
 * (free squad slot and open role quota) and purse >= bid.
 */
function canBidFor(franchise, player, amountLakhs, available, opts = {}) {
  const mode = opts.mode || franchise.mode;
  if (!player) return { ok: false, reason: "No player on the block." };
  if (franchise.eliminated) {
    return { ok: false, reason: "Your franchise has been eliminated." };
  }
  if (isSquadComplete(franchise.squad, mode)) {
    return { ok: false, reason: "Your squad is already complete." };
  }
  const add = canAddToSquad(franchise.squad, player, mode);
  if (!add.ok) return add;
  const after = neededAfterPurchase(franchise.squad, player, mode);
  if (!after) {
    return { ok: false, reason: `Your ${player.role} quota is full.` };
  }
  const cw = currencyWords(mode);
  if (amountLakhs > franchise.purseLakhs) {
    return { ok: false, reason: `Not enough ${cw.plural} for this bid.` };
  }
  const requireReserve = opts.requireReserve !== false;
  if (requireReserve) {
    const reserve = Object.values(after.needed).reduce((s, n) => s + (n || 0), 0) * BASE_PRICE_POINTS;
    if (franchise.purseLakhs - amountLakhs < reserve) {
      return {
        ok: false,
        reason: `Bid would leave too little purse to complete your squad (1 ${cw.singular} per remaining slot).`,
      };
    }
  }
  return { ok: true, reason: null };
}

function availablePlayers({ allPlayers, soldIds, excludeId }) {
  const sold = soldIds instanceof Set ? soldIds : new Set(soldIds || []);
  return allPlayers.filter((p) => p.id !== excludeId && !sold.has(p.id));
}

module.exports = {
  ROLES,
  ROLE_LABELS,
  roleLabel,
  roleArticle,
  QUOTA,
  SQUAD_SIZE,
  MAX_OVERSEAS,
  MIN_START_BID,
  MAX_START_BID,
  BASE_PRICE_POINTS,
  DEFAULT_PURSE_POINTS,
  DEFAULT_PURSE_LAKHS,
  BID_STEPS,
  MIN_PLAYERS,
  MAX_PLAYERS,
  MODES,
  DEFAULT_MODE,
  getMode,
  resolveMode,
  resolveModeId,
  publicMode,
  listModes,
  compositionLabel,
  flexAROf,
  rolesOf,
  flexRoleOf,
  flexWords,
  currencyWords,
  arStateOf,
  defaultArSlot,
  roleStillNeeded,
  makeSquadEntry,
  inningsFormat,
  matchFormatForSquadSize,
  SQUAD_MATCH_FORMATS,
  FRANCHISES,
  roleCounts,
  overseasCount,
  remainingQuota,
  hasMinSquad,
  slotsLeft,
  pendingSlots,
  isSquadComplete,
  bidIncrement,
  nextBidAmount,
  isLegalRaise,
  formatPoints,
  formatLakhs,
  minCostToFill,
  minCostBestEffort,
  neededAfterPurchase,
  minCostToReachSize,
  reserveToReachSize,
  canTakeRole,
  isSquadFull,
  canAddToSquad,
  addToSquad,
  canBidFor,
  availablePlayers,
};
