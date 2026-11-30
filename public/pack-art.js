/**
 * Pack art: the pictures, icons and Lottie animations a theme pack ships for its
 * finale and lobby. Everything is described by the pack's `ui.art` block
 * (packs/<id>/pack.json), so a pack with no `art` never loads this file, and the
 * Lottie player is fetched only when a scene actually needs it.
 *
 * Motion respects prefers-reduced-motion: Lottie shows one still frame, the fog and
 * the horde stand still. All art is decoration (aria-hidden), never a control.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(null);
  else root.IplPackArt = factory(root);
})(typeof self !== "undefined" ? self : this, function (win) {
  const doc = win && win.document;
  let art = null;
  let playerLoad = null;
  const texts = new Map();
  const live = [];
  const VAR_PREFIX = { images: "--zart-img-", icons: "--zart-icon-", emoji: "--zart-emoji-" };

  function url(rel) {
    return `${art.base}/${rel}`;
  }

  function reduced() {
    try { return Boolean(win && win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; }
  }

  /** CSS custom properties that point at the pack's files, so the stylesheet never hard-codes a path. */
  function setVars() {
    if (!doc) return;
    const st = doc.documentElement.style;
    for (const prop of Array.from(st)) if (/^--zart-(img|icon|emoji)-/.test(prop)) st.removeProperty(prop);
    if (!art) return;
    for (const [group, prefix] of Object.entries(VAR_PREFIX)) {
      for (const [key, rel] of Object.entries(art[group] || {})) st.setProperty(prefix + key, `url("${url(rel)}")`);
    }
  }

  function configure(next) {
    art = next && next.base ? next : null;
    setVars();
  }

  function loadPlayer() {
    if (win.lottie) return Promise.resolve(win.lottie);
    if (!playerLoad) {
      playerLoad = new Promise((resolve, reject) => {
        const s = doc.createElement("script");
        s.src = art.player;
        s.async = true;
        s.onload = () => (win.lottie ? resolve(win.lottie) : reject(new Error("lottie missing")));
        s.onerror = () => { playerLoad = null; reject(new Error("lottie failed to load")); };
        doc.head.appendChild(s);
      });
    }
    return playerLoad;
  }

  function loadText(key) {
    const rel = art && art.lottie && art.lottie[key];
    if (!rel) return Promise.reject(new Error(`no animation ${key}`));
    if (!texts.has(key)) {
      texts.set(key, win.fetch(url(rel)).then((r) => {
        if (!r.ok) throw new Error(`animation ${key}: ${r.status}`);
        return r.text();
      }).catch((err) => { texts.delete(key); throw err; }));
    }
    return texts.get(key);
  }

  /** Free animations whose element left the page (the app re-renders its main view). */
  function cleanup() {
    for (let i = live.length - 1; i >= 0; i--) {
      if (!live[i].el.isConnected) {
        try { live[i].anim.destroy(); } catch (e) { /* already gone */ }
        live.splice(i, 1);
      }
    }
  }

  /** Play the animation named by el.dataset.lottie inside el. */
  function mount(el) {
    if (!art || !el) return Promise.resolve(null);
    const key = el.dataset.lottie;
    return Promise.all([loadPlayer(), loadText(key)]).then(([lottie, text]) => {
      if (!el.isConnected || el.firstChild) return null;
      const still = reduced();
      const anim = lottie.loadAnimation({
        container: el,
        renderer: "svg",
        loop: !still,
        autoplay: !still,
        animationData: JSON.parse(text),
        rendererSettings: { preserveAspectRatio: "xMidYMid meet", progressiveLoad: true },
      });
      el.dataset.state = still ? "still" : "playing";
      if (still) {
        const at = () => anim.goToAndStop(Math.max(1, Math.floor(anim.totalFrames * (art.restAt || 0.3))), true);
        if (anim.isLoaded) at(); else anim.addEventListener("DOMLoaded", at);
      }
      live.push({ el, anim });
      return anim;
    }).catch(() => { if (el) el.dataset.state = "failed"; return null; });
  }

  function span(cls, attrs) {
    const el = doc.createElement("span");
    el.className = cls;
    el.setAttribute("aria-hidden", "true");
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }

  function lottieSpan(key, cls) {
    return span(`zart-lottie ${cls || ""}`.trim(), { "data-lottie": key });
  }

  function horde(count) {
    const wrap = span("zart-horde");
    for (let i = 0; i < count; i++) {
      const z = span("zart-z");
      z.style.setProperty("--i", String(i));
      wrap.appendChild(z);
    }
    return wrap;
  }

  function scenarioIcon(id) {
    const name = art.scenarioIcons && art.scenarioIcons[id];
    return name && art.icons && art.icons[name] ? name : null;
  }

  /** Dress one Seven Nights card (intro, a night, the boss night, or the final ranking). */
  function enhanceNights(sec) {
    if (!art || !doc || !sec || sec.dataset.art) return;
    cleanup();
    sec.dataset.art = "1";
    sec.classList.add("has-art");
    if (art.icons && art.icons.skull) sec.classList.add("has-art-skull");
    const kind = sec.dataset.scene || "night";
    const scene = span(`zart-scene is-${kind}`);
    const mounts = [];
    scene.appendChild(span("zart-fog"));
    if (kind === "night" || kind === "intro") {
      const moon = lottieSpan("moon", "zart-moon");
      scene.appendChild(moon);
      mounts.push(moon);
    }
    if (kind === "boss") {
      const alarm = lottieSpan("alarm", "zart-alarm");
      scene.appendChild(alarm);
      mounts.push(alarm);
    }
    const hordeNight = kind === "boss" || (art.hordeScenarios || []).includes(sec.dataset.scenario);
    const wiped = kind === "final" && sec.dataset.dawn === "0";
    if (hordeNight || wiped) scene.appendChild(horde(kind === "boss" ? 6 : wiped ? 4 : 4));
    if (kind === "final" && !wiped) {
      scene.classList.add("is-dawn");
      for (const [key, cls] of [["tent", "zart-tent"], ["sunrise", "zart-sunrise"], ["trophy", "zart-trophy"]]) {
        const el = lottieSpan(key, cls);
        scene.appendChild(el);
        mounts.push(el);
      }
    }
    if (kind === "final" && wiped) {
      const moon = lottieSpan("moon", "zart-moon");
      scene.appendChild(moon);
      mounts.push(moon);
    }
    const bar = sec.querySelector(".nights-progress");
    if (bar) bar.insertAdjacentElement("afterend", scene);
    else sec.insertAdjacentElement("afterbegin", scene);

    const title = sec.querySelector(".nights-title");
    const icon = kind === "night" || kind === "boss" ? scenarioIcon(sec.dataset.scenario) : null;
    if (title && icon) {
      const ico = span("zart-ico", { "data-icon": icon });
      ico.style.setProperty("--ico", `var(--zart-icon-${icon})`);
      title.insertAdjacentElement("afterbegin", ico);
    }
    const threat = sec.querySelector(".nights-threat");
    if (threat) {
      const haz = lottieSpan(kind === "boss" ? "radioactive" : "biohazard", "zart-threat-ico");
      threat.insertAdjacentElement("afterbegin", haz);
      mounts.push(haz);
    }
    mounts.forEach(mount);
  }

  /** The Zombie lobby banner: skyline, a Fluent zombie, a line of pack copy. Returns "" without art. */
  function lobbyHtml(esc) {
    if (!art || !art.lobby || !art.emoji || !art.emoji.zombie) return "";
    const l = art.lobby;
    return `<div class="zart-lobby">
      <img class="zart-lobby-emoji" src="${esc(url(art.emoji.zombie))}" alt="" width="44" height="44" decoding="async" />
      <div class="zart-lobby-text"><b>${esc(l.heading || "")}</b><span>${esc(l.line || "")}</span></div>
    </div>`;
  }

  return { configure, mount, cleanup, enhanceNights, lobbyHtml, reduced, get live() { return live; }, get config() { return art; } };
});
