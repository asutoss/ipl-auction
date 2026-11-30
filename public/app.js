
function shareResultsPayload() {
  const t = (state && state.tournament) || {};
  const champPos = championPosition();
  const champTeam = champPos ? resultsTeamByNameSafe(champPos.name) || champPos : null;
  const fin = (resultsRevealInfo() && resultsRevealInfo().final) || {};
  const positions = (t.positions || [])
    .filter((pos) => pos && pos.position !== 1 && (pos.finish || pos.title) !== "Champion" && (!champPos || pos.name !== champPos.name))
    .map((pos) => ({
      position: pos.position,
      name: pos.name || pos.short,
      squadScore: pos.squadScore,
      formPct: formPctOf(pos),
      characterId: characterIdOf(pos),
      identityId: characterIdOf(pos),
    }));
  const champion = champPos
    ? {
        name: champPos.name || champPos.short,
        squadScore: champTeam && champTeam.squadScore != null ? champTeam.squadScore : champPos.squadScore,
        formPct: formPctOf(champTeam) != null ? formPctOf(champTeam) : formPctOf(champPos),
        characterId: characterIdOf(champTeam || champPos),
        identityId: characterIdOf(champTeam || champPos),
        captainName: teamCaptainName(champTeam),
        resultText: fin.resultText || "",
        potm: fin.potm || null,
      }
    : null;
  const mode = state && state.mode;
  return {
    positions,
    champion,
    modeName: mode && (mode.summary || mode.name) || "",
    roomCode: state && state.code || "",
    siteUrl: (typeof location !== "undefined" && location.origin) || "",
  };
}

const phaseScriptLoads = Object.create(null);

function loadScript(src) {
  if (phaseScriptLoads[src]) return phaseScriptLoads[src];
  if (typeof document === "undefined") {
    phaseScriptLoads[src] = Promise.resolve();
    return phaseScriptLoads[src];
  }
  const present = document.querySelector(`script[src="${src}"]`);
  const already =
    (src.indexOf("final-match") !== -1 && window.IplFinal) ||
    (src.indexOf("share-results") !== -1 && window.IplShareResults) ||
    (src.indexOf("booster-shop") !== -1 && window.IplBoosterShop) ||
    (src.indexOf("pack-art") !== -1 && window.IplPackArt);
  if (already) {
    phaseScriptLoads[src] = Promise.resolve();
    return phaseScriptLoads[src];
  }
  phaseScriptLoads[src] = new Promise((resolve, reject) => {
    const s = present && !present.getAttribute("data-loading") ? present : document.createElement("script");
    if (s !== present) {
      s.src = src;
      s.async = true;
      s.setAttribute("data-phase-src", src);
      document.head.appendChild(s);
    }
    s.addEventListener("load", () => resolve(), { once: true });
    s.addEventListener("error", () => {
      delete phaseScriptLoads[src];
      reject(new Error("Failed to load " + src));
    }, { once: true });
  });
  return phaseScriptLoads[src];
}

function phaseScriptSrcs(st) {
  if (!st || !st.phase) return [];
  const out = [];
  if (st.phase === "captains" || st.phase === "formBoosts") out.push("/booster-shop.js");
  if (st.phase === "simulating" || st.phase === "results") {
    out.push("/final-match.js", "/share-results.js");
  }
  // Themes that ship art (Zombie) fetch its small helper for the lobby and the finale; IPL and Movie never do.
  if (packArtConfig() && (st.phase === "lobby" || st.phase === "simulating" || st.phase === "results")) out.push("/pack-art.js");
  return out;
}

function missingPhaseScripts(st) {
  return phaseScriptSrcs(st).filter((src) => {
    if (src.indexOf("final-match") !== -1) return !window.IplFinal;
    if (src.indexOf("share-results") !== -1) return !window.IplShareResults;
    if (src.indexOf("booster-shop") !== -1) return !window.IplBoosterShop;
    if (src.indexOf("pack-art") !== -1) return !window.IplPackArt;
    return true;
  });
}

let phaseScriptGen = 0;
function ensurePhaseScripts(st, then) {
  const missing = missingPhaseScripts(st);
  if (!missing.length) return false;
  const gen = ++phaseScriptGen;
  Promise.all(missing.map(loadScript)).then(() => {
    if (gen !== phaseScriptGen) return;
    if (typeof then === "function") then();
    else render();
  }).catch(() => {});
  return true;
}

