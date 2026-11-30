/**
 * Theme packs. A pack is a folder under packs/ with a pack.json manifest and
 * its content (items, modes, vocabulary, finale settings). The engine reads
 * roles, modes, currency and the item pool from the active pack; IPL is pack #1.
 *
 * Packs with status "coming-soon" are listed in the picker but cannot be
 * chosen, and need only a manifest stub.
 */
const fs = require("fs");
const path = require("path");

const PACKS_DIR = path.join(__dirname, "..", "packs");
const DEFAULT_PACK_ID = "ipl";
const STATUSES = ["ready", "coming-soon"];

const cache = new Map();

/** Errors that stop a pack from loading. Empty when the manifest is sound. */
function validateManifest(m) {
  const errs = [];
  if (!m || typeof m !== "object") return ["manifest is not an object"];
  if (!/^[a-z0-9-]+$/.test(String(m.id || ""))) errs.push("id must be lowercase letters, digits or dashes");
  if (!m.name) errs.push("name is required");
  if (!STATUSES.includes(m.status)) errs.push(`status must be one of ${STATUSES.join(", ")}`);
  if (m.status !== "ready") return errs;
  if (!m.items) errs.push("items file is required");
  if (!Array.isArray(m.roles) || !m.roles.length) errs.push("roles are required");
  const roleIds = new Set((m.roles || []).map((r) => r.id));
  if (!m.modes || typeof m.modes !== "object" || !Object.keys(m.modes).length) errs.push("modes are required");
  for (const [id, mode] of Object.entries(m.modes || {})) {
    if (mode.id !== id) errs.push(`mode ${id}: id must match its key`);
    const q = mode.quota || {};
    for (const role of Object.keys(q)) if (!roleIds.has(role)) errs.push(`mode ${id}: unknown role ${role}`);
    const total = Object.values(q).reduce((s, n) => s + (Number(n) || 0), 0);
    if (total !== mode.squadSize) errs.push(`mode ${id}: quota sums to ${total}, squadSize is ${mode.squadSize}`);
  }
  if (!m.modes || !m.modes[m.defaultMode]) errs.push("defaultMode must name a mode");
  if (!m.finale || !m.finale.resolver) errs.push("finale.resolver is required");
  for (const [id, mode] of Object.entries(m.modes || {})) {
    for (const r of mode.roleIds || []) if (!roleIds.has(r)) errs.push(`mode ${id}: roleIds names unknown role ${r}`);
    if (mode.flexAR) {
      if (mode.roleIds && !roleIds.has(mode.flexRole)) errs.push(`mode ${id}: flexRole must be a role`);
      for (const r of mode.flexAR.slots || []) if (!roleIds.has(r)) errs.push(`mode ${id}: flex slot ${r} is not a role`);
    }
  }
  if (m.family === "gauntlet") {
    if (!Array.isArray(m.stats) || !m.stats.length) errs.push("stats are required for a gauntlet pack");
    const cfg = m.finale && m.finale.config;
    const statIds = (m.stats || []).map((s) => s.id).join();
    if (!cfg) errs.push("finale.config is required for a gauntlet pack");
    else {
      for (const e of require("./finale/gauntlet").validateConfig(cfg)) errs.push(`finale.config: ${e}`);
      if ((cfg.stats || []).join() !== statIds) errs.push("finale.config.stats must match stats");
    }
  }
  if (m.family === "scorecard") {
    if (!Array.isArray(m.stats) || !m.stats.length) errs.push("stats are required for a scorecard pack");
    const cfg = m.finale && m.finale.config;
    const statIds = (m.stats || []).map((s) => s.id).join();
    if (!cfg) errs.push("finale.config is required for a scorecard pack");
    else {
      for (const e of require("./finale/scorecard").validateConfig(cfg)) errs.push(`finale.config: ${e}`);
      if ((cfg.stats || []).join() !== statIds) errs.push("finale.config.stats must match stats");
    }
  }
  if (m.powerCopy) {
    const known = new Set(require("../data/characters.json").map((c) => c.power && c.power.id));
    for (const id of Object.keys(m.powerCopy)) if (!known.has(id)) errs.push(`powerCopy: unknown power ${id}`);
  }
  return errs;
}

function packPath(id) {
  return path.join(PACKS_DIR, id);
}

function loadPack(id) {
  if (cache.has(id)) return cache.get(id);
  const file = path.join(packPath(id), "pack.json");
  if (!/^[a-z0-9-]+$/.test(String(id)) || !fs.existsSync(file)) return null;
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  const errs = validateManifest(manifest);
  if (errs.length) throw new Error(`Pack ${id} is invalid: ${errs.join("; ")}`);
  const pack = {
    ...manifest,
    dir: packPath(id),
    itemsPath: manifest.items ? path.join(packPath(id), manifest.items) : null,
  };
  cache.set(id, pack);
  return pack;
}

function getPack(id) {
  return loadPack(id || DEFAULT_PACK_ID);
}

function listPackIds() {
  return fs.readdirSync(PACKS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(PACKS_DIR, d.name, "pack.json")))
    .map((d) => d.name)
    .sort((a, b) => (a === DEFAULT_PACK_ID ? -1 : b === DEFAULT_PACK_ID ? 1 : a.localeCompare(b)));
}

/** True when a pack can be chosen for a room (ready, and public unless private packs are enabled). */
function isSelectable(pack) {
  if (!pack || pack.status !== "ready") return false;
  if (pack.visibility === "private" && process.env.PRIVATE_PACKS !== "1") return false;
  return true;
}

/** The pack's word for a co-owner (IPL: "co-owner"; Zombie: "camp boss"; Movie: "producer"). */
function ownerWords(pack) {
  const v = (pack && pack.vocab) || {};
  const owner = v.owner || "co-owner";
  return { owner, ownerPlural: v.ownerPlural || `${owner}s` };
}

/** What clients may see about a pack. */
function publicPack(pack) {
  if (!pack) return null;
  const out = {
    id: pack.id,
    name: pack.name,
    tagline: pack.tagline || "",
    status: pack.status,
    family: pack.family || null,
    theme: pack.theme || null,
    currency: pack.currency || null,
    selectable: isSelectable(pack),
  };
  if (pack.status === "ready") {
    out.vocab = pack.vocab || {};
    out.roles = pack.roles;
    out.stats = pack.stats || null;
    out.features = { boosters: true, formSwings: true, finalReplay: true, ...(pack.features || {}) };
    out.finale = { resolver: pack.finale.resolver, renderer: pack.finale.renderer || null, leaderBoost: (pack.finale.config && pack.finale.config.leaderBoost) || null };
    out.ui = pack.ui || {};
    out.defaultMode = pack.defaultMode;
    const { publicMode } = require("./rules");
    out.modes = Object.values(pack.modes).map((m) => publicMode(m));
    out.textSwaps = pack.textSwaps || null;
    out.powerCopy = pack.powerCopy || {};
  }
  return out;
}

/** Packs for the picker. Private packs stay hidden unless enabled. */
function listPublicPacks() {
  return listPackIds()
    .map((id) => loadPack(id))
    .filter((p) => p && (p.visibility !== "private" || process.env.PRIVATE_PACKS === "1"))
    .map(publicPack);
}

module.exports = { DEFAULT_PACK_ID, ownerWords, validateManifest, loadPack, getPack, listPackIds, isSelectable, publicPack, listPublicPacks };
