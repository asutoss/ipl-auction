const fs = require("fs");
const path = require("path");
const { BASE_PRICE_POINTS } = require("./rules");
const { registerCaptainMatches } = require("./captaincy");

const { getPack } = require("./packs");

// The item pool lives in the theme pack (IPL by default): packs/ipl/items.json.
const DATA_PATH = getPack().itemsPath;

function officialHeadshotUrl(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const href = String(raw).trim().replace(/&amp;/g, "&");
    const u = new URL(href);
    if (u.hostname !== "www.iplt20.com") return null;
    if (u.pathname !== "/api/team-assets") return null;
    const pathname = decodeURIComponent(u.searchParams.get("pathname") || "");
    if (!/^player\/\d+\/\d+\/\d+\.png$/i.test(pathname)) return null;
    return `https://www.iplt20.com/api/team-assets?pathname=${pathname}&brand=ipl`;
  } catch {
    return null;
  }
}

function loadPlayers(packId) {
  const pack = getPack(packId);
  const raw = JSON.parse(fs.readFileSync(pack.itemsPath || DATA_PATH, "utf8"));
  if (pack.id !== "ipl") return loadStatItems(pack, raw);
  const players = (raw.players || []).map((p) => {
    const row = {
      id: p.id,
      name: p.name,
      role: p.role,
      overseas: Boolean(p.overseas),
      country: p.country || (p.overseas ? "OS" : "IND"),
      basePriceLakhs: BASE_PRICE_POINTS,
      batting: Number(p.batting),
      bowling: Number(p.bowling),
      marquee: Boolean(p.marquee),
    };
    registerCaptainMatches(p.id, p.captainMatches);
    const shot = officialHeadshotUrl(p.headshot);
    if (shot) row.headshot = shot;
    return row;
  });
  return { meta: raw.meta || {}, players };
}

/**
 * Items for packs that rate by a stats map (Zombie): five stats from 0 to 100,
 * a role, and a photo. Everything the auction needs besides batting and bowling.
 */
function loadStatItems(pack, raw) {
  const roles = new Set(pack.roles.map((r) => r.id));
  const players = (raw.players || []).map((p) => {
    if (!roles.has(p.role)) throw new Error(`Pack ${pack.id}: ${p.id} has unknown role ${p.role}`);
    for (const s of pack.stats) {
      if (!Number.isFinite(Number(p.stats && p.stats[s.id]))) throw new Error(`Pack ${pack.id}: ${p.id} is missing stat ${s.id}`);
    }
    return {
      id: p.id,
      name: p.name,
      role: p.role,
      overseas: false,
      country: p.country || "",
      basePriceLakhs: BASE_PRICE_POINTS,
      stats: Object.fromEntries(pack.stats.map((s) => [s.id, Number(p.stats[s.id])])),
      marquee: Boolean(p.marquee),
      photo: p.photo || `/packs/${pack.id}/${p.id}.webp`,
      blurb: p.blurb || "",
      fictional: Boolean(p.fictional),
      unhinged: Boolean(p.unhinged),
      tag: p.tag || "",
      fate: p.fate || "",
    };
  });
  return { meta: raw.meta || {}, players };
}

/** Rating for stat-based items: the best stat counts most, then the next two. */
function statRating(stats) {
  const v = Object.values(stats || {}).map(Number).filter(Number.isFinite).sort((a, b) => b - a);
  if (!v.length) return 0;
  return (v[0] || 0) * 0.5 + (v[1] || v[0]) * 0.3 + (v[2] || v[0]) * 0.2;
}

function overallRating(player) {
  if (!player) return 0;
  if (player.stats) return statRating(player.stats);
  switch (player.role) {
    case "BAT":
      return player.batting * 0.9 + player.bowling * 0.1;
    case "WK":
      return player.batting * 0.9 + player.bowling * 0.1;
    case "AR":
      return player.batting * 0.5 + player.bowling * 0.5;
    case "BOWL":
      return player.bowling * 0.9 + player.batting * 0.1;
    default:
      return (player.batting + player.bowling) / 2;
  }
}

function derivedFielding(player) {
  if (!player) return 0;
  if (player.stats) return statRating(player.stats);
  // No separate fielding or keeping column exists in the player pool.
  // Keepers are judged mainly on batting class (plus a little bowling);
  // everyone else uses overall class. Matches are simulated with this value.
  if (player.role === "WK") return (Number(player.batting) || 0) * 0.85 + (Number(player.bowling) || 0) * 0.15;
  return overallRating(player);
}

function clonePlayer(p) {
  return { ...p };
}

module.exports = { loadPlayers, overallRating, derivedFielding, clonePlayer, DATA_PATH, officialHeadshotUrl };