async function shareResults() {
  try { await loadScript("/share-results.js"); } catch (err) { /* ignore */ }
  if (!window.IplShareResults) {
    toast("Sharing is not available right now.");
    return;
  }
  const btn = document.getElementById("share-results");
  if (btn) btn.disabled = true;
  try {
    const res = await IplShareResults.share(shareResultsPayload());
    if (res && res.method === "download") toast("Results image downloaded.");
  } catch (err) {
    if (err && err.name === "AbortError") return;
    toast((err && err.message) || "Could not share the results.");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* IPL Auction Night client */
const socket = io({ transports: ["websocket", "polling"] });

const main = document.getElementById("main");
const topMeta = document.getElementById("top-meta");
const toastEl = document.getElementById("toast");

const STORE_KEY = "ipl-auction-session";
const NAME_KEY = "ipl-auction-name";

let state = null;
let lastError = "";
let landing = null; // { kind: "join"|"done"|"missing", code }
let stayOnHome = false;
let endingByUs = false;
let bootGen = 0;
let selectedMode = "classical";
// Theme packs for the picker. The fallback matches the server list; /api/packs refreshes it.
const THEME_FALLBACK = [
  { id: "ipl", name: "IPL Auction", tagline: "Build an XI, then a full simulated season.", status: "ready", selectable: true, theme: { accent: "#f5c518" } },
  { id: "zombie", name: "Zombie Apocalypse", tagline: "Recruit a survivor squad. Outlast seven nights.", status: "ready", selectable: true, theme: { accent: "#ff7a1a" } },
  { id: "movie", name: "Movie Cast", tagline: "Cast a film. Win the opening weekend.", status: "ready", selectable: true, theme: { accent: "#e9b949" } },
];
const THEME_ICONS = { ipl: "\u{1F3CF}", zombie: "\u{1F9DF}", movie: "\u{1F3AC}" };
let themePacks = THEME_FALLBACK;
let selectedPack = "ipl";
if (typeof fetch === "function" && typeof window !== "undefined") {
  fetch("/api/packs").then((r) => (r.ok ? r.json() : null)).then((body) => {
    if (body && Array.isArray(body.packs) && body.packs.length) {
      themePacks = body.packs;
      if (!state || !state.code) render();
    }
  }).catch(() => {});
}
// What the player has typed on the start page, kept across re-renders (failed create/join).
let homeDraft = null;
let bidDraft = null;
let reveal = null; // { startedAt, skipped }
let tickTimer = null;
let lastNomineeId = null;
let lastBidShown = null;
let lastYouLed = null;
let bidSheetObs = null;
let soldModalTimer = null;
let soldModalKey = null;
let lastTeamFillTimer = null;
let lastTeamFillKey = null;
let expandedPrepTeam = null;
let cursePickerBooster = null;
let finalScorecardOpen = false;
let seenPrepBoosters = new Set();

/** The theme pack in play: the room's pack, or the one picked on the start page. */
function curPack() {
  return (state && state.pack) || themePacks.find((t) => t.id === selectedPack) || null;
}

function packId() {
  const p = curPack();
  return (p && p.id) || "ipl";
}

/** Pack UI text (title, stamps, slot wording). IPL has none, so callers pass the IPL default. */
function packUi(key, fallback) {
  const p = curPack();
  const v = p && p.ui && p.ui[key];
  return v != null ? v : fallback;
}

/** The pack's art block (ui.art): pictures, icons and animations for the lobby and finale. Null for IPL and Movie. */
function packArtConfig() {
  const p = curPack();
  const art = p && p.ui && p.ui.art;
  return art && art.base ? art : null;
}

/** Hands the pack's art to the lazy-loaded helper whenever the pack in play changes. */
let packArtApplied = null;
function syncPackArt() {
  if (!window.IplPackArt) return;
  const art = packArtConfig();
  const key = art ? art.base : "";
  if (packArtApplied === key) return;
  packArtApplied = key;
  IplPackArt.configure(art);
}

/** The pack's word for a co-owner: "camp boss" in Zombie, "producer" in Movie, "co-owner" everywhere else. */
function ownerWord(plural) {
  const p = curPack();
  const v = (p && p.vocab) || {};
  const one = v.owner || "co-owner";
  return plural ? (v.ownerPlural || `${one}s`) : one;
}

function packRole(role) {
  const p = curPack();
  return (p && Array.isArray(p.roles) && p.roles.find((r) => r.id === role)) || null;
}

function roleShort(role) {
  const r = packRole(role);
  return (r && r.short) || role;
}

function roleTitle(role) {
  const r = packRole(role);
  return (r && (r.title || r.label)) || role;
}

/** Stat definitions for packs whose items have stats (Zombie), else null. */
function packStats() {
  const p = curPack();
  return p && Array.isArray(p.stats) && p.stats.length ? p.stats : null;
}

/** True for themed packs whose roles and stats carry an `icon` (Zombie, Movie). IPL never does. */
function packHasIcons() {
  const p = curPack();
  return Boolean(p && p.id !== "ipl" && Array.isArray(p.roles) && p.roles.some((r) => r && r.icon));
}

/** Icon + full word chip for a role code ("🪓 Fighter"); the plain short code where the pack has no icons (IPL). */
function roleChipHtml(role) {
  const r = packRole(role);
  if (!packHasIcons() || !r || !r.icon) return esc(roleShort(role));
  return `<span class="role-chip"><span class="rc-ico" aria-hidden="true">${esc(r.icon)}</span><span class="rc-word">${esc(r.title || r.label || role)}</span></span>`;
}

/** Icon + full name for a stat ("💥 Action"). Plain short code without icons. */
function statChipHtml(d) {
  if (!packHasIcons() || !d || !d.icon) return esc(d ? d.short : "");
  return `<span class="stat-chip"><span class="rc-ico" aria-hidden="true">${esc(d.icon)}</span><span class="sc-word">${esc(d.label)}</span></span>`;
}

/** "2 Fighters · 1 Scout" as role chips for icon packs; the server's code label for IPL. */
function compositionHtml(mode) {
  const m = mode || {};
  const p = curPack();
  if (!packHasIcons() || !m.quota || !p || !Array.isArray(p.roles)) return esc(m.compositionLabel || "");
  const chips = p.roles
    .filter((r) => (Number(m.quota[r.id]) || 0) > 0)
    .map((r) => {
      const n = Number(m.quota[r.id]);
      return `<span class="comp-chip"><span class="rc-ico" aria-hidden="true">${esc(r.icon || "")}</span>${n} ${esc(n === 1 ? (r.title || r.label) : (r.plural || `${r.title || r.label}s`))}</span>`;
    });
  return chips.length ? `<span class="comp-chips">${chips.join("")}</span>` : esc(m.compositionLabel || "");
}

/** Which dense stat lines the player has expanded ("+3 more"), kept across re-renders. */
const statLinesOpen = new Set();

/**
 * Dense stat line. Icon packs show the best two stats in full words with a "+N more" tap that
 * opens all of them; everything else (IPL) keeps the plain short-code line.
 */
function statLineHtml(p, ctx) {
  const defs = packStats();
  if (!packHasIcons() || !defs || !p || !p.stats) return esc(statLine(p));
  const rows = defs.map((d, i) => ({ d, i, v: Number(p.stats[d.id]) || 0 }));
  const bestIds = new Set([...rows].sort((a, b) => b.v - a.v || a.i - b.i).slice(0, 2).map((r) => r.d.id));
  const one = (r, bold) => `<span class="sl-stat${bold ? " is-best" : ""}"><span class="rc-ico" aria-hidden="true">${esc(r.d.icon || "")}</span>${esc(r.d.label)} <b>${r.v}</b></span>`;
  const best = rows.filter((r) => bestIds.has(r.d.id)).sort((a, b) => b.v - a.v || a.i - b.i);
  const key = `${ctx || "s"}:${p.id || p.name || ""}`;
  const open = statLinesOpen.has(key);
  const more = rows.length - best.length;
  return `<span class="stat-line${open ? " is-open" : ""}" data-stat-key="${esc(key)}"><span class="sl-best">${best.map((r) => one(r, true)).join("")}${more > 0 ? `<span class="stat-more" role="button" tabindex="0" aria-expanded="${open ? "true" : "false"}" aria-label="Show all ${rows.length} stats">+${more} more</span>` : ""}</span><span class="sl-all">${rows.map((r) => one(r, bestIds.has(r.d.id))).join("")}<span class="stat-more" role="button" tabindex="0" aria-expanded="${open ? "true" : "false"}" aria-label="Show fewer stats">less</span></span></span>`;
}

function toggleStatLine(el) {
  const line = el && el.closest(".stat-line");
  if (!line) return;
  const key = line.getAttribute("data-stat-key");
  const open = !line.classList.contains("is-open");
  line.classList.toggle("is-open", open);
  line.querySelectorAll(".stat-more").forEach((m) => m.setAttribute("aria-expanded", open ? "true" : "false"));
  if (open) statLinesOpen.add(key); else statLinesOpen.delete(key);
}

/** "CMB 80 · STL 55 …" for stat items, "Bat 80 · Bowl 70" for IPL. */
function statLine(p) {
  const defs = packStats();
  if (defs && p && p.stats) return defs.map((d) => `${d.short} ${p.stats[d.id]}`).join(" · ");
  return `Bat ${p.batting} · Bowl ${p.bowling}`;
}

/** Ring bubble currency for icon packs ("🥫50", "₹58 cr"); empty for IPL so its bubbles stay "50p". */
function bubbleCurrency() {
  const p = curPack();
  const c = p && p.id !== "ipl" && p.currency;
  if (!c || !c.icon) return {};
  return { icon: c.icon, suffix: c.suffix || "", needWord: "left" };
}

function currencyWords() {
  const p = curPack();
  const c = p && p.id !== "ipl" && p.currency;
  return c ? { plural: c.short || c.name, singular: c.singular } : { plural: "pts", singular: "pt" };
}

/** A pack's own wording for a power (same mechanics, themed description), or null. */
function themedPowerText(power) {
  const p = curPack();
  const c = p && p.powerCopy;
  return (power && power.id && c && c[power.id]) || null;
}

function money(points) {
  const n = Number(points) || 0;
  const c = currencyWords();
  return `${n} ${n === 1 ? c.singular : c.plural}`;
}

/** The flex role (IPL all-rounder, Zombie drifter) as the room's mode defines it. */
function flexRoleId() {
  return (state && state.mode && state.mode.flexRole) || "AR";
}

function flexNounText() {
  const m = state && state.mode;
  return (m && m.flexNoun) || "AR";
}

function flexSlotsPhrase() {
  const m = state && state.mode;
  return (m && m.flexSlotsText) || "BAT or BOWL";
}

const MIN_START_BID_PTS = 1;
const LOW_BUDGET_FLOOR_PTS = 5;
const REACTION_RATE_MAX = (window.IplEmotes && window.IplEmotes.EMOTE_RATE_MAX) || 6;
const REACTION_RATE_WINDOW_MS = (window.IplEmotes && window.IplEmotes.EMOTE_RATE_WINDOW_MS) || 10000;
let hubRatingOpen = false;
let samayPreviewDismissed = false;
const reactionSentAt = [];

function remainingOpenSpots(you) {
  if (!you) return 0;
  if (you.remainingQuota) {
    return Object.values(you.remainingQuota).reduce((s, v) => s + (Number(v) || 0), 0);
  }
  return 0;
}

function isLowBudget(you) {
  if (!you || you.eliminated || you.banned || you.complete) return false;
  const purse = Number(you.purseLakhs) || 0;
  const left = remainingOpenSpots(you);
  if (left <= 0 || purse <= 0) return false;
  return purse <= Math.max(LOW_BUDGET_FLOOR_PTS, left * MIN_START_BID_PTS);
}

function lowBudgetBannerHtml(you) {
  if (!isLowBudget(you)) return "";
  return `<p class="low-budget-banner" id="low-budget-banner">Low budget — if your purse hits 0 with open squad slots, you're eliminated.</p>`;
}

function playerRating(p) {
  if (!p || p.vfxHidden || p.hidden) return null;
  if (p.rating != null && Number.isFinite(Number(p.rating))) return Math.round(Number(p.rating));
  const bat = Number(p.batting) || 0;
  const bowl = Number(p.bowling) || 0;
  let raw;
  switch (p.role) {
    case "BAT":
    case "WK":
      raw = bat * 0.9 + bowl * 0.1;
      break;
    case "AR":
      raw = bat * 0.5 + bowl * 0.5;
      break;
    case "BOWL":
      raw = bowl * 0.9 + bat * 0.1;
      break;
    default:
      raw = (bat + bowl) / 2;
  }
  return Math.round(raw);
}

function isMarqueePlayer(p) {
  return Boolean(p && p.marquee && !p.vfxHidden && !p.hidden);
}

function clientBidReason(amount) {
  const api = window.IplState;
  const you = state && state.you;
  const a = state && state.auction;
  if (api && api.bidBlockReason) {
    const min = amount != null ? amount : (a && (a.minBidLakhs != null ? a.minBidLakhs : (Number(a.currentBidLakhs) || 0) + 1));
    const detailed = api.bidBlockReason(you, a, min);
    if (detailed && !/leading bid/i.test(detailed)) return detailed;
    return (a && a.youReason) || detailed || "You cannot bid right now.";
  }
  return (a && a.youReason) || "You cannot bid right now.";
}

function openActionReason(message, title) {
  const modal = document.getElementById("action-reason");
  const body = document.getElementById("action-reason-body");
  const heading = document.getElementById("action-reason-title");
  if (!modal || !body) {
    toast(message);
    return;
  }
  if (heading) heading.textContent = title || "Just so you know";
  body.textContent = message;
  modal.hidden = false;
}

function closeActionReason() {
  const modal = document.getElementById("action-reason");
  if (modal) modal.hidden = true;
}

function openRulesModal() {
  const modal = document.getElementById("rules-modal");
  if (modal) modal.hidden = false;
}

function closeRulesModal() {
  const modal = document.getElementById("rules-modal");
  if (modal) modal.hidden = true;
}

function closeSamayPreview() {
  samayPreviewDismissed = true;
  const box = document.getElementById("samay-preview");
  if (box) box.hidden = true;
}

function disabledAttr(on) {
  return on ? `class="is-disabled" aria-disabled="true"` : "";
}

function roomLinkApi() {
  return window.IplRoomLink || {};
}

function currentOrigin() {
  return window.location.origin;
}

function shareableRoomUrl(code) {
  const api = roomLinkApi();
  if (api.roomUrl) return api.roomUrl(currentOrigin(), code);
  const c = String(code || "").trim().toUpperCase();
  return c ? `${currentOrigin()}/r/${c}` : "";
}

function parseRoomFromLocation() {
  const api = roomLinkApi();
  return api.parseRoomCode ? api.parseRoomCode(window.location) : null;
}

function setRoomUrl(code) {
  const api = roomLinkApi();
  const path = api.roomPath ? api.roomPath(code) : (code ? `/r/${String(code).toUpperCase()}` : "/");
  const here = `${window.location.pathname}${window.location.search}`;
  if (here !== path) history.replaceState(null, "", path);
}

function clearRoomUrl() {
  if (window.location.pathname !== "/" || window.location.search) {
    history.replaceState(null, "", "/");
  }
}

function saveName(name) {
  try {
    if (name) localStorage.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
}

function loadSavedName() {
  try {
    return localStorage.getItem(NAME_KEY) || "";
  } catch {
    return "";
  }
}

function saveSession(code, name) {
  sessionStorage.setItem(STORE_KEY, JSON.stringify({ code, name }));
  saveName(name);
}
function loadSession() {
  try {
    return JSON.parse(sessionStorage.getItem(STORE_KEY) || "null");
  } catch {
    return null;
  }
}

function toast(msg) {
  if (!msg) return;
  toastEl.hidden = false;
  toastEl.textContent = msg;
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => {
    toastEl.hidden = true;
  }, 2800);
}

const REJOIN_KEYS = "ipl-rejoin-keys";

/** Private per-team rejoin keys, kept in this browser (most recent 20 rooms). */
function rejoinSlot(code, name) {
  return `${String(code || "").trim().toUpperCase()}:${String(name || "").trim().toLowerCase()}`;
}
function loadRejoinKey(code, name) {
  try {
    const all = JSON.parse(localStorage.getItem(REJOIN_KEYS) || "{}");
    return (all[rejoinSlot(code, name)] || {}).key || null;
  } catch {
    return null;
  }
}
function saveRejoinKey(code, name, key) {
  if (!code || !name || !key) return;
  try {
    const all = JSON.parse(localStorage.getItem(REJOIN_KEYS) || "{}");
    all[rejoinSlot(code, name)] = { key, at: Date.now() };
    const keep = Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 20);
    localStorage.setItem(REJOIN_KEYS, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    /* ignore: private mode or storage blocked */
  }
}

function emit(event, payload) {
  const body = { ...(payload || {}) };
  if (event === "joinRoom" && !body.rejoinKey) {
    const key = loadRejoinKey(body.code, body.name);
    if (key) body.rejoinKey = key;
  }
  return new Promise((resolve) => {
    socket.emit(event, body, (res) => {
      const out = res || { ok: true };
      if ((event === "joinRoom" || event === "createRoom") && out.ok && out.rejoinKey) {
        saveRejoinKey(out.code || body.code, out.name || body.name, out.rejoinKey);
      }
      resolve(out);
    });
  });
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function remainingMs(endsAt) {
  if (state && state.paused) return Math.max(0, state.pauseRemainingMs || 0);
  if (state && state.powerReveal && endsAt) {
    const frozenAt = (state.powerReveal.endsAt || Date.now()) - (Number(state.powerReveal.revealMs) || 0);
    return Math.max(0, endsAt - frozenAt);
  }
  return Math.max(0, (endsAt || 0) - Date.now());
}

function isTimerFrozen() {
  return Boolean(state && (state.paused || state.powerReveal || state.powerWait || isPlayerIntroActive()));
}

function characterIdOf(obj) {
  if (!obj) return "";
  return obj.characterId || obj.identityId || obj.id || "";
}

function characterApi() {
  return window.IplCharacters || window.IplIdentities;
}

function teamMark(franchise, size = "", title = "") {
  if (!franchise) return "";
  const api = characterApi();
  const pack = { ...franchise, id: characterIdOf(franchise) };
  const imgFn = api && (api.characterImg || api.logoImg);
  const img = (imgFn && pack.id)
    ? imgFn(pack, { alt: title || pack.character || pack.name || "", className: "team-mark-img" })
    : "";
  const inner = img || esc(franchise.character || "");
  const label = title || characterTooltip(franchise) || franchise.character || "";
  return `<span class="team-mark-wrap ${esc(size)}" style="--c:${esc(franchise.color)};--c2:${esc(franchise.color2 || "")}" title="${esc(label)}">${inner}</span>`;
}

function accentColor(franchise) {
  if (!franchise) return "";
  return franchise.text || franchise.color || "";
}

function characterName(franchise) {
  return (franchise && (franchise.character || franchise.name)) || "";
}

function characterTooltip(franchise) {
  const meme = characterName(franchise);
  const real = franchise && franchise.realName;
  if (meme && real && real !== meme) return `${meme} (${real})`;
  return meme || real || "";
}

function leaveHomeApi() {
  return window.IplLeaveHome || {};
}

function goHome() {
  stayOnHome = true;
  endingByUs = false;
  bootGen += 1;
  const api = leaveHomeApi();
  if (api.clearSessionStorage) api.clearSessionStorage(sessionStorage);
  else {
    try { sessionStorage.removeItem(STORE_KEY); } catch {}
  }
  state = null;
  lastError = "";
  lastNomineeId = null;
  landing = null;
  hideSoldModal(true);
  closePowerConfirm();
  clearRoomUrl();
  render();
}

async function confirmAction(message) {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "confirm-backdrop";
    wrap.innerHTML = `<div class="confirm-card">
      <h2>Are you sure?</h2>
      <p class="lede">${esc(message)}</p>
      <div class="actions">
        <button class="btn danger" data-ok>End game</button>
        <button class="btn secondary" data-cancel>Cancel</button>
      </div>
    </div>`;
    const done = (val) => { wrap.remove(); resolve(val); };
    wrap.querySelector("[data-ok]").addEventListener("click", () => done(true));
    wrap.querySelector("[data-cancel]").addEventListener("click", () => done(false));
    wrap.addEventListener("click", (e) => { if (e.target === wrap) done(false); });
    document.body.appendChild(wrap);
  });
}

function hideSoldModal(force) {
  if (soldModalTimer) {
    clearTimeout(soldModalTimer);
    soldModalTimer = null;
  }
  const modal = document.getElementById("sold-modal");
  if (modal) {
    modal.hidden = true;
    modal.classList.remove("is-in", "is-unsold");
  }
  renderSlotPicker();
  if (force) soldModalKey = null;
}

/* ---- All-rounder slot picker (Rapid, Bullet) ---------------------------------
   The winner sees their squad laid out by position and taps an open batting or
   bowling spot for the all-rounder. Everyone else sees "X is choosing a slot". */
let slotPickerSig = null;
let slotPickerBusy = false;

function activeSlotChoice() {
  const sc = state && state.slotChoice;
  const evt = state && state.lastEvent;
  if (!sc || !evt || evt.type !== "sold" || !evt.player || evt.player.id !== sc.playerId) return null;
  if (!isSoldRevealActive()) return null;
  return sc;
}

function slotLabel(slot) {
  if (packId() !== "ipl") return roleTitle(slot).toLowerCase();
  return slot === "BOWL" ? "bowling" : "batting";
}

function slotPickerRows(you, sc) {
  const quota = modeInfo().quota || {};
  const others = (you.squad || []).filter((e) => e.player && e.player.id !== sc.playerId);
  const groups = (packUi("slotGroups", null) || [["BAT", "Batting"], ["WK", "Wicketkeeper"], ["BOWL", "Bowling"]]).filter(([role]) => (quota[role] || 0) > 0);
  return groups.map(([role, title]) => {
    const have = others.filter((e) => e.player.role === role);
    const n = Math.max(quota[role] || 0, have.length);
    const rows = [];
    let suggested = false;
    for (let i = 0; i < n; i++) {
      const e = have[i];
      if (e) {
        rows.push(`<div class="pick-slot is-filled" data-role="${esc(role)}"><span class="r">${roleChipHtml(role)}</span><span class="pick-name">${esc(e.player.name)}</span></div>`);
      } else if (sc.openSlots.includes(role)) {
        const def = sc.defaultSlot === role && !suggested;
        if (def) suggested = true;
        rows.push(`<button type="button" class="pick-slot is-open${def ? " is-default" : ""}" data-slot="${esc(role)}" data-role="${esc(role)}"><span class="r">${roleChipHtml(role)}</span><span class="pick-name">${esc(packUi("slotPick", {}).open || "Open · tap to place")}</span>${def ? '<span class="pick-hint">Suggested</span>' : ""}</button>`);
      } else {
        rows.push(`<div class="pick-slot is-locked" data-role="${esc(role)}"><span class="r">${roleChipHtml(role)}</span><span class="pick-name">${esc(packUi("slotPick", {}).keeper || "Open · keeper only")}</span></div>`);
      }
    }
    return `<div class="pick-group"><p class="pick-group-title">${esc(title)}</p>${rows.join("")}</div>`;
  }).join("");
}

function renderSlotPicker() {
  const host = document.getElementById("sold-slot");
  const card = document.getElementById("sold-card");
  if (!host) return;
  const sc = activeSlotChoice();
  if (card) card.classList.toggle("is-choosing", Boolean(sc));
  if (!sc) {
    host.hidden = true;
    host.innerHTML = "";
    slotPickerSig = null;
    slotPickerBusy = false;
    return;
  }
  const mine = Boolean(state.you && state.you.name === sc.teamName);
  const sig = [mine ? 1 : 0, sc.playerId, sc.openSlots.join(","), sc.defaultSlot, slotPickerBusy ? 1 : 0,
    mine ? (state.you.squad || []).map((e) => `${e.player.id}${e.slot || ""}`).join(",") : ""].join("|");
  host.hidden = false;
  if (sig === slotPickerSig) return;
  slotPickerSig = sig;
  if (!mine) {
    host.innerHTML = `<p class="pick-wait"><strong>${esc(sc.teamName)}</strong> ${esc(packUi("slotPick", {}).wait || "is choosing a slot for")} ${esc(sc.playerName)}<span class="pick-dots" aria-hidden="true"></span></p>`;
    return;
  }
  const sp = packUi("slotPick", null);
  host.innerHTML = `<p class="pick-title">${sp ? esc(sp.title.replace("{name}", sc.playerName)) : `Place ${esc(sc.playerName)} in your squad`}</p>
    <p class="pick-sub">${esc(sp ? sp.sub : "He counts as a batter and a bowler, but fills one spot. Tap an open spot.")}</p>
    <div class="pick-squad${slotPickerBusy ? " is-busy" : ""}">${slotPickerRows(state.you, sc)}</div>`;
}

async function chooseSlotFromPicker(btn) {
  if (slotPickerBusy || !btn) return;
  const slot = btn.getAttribute("data-slot");
  if (!slot) return;
  slotPickerBusy = true;
  renderSlotPicker();
  const res = await emitOrToast("chooseSlot", { slot }, "Could not place him there.");
  if (!res || !res.ok) {
    slotPickerBusy = false;
    renderSlotPicker();
  }
}

function soldRevealLeftMs() {
  if (state && state.paused) return Math.max(0, state.pauseRemainingMs || 0);
  const until = state && state.soldRevealUntil;
  return Math.max(0, (until || 0) - Date.now());
}

function updateSoldRevealUi() {
  const modal = document.getElementById("sold-modal");
  if (!modal || modal.hidden) return;
  const choice = activeSlotChoice();
  const total = Number(choice ? choice.ms : (state && state.lastEvent && state.lastEvent.revealMs)) || 5000;
  const left = soldRevealLeftMs();
  const bar = document.getElementById("sold-progress-bar");
  if (bar) {
    const pct = total > 0 ? Math.max(0, Math.min(100, (left / total) * 100)) : 0;
    bar.style.width = `${pct}%`;
  }
  const count = document.getElementById("sold-countdown");
  if (count) {
    if (state && state.paused) count.textContent = "Paused";
    else if (choice) {
      const secs = Math.ceil(left / 1000);
      const mine = Boolean(state.you && state.you.name === choice.teamName);
      count.textContent = mine
        ? (secs > 0 ? `Auto-placing in the ${slotLabel(choice.defaultSlot)} spot in ${secs}s` : "Placing…")
        : (secs > 0 ? `Waiting for ${choice.teamName} · ${secs}s` : "Next lot…");
    } else {
      const secs = Math.ceil(left / 1000);
      const auto = state.lastEvent && state.lastEvent.auto;
      const more = Number(state.lastEvent && state.lastEvent.autoFillRemaining) || 0;
      if (auto) {
        if (secs > 0) count.textContent = more > 0 ? `Next player in ${secs}s` : `Wrapping up in ${secs}s`;
        else count.textContent = more > 0 ? "Next player…" : "Wrapping up…";
      } else {
        count.textContent = secs > 0 ? `Next lot in ${secs}s` : "Starting next lot…";
      }
    }
  }
  const btn = document.getElementById("sold-continue");
  if (btn) btn.disabled = Boolean(state && state.paused);
}

function isSoldRevealActive() {
  if (!state || state.phase === "ended" || state.auction) return false;
  const evt = state.lastEvent;
  if (!evt || (evt.type !== "sold" && evt.type !== "unsold" && evt.type !== "skipped")) return false;
  const until = state.soldRevealUntil;
  if (until && until > Date.now()) return true;
  // Keep showing if the reveal was paused past the original deadline.
  if (state.paused && until && !state.auction) return true;
  return false;
}

function armSoldModalHide() {
  if (soldModalTimer) {
    clearTimeout(soldModalTimer);
    soldModalTimer = null;
  }
  if (state && state.paused) return;
  const ms = soldRevealLeftMs();
  const modal = document.getElementById("sold-modal");
  soldModalTimer = setTimeout(() => {
    soldModalTimer = null;
    if (state && state.paused && isSoldRevealActive()) return;
    if (modal) {
      modal.hidden = true;
      modal.classList.remove("is-in", "is-unsold");
    }
  }, Math.max(0, ms));
}

function fillSoldModal(evt) {
  const modal = document.getElementById("sold-modal");
  if (!modal || !evt) return null;
  const unsold = evt.type === "unsold" || evt.type === "skipped";
  modal.classList.toggle("is-unsold", unsold);
  const color = evt.color || "#f5c518";
  const textColor = evt.text || color;
  const card = document.getElementById("sold-card");
  if (card) {
    card.style.setProperty("--c", color);
    card.style.setProperty("--ct", textColor);
    card.style.setProperty("--c2", evt.color2 || "");
  }
  const kicker = document.getElementById("sold-kicker");
  if (kicker) kicker.textContent = unsold ? packUi("stampUnsold", "Unsold").replace(/!$/, "") : packUi("soldKicker", "Sold");
  const shot = document.getElementById("sold-shot");
  if (shot && window.IplHeadshot) IplHeadshot.mount(shot, evt.player || {}, { id: "sold-shot" });
  const playerEl = document.getElementById("sold-player");
  if (playerEl) playerEl.textContent = (evt.player && evt.player.name) || "";
  const line = document.getElementById("sold-line");
  if (line) {
    if (evt.type === "skipped") {
      line.textContent = evt.reason || packUi("unsoldLine", packId() === "ipl" ? "Went unsold." : "Left behind.");
    } else if (unsold) {
      line.innerHTML = esc(packUi("unsoldLine", packId() === "ipl" ? "Went unsold." : "Left behind."));
    } else {
      const buyer = esc(evt.buyerName || evt.short || "a team");
      line.innerHTML = `${esc(packUi("soldLine", packId() === "ipl" ? "SOLD to" : "RECRUITED by"))} <span class="sold-buyer"><span class="sold-buyer-swatch" aria-hidden="true"></span><strong>${buyer}</strong></span> for ${money(evt.priceLakhs)}`;
    }
  }
  return modal;
}

function showSoldModal(evt) {
  if (!evt || !evt.player) return;
  if (evt.type !== "sold" && evt.type !== "unsold" && evt.type !== "skipped") return;
  const key = `${evt.type}:${evt.player.id}:${evt.buyerName || ""}:${evt.priceLakhs || ""}`;
  const already = soldModalKey === key;
  const modal = already ? document.getElementById("sold-modal") : fillSoldModal(evt);
  if (!modal) return;
  soldModalKey = key;
  if (!already) {
    modal.hidden = false;
    modal.classList.remove("is-in");
    void modal.offsetWidth;
    modal.classList.add("is-in");
    if (evt.type === "sold" && window.IplSounds && soldRevealLeftMs() > (Number(evt.revealMs) || 5000) - 2500) {
      const me = state && state.you;
      IplSounds.play(me && evt.buyerName && me.name === evt.buyerName ? "soldYou" : "sold");
    }
    if (evt.type === "sold" && window.IplFx && typeof IplFx.celebrateSold === "function") {
      IplFx.celebrateSold({
        color: evt.color || evt.buyerColor,
        marquee: typeof isMarqueePlayer === "function" && isMarqueePlayer(evt.player),
        priceLakhs: evt.priceLakhs,
      });
    }
  } else {
    modal.hidden = false;
  }
  armSoldModalHide();
  updateSoldRevealUi();
}

function syncSoldModal() {
  if (!state || state.phase === "ended") {
    hideSoldModal(true);
    return;
  }
  if (isLastTeamFillActive()) {
    hideSoldModal(true);
    return;
  }
  if (isSoldRevealActive()) {
    const evt = state.lastEvent;
    showSoldModal({ ...evt, revealUntil: state.soldRevealUntil });
    renderSlotPicker();
    return;
  }
  hideSoldModal();
}

function lastTeamFillLeftMs() {
  if (state && state.paused) return Math.max(0, state.pauseRemainingMs || 0);
  const until = state && (state.lastTeamFillUntil || (state.lastTeamFill && state.lastTeamFill.endsAt));
  return Math.max(0, (until || 0) - Date.now());
}

function isLastTeamFillActive() {
  if (!state || state.phase === "ended" || state.auction) return false;
  const fill = state.lastTeamFill;
  if (!fill || !fill.entries || !fill.entries.length) return false;
  const until = state.lastTeamFillUntil || fill.endsAt;
  if (until && until > Date.now()) return true;
  if (state.paused && until && !state.auction) return true;
  // Keep the overlay up until the server ends it, even if the clock just finished.
  if (fill && !state.paused) return Boolean(until);
  return false;
}

function hideLastTeamFill(force) {
  if (lastTeamFillTimer) {
    clearTimeout(lastTeamFillTimer);
    lastTeamFillTimer = null;
  }
  const modal = document.getElementById("last-team-fill");
  if (modal) {
    modal.hidden = true;
    modal.classList.remove("is-in");
  }
  if (force) lastTeamFillKey = null;
}

function updateLastTeamFillUi() {
  const modal = document.getElementById("last-team-fill");
  if (!modal || modal.hidden) return;
  const fill = state && state.lastTeamFill;
  const total = Number(fill && fill.revealMs) || 3000;
  const left = lastTeamFillLeftMs();
  const bar = document.getElementById("last-team-fill-progress-bar");
  if (bar) {
    const pct = total > 0 ? Math.max(0, Math.min(100, (left / total) * 100)) : 0;
    bar.style.width = `${pct}%`;
  }
  const count = document.getElementById("last-team-fill-countdown");
  if (count) {
    if (state && state.paused) count.textContent = "Paused";
    else {
      const secs = Math.ceil(left / 1000);
      count.textContent = secs > 0 ? `Continuing in ${secs}s` : "Moving on…";
    }
  }
  const btn = document.getElementById("last-team-fill-continue");
  if (btn) btn.disabled = Boolean(state && state.paused);
}

function fillLastTeamFillModal(fill) {
  const modal = document.getElementById("last-team-fill");
  if (!modal || !fill) return null;
  const color = fill.color || "#f5c518";
  const textColor = fill.text || color;
  const card = document.getElementById("last-team-fill-card");
  if (card) {
    card.style.setProperty("--c", color);
    card.style.setProperty("--ct", textColor);
    card.style.setProperty("--c2", fill.color2 || "");
  }
  const teamName = fill.buyerName || fill.buyerShort || "The last team";
  const kicker = document.getElementById("last-team-fill-kicker");
  if (kicker) kicker.textContent = "Squad filled";
  const logo = document.getElementById("last-team-fill-logo");
  if (logo) {
    const cid = characterIdOf(fill);
    const fr = cid ? { id: cid, characterId: cid, color, color2: fill.color2, text: textColor, character: teamName } : null;
    logo.innerHTML = fr ? teamMark(fr, "lg", teamName) : "";
  }
  const title = document.getElementById("last-team-fill-team");
  if (title) title.textContent = teamName;
  const line = document.getElementById("last-team-fill-line");
  if (line) {
    const n = (fill.entries || []).length;
    line.textContent = n === 1
      ? "This player joins the squad at the starting bid."
      : "These players join the squad at the starting bid.";
  }
  const list = document.getElementById("last-team-fill-list");
  if (list) {
    list.innerHTML = (fill.entries || []).map((row) => {
      const p = row.player || {};
      const role = p.role ? `<span class="fill-meta">${esc(p.role)}</span>` : "";
      return `<li><span class="fill-name">${esc(p.name || "")}${role}</span><span class="fill-price">${money(row.priceLakhs)}</span></li>`;
    }).join("");
  }
  return modal;
}

function showLastTeamFillModal(fill) {
  if (!fill) return;
  const key = `${fill.buyerName || ""}:${(fill.entries || []).map((r) => (r.player && r.player.id) || "").join(",")}`;
  const already = lastTeamFillKey === key;
  const modal = already ? document.getElementById("last-team-fill") : fillLastTeamFillModal(fill);
  if (!modal) return;
  lastTeamFillKey = key;
  if (!already) {
    modal.hidden = false;
    modal.classList.remove("is-in");
    void modal.offsetWidth;
    modal.classList.add("is-in");
  } else {
    modal.hidden = false;
  }
  if (lastTeamFillTimer) {
    clearTimeout(lastTeamFillTimer);
    lastTeamFillTimer = null;
  }
  if (!(state && state.paused)) {
    lastTeamFillTimer = setTimeout(() => {
      lastTeamFillTimer = null;
      if (state && state.paused && isLastTeamFillActive()) return;
      // The server advances the game; keep the overlay until state says it's over.
      if (!isLastTeamFillActive()) hideLastTeamFill();
    }, Math.max(0, lastTeamFillLeftMs()));
  }
  updateLastTeamFillUi();
}

function syncLastTeamFill() {
  if (!state || state.phase === "ended" || state.phase === "captains" || state.phase === "results" || state.phase === "simulating") {
    hideLastTeamFill(true);
    return;
  }
  if (isLastTeamFillActive()) {
    showLastTeamFillModal(state.lastTeamFill);
    return;
  }
  hideLastTeamFill();
}


function yourCharacterId() {
  const you = state && state.you;
  const fr = you && you.franchise;
  return (fr && (fr.characterId || fr.id)) || (you && (you.characterId || you.identityId || you.key)) || "";
}

function yourCharacterLines() {
  const id = yourCharacterId();
  const api = window.IplCharacters;
  if (api && api.characterLines) return api.characterLines(id) || [];
  const fr = state && state.you && state.you.franchise;
  const raw = (fr && fr.lines) || [];
  return raw.map((item, i) => (
    typeof item === "string" ? { id: `${id}:${i}`, text: item } : item
  ));
}

function quickChatLines() {
  return yourCharacterLines();
}

function quickChatBarHtml() {
  const lines = quickChatLines();
  return lines.map((l) => `<button type="button" class="quick-chat-btn" data-quick-chat="${esc(l.id)}">${esc(l.text)}</button>`).join("");
}

function missingRolesLabel(missing) {
  if (!missing) return "—";
  if (Array.isArray(missing)) return missing.length ? missing.join(", ") : "full";
  const parts = Object.entries(missing).filter(([, n]) => n > 0).map(([role, n]) => `${role}×${n}`);
  return parts.length ? parts.join(", ") : "full";
}

function syncWaitModal() {
  const modal = document.getElementById("wait-modal");
  if (!modal) return;
  const wait = state && state.powerWait;
  const show = Boolean(wait && state.phase !== "ended" && !state.powerReveal);
  modal.hidden = !show;
  if (!show) return;
  const kicker = document.getElementById("wait-kicker");
  const title = document.getElementById("wait-title");
  const prompt = document.getElementById("wait-prompt");
  const body = document.getElementById("wait-body");
  const timer = document.getElementById("wait-timer");
  const bar = document.getElementById("quick-chat-bar");
  if (kicker) kicker.textContent = wait.powerName || "Power";
  if (title) {
    if (wait.kind === "chai") title.textContent = "Chai Break";
    else if (wait.kind === "rakhi_choices") title.textContent = wait.youMustChoose ? "Rakhi Ka Swayamvar" : "Waiting for answers";
    else title.textContent = wait.youAreActor ? (wait.powerName || "Pick a target") : `${wait.actorName || "A team"} is choosing`;
  }
  if (prompt) prompt.textContent = wait.prompt || "";
  if (timer) {
    if (wait.endsAt) {
      const secs = Math.ceil(Math.max(0, wait.endsAt - Date.now()) / 1000);
      timer.textContent = `${secs}s left`;
      timer.hidden = false;
    } else {
      timer.textContent = wait.kind === "chai" ? "Only Dolly can end this" : "";
      timer.hidden = !timer.textContent;
    }
  }
  if (bar) {
    bar.hidden = false;
    if (!bar.dataset.ready) {
      bar.innerHTML = `<p class="quick-chat-label">Quick chat</p><div class="quick-chat-row">${quickChatBarHtml()}</div>`;
      bar.dataset.ready = "1";
    }
  }
  if (!body) return;
  let html = "";
  if (wait.kind === "chai") {
    if (wait.youAreActor) {
      const peek = wait.preview || [];
      if (peek.length) {
        html += `<div class="chai-peek"><p class="hint">Next up (private)</p><ol class="chai-peek-list">`;
        for (const pl of peek) {
          if (pl.hidden) html += `<li class="is-vfx">${esc(pl.name)}</li>`;
          else {
            const iconPack = packHasIcons() && pl.stats && packStats();
            const ratings = pl.stats && packStats() ? statLine(pl) : [pl.batting != null ? `Bat ${pl.batting}` : null, pl.bowling != null ? `Bowl ${pl.bowling}` : null, pl.fielding != null ? `Field ${pl.fielding}` : null].filter(Boolean).join(" · ");
            html += iconPack
              ? `<li><strong>${esc(pl.name)}</strong> · ${roleChipHtml(pl.role)} · ${statLineHtml(pl, "chai")}</li>`
              : `<li><strong>${esc(pl.name)}</strong> · ${esc(pl.role || "")}${pl.overseas ? " · OS" : ""}${ratings ? ` · ${esc(ratings)}` : ""}</li>`;
          }
        }
        html += `</ol></div>`;
      }
      if (wait.table) {
        html += `<div class="chai-table-wrap"><table class="chai-table"><thead><tr><th>Team</th><th>Pts</th><th>Squad</th><th>Missing</th></tr></thead><tbody>`;
        for (const row of wait.table) {
          const squad = (row.squad || []).map((p) => `${p.name} (${p.role})`).join(", ") || "—";
          html += `<tr class="${row.banned ? "is-banned" : ""}"><td>${esc(row.teamName || row.name)}${row.banned ? " · banned" : ""}</td><td>${row.purseLakhs}</td><td>${esc(squad)}</td><td>${esc(missingRolesLabel(row.missingRoles))}</td></tr>`;
        }
        html += `</tbody></table></div>`;
      }
      html += `<button type="button" class="btn" id="chai-khatam">Chai khatam</button>`;
    } else {
      html += `<p class="lede">Wait for Dolly. The break ends in 90 seconds if she does not end it sooner.</p>`;
    }
  } else if (wait.kind === "rakhi_choices") {
    if (wait.youMustChoose) {
      const purse = Number(state.you && state.you.purseLakhs) || 0;
      const payAmount = Number(wait.payAmount) || 3;
      const canPay = purse >= payAmount;
      const payWhy = canPay ? "" : `You need ${payAmount} points to pay — refuse and sit out the next lot instead.`;
      html += `<div class="wait-actions">
        <button type="button" class="btn ${canPay ? "" : "is-disabled"}" id="rakhi-pay" data-rakhi-choice="pay" ${canPay ? "" : 'aria-disabled="true"'} title="${esc(payWhy || `Pay ${payAmount} points`)}" ${payWhy ? `aria-describedby="rakhi-pay-why"` : ""}>Pay ${payAmount} points</button>
        <button type="button" class="btn secondary" id="rakhi-refuse" data-rakhi-choice="refuse">Refuse (sit out next lot)</button>
      </div>
      ${canPay ? `<p class="hint">Timeout = refuse.</p>` : `<p class="hint" id="rakhi-pay-why">${esc(payWhy)}</p>`}`;
    } else {
      html += `<p class="lede">${wait.youChoice ? `You chose to ${wait.youChoice}.` : "Waiting for rivals."}</p>`;
    }
  } else if (wait.youAreActor && wait.options) {
    if (wait.kind === "pick_team") {
      html += `<div class="wait-options">` + wait.options.map((o) =>
        `<button type="button" class="btn secondary wait-pick" data-target-key="${esc(o.key)}">${esc(o.teamName || o.name)}${o.wipe ? ` · wipe ${o.wipe}` : ""}</button>`
      ).join("") + `</div>`;
    } else if (wait.kind === "pick_player") {
      html += `<div class="wait-options">` + wait.options.map((o) =>
        `<button type="button" class="btn secondary wait-pick" data-player-id="${esc(o.playerId)}">${esc(o.player && o.player.name)} · ${esc(o.player && o.player.role)} · ${o.priceLakhs} pts from ${esc(o.fromName)}</button>`
      ).join("") + `</div>`;
    } else if (wait.kind === "pick_swap") {
      html += `<p class="hint">Pick a rival</p><div class="wait-options">` + wait.options.map((o) =>
        `<button type="button" class="btn secondary wait-pick" data-player-id="${esc(o.playerId)}">${esc(o.player && o.player.name)} · ${esc(o.player && o.player.role)} from ${esc(o.fromName)}</button>`
      ).join("") + `</div>`;
      html += `<p class="hint">Pick your player</p><div class="wait-options">` + (wait.own || []).map((o) =>
        `<button type="button" class="btn secondary wait-swap" data-swap-id="${esc(o.playerId)}">${esc(o.player && o.player.name)} · ${esc(o.player && o.player.role)}</button>`
      ).join("") + `</div>`;
    }
  } else {
    html += "";
  }
  body.innerHTML = html;
}

function syncSamayPreview() {
  const box = document.getElementById("samay-preview");
  if (!box) return;
  const preview = state && state.you && state.you.samayPreview;
  const show = Boolean(preview && preview.length && state.phase === "auction" && !samayPreviewDismissed);
  box.hidden = !show;
  if (!show) return;
  const list = document.getElementById("samay-list");
  if (!list) return;
  list.innerHTML = preview.map((p) => {
    if (p.hidden) return `<li class="is-vfx">${esc(p.name)}</li>`;
    if (packHasIcons() && p.stats && packStats()) return `<li><strong>${esc(p.name)}</strong> · ${roleChipHtml(p.role)} · ${statLineHtml(p, "samay")}</li>`;
    return `<li><strong>${esc(p.name)}</strong> · ${esc(roleShort(p.role))}${p.overseas ? " · OS" : ""} · ${esc(statLine(p))}</li>`;
  }).join("");
}

function playerIntroSource() {
  if (!state) return null;
  return state.playerIntro || (state.auction && state.auction.playerIntro) || null;
}

function isPlayerIntroActive() {
  if (!state || state.phase !== "auction" || !state.auction) return false;
  const intro = playerIntroSource();
  if (!intro) return false;
  if (state.paused) return true;
  const until = state.playerIntroUntil || intro.endsAt;
  if (until && until > Date.now()) return true;
  // Keep the modal up until the server ends it.
  return Boolean(intro);
}

function playerIntroLeftMs() {
  if (state && state.paused) return Math.max(0, state.pauseRemainingMs || 0);
  const intro = playerIntroSource();
  const until = state && (state.playerIntroUntil || (intro && intro.endsAt));
  return Math.max(0, (until || 0) - Date.now());
}

function hidePlayerIntro() {
  const modal = document.getElementById("player-intro");
  if (modal) {
    modal.hidden = true;
    modal.classList.remove("is-in", "is-vfx");
  }
}

function fillPlayerIntro() {
  const modal = document.getElementById("player-intro");
  const a = state && state.auction;
  const p = a && a.nominee;
  if (!modal || !p) return null;
  const hidden = Boolean(p.vfxHidden || p.hidden);
  modal.classList.toggle("is-vfx", hidden);
  const nameEl = document.getElementById("player-intro-name");
  if (nameEl) nameEl.textContent = p.name || "";
  const kicker = document.getElementById("player-intro-kicker");
  if (kicker) kicker.textContent = hidden ? "VFX loading" : packUi("blockKicker", "On the block");
  const meta = document.getElementById("player-intro-meta");
  if (meta) {
    meta.innerHTML = hidden
      ? `<span class="tag vfx-tag">VFX</span><span class="tag">???</span>`
      : `${roleTag(p.role)}${p.role === flexRoleId() && modeInfo().flexAR ? `<span class="tag">${esc(packId() === "ipl" ? "Bat or bowl spot" : `${flexSlotsPhrase()} spot`)}</span>` : ""}${p.overseas ? `<span class="tag os">Overseas</span>` : ""}`;
  }
  const blurbEl = document.getElementById("player-intro-blurb");
  if (blurbEl) {
    blurbEl.hidden = hidden || !p.blurb;
    blurbEl.textContent = hidden || !p.blurb ? "" : p.blurb;
  }
  const stats = document.getElementById("player-intro-stats");
  if (stats) {
    stats.hidden = hidden;
    stats.innerHTML = hidden ? "" : `
      ${packStats() ? packStats().map((d) => `<div class="player-intro-stat"><span>${packHasIcons() && d.icon ? `<span class="rc-ico" aria-hidden="true">${esc(d.icon)}</span>` : ""}${esc(d.label)}</span><strong>${esc(p.stats ? p.stats[d.id] : "—")}</strong>${meter(p.stats ? p.stats[d.id] : 0)}</div>`).join("") : `<div class="player-intro-stat"><span>Batting</span><strong>${esc(p.batting)}</strong>${meter(p.batting)}</div>
      <div class="player-intro-stat"><span>Bowling</span><strong>${esc(p.bowling)}</strong>${meter(p.bowling)}</div>`}
    `;
  }
  const bid = document.getElementById("player-intro-bid");
  const intro = playerIntroSource();
  const start = intro && intro.startBidLakhs != null ? intro.startBidLakhs : (a.startBidLakhs != null ? a.startBidLakhs : 1);
  if (bid) bid.textContent = `Starts at ${money(start)}`;
  const shot = document.getElementById("player-intro-shot");
  if (shot && window.IplHeadshot) IplHeadshot.mount(shot, p, { id: "player-intro-shot" });
  return modal;
}

function updatePlayerIntroUi() {
  // Intro duration is handled on the server. The modal itself has no
  // countdown or bid-timer display.
}

function syncPlayerIntro() {
  if (!state || state.phase !== "auction" || !isPlayerIntroActive()) {
    hidePlayerIntro();
    return;
  }
  const modal = fillPlayerIntro();
  if (!modal) return;
  if (modal.hidden) {
    modal.hidden = false;
    modal.classList.remove("is-in");
    void modal.offsetWidth;
    modal.classList.add("is-in");
  } else {
    modal.hidden = false;
  }
  updatePlayerIntroUi();
}

function syncOverlays() {
  const modal = document.getElementById("pause-modal");
  if (modal) {
    const chaiOrWait = Boolean(state && (state.chaiBreak || state.powerWait));
    const paused = Boolean(state && state.paused && !state.powerReveal && !chaiOrWait && state.phase && state.phase !== "ended");
    modal.hidden = !paused;
    const msg = document.getElementById("pause-msg");
    if (msg) msg.textContent = paused ? `Game paused by ${state.pausedBy || "a team"}.` : "";
    const btn = document.getElementById("resume");
    if (btn) {
      const you = state && state.you;
      const can = you && (you.isHost || (state.pausedBy && you.name === state.pausedBy));
      btn.hidden = !paused;
      btn.disabled = !can;
    }
  }
  syncSoldModal();
  syncPlayerIntro();
  syncLastTeamFill();
  syncPowerModal();
  syncWaitModal();
  syncSamayPreview();
  syncPowerConfirm();
}

function meter(value) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  return `<div class="meter" aria-hidden="true"><i style="width:${pct}%"></i></div>`;
}

/** A pack item may carry a one-line bio (fictional survivors do). Shown under the lot, never for hidden lots. */
function lotBlurbHtml(p) {
  if (!p || !p.blurb || p.vfxHidden) return "";
  const tags = `<span class="tags">${p.fictional ? `<span class="tag fic-tag">Fictional</span>` : ""}${p.unhinged ? `<span class="tag unh-tag">Unhinged</span>` : ""}${p.tag ? `<span class="tag meme-tag">${esc(p.tag)}</span>` : ""}</span>`;
  return `<div class="lot-blurb ${p.unhinged ? "is-unhinged" : ""}" id="lot-blurb">${tags}<p>${esc(p.blurb)}</p></div>`;
}

