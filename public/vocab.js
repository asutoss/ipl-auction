/**
 * Themed wording for server-written text. A pack lists `textSwaps` (word pairs);
 * messages that reach clients ("gained 5 points", "No player is on the block")
 * get those words swapped, so a Zombie room says rations and survivors.
 * IPL has no swaps and passes through untouched.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.IplVocab = factory();
})(typeof self !== "undefined" ? self : this, function () {
const TEXT_KEYS = new Set(["message", "reason", "youReason", "prompt", "error", "line", "note"]);

function cap(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function compile(swaps) {
  // Longest source first, so "players" wins over "player".
  const list = [...swaps].sort((a, b) => b[0].length - a[0].length);
  if (!list.length) return null;
  const map = new Map(list.map(([from, to]) => [from.toLowerCase(), to]));
  const re = new RegExp(`\\b(${list.map(([from]) => from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "gi");
  return { map, re };
}

const compiled = new WeakMap();
function rules(pack) {
  if (!pack || !Array.isArray(pack.textSwaps) || !pack.textSwaps.length) return null;
  if (!compiled.has(pack)) compiled.set(pack, compile(pack.textSwaps));
  return compiled.get(pack);
}

/** Swap words in one string. `protect` names (team and survivor names) are left alone. */
function themeText(text, pack, protect) {
  const r = rules(pack);
  if (!r || typeof text !== "string" || !text) return text;
  const held = [];
  let work = text;
  for (const name of protect || []) {
    if (!name || name.length < 2 || !work.includes(name)) continue;
    work = work.split(name).join(`\u0000${held.length}\u0000`);
    held.push(name);
  }
  work = work.replace(r.re, (m) => {
    const to = r.map.get(m.toLowerCase());
    if (m.length > 1 && m === m.toUpperCase()) return to.toUpperCase();
    return m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() ? cap(to) : to;
  });
  return held.length ? work.replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]) : work;
}

/** Walk a state or delta payload and theme its prose fields. Returns the same object when the pack has no swaps. */
function themeWire(payload, pack, protect) {
  if (!rules(pack) || payload == null) return payload;
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) {
        out[k] = TEXT_KEYS.has(k) && typeof v[k] === "string" ? themeText(v[k], pack, protect) : walk(v[k]);
      }
      return out;
    }
    return v;
  };
  return walk(payload);
}

/**
 * Browser: re-word the text nodes under `root` (static UI strings such as
 * "Captain" or "Sold"). Text equal to a protected name, or inside .no-theme,
 * is left alone. Safe to run repeatedly.
 */
function themeDom(root, pack, protect) {
  if (!rules(pack) || !root || typeof document === "undefined") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|TEXTAREA|INPUT)$/.test(el.tagName) || el.closest(".no-theme")) return NodeFilter.FILTER_REJECT;
      return n.nodeValue && n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
  for (const n of nodes) {
    const next = themeText(n.nodeValue, pack, protect);
    if (next !== n.nodeValue) n.nodeValue = next;
  }
}

return { themeText, themeWire, themeDom };
});