function roleTag(role) {
  return `<span class="tag role-${esc(role)}">${roleChipHtml(role)}</span>`;
}

/** Role tag for a squad entry; a Rapid/Bullet all-rounder also shows which spot he fills. */
function roleTagFor(entry) {
  const role = entry && entry.player && entry.player.role;
  if (role === flexRoleId() && entry.slot) {
    if (packHasIcons()) {
      return `<span class="tag role-${esc(role)}" title="Fills a ${esc(slotLabel(entry.slot))} spot">${roleChipHtml(role)} <span class="slot-sfx">as ${esc(roleTitle(entry.slot))}</span></span>`;
    }
    const sfx = packId() === "ipl" ? (entry.slot === "BOWL" ? "bowl" : "bat") : roleShort(entry.slot).toLowerCase();
    return `<span class="tag role-${esc(role)}" title="Fills a ${esc(slotLabel(entry.slot))} spot">${esc(roleShort(role))} <span class="slot-sfx">· ${esc(sfx)}</span></span>`;
  }
  return roleTag(role);
}

function formPctOf(src) {
  if (!src || src.formPct == null || src.formPct === "") return null;
  const n = Number(src.formPct);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function formLabel(src, { prefix = "Current form " } = {}) {
  const n = typeof src === "number" ? Math.round(src) : formPctOf(src);
  if (n == null) return "";
  const cls = n > 100 ? "is-hot" : n < 100 ? "is-cold" : "is-even";
  return `<span class="form-pct ${cls}">${prefix}${n}%</span>`;
}

const MODE_FALLBACKS = {
  classical: { id: "classical", name: "Classical", squadSize: 11, purse: 100, overs: 20, quota: { BAT: 4, WK: 1, AR: 2, BOWL: 4 }, compositionLabel: "4 BAT · 1 WK · 2 AR · 4 BOWL", purseOptions: [50, 75, 100, 120, 150], summary: "Classical · 11-player squad", blurb: "Full IPL-style auction" },
  rapid: { id: "rapid", name: "Rapid", squadSize: 5, purse: 50, overs: 10, quota: { BAT: 2, WK: 1, AR: 0, BOWL: 2 }, compositionLabel: "2 BAT · 1 WK · 2 BOWL", purseOptions: [30, 40, 50, 65, 80], summary: "Rapid · 5-player squad", blurb: "Five-player sprint" },
  bullet: { id: "bullet", name: "Bullet", squadSize: 3, purse: 30, overs: 2, quota: { BAT: 1, WK: 1, AR: 0, BOWL: 1 }, compositionLabel: "1 BAT · 1 WK · 1 BOWL", purseOptions: [20, 25, 30, 40, 50], summary: "Bullet · 3-player squad", blurb: "Three-player dash" },
};

function modeInfo() {
  const raw = state && state.mode;
  const id = (raw && raw.id) || (typeof raw === "string" ? raw : "classical");
  const base = MODE_FALLBACKS[id] || MODE_FALLBACKS.classical;
  if (raw && typeof raw === "object") return { ...base, ...raw, quota: raw.quota || base.quota, purseOptions: raw.purseOptions || base.purseOptions };
  return base;
}

function modePill() {
  const m = modeInfo();
  return `<span class="pill mode-pill">${esc(m.name)} · ${m.squadSize} ${packId() === "ipl" ? "players" : `${packUi("introNoun", "player")}s`}</span>`;
}

/** Game types for the picked theme: the pack's own modes, or the three IPL ones. */
function packModeList(id) {
  const p = themePacks.find((t) => t.id === id);
  if (p && Array.isArray(p.modes) && p.modes.length && p.modes[0].quota) return p.modes;
  return ["classical", "rapid", "bullet"].map((m) => MODE_FALLBACKS[m]);
}

function defaultModeFor(id) {
  const p = themePacks.find((t) => t.id === id);
  return (p && p.defaultMode) || "classical";
}

function gameModeCards() {
  return packModeList(selectedPack).map((m) => {
    const id = m.id;
    const on = selectedMode === id;
    return `<button type="button" class="game-mode ${on ? "selected" : ""}" data-mode="${id}" role="radio" aria-checked="${on ? "true" : "false"}">
      <strong>${esc(m.name)}</strong>
      <span class="game-mode-size">${m.squadSize}-${esc(packId() === "ipl" ? "player" : (packUi("introNoun", "player")))} squad</span>
      <small>${compositionHtml(m)}</small>
    </button>`;
  }).join("");
}

/** Theme cards for the host. Coming-soon packs show but cannot be chosen. */
function themeCards(selectedId) {
  return themePacks.map((t) => {
    const soon = !t.selectable;
    const on = !soon && selectedId === t.id;
    const accent = (t.theme && t.theme.accent) || "#f5c518";
    return `<button type="button" class="theme-card ${on ? "selected" : ""} ${soon ? "soon" : ""}" data-pack="${esc(t.id)}" role="radio" aria-checked="${on ? "true" : "false"}" ${soon ? 'aria-disabled="true" disabled' : ""} style="--accent:${esc(accent)}">
      <span class="theme-icon" aria-hidden="true">${THEME_ICONS[t.id] || ""}</span>
      <span class="theme-info"><strong>${esc(t.name)}</strong><small>${esc(t.tagline || "")}</small>${soon ? '<span class="theme-badge">Coming soon</span>' : ""}</span>
    </button>`;
  }).join("");
}

function parkRulesButton() {
  const rulesBtn = document.getElementById("open-rules");
  const topbar = document.querySelector(".topbar");
  if (rulesBtn && topbar && rulesBtn.parentElement !== topbar) topbar.appendChild(rulesBtn);
  return rulesBtn;
}

function placeRulesButton(home) {
  const rulesBtn = document.getElementById("open-rules");
  if (!rulesBtn) return;
  if (home) {
    const brand = document.querySelector(".topbar .brand");
    if (brand) brand.after(rulesBtn);
    return;
  }
  const actions = topMeta.querySelector(".top-actions");
  if (actions) actions.insertBefore(rulesBtn, actions.firstChild);
}

function soundToggleHtml() {
  return window.IplSounds ? IplSounds.toggleHtml() : "";
}

const PHASE_LABELS = {
  lobby: "Lobby",
  auction: "Auction",
  captains: "Captain & boosters",
  formBoosts: "Form swings",
  simulating: "Simulating",
  results: "Results",
  ended: "Ended",
};

function phaseLabel(phase) {
  return PHASE_LABELS[phase] || String(phase || "");
}

/** IPL's static page text, kept so switching themes back restores it. */
let shellDefaults = null;

function captureShellDefaults() {
  if (shellDefaults) return shellDefaults;
  const q = (sel) => document.querySelector(sel);
  shellDefaults = {
    title: document.title,
    description: (q('meta[name="description"]') || {}).content || "",
    brandH1: (q(".brand h1") || {}).textContent || "",
    kicker: (q(".brand-kicker") || {}).textContent || "",
    rulesTitle: (q("#rules-title") || {}).textContent || "",
    rulesHtml: (q(".rules-list") || {}).innerHTML || "",
    stampSold: (q(".stamp-sold") || {}).textContent || "Sold!",
    stampUnsold: (q(".stamp-unsold") || {}).textContent || "Unsold",
  };
  return shellDefaults;
}

/** Brand, rules text, sold stamps and the theme stylesheet follow the pack in play. */
function applyPackShell() {
  const d = captureShellDefaults();
  const id = packId();
  document.documentElement.dataset.pack = id;
  const ui = (curPack() && curPack().ui) || {};
  const set = (sel, text) => { const el = document.querySelector(sel); if (el && el.textContent !== text) el.textContent = text; };
  set(".brand h1", ui.title || d.brandH1);
  set(".brand-kicker", ui.kicker || d.kicker);
  set("#rules-title", ui.rulesTitle || d.rulesTitle);
  set(".stamp-sold", ui.stampSold || d.stampSold);
  set(".stamp-unsold", ui.stampUnsold || d.stampUnsold);
  const rules = document.querySelector(".rules-list");
  const rulesHtml = Array.isArray(ui.rules) ? ui.rules.map((r) => `<li>${esc(r)}</li>`).join("") : d.rulesHtml;
  if (rules && rules.innerHTML !== rulesHtml) rules.innerHTML = rulesHtml;
  const credits = document.getElementById("rules-credits");
  if (credits) {
    const lines = ui.art && Array.isArray(ui.art.credits) ? ui.art.credits : [];
    const html = lines.length ? `<h3>Credits</h3><ul>${lines.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : "";
    if (credits.innerHTML !== html) credits.innerHTML = html;
    credits.hidden = !lines.length;
  }
  syncPackArt();
  const wantTitle = ui.documentTitle || d.title;
  if (document.title !== wantTitle) document.title = wantTitle;
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.content = ui.description || d.description;
}

/** Roles, flex role and currency words for the shared client logic. */
function configurePack() {
  const pack = curPack();
  if (window.IplState && IplState.configure) IplState.configure(state && state.mode, pack);
  if (window.IplRing && IplRing.configure) IplRing.configure({ flexRole: flexRoleId(), plural: currencyWords().plural, ...bubbleCurrency() });
  applyPackShell();
}

/** Names that themed wording must not touch: camps, co-owners, survivors. */
function protectedNames() {
  const out = new Set();
  const add = (v) => { if (v && typeof v === "string") out.add(v); };
  if (!state) return [];
  for (const f of state.franchises || []) {
    add(f.name);
    if (f.franchise) { add(f.franchise.name); add(f.franchise.realName); add(f.franchise.character); }
    for (const s of f.squad || []) add(s.player && s.player.name);
  }
  for (const e of state.soldLog || []) add(e.player && e.player.name);
  add(state.auction && state.auction.nominee && state.auction.nominee.name);
  for (const c of state.characters || []) { add(c.name); add(c.realName); add(c.character); }
  for (const t of (state.tournament && state.tournament.teams) || []) for (const s of t.squad || []) add(s.player && s.player.name);
  return [...out];
}

let themePass = null;
/** Re-word static UI strings ("Captain", "Sold") for themed packs. A no-op for IPL. */
function scheduleThemePass() {
  const pack = curPack();
  if (!pack || !pack.textSwaps || !window.IplVocab || themePass) return;
  themePass = requestAnimationFrame(() => {
    themePass = null;
    const p = curPack();
    if (!p || !p.textSwaps) return;
    IplVocab.themeDom(document.body, p, protectedNames());
  });
}

if (typeof MutationObserver === "function" && typeof document !== "undefined") {
  new MutationObserver(scheduleThemePass).observe(document.body, { childList: true, subtree: true, characterData: true });
}

function renderTop() {
  parkRulesButton();
  configurePack();
  if (!state || !state.code || state.phase === "ended") {
    topMeta.hidden = true;
    topMeta.innerHTML = "";
    placeRulesButton(true);
    return;
  }
  topMeta.hidden = false;
  const you = state.you;
  const canPause = state.phase === "auction" || state.phase === "captains" || state.phase === "formBoosts" || isResultsRevealPending();
  const pauseLabel = state.paused ? "Paused" : "Pause";
  const hostEnd = you && you.isHost
    ? `<button class="btn danger" id="end-game" type="button">End game</button>`
    : `<button class="btn secondary" id="leave" type="button">Leave</button>`;
  const youPill = you
    ? `<span class="pill you-pill">${teamMark(you.franchise, "sm", you.name)}<span style="color:${esc(accentColor(you.franchise))}">${esc(you.name)}</span></span>`
    : "";
  if (state.phase === "lobby") {
    topMeta.innerHTML = `
      ${youPill}
      <span class="top-actions">${soundToggleHtml()}${hostEnd}</span>
    `;
    placeRulesButton(false);
    return;
  }
  topMeta.innerHTML = `
    <span class="pill">Room <strong>${esc(state.code)}</strong></span>
    ${modePill()}
    <span class="pill">${esc(phaseLabel(state.phase))}</span>
    ${youPill}
    ${you ? `<span class="pill">Purse <strong>${money(you.purseLakhs)}</strong></span>` : ""}
    <span class="top-actions">
      ${soundToggleHtml()}
      ${canPause ? `<button class="btn secondary" id="pause" type="button" ${state.paused || state.powerReveal ? "disabled" : ""}>${pauseLabel}</button>` : ""}
      ${hostEnd}
    </span>
  `;
  placeRulesButton(false);
}

function gameDoneView() {
  const code = landing && landing.code;
  return `
    <section class="panel game-over-page" id="game-done">
      ${code ? `<p class="kicker">Room ${esc(code)}</p>` : ""}
      <h2>This game is done</h2>
      <p class="lede">This room has ended. You can start or join a new game from the main page.</p>
      <div class="actions">
        <button class="btn" id="go-home" type="button">Go to main page</button>
      </div>
    </section>
  `;
}

function roomNotFoundView() {
  const code = landing && landing.code;
  return `
    <section class="panel game-over-page" id="room-not-found">
      ${code ? `<p class="kicker">Room ${esc(code)}</p>` : ""}
      <h2>Room not found</h2>
      <p class="lede">This room doesn't exist or the link has expired.</p>
      <div class="actions">
        <button class="btn" id="go-home" type="button">Go to main page</button>
      </div>
    </section>
  `;
}

function joinLinkView() {
  const code = landing && landing.code;
  return `
    <section class="panel join-link" id="join-link">
      <p class="kicker">Room ${esc(code || "")}</p>
      <h2>Join this room</h2>
      <p class="lede">Enter your team name to join. Rejoin with the same name if you were already in the game.</p>
      <label for="name">Team name</label>
      <input id="name" maxlength="24" placeholder="e.g. Night Owls" autocomplete="nickname" enterkeyhint="go" autocapitalize="words" spellcheck="false" />
      <div class="actions">
        <button class="btn" id="join" type="button">Join room</button>
        <button class="btn secondary" id="go-home" type="button">Main page</button>
      </div>
      <p class="error" id="home-error">${esc(lastError)}</p>
    </section>
  `;
}

function homeView() {
  return `
    <section class="home">
      <div class="panel name-bar">
        <label for="name">Team name</label>
        <input id="name" maxlength="24" placeholder="e.g. Night Owls" autocomplete="nickname" enterkeyhint="go" autocapitalize="words" spellcheck="false" />
        <p class="hint">Must be unique in the room. Rejoin with the same name and code.</p>
      </div>
      <section class="hero">
        <div class="panel">
          <h2>Create a room</h2>
          <div class="game-mode-block theme-block">
            <p class="game-mode-label" id="theme-label">Theme</p>
            <div class="theme-cards no-theme" role="radiogroup" aria-labelledby="theme-label">${themeCards(selectedPack)}</div>
          </div>
          <div class="game-mode-block">
            <p class="game-mode-label" id="game-type-label">Game type</p>
            <div class="game-modes" id="game-modes" role="radiogroup" aria-labelledby="game-type-label">${gameModeCards()}</div>
          </div>
          <div class="actions">
            <button class="btn" id="create">Create room</button>
          </div>
          <p class="hint">2–10 teams. Purse and squad size follow the game type.</p>
        </div>
        <div class="panel">
          <h2>Join a room</h2>
          <p class="lede">Enter the 6-character room code.</p>
          <div class="row">
            <div>
              <label for="code">Room code</label>
              <input id="code" maxlength="6" placeholder="e.g. K7MQ2P" style="text-transform:uppercase" autocomplete="off" spellcheck="false" autocapitalize="characters" inputmode="text" enterkeyhint="go" />
            </div>
          </div>
          <div class="actions">
            <button class="btn secondary" id="join">Join room</button>
          </div>
          <p class="error" id="home-error">${esc(lastError)}</p>
        </div>
      </section>
    </section>
  `;
}

let boosterPreviewOpen = false;

/** Booster prices for after the auction, so players know what to save for. */
function boosterPreviewHtml() {
  const list = (state && state.boosterPreview) || [];
  if (!list.length) return "";
  const prices = list.map((b) => Number(b.pricePoints) || 0);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const rows = [...list]
    .sort((a, b) => (Number(a.pricePoints) || 0) - (Number(b.pricePoints) || 0))
    .map((b) => `<li><span>${esc(b.name)}</span><span class="tag">${money(b.pricePoints)}</span></li>`)
    .join("");
  return `<details class="booster-preview" id="booster-preview" ${boosterPreviewOpen ? "open" : ""}>
      <summary>Boosters after the auction: ${lo === hi ? money(lo) : `${lo}–${money(hi)}`}. Save points if you want one.</summary>
      <ul>${rows}</ul>
    </details>`;
}

/** Host: collapsible theme picker. Everyone else: the theme name. */
function themeLobbyHtml(isHost) {
  const cur = (state && state.pack) || themePacks.find((t) => t.id === selectedPack) || themePacks[0];
  if (!isHost) return `<p class="lobby-theme no-theme">Theme · <strong>${esc(cur.name)}</strong></p>`;
  return `<details class="lobby-theme-picker" id="lobby-theme">
      <summary class="no-theme">Theme · <strong>${esc(cur.name)}</strong></summary>
      <div class="theme-cards no-theme" role="radiogroup" aria-label="Theme">${themeCards(cur.id)}</div>
    </details>`;
}

/** Host: pick the game type in the lobby (needed after a theme switch). Only shown when the pack has several. */
function modeSelectHtml(isHost, mode) {
  const list = packModeList(packId());
  if (!isHost || list.length < 2) return "";
  return `<div class="lobby-purse lobby-gametype">
        <label for="lobby-mode-select">Game type</label>
        <select id="lobby-mode-select">${list.map((m) => `<option value="${esc(m.id)}" ${m.id === mode.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>
      </div>`;
}

function lobbyView() {
  const isHost = state.you && state.you.isHost;
  const ready = state.franchises.length >= state.minPlayers;
  const api = characterApi();
  const catalog = state.characters || state.identities || (api && (api.CHARACTERS || api.IDENTITIES)) || [];
  const mine = characterIdOf(state.you && state.you.franchise);
  const ownerById = new Map();
  for (const f of state.franchises || []) {
    const id = characterIdOf(f.franchise);
    if (id) ownerById.set(id, f.name);
  }
  const getPack = api && (api.getCharacter || api.getIdentity);
  const imgFn = api && (api.characterImg || api.logoImg);
  const picker = catalog
    .map((id) => {
      const pack = id && id.id ? id : ((getPack && getPack(id)) || {});
      const selected = Boolean(mine && pack.id === mine);
      const used = ownerById.has(pack.id) && !selected;
      const label = characterName(pack);
      const tip = characterTooltip(pack);
      const owner = used ? (ownerById.get(pack.id) || "") : "";
      const aria = used && owner ? `${label}, taken by ${owner}` : tip || label;
      const img = imgFn ? imgFn(pack, { alt: tip || label, className: "team-mark-img" }) : "";
      const power = pack.power && pack.power.name ? pack.power : null;
      const powerTip = power ? `${power.name}${(themedPowerText(power) || power.description) ? ` — ${themedPowerText(power) || power.description}` : ""}` : "";
      const powerLine = selected && power ? `<span class="character-power" title="${esc(powerTip)}">${esc(power.name)}</span>` : "";
      const nameLine = label ? `<span class="character-label">${esc(label)}</span>` : "";
      return `<button type="button" class="character-choice logo-choice ${selected ? "selected" : ""} ${used ? "taken" : ""}" data-character="${esc(pack.id)}" data-identity="${esc(pack.id)}" style="--c:${esc(pack.color)}" ${used ? "disabled" : ""} title="${esc(tip || label)}" aria-label="${esc(aria)}">
        ${img}
        ${nameLine}
        ${powerLine}
        ${used && owner ? `<span class="character-owner">${esc(owner)}</span>` : ""}
      </button>`;
    })
    .join("");
  const cards = state.franchises
    .map(
      (f) => `
      <div class="franchise-card ${f.connected ? "" : "offline"}" style="--c:${esc(f.franchise.color)}">
        ${teamMark(f.franchise, "lg", f.name)}
        <div>
          <p class="short" style="color:${esc(accentColor(f.franchise))}">${esc(f.name)}</p>
          ${(() => {
            const bits = [];
            if (f.isHost) bits.push("Host");
            if (!f.connected) bits.push("offline");
            if (f.eliminated) bits.push("eliminated");
            const form = formLabel(f);
            const owner = bits.length ? `<p class="owner">${esc(bits.join(" · "))}</p>` : "";
            return `${owner}${form ? `<p class="owner">${form}</p>` : ""}`;
          })()}
        </div>
      </div>`
    )
    .join("");
  const mode = modeInfo();
  const purseOpts = [...(mode.purseOptions || [50, 75, 100, 120, 150])];
  if (state.purseLakhs && !purseOpts.includes(state.purseLakhs)) purseOpts.push(state.purseLakhs);
  purseOpts.sort((a, b) => a - b);
  const purseSelect = isHost
    ? `<div class="lobby-purse">
        <label for="purse">Purse</label>
        <select id="purse">
          ${purseOpts.map((n) => `<option value="${n}" ${state.purseLakhs === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>`
    : `<p class="lobby-purse-read">${money(state.purseLakhs)} each</p>`;
  const timerChoices = state.bidTimerChoices || [];
  const timerSelect = isHost && timerChoices.length
    ? `<div class="lobby-purse lobby-timer">
        <label for="bid-timer">Bid timer</label>
        <select id="bid-timer">
          ${timerChoices.map((n) => `<option value="${n}" ${state.bidTimerSeconds === n ? "selected" : ""}>${n} s</option>`).join("")}
        </select>
      </div>`
    : state.bidTimerSeconds ? `<p class="lobby-purse-read">${esc(String(state.bidTimerSeconds))} s per bid</p>` : "";
  const startHint = isHost
    ? `<p class="hint">Min ${state.minPlayers} teams to start.</p>`
    : `<p class="hint">Waiting for the host to start.</p>`;
  return `
    <section class="panel lobby">
      ${window.IplPackArt && packArtConfig() ? IplPackArt.lobbyHtml(esc) : ""}
      <div class="lobby-share">
        <p class="lobby-share-label">Share this code</p>
        <p class="room-code">${esc(state.code)}</p>
        <div class="lobby-share-actions">
          <button class="btn" id="share-whatsapp" type="button">Share on WhatsApp</button>
          <button class="btn secondary" id="copy-link" type="button">Copy link</button>
          ${typeof navigator !== "undefined" && navigator.share ? `<button class="btn secondary" id="share-native" type="button">Share</button>` : ""}
        </div>
      </div>
      <div class="lobby-settings">
        ${themeLobbyHtml(isHost)}
        ${modeSelectHtml(isHost, mode)}
        <p class="lobby-mode">${esc(mode.name)} · ${compositionHtml(mode)}${mode.flexAR ? ` · 1 ${esc(flexNounText())} may fill a ${esc(flexSlotsPhrase())} spot` : ""}</p>
        ${purseSelect}
        ${timerSelect}
      </div>
      ${boosterPreviewHtml()}
      <div class="lobby-teams">
        <p class="lobby-teams-label">Teams ${state.franchises.length} / ${state.maxPlayers}</p>
        <div class="franchise-grid">${cards}</div>
      </div>
      <div class="actions lobby-start">
        ${isHost ? `<button class="btn" id="start" ${ready ? "" : "disabled"}>Start auction</button>` : ""}
        ${startHint}
      </div>
      <p class="error">${esc(lastError)}</p>
      <div class="character-section" id="choose-character">
        <h3>Choose your ${esc(ownerWord())}</h3>
        <p class="hint">Greyed-out ${esc(ownerWord(true))} are taken. Unpicked ones are assigned at start.</p>
        <div class="character-picker logo-picker">${picker}</div>
      </div>
    </section>
  `;
}

/** The quota role a squad entry fills: a Rapid/Bullet all-rounder fills the spot he was slotted into. */
function effectiveSlotRole(entry, flex) {
  const role = entry.player.role;
  if (flex && role === flexRoleId() && flex.slots.includes(entry.slot)) return entry.slot;
  return role;
}

function slotRows(franchise) {
  const quota = (modeInfo().quota) || { BAT: 4, WK: 1, AR: 2, BOWL: 4 };
  const flex = modeInfo().flexAR || null;
  const groups = (modeInfo().roleIds || ["BAT", "WK", "AR", "BOWL"])
    .map((role) => [role, quota[role] || 0])
    .filter(([, n]) => n > 0);
  const rows = [];
  for (const [role, minCount] of groups) {
    const matches = (franchise.squad || []).filter((s) => effectiveSlotRole(s, flex) === role);
    const count = Math.max(minCount, matches.length);
    for (let i = 0; i < count; i++) {
      const slot = matches[i];
      if (slot) {
        const isAr = Boolean(flex && slot.player.role === flexRoleId());
        rows.push({
          role,
          label: isAr ? roleChipHtml(flexRoleId()) : roleChipHtml(role),
          filled: true,
          name: slot.player.name,
          cap: Boolean(slot.isCaptain),
          price: money(slot.priceLakhs),
        });
      } else {
        rows.push({ role, label: roleChipHtml(role), filled: false, name: "Open slot", cap: false, price: "—" });
      }
    }
  }
  return rows;
}

/** The two highest stat ids on an item, for the bold rows in the ring tap. */
function hubBestStats(p) {
  const defs = packStats();
  if (!defs || !p || !p.stats) return new Set();
  return new Set(defs.map((d, i) => ({ id: d.id, i, v: Number(p.stats[d.id]) || 0 })).sort((a, b) => b.v - a.v || a.i - b.i).slice(0, 2).map((r) => r.id));
}

function slotHtml(row) {
  if (row.filled) {
    return `<div class="slot" data-role="${esc(row.role)}" data-filled="1">
            <span class="r">${row.label || esc(row.role)}</span>
            <span class="slot-name">${esc(row.name)}${row.cap ? ' <span class="cap">CAP</span>' : ""}</span>
            <span class="slot-price">${esc(row.price)}</span>
          </div>`;
  }
  return `<div class="slot empty" data-role="${esc(row.role)}" data-filled="0"><span class="r">${row.label || esc(row.role)}</span><span class="slot-name">Open slot</span><span class="slot-price">—</span></div>`;
}

function squadSlots(franchise) {
  return `<div class="slots">${slotRows(franchise).map(slotHtml).join("")}</div>`;
}


function teamStripHtml(a) {
  const snap = (a && a.lotSnapshot) || [];
  if (!snap.length) return "";
  const still = new Set(((a && a.stillIn) || []).map((t) => t.name));
  const leader = a.currentBidderName;
  return snap
    .map((row) => {
      const live = (state.franchises || []).find((f) => f.name === row.name);
      const pending = row.pending != null ? row.pending : Math.max(0, (state.squadSize || modeInfo().squadSize || 11) - (row.squadSize || 0));
      const done = Boolean(row.complete) || Boolean(live && live.complete) || pending === 0;
      const out = !row.eliminated && !done && !still.has(row.name);
      const banned = Boolean((live && live.banned) || row.banned);
      const cls = [
        "team-chip",
        banned ? "is-banned" : "",
        row.eliminated && !banned ? "is-eliminated" : "",
        done && !row.eliminated ? "is-done" : "",
        out ? "is-out" : "",
        leader && row.name === leader ? "is-leader" : "",
      ].filter(Boolean).join(" ");
      const powerUsed = Boolean((live && live.powerUsed) || row.powerUsed);
      const need = banned ? "banned" : row.eliminated ? "out" : done ? "done" : `need ${pending}`;
      const formSrc = (live && live.formPct != null) ? live : row;
      const form = formLabel(formSrc);
      const formTip = formPctOf(formSrc) != null ? ` · Current form ${formPctOf(formSrc)}%` : "";
      const tip = `${row.name} · ${row.purseLakhs} pts at start of this lot · ${
        banned ? "Banned for match fixing" : row.eliminated ? "eliminated" : done ? "squad complete" : out ? "opted out of this player" : `${pending} slot${pending === 1 ? "" : "s"} left`
      }${powerUsed ? " · power used" : ""}${formTip}`;
      const fr = { id: characterIdOf(row), characterId: characterIdOf(row), color: row.color, color2: row.color2, text: row.text };
      return `<button type="button" class="${cls}" data-team-id="${esc((row.name || "").toLowerCase())}" data-team-name="${esc(row.name)}" title="${esc(tip)}" style="--c:${esc(row.color)};--c2:${esc(row.color2 || "")};--ct:${esc(row.text || row.color)}">
        ${teamMark(fr, "sm", row.name)}
        <span class="chip-name">${esc(row.name)}${banned ? `<span class="chip-banned" title="Banned for match fixing">banned</span>` : ""}${powerUsed ? `<span class="chip-power-used" title="Power used">⚡</span>` : ""}</span>
        <span class="chip-meta"><b>${row.purseLakhs}</b><small>${esc(need)}</small></span>
        ${form}
      </button>`;
    })
    .join("");
}



function isStaleLobbyPowerGate(you) {
  return Boolean(
    state
    && state.phase === "auction"
    && you
    && you.canUsePower === false
    && you.canUsePowerReason === "Powers can only be used during the auction."
  );
}

function powerUseBlocked(you, used) {
  if (!you) return true;
  if (you.eliminated || you.banned) return true;
  if (you.canUsePower === false && !used && !isStaleLobbyPowerGate(you)) return true;
  return false;
}

function yourPower() {
  const you = state && state.you;
  if (!you) return null;
  if (you.power && you.power.name) return you.power;
  const pack = you.franchise && you.franchise.power;
  return pack && pack.name ? pack : null;
}

function shortenPowerReason(reason) {
  const api = window.IplPowerReasons;
  if (api && typeof api.shortenPowerReason === "function") return api.shortenPowerReason(reason);
  return reason || null;
}

function powerDisabledReason() {
  const you = state && state.you;
  if (!you || !state || state.phase !== "auction") return null;
  const power = yourPower();
  const used = Boolean(you.powerUsed) || (you.powerUsesLeft != null && you.powerUsesLeft <= 0) || (power && power.used);
  if (used) return "Used already";
  if (typeof isPlayerIntroActive === "function" && isPlayerIntroActive()) return "Not during intro";
  if (typeof isSoldRevealActive === "function" && isSoldRevealActive()) return "Lot sold";
  if (typeof isLastTeamFillActive === "function" && isLastTeamFillActive()) return "Squad being filled";
  if (state.paused) return "Paused";
  if (state.powerReveal) return "A power is on screen";
  if (state.powerWait) return "A power is waiting";
  if (you.banned) return "Banned";
  if (you.eliminated) return "Eliminated";
  if (isStaleLobbyPowerGate(you)) return null;
  if (you.canUsePowerHint) return you.canUsePowerHint;
  if (you.canUsePowerReason) return shortenPowerReason(you.canUsePowerReason);
  return null;
}

function powerButtonHtml() {
  const you = state && state.you;
  const power = yourPower();
  if (!you || !power || (state && state.phase !== "auction")) return "";
  const used = Boolean(you.powerUsed) || (you.powerUsesLeft != null && you.powerUsesLeft <= 0) || (power.used);
  const busy = Boolean(state.paused || state.powerReveal || state.powerWait || (typeof isSoldRevealActive === "function" && isSoldRevealActive()) || (typeof isLastTeamFillActive === "function" && isLastTeamFillActive()) || (typeof isPlayerIntroActive === "function" && isPlayerIntroActive()));
  const blocked = powerUseBlocked(you, used);
  const disabled = used || busy || blocked;
  const why = disabled ? powerDisabledReason() : null;
  const title = why || you.canUsePowerReason || themedPowerText(power) || power.description || power.name;
  const label = used ? `${power.name} used` : power.name;
  const whyHtml = why
    ? `<p class="power-why" id="power-why">${esc(why)}</p>`
    : `<p class="power-why" id="power-why" hidden></p>`;
  return `<button type="button" class="power-btn ${used ? "is-used" : ""} ${disabled ? "is-disabled" : ""}" id="use-power" data-power="${esc(power.name)}" ${disabled ? 'aria-disabled="true"' : ""} title="${esc(title)}" aria-describedby="${why ? "power-why" : ""}" aria-label="${esc(used ? label : `Use power: ${power.name}. ${title}`)}">
    ${teamMark(you.franchise, "sm", you.name)}
    <span class="power-btn-copy"><small>Power${used ? " used" : " · once"}</small><strong>${esc(power.name)}</strong></span>
  </button>${whyHtml}`;
}

function canShowPowerConfirm() {
  const you = state && state.you;
  const power = yourPower();
  if (!you || !power || !state || state.phase !== "auction") return false;
  const used = Boolean(you.powerUsed) || (you.powerUsesLeft != null && you.powerUsesLeft <= 0) || power.used;
  const busy = Boolean(state.paused || state.powerReveal || state.powerWait || (typeof isSoldRevealActive === "function" && isSoldRevealActive()) || (typeof isLastTeamFillActive === "function" && isLastTeamFillActive()) || (typeof isPlayerIntroActive === "function" && isPlayerIntroActive()));
  const blocked = powerUseBlocked(you, used);
  return !used && !busy && !blocked;
}

function isPowerConfirmOpen() {
  const modal = document.getElementById("power-confirm");
  return Boolean(modal && !modal.hidden);
}

function closePowerConfirm() {
  const modal = document.getElementById("power-confirm");
  if (modal) modal.hidden = true;
}

function openPowerConfirm() {
  if (!canShowPowerConfirm()) return false;
  const you = state.you;
  const power = yourPower();
  const modal = document.getElementById("power-confirm");
  if (!modal) return false;
  const face = document.getElementById("power-confirm-face");
  if (face) face.innerHTML = you.franchise ? teamMark(you.franchise, "lg", you.name) : "";
  const nameEl = document.getElementById("power-confirm-name");
  if (nameEl) nameEl.textContent = power.name || "Power";
  const funnyEl = document.getElementById("power-confirm-funny");
  const themedRule = themedPowerText(power);
  const funny = themedRule ? "" : (power.funnyDesc || "").trim();
  if (funnyEl) {
    funnyEl.textContent = funny;
    funnyEl.hidden = !funny;
  }
  const descEl = document.getElementById("power-confirm-desc");
  const rule = (themedRule || power.shortDesc || (!funny && power.description) || "").trim();
  if (descEl) {
    descEl.textContent = rule;
    descEl.hidden = !rule;
  }
  modal.hidden = false;
  const useBtn = document.getElementById("power-confirm-use");
  if (useBtn) useBtn.focus();
  return true;
}

function syncPowerConfirm() {
  if (isPowerConfirmOpen() && !canShowPowerConfirm()) closePowerConfirm();
}

async function confirmAndUsePower() {
  closePowerConfirm();
  if (!canShowPowerConfirm()) return;
  lastError = "";
  const res = await emit("usePower", {});
  if (!res || !res.ok) {
    lastError = (res && res.error) || "Could not use your power.";
    toast(lastError);
    render();
  }
}

function fillPowerModal(evt) {
  const modal = document.getElementById("power-modal");
  if (!modal || !evt) return modal;
  const card = document.getElementById("power-card");
  const color = evt.color || "var(--gold)";
  if (card) card.style.setProperty("--c", color);
  const kicker = document.getElementById("power-kicker");
  if (kicker) kicker.textContent = "Power";
  const face = document.getElementById("power-face");
  if (face) {
    const fr = { id: evt.characterId, characterId: evt.characterId, color: evt.color, image: evt.image };
    face.innerHTML = teamMark(fr, "lg", evt.powerName || "");
  }
  const nameEl = document.getElementById("power-name");
  if (nameEl) nameEl.textContent = evt.powerName || "Power";
  const teamEl = document.getElementById("power-team");
  if (teamEl) teamEl.textContent = evt.message || (evt.name ? `${evt.name} used their power` : "");
  const desc = document.getElementById("power-desc");
  if (desc) desc.textContent = themedPowerText({ id: evt.powerId }) || evt.description || "";
  return modal;
}

function hidePowerModal() {
  const modal = document.getElementById("power-modal");
  if (modal) {
    modal.hidden = true;
    modal.classList.remove("is-in");
  }
}

function showPowerModal(evt) {
  const modal = fillPowerModal(evt);
  if (!modal) return;
  modal.hidden = false;
  modal.classList.remove("is-in");
  void modal.offsetWidth;
  modal.classList.add("is-in");
}

function syncPowerModal() {
  const modal = document.getElementById("power-modal");
  if (!modal) return;
  const ev = state && state.powerReveal;
  if (state && state.phase === "auction" && ev) {
    showPowerModal(ev);
    return;
  }
  hidePowerModal();
}

function leaderFranchise(a) {
  if (!a) return null;
  const name = a.currentBidderName || a.currentBidderShort;
  if (!name) return null;
  const row = (a.stillIn || []).find((t) => t.name === name || t.isLeader)
    || (a.lotSnapshot || []).find((t) => t.name === name)
    || (state.franchises || []).find((f) => f.name === name);
  if (!row) {
    return { color: a.currentBidderColor, text: a.currentBidderColor, character: name };
  }
  if (row.franchise) return { ...row.franchise, character: name };
  return {
    id: characterIdOf(row),
    characterId: characterIdOf(row),
    color: row.color || a.currentBidderColor,
    color2: row.color2,
    text: row.text || row.color || a.currentBidderColor,
    character: name,
  };
}

function leaderLine(a) {
  if (!a) return "";
  const name = a.currentBidderName || a.currentBidderShort;
  if (!name && !a.hasBidder) {
    return `<span class="hub-leader-label">Waiting for a bid</span>`;
  }
  const label = a.isDefaultBidLeading ? "Default" : "Highest";
  const fr = leaderFranchise(a);
  const color = (fr && (fr.text || fr.color)) || a.currentBidderColor || "var(--gold)";
  return `<span class="hub-leader-label">${esc(label)}</span>${fr ? teamMark(fr, "sm", name) : ""}<strong style="color:${esc(color)}">${esc(name || "")}</strong>`;
}

function bidParts(points) {
  const n = Number(points) || 0;
  const c = currencyWords();
  return { n, unit: n === 1 ? c.singular : c.plural };
}

function youAreLeading(a, you) {
  const name = you && you.name;
  const leader = a && (a.currentBidderName || a.currentBidderShort);
  return Boolean(name && leader && name === leader);
}

function youSquadLine(you) {
  if (!you) return "";
  const n = (you.squad || []).length;
  if (you.complete) return `${n} player${n === 1 ? "" : "s"} · squad complete`;
  const left = Object.values(you.remainingQuota || {}).reduce((s, v) => s + v, 0);
  return `${n} player${n === 1 ? "" : "s"}${left ? ` · need ${left}` : ""}`;
}

function liveBidStatusHtml(a) {
  const you = state && state.you;
  const leaderName = (a && (a.currentBidderName || a.currentBidderShort)) || "";
  const youLead = youAreLeading(a, you);
  const open = Boolean(a && a.isDefaultBidLeading) || !leaderName;
  const fr = leaderFranchise(a);
  const color = (fr && (fr.text || fr.color)) || (a && a.currentBidderColor) || "var(--gold)";
  const mark = fr && leaderName ? teamMark(fr, "sm", leaderName) : "";
  const held = leaderName
    ? `<span class="live-bid-held">${mark}<span>Held by <strong style="color:${esc(color)}">${esc(leaderName)}</strong></span></span>`
    : "";
  if (open && youLead) {
    return `<p class="live-bid-banner is-win">You're winning</p>
      <p class="live-bid-sub">No bids yet — this is yours unless someone bids</p>
      ${held}`;
  }
  if (open) {
    const base = Number(a && a.currentBidLakhs) || 0;
    return `<p class="live-bid-banner is-open">Base price ${base}, no bids yet</p>
      ${held}
      <p class="live-bid-call">Bid to take the lead</p>`;
  }
  if (youLead) {
    return `<p class="live-bid-banner is-win">You're winning</p>${held}`;
  }
  if (leaderName) {
    return `<p class="live-bid-banner is-out">Outbid! ${esc(leaderName)} leads</p>${held}`;
  }
  return `<p class="live-bid-banner is-open">No bids yet</p>`;
}

function liveBidClass(a) {
  const youLead = youAreLeading(a, state && state.you);
  const open = Boolean(a && a.isDefaultBidLeading) || !(a && (a.currentBidderName || a.currentBidderShort));
  const bits = ["live-bid"];
  if (open) bits.push("is-open");
  if (youLead) bits.push("is-winning");
  else if (!open) bits.push("is-outbid");
  return bits.join(" ");
}

function liveBidSig(a) {
  if (!a) return "";
  return `${a.currentBidLakhs}|${a.currentBidderName || ""}|${a.isDefaultBidLeading ? 1 : 0}`;
}

function liveTimerText(a) {
  if (!a) return "Soon";
  const intro = isPlayerIntroActive();
  const frozen = isTimerFrozen();
  if (intro || !a.endsAt) return "Soon";
  if (frozen) return "Paused";
  return `${Math.ceil(remainingMs(a.endsAt) / 1000)}s`;
}

function liveBidHtml(a) {
  const amount = Number(a.currentBidLakhs) || 0;
  const parts = bidParts(amount);
  const open = Boolean(a.isDefaultBidLeading) || !(a.currentBidderName || a.currentBidderShort);
  const you = state && state.you;
  const color = a.currentBidderColor || "var(--gold)";
  const intro = isPlayerIntroActive();
  const frozen = isTimerFrozen();
  const secs = Math.ceil(remainingMs(a.endsAt) / 1000);
  const timerCls = `${!intro && secs <= 3 && !frozen && a.endsAt ? "low" : ""} ${frozen || intro || !a.endsAt ? "paused" : ""}`.trim();
  return `<div class="${liveBidClass(a)}" id="live-bid" data-sig="${esc(liveBidSig(a))}" style="--c:${esc(color)}">
    <div class="live-bid-amount">
      <p class="live-bid-label">${open ? "Base price" : "Current bid"}</p>
      <p class="live-bid-num" id="live-bid-num">${parts.n}<span class="live-bid-unit">${esc(parts.unit)}</span></p>
    </div>
    <div class="live-bid-status" id="live-bid-status">${liveBidStatusHtml(a)}</div>
    <div class="live-bid-meta">
      <p class="live-timer ${timerCls}" id="live-timer">${esc(liveTimerText(a))}</p>
      ${you ? `<p class="you-dock" id="you-dock"><span class="you-dock-purse">${esc(money(you.purseLakhs))}</span><span class="you-dock-squad" id="you-dock-squad">${esc(youSquadLine(you))}</span></p>` : ""}
    </div>
  </div>`;
}

function syncLiveBid(a, { flash } = {}) {
  const el = document.getElementById("live-bid");
  if (!el || !a) return;
  const prev = el.getAttribute("data-sig") || "";
  const sig = liveBidSig(a);
  const amount = document.getElementById("live-bid-num");
  const parts = bidParts(a.currentBidLakhs);
  if (amount) amount.innerHTML = `${parts.n}<span class="live-bid-unit">${esc(parts.unit)}</span>`;
  const status = document.getElementById("live-bid-status");
  if (status) status.innerHTML = liveBidStatusHtml(a);
  const label = el.querySelector(".live-bid-label");
  const open = Boolean(a.isDefaultBidLeading) || !(a.currentBidderName || a.currentBidderShort);
  if (label) label.textContent = open ? "Base price" : "Current bid";
  el.style.setProperty("--c", a.currentBidderColor || "var(--gold)");
  const keptFlash = el.classList.contains("is-flash");
  el.className = liveBidClass(a) + (keptFlash && !flash ? " is-flash" : "");
  el.setAttribute("data-sig", sig);
  if (flash && prev && prev !== sig) {
    el.classList.remove("is-flash");
    void el.offsetWidth;
    el.classList.add("is-flash");
  }
}

function maybeHapticOutbid(a) {
  const youLead = youAreLeading(a, state && state.you);
  if (lastYouLed === true && youLead === false && a && (a.currentBidderName || a.currentBidderShort)) {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(40);
    } catch {
      /* ignore */
    }
    if (window.IplSounds) IplSounds.play("outbid");
  }
  lastYouLed = youLead;
}

function observeBidSheet() {
  const box = document.getElementById("bid-box");
  const root = document.documentElement;
  const apply = () => {
    if (!box || !box.isConnected) {
      root.style.removeProperty("--bid-sheet");
      return;
    }
    const h = Math.ceil(box.getBoundingClientRect().height);
    if (!(h > 0)) return;
    const next = `${h + 12}px`;
    if (root.style.getPropertyValue("--bid-sheet") === next) return;
    root.style.setProperty("--bid-sheet", next);
    syncRingSize(true);
    queueLotIntoView();
  };
  if (bidSheetObs) {
    bidSheetObs.disconnect();
    bidSheetObs = null;
  }
  apply();
  if (!box || typeof ResizeObserver === "undefined") return;
  bidSheetObs = new ResizeObserver(apply);
  bidSheetObs.observe(box);
}

function fitHubName() {
  const el = document.getElementById("hub-name");
  if (!el) return;
  el.style.fontSize = "";
  let size = parseFloat(getComputedStyle(el).fontSize);
  if (!Number.isFinite(size) || size <= 0) return;
  const min = 16;
  // Only shrink when a word is wider than the name box. Height is handled in CSS
  // so the 2-line name stays a hero size and is not clipped by the circle.
  for (let i = 0; i < 20 && size > min; i++) {
    if (el.scrollWidth <= el.clientWidth + 1) break;
    size -= 0.5;
    el.style.fontSize = `${size}px`;
  }
}

function bidButtonsHtml(a) {
  const choices = (window.IplState && IplState.bidChoices(state)) || { options: [], canOptOut: false };
  const options = choices.options || [];
  const shown = options.filter((o) => o.show);
  const primaryOpt = shown[0] || options[0];
  const rest = shown.slice(1);
  let primary;
  if (primaryOpt) {
    const enabled = Boolean(shown[0] && shown[0].enabled);
    primary = `<button class="btn bid-amt bid-primary ${enabled ? "" : "is-disabled"}" data-step="${primaryOpt.step}" aria-label="Bid ${primaryOpt.amount} points" ${enabled ? "" : 'aria-disabled="true"'}>
      <span class="bid-primary-label">Bid ${primaryOpt.amount}</span>
    </button>`;
  } else {
    primary = `<button class="btn bid-amt bid-primary is-disabled" type="button" aria-disabled="true" data-bid-blocked="1"><span class="bid-primary-label">Bid</span></button>`;
  }
  const extras = rest
    .map((o) => `<button class="btn bid-amt bid-extra ${o.enabled ? "" : "is-disabled"}" data-step="${o.step}" aria-label="Bid ${o.amount} points" ${o.enabled ? "" : 'aria-disabled="true"'}>
        <span class="bid-amt-num">${o.amount}</span>
        <span class="bid-amt-unit">${esc(bidParts(o.amount).unit)}</span>
      </button>`)
    .join("");
  const extrasWrap = extras ? `<div class="bid-raises bid-extras">${extras}</div>` : "";
  const opt = `<button class="btn bid-optout" id="optout" ${choices.canOptOut ? "" : "disabled"}>Opt out</button>`;
  return `${primary}${extrasWrap}${opt}`;
}

function auctionView() {
  const a = state.auction;
  const you = state.you;
  if (!a) {
    return `<section class="panel"><p class="lede"><span class="cricket-spinner" aria-hidden="true"></span>Preparing the next player…</p></section>`;
  }
  const p = a.nominee;
  const secs = Math.ceil(remainingMs(a.endsAt) / 1000);
  const event = state.lastEvent;
  let banner = "";
  if (event && event.player && event.player.id !== p.id) {
    if (event.type === "sold") {
      banner = `<div class="sold-banner"><strong style="color:${esc(event.color || "")}">${esc(event.buyerName || event.short)}</strong> signed ${esc(event.player.name)} for ${money(event.priceLakhs)}.</div>`;
    } else if (event.type === "skipped") {
      const reason = event.reason || `${event.player.name} was skipped — no team could take this player.`;
      banner = `<div class="sold-banner unsold">${esc(event.player.name)} — ${esc(reason)}</div>`;
    } else if (event.type === "unsold") {
      banner = `<div class="sold-banner unsold">${esc(event.player.name)} went unsold.</div>`;
    } else if (event.type === "eliminated") {
      banner = `<div class="sold-banner unsold"><strong>${esc(event.buyerName || event.short || event.name)}</strong> ${esc(event.reason || "Eliminated - insufficient purse")}.</div>`;
    }
  }

  return `
    <div>${banner}</div>
    <section class="auction-layout">
      <div class="panel player-card ${p.vfxHidden ? "is-vfx" : ""} ${isMarqueePlayer(p) ? "is-marquee" : ""}">
        ${packHasIcons()
          ? `<div class="lot-quota">${compositionHtml(modeInfo())}</div><p class="lede lot-line">${a.lotId && a.lotTotal ? `Lot ${a.lotId} of ${a.lotTotal}` : a.lotId ? `Lot ${a.lotId}` : "On the block"} · starts at ${money(a.startBidLakhs != null ? a.startBidLakhs : 1)}</p>`
          : `<p class="lede">${esc(modeInfo().compositionLabel)} · ${a.lotId && a.lotTotal ? `Lot ${a.lotId} of ${a.lotTotal}` : a.lotId ? `Lot ${a.lotId}` : "On the block"} · starts at ${money(a.startBidLakhs != null ? a.startBidLakhs : 1)}</p>`}
        <div class="live-bid-wrap">${liveBidHtml(a)}</div>
        ${you ? lowBudgetBannerHtml(you) : ""}
        ${lotBlurbHtml(p)}
        <p class="nominee-kicker">${esc(p.name)}</p>
        <div class="auction-stage">
          <div class="ring-wrap">
            <div class="ring-stage">
              <div class="ring-ground-shadow" aria-hidden="true"></div>
              <div class="ring-tilt">
                <svg id="auction-ring" role="img" aria-label="Teams in the auction"></svg>
              </div>
            </div>
            <div class="auction-stumps" aria-hidden="true">
              <span class="bail b1"></span><span class="bail b2"></span>
              <span class="stump s1"></span><span class="stump s2"></span><span class="stump s3"></span>
            </div>
            <div class="hub ${isMarqueePlayer(p) ? "is-marquee" : ""} ${p.role === "WK" ? "is-wk" : ""} ${hubRatingOpen && !p.vfxHidden ? "is-rating" : ""}" id="auction-hub" role="button" tabindex="0" aria-pressed="${hubRatingOpen && !p.vfxHidden ? "true" : "false"}" aria-label="${p.vfxHidden ? "Current player hidden" : (packStats() ? "Show survival stats" : p.role === "WK" ? "Show batting, bowling and fielding ratings" : "Show batting and bowling ratings")}" style="--c:${esc(a.currentBidderColor || "var(--gold)")}">
              <div class="hub-inner">
                <div class="hub-identity" id="hub-identity">
                  ${window.IplHeadshot ? IplHeadshot.markup(p, { id: "hub-headshot" }) : ""}
                  ${isMarqueePlayer(p) ? `<span class="marquee-badge">Marquee</span>` : ""}
                  <p class="hub-name ${p.vfxHidden ? "is-vfx" : ""}" id="hub-name">${esc(p.name)}</p>
                  <div class="hub-meta ${p.vfxHidden ? "is-vfx" : ""}">
                    ${p.vfxHidden ? `<span class="tag vfx-tag">VFX</span>` : `${roleTag(p.role)}${p.overseas ? `<span class="tag os">Overseas</span>` : ""}`}
                  </div>
                </div>
                ${p.vfxHidden ? "" : packStats() ? `<div class="hub-rating is-stats" id="hub-rating">${packStats().map((d) => `<div class="hub-stat${hubBestStats(p).has(d.id) ? " is-best" : ""}"><p class="hub-stat-label">${packHasIcons() && d.icon ? `<span class="rc-ico" aria-hidden="true">${esc(d.icon)}</span><span class="hs-word">${esc(d.label)}</span>` : esc(d.short)}</p><p class="hub-stat-value">${p.stats && p.stats[d.id] != null ? esc(p.stats[d.id]) : "—"}</p></div>`).join("")}</div>` : `<div class="hub-rating${p.role === "WK" ? " is-wk" : ""}" id="hub-rating">
                    <div class="hub-stat">
                      <p class="hub-stat-label">Bat</p>
                      <p class="hub-stat-value">${p.batting != null ? p.batting : "—"}</p>
                    </div>
                    <div class="hub-stat">
                      <p class="hub-stat-label">Bowl</p>
                      <p class="hub-stat-value">${p.bowling != null ? p.bowling : "—"}</p>
                    </div>
                    ${p.role === "WK" ? `<div class="hub-stat">
                      <p class="hub-stat-label">Field</p>
                      <p class="hub-stat-value">${p.fielding != null ? p.fielding : "—"}</p>
                    </div>` : ""}
                  </div>`}
              </div>
            </div>
          </div>
        </div>
      </div>
      <aside class="panel side">
        <h3 style="display:flex;gap:8px;align-items:center">${you ? teamMark(you.franchise, "sm", you.name) : ""}${you ? esc(you.name) : "Squad"}</h3>
        ${you ? `<p class="purse">${money(you.purseLakhs)}</p><p class="lede" id="side-lede">${you.banned ? "Banned for match fixing · " : you.eliminated ? "Eliminated - insufficient purse · " : ""}${you.squad.length} player${you.squad.length === 1 ? "" : "s"}${you.complete ? " · squad complete" : (() => { const n = Object.values(you.remainingQuota || {}).reduce((s, v) => s + v, 0); return n ? ` · need ${n} more` : ""; })()}${formPctOf(you) != null ? ` · ${formLabel(you)}` : ""}</p>` : ""}
        ${you ? `<div id="side-slots">${squadSlots(you)}</div>` : ""}
        ${boosterPreviewHtml()}
        <div class="bid-box" id="bid-box">
          ${lotEffectBannerHtml(a)}
          <div id="power-btn-wrap">${powerButtonHtml()}</div>
          <div class="bid-cta">
            ${a.youReason && !bidWhyShouldHide(a) ? `<p class="why" id="bid-why">${esc(a.youReason)}</p>` : `<p class="why" id="bid-why" hidden></p>`}
            <p class="bid-label">Your bid</p>
            <div class="bid-bar" id="bid-actions">${bidButtonsHtml(a)}</div>
          </div>
          <p class="error">${esc(lastError)}</p>
        </div>
      </aside>
    </section>
  `;
}

function mountBidHeadshot() {
  if (!window.IplHeadshot || !state || !state.auction) return;
  const p = state.auction.nominee;
  const hub = document.getElementById("hub-headshot");
  if (hub) IplHeadshot.mount(hub, p, { id: "hub-headshot" });
  IplHeadshot.prefetch(state.auction.nextHeadshot);
}

let lastRingViewport = null;

function currentRingViewport() {
  const landscape = typeof window.matchMedia === "function" && window.matchMedia("(orientation: landscape)").matches;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const bid = document.getElementById("bid-box");
  const live = document.getElementById("live-bid") || document.querySelector(".live-bid-wrap");
  const topbar = document.querySelector(".topbar");
  let bidSheet = 0;
  if (bid) {
    const br = bid.getBoundingClientRect();
    if (br.height > 0) bidSheet = Math.ceil(br.height) + 12;
  }
  if (!bidSheet) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--bid-sheet");
    bidSheet = parseFloat(raw) || 0;
  }
  const liveBox = live ? live.getBoundingClientRect() : null;
  const top = liveBox && liveBox.height > 0
    ? liveBox.bottom
    : (topbar ? topbar.getBoundingClientRect().bottom + 8 : 0);
  const bidBox = bid ? bid.getBoundingClientRect() : null;
  const bidFixed = Boolean(bid && bidBox && bidBox.height > 0 && getComputedStyle(bid).position === "fixed");
  const bottom = bidFixed ? bidBox.top : (bidSheet ? height - bidSheet : 0);
  const availableHeight = top && bottom && bottom > top ? bottom - top : 0;
  return { width, height, landscape: Boolean(landscape), bidSheet, availableHeight };
}

function syncRingSize(force) {
  if (!window.IplRing || !IplRing.applyRingSize) return null;
  const next = currentRingViewport();
  if (!force && lastRingViewport && IplRing.shouldRefreshRingSize && !IplRing.shouldRefreshRingSize(lastRingViewport, next)) {
    return lastRingViewport.size;
  }
  const size = IplRing.applyRingSize(document.documentElement, next);
  lastRingViewport = { ...next, size };
  const ring = document.getElementById("auction-ring");
  if (ring && typeof IplRing.scheduleChipLayout === "function") IplRing.scheduleChipLayout(ring);
  return size;
}

function mountAuctionRing() {
  const svg = document.getElementById("auction-ring");
  if (!svg || !state || !state.auction || !window.IplRing) return;
  syncRingSize();
  IplRing.mount(svg);
  IplRing.update(svg, IplRing.seatsFromState ? IplRing.seatsFromState(state) : state.auction.stillIn || []);
  updateAuctionTimer();
  lastNomineeId = state.auction.nominee && state.auction.nominee.id;
  lastBidShown = state.auction.currentBidLakhs;
  requestAnimationFrame(fitHubName);
}

function updateAuctionTimer() {
  const a = state && state.auction;
  const svg = document.getElementById("auction-ring");
  if (!a || !svg || !window.IplRing) return;
  const left = remainingMs(a.endsAt);
  const frozen = isTimerFrozen();
  IplRing.setTimer(svg, left, a.timerMs || 25000, frozen || !a.endsAt);
  const intro = isPlayerIntroActive();
  const secs = Math.ceil(left / 1000);
  const text = intro ? "Soon" : (frozen ? "Paused" : (a.endsAt ? `${secs}s` : "Soon"));
  const low = !intro && secs <= 3 && !frozen && Boolean(a.endsAt);
  const paused = frozen || intro || !a.endsAt;
  if (window.IplSounds) {
    IplSounds.tickCheck({
      secs,
      open: Boolean(a.endsAt) && state.phase === "auction" && !isSoldRevealActive(),
      frozen: frozen || intro,
      lotKey: String((a.nominee && a.nominee.id) || ""),
    });
  }
  const zero = !intro && secs <= 0 && !frozen && Boolean(a.endsAt);
  for (const id of ["timer", "live-timer"]) {
    const t = document.getElementById(id);
    if (!t) continue;
    t.textContent = text;
    t.classList.toggle("low", low);
    t.classList.toggle("paused", paused);
    t.classList.toggle("is-zero", zero);
  }
  const wrap = document.querySelector(".ring-wrap");
  if (wrap) wrap.classList.toggle("bails-off", !intro && secs <= 0 && !frozen && Boolean(a.endsAt));
}

function setHubBid(points) {
  const parts = bidParts(points);
  const num = document.getElementById("hub-bid-num");
  const unit = document.getElementById("hub-bid-unit");
  if (num) num.textContent = String(parts.n);
  if (unit) unit.textContent = parts.unit;
  const live = document.getElementById("live-bid-num");
  if (live) live.innerHTML = `${parts.n}<span class="live-bid-unit">${esc(parts.unit)}</span>`;
}

function animateBid(from, to) {
  const wrap = document.getElementById("hub-bid");
  const num = document.getElementById("hub-bid-num");
  if (!num) {
    setHubBid(to);
    return;
  }
  const start = Number(from) || 0;
  const end = Number(to) || 0;
  const t0 = performance.now();
  const dur = 280;
  if (wrap) {
    wrap.classList.remove("pop", "flip");
    void wrap.offsetWidth;
    wrap.classList.add("pop", "flip");
  }
  function frame(now) {
    const t = Math.min(1, (now - t0) / dur);
    const val = Math.round(start + (end - start) * t);
    setHubBid(val);
    if (t < 1) requestAnimationFrame(frame);
    else setHubBid(end);
  }
  requestAnimationFrame(frame);
}


let lastAuctionPatch = { bidRebuilt: true, powerRebuilt: true, slotsRebuilt: true };

function setBidDisabled(btn, enabled) {
  if (!btn) return;
  btn.classList.toggle("is-disabled", !enabled);
  if (enabled) btn.removeAttribute("aria-disabled");
  else btn.setAttribute("aria-disabled", "true");
}

function bidActionModel(a) {
  const choices = (window.IplState && IplState.bidChoices(state)) || { options: [], canOptOut: false };
  const options = choices.options || [];
  const shown = options.filter((o) => o.show);
  return { shown, options, canOptOut: Boolean(choices.canOptOut), primary: shown[0] || options[0] || null };
}

function syncBidActions(a) {
  const actions = document.getElementById("bid-actions");
  lastAuctionPatch.bidRebuilt = true;
  if (!actions) return;
  const model = bidActionModel(a);
  const primaryBtn = actions.querySelector(".bid-primary");
  const extras = [...actions.querySelectorAll(".bid-extra")];
  const opt = actions.querySelector("#optout");
  const rest = (model.shown || []).slice(1);
  const samePrimary = Boolean(
    primaryBtn && (
      (model.primary && primaryBtn.getAttribute("data-step") === String(model.primary.step))
      || (!model.primary && primaryBtn.hasAttribute("data-bid-blocked"))
    )
  );
  const sameExtras = extras.length === rest.length && rest.every((o, i) => extras[i].getAttribute("data-step") === String(o.step));
  if (samePrimary && sameExtras && opt) {
    if (model.primary) {
      const enabled = Boolean(model.shown[0] && model.shown[0].enabled);
      setBidDisabled(primaryBtn, enabled);
      primaryBtn.setAttribute("aria-label", `Bid ${model.primary.amount} points`);
      const lab = primaryBtn.querySelector(".bid-primary-label");
      if (lab) lab.textContent = `Bid ${model.primary.amount}`;
    }
    rest.forEach((o, i) => {
      setBidDisabled(extras[i], o.enabled);
      extras[i].setAttribute("aria-label", `Bid ${o.amount} points`);
      const num = extras[i].querySelector(".bid-amt-num");
      if (num) num.textContent = String(o.amount);
      const unit = extras[i].querySelector(".bid-amt-unit");
      if (unit) unit.textContent = bidParts(o.amount).unit;
    });
    opt.disabled = !model.canOptOut;
    lastAuctionPatch.bidRebuilt = false;
    return;
  }
  parkEmoteDock();
  actions.innerHTML = bidButtonsHtml(a);
  syncEmoteDock();
}

function syncPowerButton() {
  const wrap = document.getElementById("power-btn-wrap");
  lastAuctionPatch.powerRebuilt = true;
  if (!wrap) return;
  const html = powerButtonHtml();
  const btn = wrap.querySelector("#use-power");
  const power = yourPower();
  if (!html) {
    if (wrap.innerHTML) wrap.innerHTML = "";
    lastAuctionPatch.powerRebuilt = Boolean(btn);
    return;
  }
  const used = Boolean(state.you && (state.you.powerUsed || (state.you.powerUsesLeft != null && state.you.powerUsesLeft <= 0) || (power && power.used)));
  const why = powerButtonNeedsWhy();
  if (btn && power && btn.getAttribute("data-power") === power.name) {
    const disabled = btn.classList.contains("is-disabled");
    const shouldDisable = used || powerUseBlocked(state.you, used) || Boolean(state.paused || state.powerReveal || state.powerWait || (typeof isSoldRevealActive === "function" && isSoldRevealActive()) || (typeof isLastTeamFillActive === "function" && isLastTeamFillActive()) || (typeof isPlayerIntroActive === "function" && isPlayerIntroActive()));
    btn.classList.toggle("is-used", used);
    btn.classList.toggle("is-disabled", shouldDisable);
    if (shouldDisable) btn.setAttribute("aria-disabled", "true");
    else btn.removeAttribute("aria-disabled");
    const title = (shouldDisable ? powerDisabledReason() : null) || (state.you && state.you.canUsePowerReason) || themedPowerText(power) || power.description || power.name;
    const label = used ? `${power.name} used` : power.name;
    btn.title = title;
    btn.setAttribute("aria-label", used ? label : `Use power: ${power.name}. ${title}`);
    const strong = btn.querySelector(".power-btn-copy strong");
    if (strong) strong.textContent = power.name;
    const small = btn.querySelector(".power-btn-copy small");
    if (small) small.textContent = used ? "Power used" : "Power · once";
    let whyEl = wrap.querySelector("#power-why");
    const whyText = shouldDisable ? powerDisabledReason() : null;
    if (whyEl) {
      whyEl.hidden = !whyText;
      whyEl.textContent = whyText || "";
    }
    lastAuctionPatch.powerRebuilt = false;
    return;
  }
  wrap.innerHTML = html;
}

function powerButtonNeedsWhy() { return null; }

function syncSideSlots(you) {
  const host = document.getElementById("side-slots");
  lastAuctionPatch.slotsRebuilt = true;
  if (!host || !you) return;
  const rows = slotRows(you);
  const box = host.querySelector(".slots") || host;
  const existing = [...box.querySelectorAll(":scope > .slot")];
  const same = existing.length === rows.length && rows.every((row, i) => existing[i].getAttribute("data-role") === row.role);
  if (!same) {
    host.innerHTML = squadSlots(you);
    return;
  }
  rows.forEach((row, i) => {
    const el = existing[i];
    el.classList.toggle("empty", !row.filled);
    el.setAttribute("data-filled", row.filled ? "1" : "0");
    const role = el.querySelector(".r");
    if (role) {
      const html = row.label || esc(row.role);
      if (role.dataset.rowHtml !== html) { role.innerHTML = html; role.dataset.rowHtml = html; }
    }
    let name = el.querySelector(".slot-name") || el.children[1];
    if (name) {
      if (row.filled) name.innerHTML = `${esc(row.name)}${row.cap ? ' <span class="cap">CAP</span>' : ""}`;
      else name.textContent = "Open slot";
    }
    let price = el.querySelector(".slot-price") || el.children[2];
    if (price) price.textContent = row.price;
  });
  lastAuctionPatch.slotsRebuilt = false;
}

function setBiddingClass() {
  const auctionLive = Boolean(state && state.phase === "auction" && state.auction);
  const bidding = auctionLive && !(typeof isSoldRevealActive === "function" && isSoldRevealActive()) && !(typeof isPlayerIntroActive === "function" && isPlayerIntroActive()) && !(typeof isLastTeamFillActive === "function" && isLastTeamFillActive());
  document.documentElement.classList.toggle("is-auction", auctionLive);
  document.documentElement.classList.toggle("is-bidding", bidding);
  document.documentElement.classList.toggle("is-inroom", Boolean(state && state.code && state.phase && state.phase !== "ended"));
}


function bidWhyShouldHide(a) {
  if (!a || !a.youReason) return true;
  const lines = (window.IplState && IplState.lotEffectLines ? IplState.lotEffectLines(a) : []);
  return lines.length > 0 && /leading bid/i.test(a.youReason);
}

function lotEffectBannerHtml(a) {
  const lines = (window.IplState && IplState.lotEffectLines ? IplState.lotEffectLines(a) : []);
  if (!lines.length) return `<div class="lot-effect-banner" id="lot-effect-banner" hidden></div>`;
  const chips = lines.map((l) => `<span class="lot-effect-chip is-${esc(l.kind)}">${esc(l.text)}</span>`).join("");
  return `<div class="lot-effect-banner" id="lot-effect-banner" role="status">${chips}</div>`;
}

function syncLotEffectBanner(a) {
  const html = lotEffectBannerHtml(a);
  let el = document.getElementById("lot-effect-banner");
  const box = document.getElementById("bid-box");
  if (!el && box) {
    box.insertAdjacentHTML("afterbegin", html);
    el = document.getElementById("lot-effect-banner");
    return;
  }
  if (!el) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = html;
  const next = tmp.firstElementChild;
  if (next) el.replaceWith(next);
}

function patchAuction() {
  const a = state && state.auction;
  if (!a) return;
  if (window.IplHeadshot) IplHeadshot.prefetch(a.nextHeadshot);
  const svg = document.getElementById("auction-ring");
  if (svg && window.IplRing) IplRing.update(svg, IplRing.seatsFromState ? IplRing.seatsFromState(state) : (a.stillIn || []));
  const leader = document.getElementById("hub-leader");
  if (leader) leader.innerHTML = leaderLine(a);
  const hub = document.getElementById("auction-hub");
  if (hub) hub.style.setProperty("--c", a.currentBidderColor || "var(--gold)");
  const bidChanged = lastBidShown != null && lastBidShown !== a.currentBidLakhs;
  if (bidChanged) animateBid(lastBidShown, a.currentBidLakhs);
  else setHubBid(a.currentBidLakhs);
  const leadChanged = Boolean(document.getElementById("live-bid") && document.getElementById("live-bid").getAttribute("data-sig") !== liveBidSig(a));
  maybeHapticOutbid(a);
  syncLiveBid(a, { flash: bidChanged || leadChanged });
  lastBidShown = a.currentBidLakhs;
  const dockPurse = document.querySelector("#you-dock .you-dock-purse");
  if (dockPurse && state.you) dockPurse.textContent = money(state.you.purseLakhs);
  const dockSquad = document.getElementById("you-dock-squad");
  if (dockSquad && state.you) dockSquad.textContent = youSquadLine(state.you);
  syncBidActions(a);
  const why = document.getElementById("bid-why");
  if (why) {
    why.hidden = !a.youReason || bidWhyShouldHide(a);
    why.textContent = a.youReason || "";
  }
  const err = document.querySelector(".bid-box .error");
  if (err) err.textContent = lastError || "";
  syncPowerButton();
  syncLotEffectBanner(a);
  syncPowerConfirm();
  const purse = document.querySelector(".side .purse");
  if (purse && state.you) purse.textContent = money(state.you.purseLakhs);
  const budgetHost = document.querySelector(".player-card .live-bid-wrap");
  if (budgetHost && state.you) {
    let ban = document.getElementById("low-budget-banner");
    const html = lowBudgetBannerHtml(state.you);
    if (html && !ban) budgetHost.insertAdjacentHTML("afterend", html);
    else if (!html && ban) ban.remove();
  }
  if (state.you) syncSideSlots(state.you);
  const lede = document.getElementById("side-lede");
  if (lede && state.you) {
    const you = state.you;
    const need = you.complete ? " · squad complete" : (() => {
      const n = Object.values(you.remainingQuota || {}).reduce((s, v) => s + v, 0);
      return n ? ` · need ${n} more` : "";
    })();
    const prefix = you.banned ? "Banned for match fixing · " : you.eliminated ? "Eliminated - insufficient purse · " : "";
    const form = formPctOf(you) != null ? ` · ${formLabel(you)}` : "";
    lede.innerHTML = `${prefix}${you.squad.length} player${you.squad.length === 1 ? "" : "s"}${need}${form}`;
  }
  updateAuctionTimer();
  observeBidSheet();
  setBiddingClass();
  if (window.IplRing && typeof IplRing.scheduleChipLayout === "function") {
    const ring = document.getElementById("auction-ring");
    if (ring) IplRing.scheduleChipLayout(ring);
  }
}


function formatClock(ms) {
  const s = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function updatePrepClock() {
  const el = document.getElementById("prep-clock");
  if (!el || !state) return;
  el.textContent = formatClock(remainingMs(state.captainEndsAt));
}

function captainPlayerOf(team) {
  if (!team || !team.captainId) return null;
  const slot = (team.squad || []).find((s) => s.player && s.player.id === team.captainId);
  return slot ? slot.player : null;
}

function captainBonusLabelOf(team) {
  if (!team || !team.captainId) return "";
  return team.captainBonusLabel || "";
}

function captainRevealText(name, team) {
  const bonus = captainBonusLabelOf(team);
  if (!name) return bonus || "";
  return bonus ? `${name} · ${bonus}` : name;
}

function cursedByOf(team, franchises) {
  const name = team && team.name;
  if (!name) return [];
  const casters = [];
  for (const f of franchises || []) {
    for (const b of f.boosters || []) {
      if (b && b.targetName === name) casters.push({ team: f, booster: b });
    }
  }
  return casters;
}

function prepBoosterKey(teamName, booster) {
  return `${teamName}::${booster && booster.id ? booster.id : ""}`;
}

function formatTitleChance(pp) {
  if (pp == null || !Number.isFinite(Number(pp))) return "";
  const n = Math.round(Number(pp));
  if (n === 0) return "0% title chance";
  const sign = n > 0 ? "+" : "\u2212";
  return `${sign}${Math.abs(n)}% title chance`;
}

function titleChanceLabel(b) {
  const impact = impactOf(b);
  return impact ? formatTitleChance(impact.titleWinPp) : "";
}

function rivalTitleChanceLabel(b) {
  const impact = impactOf(b);
  return impact ? formatTitleChance(impact.rivalTitleWinPp) : "";
}

function boosterChip(teamName, b) {
  if (!b) return "";
  const key = prepBoosterKey(teamName, b);
  const fresh = !seenPrepBoosters.has(key);
  seenPrepBoosters.add(key);
  const full = (catalogById().get(b.id) || b);
  const chance = titleChanceLabel(full);
  const label = chance ? `${b.name} · ${chance}` : (b.name || "");
  return `<span class="prep-chip ${fresh ? "is-fresh" : ""}">${esc(label)}</span>`;
}

function curseChip(caster, booster, victimName) {
  if (!caster || !booster) return "";
  const key = `curse::${caster.name}::${booster.id}::${victimName || ""}`;
  const fresh = !seenPrepBoosters.has(key);
  seenPrepBoosters.add(key);
  let short = booster.name || "Curse";
  if (booster.id === "nazar") short = "🧿 Nazar";
  else if (booster.id === "bus-breakdown") short = "🚌 Bus Breakdown";
  const full = (catalogById().get(booster.id) || booster);
  const chance = rivalTitleChanceLabel(full);
  const label = chance ? `${short} from ${caster.name} · ${chance}` : `${short} from ${caster.name}`;
  return `<span class="prep-chip prep-chip-curse ${fresh ? "is-fresh" : ""}">${esc(label)}</span>`;
}

function catalogById() {
  const map = new Map();
  for (const b of state && state.boosterCatalog ? state.boosterCatalog : []) map.set(b.id, b);
  return map;
}

function impactOf(b) {
  if (!b) return null;
  if (b.impact && (b.impact.line || b.impact.size)) return b.impact;
  return null;
}

function impactMarkup(b) {
  const impact = impactOf(b);
  if (!impact) return "";
  const size = impact.size === "big" || impact.size === "small" ? impact.size : "medium";
  const bars = Math.max(1, Math.min(3, Number(impact.bars) || (size === "big" ? 3 : size === "small" ? 1 : 2)));
  const label = size === "big" ? "Big impact" : size === "small" ? "Small impact" : "Medium impact";
  const pips = [1, 2, 3].map((i) => `<i class="${i <= bars ? "is-on" : ""}"></i>`).join("");
  const line = impact.line ? `<p class="impact-line">${esc(impact.line)}</p>` : "";
  return `<div class="booster-impact"><span class="impact-tag is-${size}"><span class="impact-bars" aria-hidden="true">${pips}</span>${esc(label)}</span>${line}</div>`;
}

function prepCard(team) {
  if (!team) return "";
  const you = state.you;
  const franchises = state.franchises || [];
  const captain = captainPlayerOf(team);
  const expanded = expandedPrepTeam === team.name;
  const form = formPctOf(team) != null ? formLabel(team, { prefix: "" }) : "";
  const curses = cursedByOf(team, franchises);
  const ownChips = (team.boosters || []).map((b) => boosterChip(team.name, b));
  const curseChips = curses.map((c) => curseChip(c.team, c.booster, team.name));
  const chips = [...ownChips, ...curseChips].join("") || `<span class="prep-chip is-empty">No boosters yet</span>`;
  const mark = teamMark(team.franchise || team, "sm", team.name);
  const shot = captain && window.IplHeadshot
    ? IplHeadshot.markup(captain, { id: `prep-cap-${esc(team.name)}` })
    : mark;
  const catalog = catalogById();
  let details = "";
  if (expanded) {
    const capBlock = captain
      ? `<div class="prep-detail-cap"><strong>${esc(captainRevealText(captain.name, team))}</strong> <span class="tag">Captain</span></div>`
      : `<p class="lede">${team.banned ? "Banned for match fixing." : team.eliminated ? "Eliminated - cannot pick a captain." : "Captain still choosing..."}</p>`;
    const boostLines = (team.boosters || []).map((b) => {
      const full = catalog.get(b.id) || b;
      const chance = titleChanceLabel(full);
      return `<div class="prep-detail-boost"><p class="prep-boost-line">${esc(b.name)}${chance ? ` · ${esc(chance)}` : ""}</p></div>`;
    });
    const curseLines = curses.map((c) => `<div class="prep-detail-boost"><p class="prep-boost-line prep-boost-curse">${curseChip(c.team, c.booster, team.name)}</p></div>`);
    const boostBlocks = [...boostLines, ...curseLines].join("") || `<p class="lede">No boosters bought yet.</p>`;
    details = `<div class="prep-card-details">${capBlock}${boostBlocks}</div>`;
  }
  return `
    <article class="prep-card ${expanded ? "is-open" : ""} ${you && you.name === team.name ? "is-you" : ""}" data-prep-team="${esc(team.name)}" style="--c:${esc((team.franchise && team.franchise.color) || team.color || "")};--ct:${esc((team.franchise && (team.franchise.text || team.franchise.color)) || "")};--c2:${esc((team.franchise && team.franchise.color2) || "")}" role="button" tabindex="0" aria-expanded="${expanded ? "true" : "false"}">
      <div class="prep-card-main">
        <div class="prep-card-face">${shot}</div>
        <div class="prep-card-copy">
          <h3>${esc(team.name)}</h3>
          <p class="prep-captain-line">${team.banned ? "Banned" : team.eliminated ? "Eliminated" : captain ? esc(captainRevealText(captain.name, team)) : "choosing..."}</p>
          <div class="prep-chips">${chips}</div>
        </div>
        <div class="prep-card-meta">
          ${form ? `<p class="prep-form">${form}</p>` : ""}
          <p class="prep-purse">${money(team.purseLakhs)}</p>
        </div>
      </div>
      ${details}
    </article>`;
}

function cursePickerView() {
  if (!cursePickerBooster || !state) return "";
  const item = (state.boosterCatalog || []).find((b) => b.id === cursePickerBooster);
  if (!item) return "";
  const you = state.you;
  const rivals = (state.franchises || []).filter((f) => you && f.name !== you.name && !f.eliminated);
  const options = rivals.map((f) => {
    const form = formPctOf(f) != null ? formLabel(f, { prefix: "" }) : "";
    return `<button type="button" class="prep-target" data-curse-target="${esc(f.name)}">
      ${teamMark(f.franchise || f, "sm", f.name)}
      <span><strong>${esc(f.name)}</strong>${form ? ` ${form}` : ""}</span>
    </button>`;
  }).join("") || `<p class="lede">No rivals left to curse.</p>`;
  return `
    <div class="sheet-modal prep-curse-modal" id="curse-picker">
      <div class="sheet-backdrop" data-curse-cancel="1"></div>
      <div class="sheet-card prep-curse-card">
        <button type="button" class="sheet-close" data-curse-cancel="1" aria-label="Close">×</button>
        <div class="sheet-body">
          <p class="lbl">Pick a rival</p>
          <h2>${esc(item.name)}</h2>
          <p class="lede">${esc(item.blurb)} Costs ${money(item.pricePoints)}.</p>
          <div class="prep-target-list">${options}</div>
        </div>
      </div>
    </div>`;
}

function mountPrepHeadshots() {
  if (!window.IplHeadshot || !state) return;
  document.querySelectorAll(".prep-card-face .player-headshot").forEach((el) => {
    const card = el.closest("[data-prep-team]");
    const name = card && card.getAttribute("data-prep-team");
    const team = (state.franchises || []).find((f) => f.name === name);
    const player = captainPlayerOf(team);
    if (!player) return;
    IplHeadshot.mount(el, player, { id: el.id || undefined });
    el.classList.add("prep-cap-shot");
  });
}

function tickerView() {
  const items = (state.prepFeed || []).slice().reverse().slice(0, 8);
  if (!items.length) return `<div class="prep-ticker" id="prep-ticker"><p class="lede">Buys and captain picks will show up here live.</p></div>`;
  return `<div class="prep-ticker" id="prep-ticker" aria-live="polite">${items.map((e) => `<p class="prep-ticker-item">${esc(e.message)}</p>`).join("")}</div>`;
}

function packHasFeature(name) {
  const p = curPack();
  return !(p && p.features && p.features[name] === false);
}

function captainView() {
  const you = state.you;
  const gauntlet = !packHasFeature("boosters");
  const left = formatClock(remainingMs(state.captainEndsAt));
  const catalog = state.boosterCatalog || [];
  const owned = new Set((you?.boosters || []).map((b) => b.id));
  const picks = (you?.squad || [])
    .map(
      (s) => {
        const selected = you && you.captainId === s.player.id;
        const title = selected && !gauntlet ? captainRevealText(s.player.name, you) : s.player.name;
        const meta = selected ? "" : packHasIcons() && packStats() && s.player.stats
          ? `<div class="lede pick-meta" style="margin:4px 0 0">${roleChipHtml(s.player.role)} <span class="pick-stats">${statLineHtml(s.player, "pick")}</span></div>`
          : `<div class="lede" style="margin:4px 0 0">${esc(roleShort(s.player.role))} · ${esc(packStats() ? statLine(s.player) : `bat ${s.player.batting} · bowl ${s.player.bowling}`)}</div>`;
        return `
      <button class="pick ${selected ? "selected" : ""}" data-captain="${esc(s.player.id)}">
        <strong>${esc(title)}</strong>
        ${meta}
      </button>`;
      }
    )
    .join("");
  const shopApi = (typeof IplBoosterShop !== "undefined" && IplBoosterShop) || {};
  const shopList = shopApi.sortBoosterShop
    ? shopApi.sortBoosterShop(catalog, you)
    : catalog.slice();
  const shop = shopList
    .map((b) => {
      const have = owned.has(b.id);
      const can = shopApi.isBoosterBuyable
        ? shopApi.isBoosterBuyable(b, you)
        : Boolean(you && !you.eliminated && !have && you.purseLakhs >= b.pricePoints);
      const needs = b.needsTarget ? "1" : "";
      const reason = shopApi.boosterShopReason ? shopApi.boosterShopReason(b, you) : (have ? "Owned" : "");
      if (can) {
        return `
        <div class="booster is-buyable">
          <div>
            <strong>${esc(b.name)}</strong>
            <span class="tag">${money(b.pricePoints)}</span>
          </div>
          <p class="lede">${esc(b.blurb)}</p>
          ${impactMarkup(b)}
          <button class="btn" data-buy="${esc(b.id)}" ${needs ? `data-needs-target="${needs}"` : ""}>${b.needsTarget ? "Pick a rival" : "Buy"}</button>
        </div>`;
      }
      return `
        <div class="booster is-unbuyable ${have ? "owned" : ""}">
          <div class="booster-mini">
            <strong>${esc(b.name)}</strong>
            <span class="tag">${money(b.pricePoints)}</span>
            ${reason ? `<span class="booster-reason">${esc(reason)}</span>` : ""}
          </div>
        </div>`;
    })
    .join("");
  const board = (state.franchises || []).map((f) => prepCard(f)).join("");
  if (gauntlet) {
    const cap = packUi("captain", {}) || {};
    const boost = String(Math.round(((curPack().finale || {}).leaderBoost || 1.15) * 100 - 100));
    const body = (cap.body || "Your leader's stats count for {boost}% more on every night. {left} left over becomes extra starting HP. Auto-picks if time runs out.")
      .replace("{boost}", boost)
      .replace("{left}", you ? money(you.purseLakhs) : "Anything");
    return `
    <section class="prep-screen is-gauntlet" id="prep-screen">
      <header class="prep-timer-bar">
        <p class="lbl">${esc(cap.kicker || "Choose your leader")}</p>
        <div class="prep-clock" id="prep-clock">${left}</div>
        <p class="lede">${esc(cap.lede || "The night is coming. Pick who leads your camp.")}</p>
      </header>
      <div class="panel prep-you">
        <h2>${esc(cap.title || "Choose your leader")}</h2>
        <p class="lede">${esc(body)}</p>
        <div class="captain-grid">${picks}</div>
      </div>
      ${tickerView()}
      <div class="prep-board">${board}</div>
    </section>`;
  }
  return `
    <section class="prep-screen" id="prep-screen">
      <header class="prep-timer-bar">
        <p class="lbl">Captain &amp; boosters</p>
        <div class="prep-clock" id="prep-clock">${left}</div>
        <p class="lede">Name a captain and spend leftover points. Ends early when nobody can buy another booster.</p>
      </header>
      <div class="panel prep-you">
        <h2>Choose your captain</h2>
        <p class="lede">Captain adds a hidden 0–5% boost, revealed after you pick. Auto-picks if time runs out.${you && formPctOf(you) != null ? ` ${formLabel(you)}.` : ""}</p>
        <div class="captain-grid">${picks}</div>
      </div>
      <div class="panel prep-shop" id="prep-shop">
        <h2>Booster shop</h2>
        <p class="lede">Buy one of each. Purse: <strong>${you ? money(you.purseLakhs) : "—"}</strong>.</p>
        <div class="booster-grid">${shop || `<p class="lede">No boosters available.</p>`}</div>
        <p class="error">${esc(lastError)}</p>
      </div>
      ${tickerView()}
      <div class="prep-board">${board}</div>
      ${cursePickerView()}
    </section>
  `;
}

function formBoostRevealView() {
  const reveal = (state && state.formBoostReveal) || {};
  const changes = reveal.changes || [];
  const rows = changes.map((c) => {
    return `<li class="form-boost-row kind-${esc(c.kind || "")}"><p>${esc(c.message)}</p></li>`;
  }).join("");
  return `
    <section class="panel form-boost-reveal" id="form-boost-reveal">
      <p class="lbl">Current form swings</p>
      <h2>Boosters just landed</h2>
      <ul class="form-boost-list">${rows || `<li class="lede">No form changes this round.</li>`}</ul>
      <button class="btn" id="skip-form-boost" type="button">Continue</button>
    </section>
  `;
}

function matchCard(m) {
  return `
    <article class="match">
      <p class="lbl">${esc(m.label)}</p>
      <div class="scoreline">
        <div>
          <div style="color:${esc(accentColor(m.firstInnings.franchise))}">${esc(m.firstInnings.short || m.firstInnings.name)}</div>
          <b>${m.firstInnings.score}/${m.firstInnings.wickets}</b>
          <div class="lede" style="margin:0">(${m.firstInnings.overs} ov)${formPctOf(m.firstInnings) != null ? ` · ${formLabel(m.firstInnings)}` : ""}</div>
        </div>
        <div>
          <div style="color:${esc(accentColor(m.secondInnings.franchise))}">${esc(m.secondInnings.short || m.secondInnings.name)}</div>
          <b>${m.secondInnings.score}/${m.secondInnings.wickets}</b>
          <div class="lede" style="margin:0">(${m.secondInnings.overs} ov)${formPctOf(m.secondInnings) != null ? ` · ${formLabel(m.secondInnings)}` : ""}</div>
        </div>
      </div>
      <p class="lede" style="margin:8px 0 0">${esc(m.resultText)}</p>
    </article>
  `;
}

function tableHtml(rows) {
  const showForm = (rows || []).some((r) => formPctOf(r) != null);
  const formHead = showForm ? "<th>Form</th>" : "";
  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>#</th><th>Team</th>${formHead}<th>P</th><th>W</th><th>L</th><th>T</th><th>NR</th><th>Pts</th><th>NRR</th></tr></thead>
        <tbody>
          ${rows
            .map(
              (r) =>
                `<tr><td>${r.position}</td><td style="color:${esc(r.color)}">${esc(r.name || r.short)}</td>${showForm ? `<td>${formPctOf(r) != null ? formLabel(r, { prefix: "" }) : "—"}</td>` : ""}<td>${r.played}</td><td>${r.won}</td><td>${r.lost}</td><td>${r.tied || 0}</td><td>${r.nr || 0}</td><td>${r.points}</td><td>${r.nrr >= 0 ? "+" : ""}${Number(r.nrr).toFixed(3)}</td></tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function resultsRevealInfo() {
  return (state && state.resultsReveal) || null;
}

function resultsRevealStage() {
  const r = resultsRevealInfo();
  if (!state || state.phase !== "results" || !r) return "done";
  if (r.skipped || r.complete || r.stage === "done") return "done";
  if (r.stage === "final") return "final";
  return "standings";
}

function isResultsRevealPending() {
  const stage = resultsRevealStage();
  return stage === "standings" || stage === "final";
}

function finalLib() {
  return window.IplFinal || null;
}

function standingsListPositions() {
  const t = state && state.tournament;
  const r = resultsRevealInfo() || {};
  const positions = (t && t.positions) || [];
  const hold = r.holdCount != null ? r.holdCount : Math.max(0, positions.length - 2);
  const order = [...positions].reverse();
  const stage = resultsRevealStage();
  const notChamp = (pos) => pos && pos.position !== 1 && (pos.finish || pos.title) !== "Champion";
  if (stage === "standings") {
    const below = order.filter((pos) => pos && pos.position > 2);
    const count = Math.max(0, Math.min(below.length, hold, Number(r.revealedCount) || 0));
    return below.slice(0, count);
  }
  return order.filter(notChamp);
}

function championPosition() {
  const positions = (state && state.tournament && state.tournament.positions) || [];
  return positions.find((p) => (p.finish || p.title) === "Champion") || positions[0] || null;
}

function resultsTeamByNameSafe(name) {
  if (!name) return null;
  const teams = (state && state.tournament && state.tournament.teams) || [];
  return teams.find((t) => t && t.name === name) || null;
}

function teamCaptainName(team) {
  if (!team) return "";
  const slot = (team.squad || []).find((s) => s.isCaptain || (team.captainId && s.player && s.player.id === team.captainId));
  return slot && slot.player ? slot.player.name : "";
}

function batLine(row) {
  if (!row) return "";
  const how = row.out ? "" : " not out";
  return `${row.runs} (${row.balls})${how}`;
}

function bowlLine(row) {
  if (!row) return "";
  const overs = row.overs != null ? row.overs : (window.IplFinal ? IplFinal.formatOvers(row.balls || row.ballsBowled || 0) : "");
  const runs = row.runsConceded != null ? row.runsConceded : (row.runs != null ? row.runs : 0);
  const wkts = row.wickets != null ? row.wickets : 0;
  return `${overs}–${runs}–${wkts}`;
}

function inningsScorecardHtml(title, batting, bowling, extrasTotal) {
  const batRows = (batting || []).map((b) => `<tr class="${b.current ? "is-current" : ""}">
      <td>${esc(b.name || "")}${b.current ? " *" : ""}</td>
      <td>${esc(batLine(b))}</td>
    </tr>`).join("");
  const extras = Math.max(0, Number(extrasTotal) || 0);
  const extraRow = extras > 0 ? `<tr><td>Extras</td><td>${extras}</td></tr>` : "";
  const bowl = (bowling || []).map((b) => `<tr class="${b.current ? "is-current" : ""}">
      <td>${esc(b.name || "")}${b.current ? " *" : ""}</td>
      <td>${esc(bowlLine(b))}</td>
    </tr>`).join("");
  return `<section class="final-card-block">
    <h4>${esc(title)}</h4>
    <div class="final-tables">
      <table><thead><tr><th>Batting</th><th>R (B)</th></tr></thead><tbody>${batRows || `<tr><td colspan="2">Yet to bat</td></tr>`}${extraRow}</tbody></table>
      <table><thead><tr><th>Bowling</th><th>O–R–W</th></tr></thead><tbody>${bowl || `<tr><td colspan="2">—</td></tr>`}</tbody></table>
    </div>
  </section>`;
}

function tickerHtml(marks, last) {
  const items = (marks || []).map((m, i) => {
    const cls = m === "W" ? "is-w" : (m === "6" || m === "4") ? "is-bound" : (m === "Wd" || m === "Nb") ? "is-extra" : "";
    const fresh = last && i === marks.length - 1 ? " is-last" : "";
    return `<span class="final-tick ${cls}${fresh}">${esc(m === "0" ? "·" : m)}</span>`;
  }).join("");
  return items ? `<p class="final-ticker" aria-label="This over">${items}</p>` : `<p class="final-ticker is-empty">This over</p>`;
}

function finalSnapshot() {
  const r = resultsRevealInfo() || {};
  const fin = r.final;
  const lib = finalLib();
  if (!fin || !lib) return null;
  const elapsed = lib.elapsedOf(fin, resultsRevealStage(), Date.now());
  return lib.snapshotAtElapsed(fin, elapsed, fin.durationMs);
}

function finalScoreLine(score, wickets, overs, fallback) {
  if (score == null) return fallback || "to bat";
  return `<strong>${score}/${wickets}</strong><span>${esc(String(overs || "0.0"))} ov</span>`;
}

function finalScoreboardHtml(snap, fin) {
  if (!snap || snap.phase === "toss") return "";
  const first = snap.firstInnings || {};
  const firstName = first.teamName || fin.firstName || "";
  const chaseName = snap.inningsIndex === 1 || snap.phase === "over"
    ? (snap.battingTeam || fin.secondName || "")
    : (fin.secondName || snap.bowlingTeam || "");
  const chasing = snap.inningsIndex === 1 || snap.phase === "over";
  const firstTotal = first.score != null
    ? finalScoreLine(first.score, first.wickets, first.overs)
    : "—";
  let secondTotal = "to bat";
  if (chasing) secondTotal = finalScoreLine(snap.score, snap.wickets, snap.overs);
  else if (snap.phase === "break") {
    const target = fin.target != null ? fin.target : (first.score != null ? first.score + 1 : "—");
    secondTotal = `to bat · chase ${esc(String(target))}`;
  }
  const rates = [];
  if (snap.phase === "live") {
    rates.push(`CRR ${snap.crr.toFixed(2)}`);
    if (snap.target != null) {
      rates.push(`Target ${snap.target}`);
      if (snap.need != null && snap.need > 0) {
        const ballsLeft = Math.max(0, ((fin.innings && fin.innings[1] && fin.innings[1].balls) || 0) - snap.balls);
        rates.push(`Need ${snap.need} off ${ballsLeft}`);
      }
      if (snap.req != null) rates.push(`REQ ${snap.req.toFixed(2)}`);
      if (snap.need != null && snap.need <= 0) rates.push("Chased");
    }
  }
  return `<div class="final-scoreboard ${snap.phase === "over" ? "is-done" : ""} ${chasing ? "is-chase" : "is-first"}">
      <div class="final-score-col ${snap.inningsIndex === 0 && snap.phase === "live" ? "is-live" : ""}">
        <p class="final-score-name">${esc(firstName)}</p>
        <p class="final-score-total">${firstTotal}</p>
      </div>
      <div class="final-score-col ${snap.inningsIndex === 1 && snap.phase === "live" ? "is-live" : ""}">
        <p class="final-score-name">${esc(chaseName)}</p>
        <p class="final-score-total">${secondTotal}</p>
      </div>
    </div>
    ${rates.length ? `<p class="final-rates">${rates.map((x) => esc(x)).join(" · ")}</p>` : ""}`;
}

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (err) {
    return false;
  }
}

function coinTossMarkup(snap, { settled } = {}) {
  const reduced = prefersReducedMotion();
  const showResult = Boolean(settled || reduced);
  const result = (snap && (snap.resultText || (showResult && snap.coinTossWinner && `${snap.coinTossWinner} won on a coin toss`))) || "";
  const copy = showResult && result
    ? `<p class="final-result-line">${esc(result)}</p>`
    : `<p class="final-phase-copy">The match is tied. A coin toss will decide the winner…</p>`;
  return `<div class="coin-toss ${settled ? "is-settled" : "is-flipping"}${reduced ? " is-reduced" : ""}" role="status" aria-live="polite">
    <div class="coin-toss-stage" aria-hidden="true">
      <div class="coin">
        <div class="coin-face is-heads">
          <svg viewBox="0 0 88 88" width="88" height="88" focusable="false">
            <circle cx="44" cy="44" r="40" fill="none" stroke="rgba(74,40,8,.4)" stroke-width="3"/>
            <text x="44" y="53" text-anchor="middle" font-size="22" font-weight="700" fill="#4A2808" font-family="Georgia, serif">IPL</text>
          </svg>
        </div>
        <div class="coin-face is-tails">
          <svg viewBox="0 0 88 88" width="88" height="88" focusable="false">
            <circle cx="44" cy="44" r="40" fill="none" stroke="rgba(74,40,8,.4)" stroke-width="3"/>
            <text x="44" y="54" text-anchor="middle" font-size="26" fill="#4A2808">🏏</text>
          </svg>
        </div>
      </div>
    </div>
    ${copy}
  </div>`;
}

function finalLiveBodyHtml() {
  const r = resultsRevealInfo() || {};
  const fin = r.final;
  const snap = finalSnapshot();
  if (!fin || !snap) return `<p class="lede">The final is about to start…</p>`;
  if (snap.striker && !snap.nonStriker) {
    const faced = snap.battingCard || [];
    const partner = faced.find((b) => b && !b.out && b.playerId !== snap.striker.playerId);
    if (partner) {
      snap.nonStriker = { playerId: partner.playerId, name: partner.name, runs: partner.runs, balls: partner.balls };
    } else if (Array.isArray(snap.officialBatting)) {
      const used = new Set(faced.map((b) => b.playerId).concat([snap.striker.playerId]));
      const nxt = snap.officialBatting.find((b) => b && !used.has(b.playerId));
      if (nxt) snap.nonStriker = { playerId: nxt.playerId, name: nxt.name, runs: 0, balls: 0 };
    }
  }
  const phase = snap.phase;
  const kicker = phase === "toss" ? "Toss" : phase === "break" ? "Innings break" : phase === "coinToss" ? "Coin toss" : phase === "over" ? "Final result" : (snap.inningsIndex === 0 ? "1st innings" : "2nd innings");
  let headline = "";
  if (phase === "toss") {
    headline = `<p class="final-phase-copy">${esc(snap.toss || "The toss is in the air…")}</p>`;
  } else if (phase === "break") {
    headline = `${finalScoreboardHtml(snap, fin)}
      <p class="lede">${esc(snap.bowlingTeam || fin.secondName || "")} to chase ${esc(String(fin.target != null ? fin.target : ((snap.firstInnings && snap.firstInnings.score) || 0) + 1))}</p>`;
  } else if (phase === "coinToss") {
    headline = `${finalScoreboardHtml(snap, fin)}
      ${coinTossMarkup(snap, { settled: false })}`;
  } else if (phase === "over") {
    const resultLine = `<p class="final-result-line">${esc(snap.resultText || fin.resultText || "")}</p>`;
    headline = `${finalScoreboardHtml(snap, fin)}
      ${snap.coinToss ? coinTossMarkup(snap, { settled: true }) : resultLine}`;
  } else {
    headline = `${finalScoreboardHtml(snap, fin)}
      <div class="final-now-players">
        <p>${snap.striker ? `${esc(snap.striker.name)} <strong>${snap.striker.runs}</strong>(${snap.striker.balls})*` : ""}</p>
        <p>${snap.nonStriker ? `${esc(snap.nonStriker.name)} <strong>${snap.nonStriker.runs}</strong>(${snap.nonStriker.balls})` : ""}</p>
        <p class="final-now-bowler">${snap.bowler ? `${esc(snap.bowler.name)} ${esc(bowlLine(snap.bowler))}` : ""}</p>
      </div>
      ${tickerHtml(snap.ticker, snap.lastBall)}`;
  }

  const completed = [];
  if (snap.otherInnings && (phase === "break" || phase === "live" && snap.inningsIndex === 1 || phase === "over")) {
    const o = snap.otherInnings;
    const useOfficial = phase !== "live" || snap.inningsIndex === 1;
    completed.push(inningsScorecardHtml(
      `${o.teamName} ${o.score}/${o.wickets} (${o.overs} ov)`,
      o.batting,
      o.bowling,
      (o.extras && o.extras.total) || Math.max(0, (o.score || 0) - (o.batting || []).reduce((s, b) => s + (b.runs || 0), 0))
    ));
  }
  if (phase === "live" || phase === "over" || phase === "break") {
    const title = phase === "over"
      ? `${snap.battingTeam} ${snap.score}/${snap.wickets} (${snap.overs} ov)`
      : `${snap.battingTeam || "Batting"}`;
    let bat = phase === "over" ? snap.officialBatting : snap.battingCard;
    const bowl = phase === "over" ? snap.officialBowling : snap.bowlingCard;
    if (phase !== "over" && snap.nonStriker && Array.isArray(bat) && !bat.some((b) => b.playerId === snap.nonStriker.playerId)) {
      bat = bat.concat([{ playerId: snap.nonStriker.playerId, name: snap.nonStriker.name, runs: snap.nonStriker.runs || 0, balls: snap.nonStriker.balls || 0, out: false }]);
    }
    const liveExtras = Math.max(0, (snap.score || 0) - (bat || []).reduce((s, b) => s + (Number(b.runs) || 0), 0));
    const first = fin.innings[0] || {};
    const firstExtras = (first.extras && first.extras.total) || Math.max(0, ((snap.firstInnings && snap.firstInnings.score) || 0) - (first.batting || []).reduce((s, b) => s + (b.runs || 0), 0));
    if (phase !== "break") completed.push(inningsScorecardHtml(title, bat, bowl, liveExtras));
    else completed.push(inningsScorecardHtml(`${snap.firstInnings.teamName} ${snap.firstInnings.score}/${snap.firstInnings.wickets} (${snap.firstInnings.overs} ov)`, first.batting, first.bowling, firstExtras));
  }

  const open = finalScorecardOpen ? " is-open" : "";
  return `
    <p class="kicker">${esc(kicker)}</p>
    ${headline}
    <button class="btn secondary final-card-toggle" id="final-scorecard-toggle" type="button" aria-expanded="${finalScorecardOpen ? "true" : "false"}">${finalScorecardOpen ? "Hide scorecard" : "Scorecard"}</button>
    <div class="final-scorecard${open}" id="final-scorecard" ${finalScorecardOpen ? "" : "hidden"}>${completed.join("") || `<p class="lede">Scorecard will appear with the first ball.</p>`}</div>
  `;
}

function finalMatchHtml() {
  const r = resultsRevealInfo() || {};
  const fin = r.final || {};
  const a = resultsTeamByNameSafe(fin.teamA) || { name: fin.teamA, color: fin.colorA };
  const b = resultsTeamByNameSafe(fin.teamB) || { name: fin.teamB, color: fin.colorB };
  const markA = teamMark({ id: characterIdOf(a), characterId: characterIdOf(a), color: a.color, color2: a.color2, text: a.text }, "sm", a.name || fin.teamA);
  const markB = teamMark({ id: characterIdOf(b), characterId: characterIdOf(b), color: b.color, color2: b.color2, text: b.text }, "sm", b.name || fin.teamB);
  return `
    <section class="results results-final">
      <div class="panel results-reveal final-panel">
        <div class="results-reveal-head">
          <div>
            <p class="kicker">The title is on the line</p>
            <h2>FINAL</h2>
          </div>
        </div>
        <div class="final-vs">
          <div class="final-vs-team">${markA}<span>${esc(fin.teamA || "")}</span></div>
          <span class="final-vs-sep">vs</span>
          <div class="final-vs-team">${markB}<span>${esc(fin.teamB || "")}</span></div>
        </div>
        ${fin.toss ? `<p class="lede final-toss">${esc(fin.toss)}</p>` : ""}
        <div class="final-live" id="final-live-body">${finalLiveBodyHtml()}</div>
        <div class="results-reveal-actions"><button class="btn secondary" id="skip-reveal" type="button">Skip</button></div>
      </div>
    </section>`;
}

function championHeroHtml() {
  const pos = championPosition();
  if (!pos) return "";
  const team = resultsTeamByNameSafe(pos.name) || pos;
  const fin = (resultsRevealInfo() && resultsRevealInfo().final) || {};
  const cid = characterIdOf(team);
  const mark = teamMark({ id: cid, characterId: cid, color: team.color || pos.color, color2: team.color2 || pos.color2, text: team.text || pos.text }, "lg", team.name || pos.name);
  const cap = teamCaptainName(team);
  const form = formPctOf(team) != null ? formLabel(team) : (formPctOf(pos) != null ? formLabel(pos) : "");
  const score = team.squadScore != null ? team.squadScore : pos.squadScore;
  const potm = fin.potm;
  const result = fin.resultText || "";
  return `<section class="champion-hero" role="button" tabindex="0" data-team-name="${esc(pos.name || "")}" aria-label="View ${esc(pos.name || "team")} squad" style="--c:${esc(team.color || pos.color || "")};--ct:${esc(team.text || pos.text || "")};--c2:${esc(team.color2 || pos.color2 || "")}">
    <div class="champion-confetti" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>
    <p class="kicker">Champion</p>
    <div class="champion-trophy" aria-hidden="true">🏆</div>
    ${mark}
    <h2>${esc(pos.name || "")}</h2>
    ${cap ? `<p class="lede">Captain ${esc(cap)}</p>` : ""}
    <div class="champion-meta">
      ${score != null ? `<p class="result-score"><strong>${esc(String(score))}</strong><span>/1000</span><span class="result-score-label"> Overall</span></p>` : ""}
      ${form ? `<p class="result-form">${form}</p>` : ""}
    </div>
    ${result ? `<p class="final-result-line">${esc(result)}</p>` : ""}
    ${potm ? `<p class="champion-potm">Player of the match <strong>${esc(potm.name)}</strong>${potm.text ? ` · ${esc(potm.text)}` : ""}</p>` : ""}
  </section>`;
}

function visibleTournament() {
  const t = state.tournament;
  if (!t) return { league: [], playoffs: [], showTable: false, showFinal: false, showAwards: false };
  if (isResultsRevealPending()) {
    return { league: [], playoffs: [], showTable: false, showFinal: false, showAwards: false };
  }
  const leagueAll = t.leagueMatches || [];
  const poAll = (t.playoffs && t.playoffs.matches) || [];
  return { league: leagueAll, playoffs: poAll, showTable: true, showFinal: true, showAwards: true };
}

function resultRecord(pos) {
  if (!pos || pos.played == null && pos.won == null) return "";
  const w = Number(pos.won) || 0;
  const l = Number(pos.lost) || 0;
  const tied = Number(pos.tied) || 0;
  const nr = Number(pos.nr) || 0;
  const parts = [`${w}W`, `${l}L`];
  if (tied) parts.push(`${tied}T`);
  if (nr) parts.push(`${nr}NR`);
  return parts.join("–");
}

function resultStandingsCard(pos, fresh) {
  if (!pos) return "";
  const champ = (pos.finish || pos.title) === "Champion";
  const form = formPctOf(pos) != null ? formLabel(pos) : "";
  const score = pos.squadScore != null ? String(pos.squadScore) : "—";
  const cid = characterIdOf(pos);
  const mark = teamMark({ id: cid, characterId: cid, color: pos.color, color2: pos.color2, text: pos.text }, "sm", pos.name);
  const out = Boolean(pos.eliminated || pos.banned);
  const outLabel = pos.banned ? "Banned" : "Eliminated";
  return `<article class="result-card ${champ ? "is-champion" : ""} ${fresh ? "is-fresh" : ""} ${out ? "is-eliminated" : ""}" style="--c:${esc(pos.color || "")};--ct:${esc(pos.text || pos.color || "")};--c2:${esc(pos.color2 || "")}" role="button" tabindex="0" data-team-name="${esc(pos.name || "")}" aria-label="View ${esc(pos.name || "team")} squad">
    ${champ ? `<div class="champ-burst" aria-hidden="true"></div>` : ""}
    <span class="result-pos">${esc(pos.position)}</span>
    ${mark}
    <h3 class="result-name">${esc(pos.name || pos.short || "")}</h3>
    <div class="result-meta">
      ${out ? `<p class="result-out-label" title="${esc(pos.title || outLabel)}">${outLabel}</p>` : `<div class="result-score-block">
        <p class="result-score"><strong>${esc(score)}</strong><span>/1000</span></p>
        <p class="result-score-label">Overall</p>
      </div>`}
      ${form && !out ? `<p class="result-form">${form}</p>` : ""}
    </div>
  </article>`;
}

function standingsRevealHtml(pending) {
  const t = state.tournament;
  const r = resultsRevealInfo() || { revealedCount: (t.positions || []).length, total: (t.positions || []).length, complete: true };
  const shown = standingsListPositions();
  const cards = shown.map((pos, i) => resultStandingsCard(pos, pending && i === shown.length - 1)).join("");
  const skip = pending
    ? `<div class="results-reveal-actions"><button class="btn secondary" id="skip-reveal" type="button">Skip</button></div>`
    : "";
  const total = (t.positions || []).length;
  const kicker = pending
    ? `Revealing ${shown.length} of ${Math.max(0, total - 2)}`
    : "The rest of the field";
  return `
    <div class="panel results-reveal${pending ? "" : " is-complete"}">
      <div class="results-reveal-head">
        <div>
          <p class="kicker">${kicker}</p>
          <h2>${pending ? "Results" : "Final standings"}</h2>
        </div>
      </div>
      <div class="results-reveal-stage">
        <div class="results-reveal-list" id="results-reveal-list">${cards || `<p class="lede">The last teams are about to appear…</p>`}</div>
      </div>
      ${skip}
    </div>`;
}

function nrrText(nrr) {
  const n = Number(nrr) || 0;
  return `${n >= 0 ? "+" : ""}${n.toFixed(3)}`;
}

function teamReportCard(team) {
  if (!team) return "";
  const moments = (team.moments || []).map((m) => `<li>${esc(m.text)}</li>`).join("");
  const boosters = (team.boosters || []).map((b) => `<span class="tag">${esc(b.name)} · ${money(b.pricePoints)}</span>`).join("") || `<span class="lede">No boosters</span>`;
  const rows = (team.squad || [])
    .map((s) => {
      const st = s.stats || {};
      const bowl = st.ballsBowled ? `${st.wickets} wkts, ${st.oversBowled} ov, econ ${st.economy}` : "—";
      const bat = st.innings ? `${st.runs} runs (${st.innings} inn${st.notOuts ? `, ${st.notOuts} n.o.` : ""}${st.highest ? `, HS ${st.highest}` : ""})` : "—";
      return `<tr>
        <td>${s.isCaptain ? '<span class="cap">CAP</span> ' : ""}${esc(s.player.name)}</td>
        <td>${roleTagFor(s)}</td>
        <td>${money(s.priceLakhs)}</td>
        <td>${esc(bat)}</td>
        <td>${esc(bowl)}</td>
      </tr>`;
    })
    .join("");
  return `
    <article class="team-report" style="--c:${esc(team.color)}">
      <header>
        ${teamMark({ id: characterIdOf(team), characterId: characterIdOf(team), color: team.color, color2: team.color2, text: team.text }, "lg", team.name)}
        <div>
          <h3 style="color:${esc(team.text || team.color)}">${esc(team.name || team.short)}</h3>
          <p class="lede">${team.finish || team.title ? esc(team.finish || team.title) : ""}${team.eliminated ? ((team.finish || team.title) ? " · " : "") + "eliminated" : ""}${formPctOf(team) != null ? `${team.finish || team.title || team.eliminated ? " · " : ""}${formLabel(team)}` : ""}${team.squadScore != null ? `${team.finish || team.title || team.eliminated || formPctOf(team) != null ? " · " : ""}Overall strength ${team.squadScore}/1000` : ""}</p>
        </div>
        <p class="record">${esc(resultRecord(team) || `${team.won || 0}W–${team.lost || 0}L`)} · ${team.points || 0} pts · NRR ${nrrText(team.nrr)}</p>
      </header>
      <div class="tags">${boosters}</div>
      ${moments ? `<ul class="moments">${moments}</ul>` : ""}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Player</th><th>Role</th><th>Price</th><th>Batting</th><th>Bowling</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </article>`;
}


function resultsTeamByName(name) {
  const teams = (state && state.tournament && state.tournament.teams) || [];
  return teams.find((t) => t && t.name === name) || null;
}

function playerStatLines(slot) {
  if (packStats() && slot && slot.player && slot.player.stats) return [statLine(slot.player)];
  const st = (slot && slot.stats) || {};
  const role = slot && slot.player ? slot.player.role : "";
  const bats = role === "BAT" || role === "WK" || role === "AR";
  const bowls = role === "AR" || role === "BOWL";
  const lines = [];
  if (bats) {
    const sr = st.strikeRate != null ? st.strikeRate : "—";
    const hs = st.highest ? `, HS ${st.highest}` : "";
    lines.push(`${st.runs || 0} runs · SR ${sr}${hs}`);
  }
  if (bowls) {
    const econ = st.economy != null ? st.economy : "—";
    lines.push(`${st.wickets || 0} wkts · Econ ${econ}`);
  }
  lines.push(`${st.matches != null ? st.matches : (st.innings || 0)} matches`);
  return lines;
}


function strengthStat(label, value, icon) {
  if (value == null || value === "") return "";
  return `<div><span>${icon ? `<span class="rc-ico" aria-hidden="true">${esc(icon)}</span> ` : ""}${esc(label)}</span><strong>${esc(String(value))}</strong></div>`;
}

function strengthBreakdownHtml(team) {
  if (!team) return "";
  if (team.statTotals && packStats()) {
    return `<div class="sheet-strength">${packStats().map((d) => strengthStat(d.label, Math.round(team.statTotals[d.id] || 0), packHasIcons() ? d.icon : "")).join("")}</div>`;
  }
  const bat = team.battingStrength;
  const bowl = team.bowlingStrength;
  const field = team.fieldingStrength;
  const overall = team.squadScore != null ? team.squadScore : team.overallStrength;
  if (bat == null && bowl == null && field == null && overall == null) return "";
  return `<div class="sheet-strength">
      ${strengthStat("Batting", bat)}
      ${strengthStat("Bowling", bowl)}
      ${strengthStat("Fielding / WK", field)}
      ${overall != null ? `<div class="is-overall"><span>Overall strength</span><strong>${esc(String(overall))}</strong><span class="sheet-strength-cap">/1000</span></div>` : ""}
    </div>`;
}

function fillResultsTeamSheet(name) {
  const body = document.getElementById("results-team-sheet-body");
  const team = resultsTeamByName(name);
  if (!body || !team) return false;
  const cid = characterIdOf(team);
  const mark = teamMark({ id: cid, characterId: cid, color: team.color, color2: team.color2, text: team.text }, "lg", team.name);
  const form = formPctOf(team) != null ? formLabel(team) : "";
  const record = team.recordText
    ? team.recordText
    : team.survived != null
      ? (team.survived ? `${team.hp} HP · ${team.alive} alive` : `${(team.casualties || []).length} lost`)
      : resultRecord(team);
  const rows = (team.squad || []).map((s) => {
    const p = s.player || {};
    const shotId = `sheet-shot-${esc(p.id || "")}`;
    const lines = packHasIcons() && packStats() && p.stats
      ? `<span>${statLineHtml(p, "sheet")}</span>`
      : playerStatLines(s).map((l) => `<span>${esc(l)}</span>`).join("");
    const top = s.isTopPerformer || (team.topPerformerId && p.id === team.topPerformerId);
    return `<li class="sheet-player ${top ? "is-top" : ""}">
      <div class="sheet-shot" id="${shotId}"></div>
      <div class="sheet-player-body">
        <p class="sheet-player-name">${s.isCaptain ? `<span class="cap">${packId() === "ipl" ? "CAP" : "LEAD"}</span> ` : ""}${esc(s.isCaptain && team.survived == null && !team.recordText ? captainRevealText(p.name || "", team) : (p.name || ""))}${top ? ' <span class="sheet-top-tag">Top performer</span>' : ""}${(team.casualties || []).some((c) => c.id === p.id) ? ' <span class="sheet-top-tag is-lost">Lost</span>' : ""}</p>
        <p class="sheet-player-meta">${roleTagFor(s)} · ${money(s.priceLakhs)}</p>
        <p class="sheet-player-stats">${lines}</p>
      </div>
    </li>`;
  }).join("");
  body.innerHTML = `
    <header class="sheet-head" style="--c:${esc(team.color || "")};--ct:${esc(team.text || team.color || "")}">
      ${mark}
      <div>
        <p class="kicker">${esc(team.finish || team.title || "")}${record ? ` · ${esc(record)}` : ""}</p>
        <h2 id="results-team-sheet-title">${esc(team.name)}</h2>
        ${team.coOwner && team.coOwner !== team.name ? `<p class="lede">${esc(team.coOwner)}</p>` : ""}
        ${form ? `<p class="lede">${form}</p>` : ""}
        ${strengthBreakdownHtml(team)}
      </div>
    </header>
    <ul class="sheet-squad">${rows || `<li class="lede">No players</li>`}</ul>`;
  for (const s of team.squad || []) {
    const el = document.getElementById(`sheet-shot-${s.player && s.player.id ? s.player.id : ""}`);
    if (el && window.IplHeadshot) {
      IplHeadshot.mount(el, s.player || {}, { id: `sheet-shot-${s.player.id}` });
      el.classList.add("sheet-shot");
    }
  }
  return true;
}

function closeResultsTeamSheet() {
  const modal = document.getElementById("results-team-sheet");
  if (modal) modal.hidden = true;
}

function openResultsTeamSheet(name) {
  if (!fillResultsTeamSheet(name)) return false;
  const modal = document.getElementById("results-team-sheet");
  if (!modal) return false;
  modal.hidden = false;
  const close = document.getElementById("results-team-sheet-close");
  if (close) close.focus();
  return true;
}

function bindResultsTeamSheet() {
  document.querySelectorAll(".result-card[data-team-name], .champion-hero[data-team-name], .nights-row[data-team-name], .nights-rank[data-team-name], .nights-hero[data-team-name]").forEach((card) => {
    const open = () => openResultsTeamSheet(card.getAttribute("data-team-name"));
    card.addEventListener("click", open);
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        open();
      }
    });
  });
  document.getElementById("results-team-sheet-close")?.addEventListener("click", closeResultsTeamSheet);
  document.getElementById("results-team-sheet-backdrop")?.addEventListener("click", closeResultsTeamSheet);
}

/** Most expensive buy, steal of the auction and biggest bidding war (from the server). */
function auctionAwardsHtml() {
  const awards = (state && state.auctionAwards) || [];
  if (!awards.length) return "";
  const icon = { priciest: "💰", steal: "🕵️", war: "⚔️" };
  const detail = (a) => {
    if (a.id === "war") return `${a.bids} bids from ${a.teams} team${a.teams === 1 ? "" : "s"} · ${esc(a.buyerName)} won at ${money(a.priceLakhs)}`;
    if (a.id === "steal") return `${esc(a.buyerName)} got him for ${money(a.priceLakhs)}${a.rating ? ` · rated ${a.rating}` : ""}`;
    return `${esc(a.buyerName)} paid ${money(a.priceLakhs)}`;
  };
  const cards = awards.map((a) => `
      <article class="award-card" style="--c:${esc(a.color || "var(--gold)")}">
        <p class="award-title"><span aria-hidden="true">${icon[a.id] || "🏆"}</span> ${esc(a.title)}</p>
        <p class="award-player">${esc(a.playerName)} ${a.role ? roleTag(a.role) : ""}</p>
        <p class="award-detail">${detail(a)}</p>
      </article>`).join("");
  return `
    <section class="panel auction-awards" aria-labelledby="auction-awards-title">
      <p class="kicker">From the auction</p>
      <h2 id="auction-awards-title">Auction awards</h2>
      <div class="award-grid">${cards}</div>
    </section>`;
}

/** Seven Nights: which night the room is watching. Each client plays the beats locally. */
let nightsPlay = null;

/** The pack's finale renderer: Seven Nights (gauntlet) or the Scorecard reveal (movie). */
function finaleRenderer() {
  const r = curPack() && curPack().finale && curPack().finale.renderer;
  return (r === "scorecard" && window.IplScorecard) || window.IplSevenNights;
}
function isBeatFinale(t) {
  return Boolean(t && (t.family === "gauntlet" || t.family === "scorecard"));
}
const NIGHT_MS = 5200;

function nightsKey() {
  const t = state && state.tournament;
  return t ? `${state.code}:${t.seed}` : null;
}

function nightsState() {
  const key = nightsKey();
  if (!nightsPlay || nightsPlay.key !== key) {
    if (nightsPlay && nightsPlay.timer) clearTimeout(nightsPlay.timer);
    nightsPlay = { key, shown: 0, timer: null, settledFor: -1 };
  }
  return nightsPlay;
}

function nightsSetShown(n) {
  const play = nightsState();
  const total = finaleRenderer().nightCount(state.tournament);
  play.shown = Math.max(0, Math.min(total + 1, n));
  if (play.timer) clearTimeout(play.timer);
  play.timer = null;
  render();
}

function nightsSchedule() {
  const play = nightsState();
  const total = finaleRenderer().nightCount(state.tournament);
  if (play.timer || play.shown > total) return;
  if (state.paused) return;
  play.timer = setTimeout(() => {
    play.timer = null;
    if (nightsState() === play && state.phase === "results") nightsSetShown(play.shown + 1);
  }, play.shown === 0 ? 3600 : NIGHT_MS);
}

function nightsTeams() {
  return (state.franchises || []).map((f) => ({
    name: f.name,
    color: f.franchise && f.franchise.color,
    text: (f.franchise && (f.franchise.text || f.franchise.color)) || null,
    franchise: f.franchise,
  }));
}

function nightsMark(team) {
  const fr = team.franchise || {};
  return teamMark({ id: characterIdOf(fr), characterId: characterIdOf(fr), color: fr.color, color2: fr.color2, text: fr.text }, "sm", team.name);
}

function nightsView() {
  const t = state.tournament;
  const play = nightsState();
  const total = finaleRenderer().nightCount(t);
  const ctx = {
    t,
    shown: play.shown,
    teams: nightsTeams(),
    squadSize: state.squadSize || modeInfo().squadSize,
    mark: nightsMark,
    stats: packStats() || [],
    settled: play.settledFor === play.shown,
  };
  if (play.shown <= 0) return finaleRenderer().introHtml(ctx);
  if (play.shown > total) return finaleRenderer().finalHtml(ctx);
  return finaleRenderer().nightHtml(ctx);
}

function wireNights() {
  const t = state && state.tournament;
  if (!isBeatFinale(t)) return;
  const play = nightsState();
  const total = finaleRenderer().nightCount(t);
  if (window.IplPackArt && packArtConfig()) IplPackArt.enhanceNights(document.querySelector("#main .nights"));
  document.getElementById("nights-next")?.addEventListener("click", () => nightsSetShown(play.shown + 1));
  document.getElementById("nights-skip")?.addEventListener("click", () => nightsSetShown(total + 1));
  document.getElementById("nights-replay")?.addEventListener("click", () => nightsSetShown(0));
  // Bars start at last night's HP and slide to this night's.
  if (play.settledFor !== play.shown) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelectorAll(".nights-hp i[data-to]").forEach((el) => { el.style.width = `${el.getAttribute("data-to")}%`; });
    }));
    play.settledFor = play.shown;
  }
  if (play.shown > total && window.IplFx && typeof IplFx.celebrateChampion === "function" && play.celebrated !== play.key) {
    play.celebrated = play.key;
    const champ = (t.positions || [])[0];
    if (champ && (champ.survived || t.family === "scorecard")) IplFx.celebrateChampion({ colors: [champ.color, champ.color2, "#ff7a1a", "#ffffff"].filter(Boolean) });
  }
  nightsSchedule();
}

function resultsView() {
  const t = state.tournament;
  if (isBeatFinale(t)) return `<section class="results is-gauntlet is-${esc(t.family)}">${nightsView()}</section>`;
  if (!t) {
    return `<section class="panel"><h2><span class="cricket-spinner" aria-hidden="true"></span>Simulating…</h2><p class="lede">Results incoming.</p></section>`;
  }
  const stage = resultsRevealStage();
  if (stage === "final") return finalMatchHtml();
  if (stage === "standings") {
    return `<section class="results">${standingsRevealHtml(true)}</section>`;
  }
  return `
    <section class="results">
      ${championHeroHtml()}
      ${standingsRevealHtml(false)}
      ${auctionAwardsHtml()}
      <div class="results-share-actions">
        <button class="btn" type="button" id="share-results">Share results</button>
      </div>
      <p class="lede results-hint">Tap a team to see the full squad and tournament stats.</p>
    </section>
  `;
}

let lastFinalBallKey = "";
let champBurstKey = "";

function maybePlayFinalCue() {
  if (!window.IplFx) return;
  const snap = typeof finalSnapshot === "function" ? finalSnapshot() : null;
  if (!snap || snap.phase !== "live" || !snap.lastBall) return;
  const d = snap.lastBall;
  const key = `${snap.inningsIndex}:${snap.ballIndex}:${d.batterId || ""}:${d.runs}:${d.wicket ? 1 : 0}`;
  if (key === lastFinalBallKey) return;
  lastFinalBallKey = key;
  const kind = IplFx.classifyDelivery(d);
  if (kind) IplFx.playCue(kind);
}

function maybeCelebrateChampion() {
  if (!window.IplFx || !state || state.phase !== "results") return;
  const stage = resultsRevealStage();
  if (stage === "final" || stage === "standings") return;
  const champ = championPosition();
  if (!champ) return;
  const key = `${state.code || ""}:${champ.name || ""}`;
  if (champBurstKey === key) return;
  champBurstKey = key;
  const team = resultsTeamByNameSafe(champ.name) || champ;
  IplFx.celebrateChampion({ colors: [team.color, team.color2, "#f5c518", "#ffffff"].filter(Boolean) });
}

function updateFinalMatchUi() {
  if (resultsRevealStage() !== "final") return;
  const body = document.getElementById("final-live-body");
  if (!body) return;
  body.innerHTML = finalLiveBodyHtml();
  maybePlayFinalCue();
  document.getElementById("final-scorecard-toggle")?.addEventListener("click", () => {
    finalScorecardOpen = !finalScorecardOpen;
    updateFinalMatchUi();
  });
}


async function emitOrToast(event, payload, fallback) {
  lastError = "";
  const res = await emit(event, payload || {});
  if (!res || !res.ok) {
    lastError = (res && res.error) || fallback || "That did not work.";
    toast(lastError);
    if (state && state.phase === "auction" && main.querySelector("#auction-ring")) patchAuction();
    else if (state) render();
  }
  return res;
}


function emoteCatalog() {
  return window.IplEmotes || { EMOTES: [], emojis: () => [], phrases: () => [], getEmote: () => null, isValidEmoteId: () => false, EMOTE_DURATION_MS: 3200, EMOTE_MAX_VISIBLE: 40 };
}

let emotePickerOpen = false;
const liveEmotes = [];

function closeEmotePicker() {
  emotePickerOpen = false;
  const pop = document.getElementById("emote-popover");
  const btn = document.getElementById("emote-btn");
  if (pop) pop.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function clampEmotePopover() {
  const pop = document.getElementById("emote-popover");
  const btn = document.getElementById("emote-btn");
  if (!pop || pop.hidden || !btn) return;
  const margin = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  pop.style.left = "0px";
  pop.style.top = "0px";
  pop.style.right = "auto";
  pop.style.bottom = "auto";
  const br = btn.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  let left = br.right - pr.width;
  let top = br.top - pr.height - 8;
  if (left < margin) left = margin;
  if (left + pr.width > vw - margin) left = Math.max(margin, vw - pr.width - margin);
  if (top < margin) {
    top = br.bottom + 8;
    if (top + pr.height > vh - margin) top = Math.max(margin, vh - pr.height - margin);
  }
  if (top + pr.height > vh - margin) top = Math.max(margin, vh - pr.height - margin);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function toggleEmotePicker() {
  if (emotePickerOpen) {
    closeEmotePicker();
    return;
  }
  emotePickerOpen = true;
  const pop = document.getElementById("emote-popover");
  const btn = document.getElementById("emote-btn");
  if (pop) pop.hidden = false;
  if (btn) btn.setAttribute("aria-expanded", "true");
  requestAnimationFrame(clampEmotePopover);
}

function emotePickerHtml() {
  const cat = emoteCatalog();
  const emojiBtns = (cat.emojis ? cat.emojis() : []).map((e) => (
    `<button type="button" class="emote-pick-emoji" data-emote="${esc(e.id)}" title="${esc(e.glyph)}" aria-label="${esc(e.glyph)}">${e.glyph}</button>`
  )).join("");
  const phraseBtns = yourCharacterLines().map((e) => (
    `<button type="button" class="emote-pick-phrase" data-emote="${esc(e.id)}">${esc(e.text)}</button>`
  )).join("");
  return `
    <button type="button" class="emote-btn" id="emote-btn" aria-expanded="false" aria-haspopup="dialog" aria-controls="emote-popover" title="Send a reaction" aria-label="Send a reaction">😀</button>
    <div class="emote-popover" id="emote-popover" role="dialog" aria-label="Reactions" hidden>
      <div class="emote-emoji-row">${emojiBtns}</div>
      <div class="emote-phrase-list">${phraseBtns}</div>
    </div>`;
}

function ensureEmoteDock() {
  let dock = document.getElementById("emote-dock");
  if (dock) return dock;
  dock = document.createElement("div");
  dock.id = "emote-dock";
  dock.className = "emote-dock";
  dock.hidden = true;
  dock.innerHTML = emotePickerHtml();
  document.body.appendChild(dock);
  return dock;
}

/** Put the emote dock back on <body> before a re-render can destroy the bar it sits in. */
function parkEmoteDock() {
  const dock = document.getElementById("emote-dock");
  if (dock && dock.parentElement !== document.body) document.body.appendChild(dock);
}

function syncEmoteDock() {
  const dock = ensureEmoteDock();
  const show = Boolean(state && state.phase === "auction" && state.you);
  dock.hidden = !show;
  if (!show) {
    closeEmotePicker();
    dock.classList.remove("is-fixed", "is-docked");
    if (dock.parentElement !== document.body) document.body.appendChild(dock);
    return;
  }
  const linesKey = yourCharacterLines().map((l) => l.id).join("|");
  if (dock.dataset.lines !== linesKey) {
    dock.innerHTML = emotePickerHtml();
    dock.dataset.lines = linesKey;
  }
  // Themed packs: the dock is the third button in the bid bar, so it never floats over content.
  const bar = packHasIcons() ? document.getElementById("bid-actions") : null;
  if (bar) {
    if (dock.parentElement !== bar) bar.appendChild(dock);
    dock.classList.add("is-docked");
    dock.classList.remove("is-fixed");
  } else {
    if (dock.parentElement !== document.body) document.body.appendChild(dock);
    dock.classList.remove("is-docked");
    dock.classList.add("is-fixed");
    // Themed packs have no floating button over a reveal card: it returns with the next bid bar.
    if (packHasIcons() && document.querySelector(".sold-modal:not([hidden])")) {
      dock.hidden = true;
      closeEmotePicker();
    }
  }
  const btn = document.getElementById("emote-btn");
  if (btn) btn.disabled = false;
  const pop = document.getElementById("emote-popover");
  if (pop) pop.hidden = !emotePickerOpen;
  if (btn) btn.setAttribute("aria-expanded", emotePickerOpen ? "true" : "false");
  if (emotePickerOpen) requestAnimationFrame(clampEmotePopover);
}

function findEmoteTeam(teamId) {
  const id = String(teamId || "").toLowerCase();
  if (!id || !state) return null;
  const lists = [
    state.franchises || [],
    (state.auction && state.auction.stillIn) || [],
    (state.auction && state.auction.lotSnapshot) || [],
  ];
  for (const list of lists) {
    const hit = list.find((t) => {
      const name = (t.name || "").toLowerCase();
      const key = (t.key || t.characterId || t.identityId || "").toLowerCase();
      return name === id || key === id;
    });
    if (hit) return hit;
  }
  return null;
}

function emoteTeamStyle(teamId) {
  const team = findEmoteTeam(teamId);
  const fr = (team && (team.franchise || team)) || {};
  const color = fr.color || fr.text || "#f5c518";
  const text = fr.text || color;
  return { team, name: (team && team.name) || teamId, color, text };
}


function emoteStreamOrigin() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const narrow = vw <= 700;
  const band = narrow ? 64 : 88;
  const rightPad = narrow ? 10 : 18;
  let floor = 20 + (window.visualViewport ? 0 : 0);
  const safe = Number(getComputedStyle(document.documentElement).getPropertyValue("padding-bottom")) || 0;
  void safe;
  const bid = document.getElementById("bid-box");
  const power = document.getElementById("use-power") || document.getElementById("power-btn-wrap");
  const dock = document.getElementById("emote-dock");
  function clearAbove(el, pad) {
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    // Only lift the spawn band when a control overlaps the right-edge stream.
    const bandLeft = vw - (narrow ? 96 : 140);
    if (r.right > bandLeft && r.bottom > vh * 0.55) {
      floor = Math.max(floor, vh - r.top + pad);
    }
  }
  if (narrow) {
    clearAbove(bid, 12);
    clearAbove(power, 12);
  }
  if (dock && !dock.hidden) clearAbove(dock, 8);
  floor = Math.min(floor, vh * 0.45);
  const x = vw - rightPad - Math.random() * band;
  const y = vh - floor - Math.random() * 18;
  return { x: Math.max(24, x), y: Math.max(vh * 0.55, y) };
}

function pruneLiveEmotes() {
  const cat = emoteCatalog();
  const max = cat.EMOTE_MAX_VISIBLE || 40;
  while (liveEmotes.length > max) {
    const old = liveEmotes.shift();
    if (old && old.el) old.el.remove();
    if (old && old.timer) clearTimeout(old.timer);
  }
}

function dismissEmote(rec) {
  if (!rec) return;
  if (rec.timer) {
    clearTimeout(rec.timer);
    rec.timer = null;
  }
  if (rec.el) rec.el.remove();
  const i = liveEmotes.indexOf(rec);
  if (i >= 0) liveEmotes.splice(i, 1);
}

function resolveEmote(payload) {
  const cat = emoteCatalog();
  const id = payload && payload.emoteId;
  const listed = cat.getEmote && cat.getEmote(id);
  if (listed) return listed;
  const chars = window.IplCharacters;
  const line = (chars && chars.findLine && id) ? chars.findLine(id) : null;
  const text = (line && line.text) || (payload && (payload.text || payload.phrase)) || "";
  if (text) return { kind: "phrase", text };
  return null;
}

function showEmote(payload) {
  const emote = resolveEmote(payload);
  if (!emote) return;
  let layer = document.getElementById("emote-layer");
  if (!layer) {
    layer = document.createElement("div");
    layer.id = "emote-layer";
    layer.className = "emote-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
  } else if (layer.parentElement !== document.body) {
    document.body.appendChild(layer);
  }
  const info = emoteTeamStyle(payload.teamId);
  const at = emoteStreamOrigin();
  const el = document.createElement("div");
  const isPhrase = emote.kind === "phrase";
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.className = `emote-float ${isPhrase ? "is-phrase" : "is-emoji"}${reduced ? " is-reduced" : ""}`;
  el.style.setProperty("--c", info.color);
  el.style.setProperty("--ct", info.text);
  el.style.left = "auto";
  el.style.right = `${Math.max(8, Math.round(window.innerWidth - at.x))}px`;
  el.style.top = `${Math.round(at.y)}px`;
  const scale = isPhrase ? (0.9 + Math.random() * 0.16) : (0.82 + Math.random() * 0.45);
  const rot0 = (Math.random() * 24 - 12).toFixed(1);
  const rot1 = (Math.random() * 28 - 14).toFixed(1);
  const rot2 = (Math.random() * 36 - 18).toFixed(1);
  const dur = reduced ? 0.85 : (2.3 + Math.random() * 1.3);
  const travel = reduced ? 18 : Math.round(at.y - (16 + Math.random() * 56));
  // Bias sideways drift inward (negative X) so long pills stay on screen.
  const wobble = reduced ? 0 : -Math.round(6 + Math.random() * (isPhrase ? 28 : 36));
  const drift = reduced ? 0 : wobble - Math.round(Math.random() * 18);
  el.style.setProperty("--scale", scale.toFixed(3));
  el.style.setProperty("--rot0", `${rot0}deg`);
  el.style.setProperty("--rot1", `${rot1}deg`);
  el.style.setProperty("--rot2", `${rot2}deg`);
  el.style.setProperty("--dx1", `${wobble}px`);
  el.style.setProperty("--dx2", `${drift}px`);
  el.style.setProperty("--dy", `${-Math.max(48, travel)}px`);
  el.style.setProperty("--dur", `${dur.toFixed(2)}s`);
  const fr = (info.team && (info.team.franchise || info.team)) || null;
  const mark = fr ? teamMark({ ...fr, id: characterIdOf(fr) || characterIdOf(info.team) || "" }, "xs", info.name || "") : "";
  const badge = mark || `<span class="emote-dot" title="${esc(info.name || "")}"></span>`;
  const body = isPhrase ? esc(emote.text) : esc(emote.glyph);
  el.innerHTML = `<span class="emote-badge">${badge}</span><span class="emote-body">${body}</span>`;
  layer.appendChild(el);
  const rec = { el, timer: null };
  liveEmotes.push(rec);
  pruneLiveEmotes();
  const life = Math.round(dur * 1000) + 80;
  rec.timer = setTimeout(() => dismissEmote(rec), life);
  el.addEventListener("animationend", () => dismissEmote(rec), { once: true });
  el.addEventListener("animationcancel", () => dismissEmote(rec), { once: true });
}

function reactionAllowed() {
  const now = Date.now();
  while (reactionSentAt.length && now - reactionSentAt[0] >= REACTION_RATE_WINDOW_MS) reactionSentAt.shift();
  if (reactionSentAt.length >= REACTION_RATE_MAX) {
    toast(`Slow down — you can send ${REACTION_RATE_MAX} reactions every ${Math.round(REACTION_RATE_WINDOW_MS / 1000)} seconds.`);
    return false;
  }
  return true;
}

function noteReactionSent() {
  reactionSentAt.push(Date.now());
}

async function sendEmote(id) {
  if (!state || state.phase !== "auction" || !id) return;
  if (!reactionAllowed()) return;
  const res = await emit("emote", { emoteId: id });
  if (res && res.ok) {
    noteReactionSent();
    return;
  }
  if (res && res.error) toast(res.error);
}

function wireGlobal() {
  if (wireGlobal.done) return;
  wireGlobal.done = true;
  // "+N more" on dense stat lines: capture phase, so a tap never also picks the leader / opens a card.
  document.addEventListener("click", (e) => {
    const more = e.target.closest && e.target.closest(".stat-more");
    if (!more) return;
    e.preventDefault();
    e.stopPropagation();
    toggleStatLine(more);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const more = e.target.closest && e.target.closest(".stat-more");
    if (!more) return;
    e.preventDefault();
    e.stopPropagation();
    toggleStatLine(more);
  }, true);
  document.addEventListener("click", async (e) => {
    if (e.target.closest("#open-rules")) {
      e.preventDefault();
      openRulesModal();
      return;
    }
    if (e.target.closest("#close-rules") || e.target.closest("[data-close-rules]")) {
      e.preventDefault();
      closeRulesModal();
      return;
    }
    if (e.target.closest("#action-reason-ok") || e.target.closest("[data-close-reason]")) {
      e.preventDefault();
      closeActionReason();
      return;
    }
    if (e.target.closest("#samay-close")) {
      e.preventDefault();
      closeSamayPreview();
      return;
    }
    if (e.target.closest("#auction-hub") && !e.target.closest("button")) {
      const p = state && state.auction && state.auction.nominee;
      if (p && !p.vfxHidden && !p.hidden) {
        hubRatingOpen = !hubRatingOpen;
        const hub = document.getElementById("auction-hub");
        if (hub) {
          hub.classList.toggle("is-rating", hubRatingOpen);
          hub.setAttribute("aria-pressed", hubRatingOpen ? "true" : "false");
        }
      }
      return;
    }
    const emotePick = e.target.closest("[data-emote]");
    if (emotePick) {
      e.preventDefault();
      sendEmote(emotePick.getAttribute("data-emote"));
      return;
    }
    if (e.target.closest("#emote-btn")) {
      e.preventDefault();
      toggleEmotePicker();
      return;
    }
    if (emotePickerOpen && !e.target.closest("#emote-dock")) {
      closeEmotePicker();
    }
    const ident = e.target.closest("[data-character], [data-identity]");
    if (ident) {
      const characterId = ident.getAttribute("data-character") || ident.getAttribute("data-identity");
      await emitOrToast("selectCharacter", { characterId, identityId: characterId }, `Could not pick that ${ownerWord()}.`);
      return;
    }
    const quick = e.target.closest("[data-quick-chat]");
    if (quick) {
      e.preventDefault();
      if (!reactionAllowed()) return;
      const res = await emit("quickChat", { lineId: quick.getAttribute("data-quick-chat") });
      if (res && res.ok) noteReactionSent();
      if (!res || !res.ok) toast((res && res.error) || "Could not send that line.");
      return;
    }
    if (e.target.closest("#chai-khatam")) {
      e.preventDefault();
      await emitOrToast("endChaiBreak", {}, "Could not end the chai break.");
      return;
    }
    const rakhi = e.target.closest("[data-rakhi-choice]");
    if (rakhi) {
      e.preventDefault();
      if (rakhi.getAttribute("aria-disabled") === "true" || rakhi.classList.contains("is-disabled")) {
        const why = rakhi.getAttribute("title") || "You need 3 points to pay.";
        if (typeof openActionReason === "function") openActionReason(why, "Can't pay 3 points");
        else toast(why);
        return;
      }
      await emitOrToast("resolvePowerChoice", { choice: rakhi.getAttribute("data-rakhi-choice") }, "Could not send your choice.");
      return;
    }
    const pick = e.target.closest("[data-target-key], [data-player-id], [data-swap-id]");
    if (pick && (pick.hasAttribute("data-target-key") || pick.hasAttribute("data-player-id") || pick.hasAttribute("data-swap-id"))) {
      e.preventDefault();
      if (pick.hasAttribute("data-swap-id")) {
        window._swapOwnId = pick.getAttribute("data-swap-id");
        document.querySelectorAll("[data-swap-id]").forEach((b) => b.classList.toggle("is-picked", b === pick));
        if (window._swapRivalId) {
          const res = await emit("pickPowerTarget", { playerId: window._swapRivalId, swapPlayerId: window._swapOwnId });
          if (!res || !res.ok) toast((res && res.error) || "Could not swap.");
          window._swapOwnId = window._swapRivalId = null;
        }
        return;
      }
      if (pick.hasAttribute("data-player-id") && state.powerWait && state.powerWait.kind === "pick_swap") {
        window._swapRivalId = pick.getAttribute("data-player-id");
        document.querySelectorAll("[data-player-id]").forEach((b) => b.classList.toggle("is-picked", b === pick));
        if (window._swapOwnId) {
          const res = await emit("pickPowerTarget", { playerId: window._swapRivalId, swapPlayerId: window._swapOwnId });
          if (!res || !res.ok) toast((res && res.error) || "Could not swap.");
          window._swapOwnId = window._swapRivalId = null;
        }
        return;
      }
      const payload = {};
      if (pick.hasAttribute("data-target-key")) payload.targetKey = pick.getAttribute("data-target-key");
      if (pick.hasAttribute("data-player-id")) payload.playerId = pick.getAttribute("data-player-id");
      const res = await emit("pickPowerTarget", payload);
      if (!res || !res.ok) toast((res && res.error) || "Could not pick that target.");
      return;
    }
    if (e.target.closest("#use-power")) {
      e.preventDefault();
      const btn = e.target.closest("#use-power");
      if (btn && btn.getAttribute("aria-disabled") === "true") {
        const why = (typeof powerDisabledReason === "function" && powerDisabledReason())
          || (state.you && (state.you.canUsePowerReason || state.you.canUsePowerHint))
          || "You cannot use your power right now.";
        openActionReason(why, "Can't use power");
        return;
      }
      openPowerConfirm();
      return;
    }
    if (e.target.closest("#power-confirm-use")) {
      await confirmAndUsePower();
      return;
    }
    if (e.target.closest("#power-confirm-cancel")) {
      closePowerConfirm();
      return;
    }
    if (e.target.id === "power-confirm") {
      closePowerConfirm();
      return;
    }
    if (e.target.closest("#pause")) {
      await emitOrToast("pause", {}, "Could not pause.");
      return;
    }
    if (e.target.closest("#resume")) {
      await emitOrToast("resume", {}, "Could not resume.");
      return;
    }
    const pickBtn = e.target.closest("#sold-slot .pick-slot.is-open[data-slot]");
    if (pickBtn) {
      await chooseSlotFromPicker(pickBtn);
      return;
    }
    if (e.target.closest("#sold-continue") || e.target.closest("#last-team-fill-continue")) {
      await emitOrToast("continueReveal", {}, "Could not continue.");
      return;
    }
    if (e.target.closest("#end-game")) {
      const ok = await confirmAction("This ends the game for everyone.");
      if (!ok) return;
      endingByUs = true;
      const res = await emit("endGame");
      if (!res || !res.ok) {
        endingByUs = false;
        toast((res && res.error) || "Could not end the game.");
        return;
      }
      goHome();
      return;
    }
    if (e.target.closest("#leave")) {
      const res = await emit("leaveRoom");
      if (!res.ok) toast(res.error || "Could not leave.");
      goHome();
      return;
    }
    const blockedBid = e.target.closest("[data-bid-blocked], .bid-amt[aria-disabled='true']");
    if (blockedBid && state && state.phase === "auction") {
      e.preventDefault();
      const step = Number(blockedBid.getAttribute("data-step"));
      const current = state.auction && state.auction.currentBidLakhs;
      const amount = Number.isFinite(step) ? current + step : (state.auction && state.auction.minBidLakhs);
      openActionReason(clientBidReason(amount), "Can't bid");
      return;
    }
    const stepBtn = e.target.closest("[data-step]");
    if (stepBtn && state && state.phase === "auction") {
      const step = Number(stepBtn.getAttribute("data-step"));
      const current = state.auction && state.auction.currentBidLakhs;
      await emitOrToast("bid", { amountLakhs: current + step }, "Bid rejected.");
      return;
    }
    if (e.target.closest("#optout") && state && state.phase === "auction") {
      await emitOrToast("optOut", {}, "Could not opt out.");
    }
  });
}

let lastRenderedPhase;

/**
 * Phones dock the bid bar over the bottom of the screen. On short phones that
 * can cover the player on the block, so when a new lot starts, scroll just
 * enough to show the player's name above the dock, without pushing the price
 * and timer card off the top.
 */
function queueLotIntoView() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!state || state.phase !== "auction") return;
    const dock = document.getElementById("bid-box");
    const hub = document.getElementById("auction-hub");
    const name = document.getElementById("hub-name");
    const card = document.getElementById("live-bid");
    if (!dock || getComputedStyle(dock).position !== "fixed") return;
    const nameStyle = name ? getComputedStyle(name) : null;
    const nameVisible = Boolean(name && nameStyle && nameStyle.display !== "none" && nameStyle.visibility !== "hidden");
    const target = nameVisible ? name : hub;
    if (!target) return;
    const dockTop = dock.getBoundingClientRect().top;
    const targetRect = target.getBoundingClientRect();
    const overlap = targetRect.bottom + 8 - dockTop;
    if (overlap <= 0 && targetRect.top >= 0) return;
    const cardTop = card ? card.getBoundingClientRect().top : 0;
    const by = targetRect.top < 0 ? targetRect.top - 8 : Math.min(overlap, Math.max(0, cardTop));
    if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: "auto" });
  }));
}

function render() {
  parkEmoteDock();
  if (window.IplPackArt) queueMicrotask(IplPackArt.cleanup);
  const phaseNow = state && state.code ? state.phase : null;
  if (phaseNow !== lastRenderedPhase) {
    lastRenderedPhase = phaseNow;
    window.scrollTo(0, 0);
    if (phaseNow === "auction") queueLotIntoView();
  }
  ensurePhaseScripts(state);
  setBiddingClass();
  syncOverlays();
  renderTop();
  if (!state || !state.phase || !state.code || state.phase === "ended") {
    lastNomineeId = null;
    lastBidShown = null;
    hubRatingOpen = false;
    if (landing && landing.kind === "done") main.innerHTML = gameDoneView();
    else if (landing && landing.kind === "missing") main.innerHTML = roomNotFoundView();
    else if (landing && landing.kind === "join") main.innerHTML = joinLinkView();
    else main.innerHTML = homeView();
    wireHome();
    syncEmoteDock();
    return;
  }
  if (
    state.phase === "auction" &&
    state.auction &&
    state.auction.nominee &&
    lastNomineeId === state.auction.nominee.id &&
    main.querySelector("#auction-ring")
  ) {
    patchAuction();
    syncEmoteDock();
    return;
  }
  if (state.phase === "lobby") main.innerHTML = lobbyView();
  else if (state.phase === "auction") main.innerHTML = auctionView();
  else if (state.phase === "captains") main.innerHTML = captainView();
  else if (state.phase === "formBoosts") main.innerHTML = formBoostRevealView();
  else if (state.phase === "simulating" || state.phase === "results") main.innerHTML = resultsView();
  else main.innerHTML = homeView();
  wireCurrent();
  if (state.phase === "auction") {
    mountAuctionRing();
    mountBidHeadshot();
  }
  if (state.phase === "captains") mountPrepHeadshots();
  if (state && state.phase === "auction" && state.auction) {
    maybeHapticOutbid(state.auction);
    observeBidSheet();
  } else if (bidSheetObs) {
    bidSheetObs.disconnect();
    bidSheetObs = null;
    document.documentElement.style.removeProperty("--bid-sheet");
  }
  syncEmoteDock();
}

function wireShare() {
  const code = state && state.code;
  if (!code) return;
  const url = shareableRoomUrl(code);
  const api = roomLinkApi();
  document.getElementById("copy-link")?.addEventListener("click", async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      toast("Link copied");
    } catch {
      toast("Could not copy the link.");
    }
  });
  document.getElementById("share-whatsapp")?.addEventListener("click", () => {
    const wa = api.whatsAppShareUrl ? api.whatsAppShareUrl(url) : `https://wa.me/?text=${encodeURIComponent(`Join my IPL Auction room 🏏 ${url}`)}`;
    window.open(wa, "_blank", "noopener");
  });
  document.getElementById("share-native")?.addEventListener("click", async () => {
    if (!navigator.share) return;
    try {
      await navigator.share({
        title: "IPL Auction Night",
        text: api.SHARE_TEXT_PREFIX || "Join my IPL Auction room 🏏",
        url,
      });
    } catch (err) {
      if (err && err.name !== "AbortError") toast("Could not share.");
    }
  });
}

function wireModeCards() {
  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedMode = btn.getAttribute("data-mode") || defaultModeFor(selectedPack);
      document.querySelectorAll("[data-mode]").forEach((b) => {
        const on = b.getAttribute("data-mode") === selectedMode;
        b.classList.toggle("selected", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      });
    });
  });
}

function wireHome() {
  const nameEl = document.getElementById("name");
  const codeEl = document.getElementById("code");
  const session = loadSession();
  const savedName = (session && session.name) || loadSavedName();
  if (nameEl && savedName && !nameEl.value) nameEl.value = savedName;
  if (codeEl && session?.code && !codeEl.value && !(landing && landing.code)) codeEl.value = session.code;
  if (homeDraft) {
    if (nameEl && homeDraft.name != null) nameEl.value = homeDraft.name;
    if (codeEl && homeDraft.code != null) codeEl.value = homeDraft.code;
  }
  const saveDraft = () => {
    homeDraft = { name: nameEl ? nameEl.value : "", code: codeEl ? codeEl.value : null };
  };
  nameEl?.addEventListener("input", saveDraft);
  codeEl?.addEventListener("input", saveDraft);
  let submitting = false;
  const submitFromEnter = (ev) => {
    if (ev.key !== "Enter" || ev.isComposing) return;
    ev.preventDefault();
    if (submitting) return;
    const hasCode = (landing && landing.code) || (codeEl && codeEl.value.trim());
    const btn = document.getElementById(hasCode || !document.getElementById("create") ? "join" : "create");
    if (btn) btn.click();
  };
  nameEl?.addEventListener("keydown", submitFromEnter);
  codeEl?.addEventListener("keydown", submitFromEnter);
  document.getElementById("go-home")?.addEventListener("click", () => goHome());
  document.querySelectorAll(".theme-card[data-pack]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-pack") || "ipl";
      if (btn.disabled) return;
      selectedPack = id;
      selectedMode = defaultModeFor(id);
      document.querySelectorAll(".theme-card[data-pack]").forEach((b) => {
        const on = b.getAttribute("data-pack") === id;
        b.classList.toggle("selected", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      });
      const modes = document.getElementById("game-modes");
      if (modes) {
        modes.innerHTML = gameModeCards();
        wireModeCards();
      }
      applyPackShell();
    });
  });
  wireModeCards();
  document.getElementById("create")?.addEventListener("click", async () => {
    if (submitting) return;
    submitting = true;
    lastError = "";
    const name = (nameEl?.value || "").trim();
    saveDraft();
    const res = await emit("createRoom", { name, mode: selectedMode, packId: selectedPack });
    submitting = false;
    if (!res.ok) {
      lastError = res.error || "Could not create room.";
      render();
      return;
    }
    homeDraft = null;
    stayOnHome = false;
    saveSession(res.code, res.name);
    if (res.code) setRoomUrl(res.code);
  });
  document.getElementById("join")?.addEventListener("click", async () => {
    if (submitting) return;
    submitting = true;
    lastError = "";
    const name = (nameEl?.value || "").trim();
    const code = ((landing && landing.code) || (codeEl?.value || "")).trim();
    saveDraft();
    const res = await emit("joinRoom", { name, code });
    submitting = false;
    if (!res.ok) {
      lastError = res.error || "Could not join room.";
      render();
      return;
    }
    homeDraft = null;
    landing = null;
    stayOnHome = false;
    saveSession(res.code, res.name);
    if (res.code) setRoomUrl(res.code);
  });
}

function wireCurrent() {
  if (!state) return;
  if (state.phase === "lobby") {
    wireShare();
    document.getElementById("bid-timer")?.addEventListener("change", async (e) => {
      const res = await emit("setBidTimer", { seconds: Number(e.target.value) });
      if (res && !res.ok) toast(res.error || "Could not change the bid timer.");
    });
    document.querySelectorAll("#lobby-theme .theme-card[data-pack]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        const res = await emit("setPack", { packId: btn.getAttribute("data-pack") });
        if (res && !res.ok) toast(res.error || "Could not change the theme.");
      });
    });
    document.getElementById("lobby-mode-select")?.addEventListener("change", async (e) => {
      const res = await emit("setMode", { mode: e.target.value });
      if (res && !res.ok) toast(res.error || "Could not change the game type.");
    });
    document.getElementById("purse")?.addEventListener("change", async (e) => {
      await emit("setPurse", { pursePoints: Number(e.target.value) });
    });
    document.getElementById("start")?.addEventListener("click", async () => {
      lastError = "";
      const res = await emit("startAuction");
      if (!res.ok) {
        lastError = res.error || "Could not start.";
        render();
      }
    });
  }
  // Auction bid / opt-out / pause / leave are handled by wireGlobal.
  if (state.phase === "captains") {
    document.querySelectorAll("[data-captain]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await emit("selectCaptain", { playerId: btn.getAttribute("data-captain") });
      });
    });
    document.querySelectorAll("[data-buy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        lastError = "";
        const id = btn.getAttribute("data-buy");
        if (btn.getAttribute("data-needs-target") && !btn.disabled) {
          cursePickerBooster = id;
          render();
          return;
        }
        const res = await emit("buyBooster", { boosterId: id });
        if (!res.ok) {
          lastError = res.error || "Could not buy that booster.";
          render();
        }
      });
    });
    document.querySelectorAll("[data-prep-team]").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("button, a, input")) return;
        const name = card.getAttribute("data-prep-team");
        expandedPrepTeam = expandedPrepTeam === name ? null : name;
        render();
      });
      card.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        const name = card.getAttribute("data-prep-team");
        expandedPrepTeam = expandedPrepTeam === name ? null : name;
        render();
      });
    });
    document.querySelectorAll("[data-curse-cancel]").forEach((el) => {
      el.addEventListener("click", () => {
        cursePickerBooster = null;
        render();
      });
    });
    document.querySelectorAll("[data-curse-target]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        lastError = "";
        const targetName = btn.getAttribute("data-curse-target");
        const boosterId = cursePickerBooster;
        const res = await emit("buyBooster", { boosterId, targetName });
        if (!res.ok) {
          lastError = res.error || "Could not buy that booster.";
        } else {
          cursePickerBooster = null;
        }
        render();
      });
    });
  }
  if (state.phase === "formBoosts") {
    document.getElementById("skip-form-boost")?.addEventListener("click", async () => {
      await emit("skipFormBoostReveal");
    });
  }
  bindResultsTeamSheet();
  if (isBeatFinale(state.tournament)) wireNights();
  else maybeCelebrateChampion();
  document.getElementById("final-scorecard-toggle")?.addEventListener("click", () => {
    finalScorecardOpen = !finalScorecardOpen;
    updateFinalMatchUi();
  });
  document.getElementById("share-results")?.addEventListener("click", () => { shareResults(); });
  document.getElementById("skip-reveal")?.addEventListener("click", async () => {
    const res = await emit("skipResultsReveal");
    if (res && res.ok && state && state.resultsReveal) {
      state.resultsReveal.skipped = true;
      state.resultsReveal.complete = true;
      state.resultsReveal.stage = "done";
      state.resultsReveal.revealedCount = state.resultsReveal.total;
      if (state.resultsReveal.final) {
        state.resultsReveal.final.elapsedMs = state.resultsReveal.final.durationMs || 0;
        state.resultsReveal.final.paused = false;
      }
      loadMatches();
      render();
    }
  });
}

function startTicks() {
  if (tickTimer) return;
  tickTimer = setInterval(() => {
    if (!state) return;
    if (state.phase === "auction" && !state.auction) {
      updateSoldRevealUi();
    }
    if (state.phase === "auction" && state.auction) {
      updateAuctionTimer();
      if (isPlayerIntroActive()) updatePlayerIntroUi();
    } else if (state.phase === "captains" || state.phase === "results" || state.phase === "simulating") {
      if (isPlayerIntroActive()) {
        updatePlayerIntroUi();
      } else if (state.phase === "captains") {
        updatePrepClock();
      } else if (state.phase === "results") {
        updateFinalMatchUi();
      }
    }
    if (state.powerWait && state.powerWait.endsAt) {
      const timer = document.getElementById("wait-timer");
      if (timer) {
        const secs = Math.ceil(Math.max(0, state.powerWait.endsAt - Date.now()) / 1000);
        timer.textContent = `${secs}s left`;
      }
    }
  }, 250);
}

async function fetchRoomStatus(code) {
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`);
    const body = await res.json();
    if (body && body.status) return body;
    return { ok: false, status: "missing", error: "Room not found." };
  } catch {
    return { ok: false, status: "missing", error: "Could not reach the server." };
  }
}

async function bootFromUrlOrSession() {
  const api = leaveHomeApi();
  const decide = api.bootDecision || (() => ({ action: "home" }));
  const gen = bootGen;
  const stillCurrent = () => gen === bootGen && !stayOnHome;
  if (stayOnHome) return;
  if (state && state.code && state.phase && state.phase !== "ended") return;

  const urlCode = parseRoomFromLocation();
  const session = loadSession();
  let status;
  if (urlCode) {
    const info = await fetchRoomStatus(urlCode);
    if (!stillCurrent()) return;
    status = info.status;
  }
  if (!stillCurrent()) return;
  const decision = decide({
    stayOnHome,
    urlCode,
    session,
    status,
    phase: state && state.phase,
    code: state && state.code,
  });
  if (decision.action === "stay-home" || decision.action === "noop" || decision.action === "home") return;
  if (decision.action === "rejoin") {
    const res = await emit("joinRoom", { name: decision.name, code: decision.code });
    if (!stillCurrent()) return;
    if (res.ok) {
      landing = null;
      stayOnHome = false;
      saveSession(res.code, res.name);
      setRoomUrl(res.code);
      return;
    }
    // The host ended the room (or it has been evicted). Don't keep the
    // finished code in the URL or show a "join this room" / "game is done" page.
    if (status === "ended" || res.status === "ended") {
      goHome();
      return;
    }
    lastError = res.error || "Could not join room.";
    if (urlCode && status === "open") {
      landing = { kind: "join", code: urlCode };
      render();
    }
    return;
  }
  if (decision.action === "join-landing") {
    landing = { kind: "join", code: decision.code };
    setRoomUrl(decision.code);
    render();
    return;
  }
  if (decision.action === "done-landing") {
    landing = { kind: "done", code: decision.code };
    render();
    return;
  }
  if (decision.action === "missing-landing") {
    landing = { kind: "missing", code: decision.code };
    render();
    return;
  }
}


const bootLoaderRoot = document.getElementById("ipl-boot-loader");
let bootLoader = null;
function hideBootLoader() {
  if (bootLoader) bootLoader.hide();
}
if (bootLoaderRoot && window.IplWakeLoader && !(socket && socket.connected)) {
  bootLoader = IplWakeLoader.create({
    root: bootLoaderRoot,
    mode: "overlay",
    assetBase: "/loader/",
    kicker: "Connecting",
    note: "Finding a seat in the auction tent…",
    showDelayMs: 120,
  });
}
socket.on("connect", async () => {
  hideBootLoader();
  if (!stayOnHome) await bootFromUrlOrSession();
});

let matchesLoading = false;

function loadMatches() {
  if (!state || state.phase !== "results" || !state.tournament) return;
  if (state.tournament.leagueMatches || matchesLoading) return;
  matchesLoading = true;
  emit("getMatches").then((res) => {
    matchesLoading = false;
    if (res && res.ok && state && state.tournament) {
      state.tournament.leagueMatches = res.leagueMatches || [];
      if (!state.tournament.playoffs) state.tournament.playoffs = {};
      state.tournament.playoffs.matches = res.playoffMatches || [];
      state.tournament.moments = res.moments || [];
      state.tournament.playerStats = res.playerStats || {};
      state.tournament.teams = res.teams || [];
      render();
    }
  });
}

socket.on("state", (next) => {
  const api = leaveHomeApi();
  const apply = api.shouldApplyRemoteState || ((stay, phase) => !stay && phase !== "ended");
  if (!apply(stayOnHome, next && next.phase)) {
    if (stayOnHome) return;
    if (next && next.phase === "ended") {
      goHome();
      return;
    }
  }
  const prevPhase = state?.phase;
  const prevNominee = state?.auction?.nominee?.id;
  state = next;
  if (state?.auction?.nominee?.id !== prevNominee) {
    bidDraft = state?.auction?.minBidLakhs ?? null;
    lastError = "";
    lastYouLed = null;
    hubRatingOpen = false;
  }
  if (state?.phase === "results" && prevPhase !== "results" && !isResultsRevealPending()) {
    // Team sheets come from the lite snapshot; match scorecards stay off the results page.
  }
  if (state?.you && state?.code && state.phase !== "ended") {
    saveSession(state.code, state.you.name);
    setRoomUrl(state.code);
  }
  render();
});

socket.on("delta", (evt) => {
  if (!state) return;
  const prevNominee = state.auction?.nominee?.id;
  const prevPhase = state.phase;
  if (evt && evt.message && (evt.type === "powerApplied" || evt.type === "powerWaitEnded" || evt.type === "chaiEnded" || evt.type === "banned" || evt.type === "chaiDisconnectArmed" || evt.type === "poolTopUp" || evt.type === "poolExhausted" || evt.type === "teamForm")) {
    toast(evt.message);
  }
  IplState.applyDelta(state, evt);
  if (state.auction?.nominee?.id !== prevNominee) {
    bidDraft = state.auction?.minBidLakhs ?? null;
    lastError = "";
    lastYouLed = null;
    hubRatingOpen = false;
    queueLotIntoView();
  } else if (evt && evt.type === "playerIntroEnded") {
    // The bid dock grows once bidding opens, so re-check the player is visible.
    queueLotIntoView();
  }
  if (state.phase === "results" && (prevPhase !== "results" || (evt && evt.type === "resultsReveal" && evt.complete)) && !isResultsRevealPending()) {
    // Match-by-match output is no longer shown on the results page.
  }
  render();
});

socket.on("gameEnded", (info) => {
  if (!stayOnHome && !endingByUs) {
    toast(info && info.abandoned ? "The room was closed." : "The host ended the game.");
  }
  goHome();
});

socket.on("emote", (evt) => {
  if (!evt || !evt.emoteId) return;
  showEmote(evt);
});

socket.on("quickChat", (evt) => {
  if (!evt || !evt.text) return;
  showEmote({ teamId: evt.teamId, emoteId: null, text: evt.text, phrase: evt.text });
});

socket.on("connect_error", () => toast("Connection issue — retrying…"));

const initialCode = parseRoomFromLocation();
if (initialCode) landing = { kind: "join", code: initialCode };

wireGlobal();
startTicks();
window.addEventListener("resize", () => {
  syncRingSize();
  if (state && state.phase === "auction") fitHubName();
});
window.addEventListener("orientationchange", () => syncRingSize(true));
document.addEventListener("toggle", (e) => {
  if (e.target && e.target.id === "booster-preview") boosterPreviewOpen = e.target.open;
}, true);
window.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") closeResultsTeamSheet();
});
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const rules = document.getElementById("rules-modal");
  if (rules && !rules.hidden) {
    closeRulesModal();
    e.preventDefault();
    return;
  }
  const reason = document.getElementById("action-reason");
  if (reason && !reason.hidden) {
    closeActionReason();
    e.preventDefault();
    return;
  }
  const peek = document.getElementById("samay-preview");
  if (peek && !peek.hidden) {
    closeSamayPreview();
    e.preventDefault();
    return;
  }
  if (isPowerConfirmOpen()) {
    closePowerConfirm();
    e.preventDefault();
    return;
  }
  if (emotePickerOpen) closeEmotePicker();
});
window.addEventListener("resize", () => {
  if (emotePickerOpen) clampEmotePopover();
});
render();


window.IplApp = { get state() { return state; }, get stayOnHome() { return stayOnHome; }, emit, socket, goHome, showEmote, syncEmoteDock, openPowerConfirm, closePowerConfirm, canShowPowerConfirm, syncRingSize, openResultsTeamSheet, closeResultsTeamSheet, openRulesModal, closeRulesModal, openActionReason, closeActionReason, closeSamayPreview, clampEmotePopover, isLowBudget, playerRating, get hubRatingOpen() { return hubRatingOpen; }, patchAuction, get lastAuctionPatch() { return lastAuctionPatch; }, loadScript, ensurePhaseScripts };
