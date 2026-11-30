"use strict";
// Zombie art pass: the pack's ui.art files exist and are served, the Lottie player is lazy and Zombie-only,
// the finale stays inside 360px without covering buttons, and reduced motion gets stills.
for (const k of ["POWER_REVEAL_MS", "SOLD_REVEAL_MS", "LAST_TEAM_FILL_MS", "PLAYER_INTRO_MS", "RESULTS_REVEAL_STEP_MS", "FINAL_MATCH_MS", "AUTOFILL_REVEAL_MS"]) process.env[k] = "0";
process.env.CREATE_LIMIT = "0";
process.env.ALLOW_TEST_TIMERS = "1";
process.env.CAPTAIN_TIMER_MS = "180000";
process.env.LOT_START_MS = "180000";
process.env.BID_TIMER_MS = "180000";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome-stable";
const pack = (id) => JSON.parse(fs.readFileSync(path.join(ROOT, "packs", id, "pack.json"), "utf8"));
const art = pack("zombie").ui.art;
const fileOf = (rel) => path.join(PUBLIC, art.base.replace(/^\//, ""), rel);
const allRels = () => ["lottie", "images", "icons", "emoji"].flatMap((g) => Object.values(art[g]));

test("art: pack.json names every file, and every file exists", () => {
  assert.ok(art && art.base === "/packs/zombie/art");
  assert.ok(fs.existsSync(path.join(PUBLIC, art.player.replace(/^\//, ""))), "lottie player is self-hosted");
  for (const rel of allRels()) assert.ok(fs.existsSync(fileOf(rel)), `${rel} exists`);
  // Nothing in art/ is unreferenced (so SOURCES stays honest and dead weight does not pile up).
  const named = new Set(allRels());
  const onDisk = [];
  const walk = (dir, prefix) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(dir, e.name), `${prefix}${e.name}/`) : onDisk.push(prefix + e.name)));
  walk(fileOf("."), "");
  const loose = onDisk.filter((f) => !named.has(f) && !/\.md$/.test(f));
  assert.deepEqual(loose, [], "every art file is used by pack.json");
});

test("art: scenario icons, horde nights and boss point at real scenarios and icons", () => {
  const cfg = pack("zombie").finale.config;
  const ids = new Set([...cfg.scenarios.map((s) => s.id), cfg.boss.id]);
  for (const [sc, icon] of Object.entries(art.scenarioIcons)) {
    assert.ok(ids.has(sc), `scenario ${sc} exists`);
    assert.ok(art.icons[icon], `icon ${icon} is defined`);
  }
  for (const sc of cfg.scenarios) assert.ok(art.scenarioIcons[sc.id], `${sc.id} has an icon`);
  assert.ok(art.scenarioIcons[cfg.boss.id], "boss has an icon");
  for (const sc of art.hordeScenarios) assert.ok(ids.has(sc), `horde night ${sc} exists`);
  for (const key of ["moon", "tent", "alarm", "radioactive", "biohazard", "sunrise", "trophy"]) assert.ok(art.lottie[key], `animation ${key}`);
  for (const key of ["sky", "fog", "skyline", "walk1", "walk2"]) assert.ok(art.images[key], `image ${key}`);
  assert.ok(art.icons.skull && art.emoji.zombie);
});

test("art: Lottie files are plain vector JSON the light player can run", () => {
  for (const rel of Object.values(art.lottie)) {
    const raw = fs.readFileSync(fileOf(rel), "utf8");
    const j = JSON.parse(raw);
    assert.ok(j.fr > 0 && j.op > j.ip && Array.isArray(j.layers) && j.layers.length, `${rel} is a Lottie`);
    assert.ok(!/"ef":\[\{/.test(raw), `${rel} has no effects (lottie_light cannot play them)`);
    assert.ok(!/"x":"var /.test(raw), `${rel} has no expressions`);
    assert.ok(raw.length < 80 * 1024, `${rel} stays under 80 KB`);
  }
});

test("art: attribution is in the pack, in SOURCES.md, and in the rules sheet markup", () => {
  const credits = art.credits.join(" ");
  assert.match(credits, /game-icons\.net.*CC BY 3\.0/);
  assert.match(credits, /Noto Emoji Animation.*Google.*CC BY 4\.0/);
  const sources = fs.readFileSync(fileOf("SOURCES.md"), "utf8");
  for (const rel of allRels()) assert.ok(sources.includes(path.basename(rel)), `SOURCES.md lists ${rel}`);
  assert.ok(sources.includes(path.basename(art.player)), "SOURCES.md lists the player");
  for (const row of sources.split("\n").filter((l) => /^\| `/.test(l))) assert.match(row, /https:\/\//, "each row has a source URL");
  assert.match(fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8"), /id="rules-credits"/);
  assert.match(fs.readFileSync(path.join(PUBLIC, "vendor", "README.md"), "utf8"), /lottie-web/);
});

test("art: IPL and Movie packs carry no art block", () => {
  for (const id of ["ipl", "movie"]) assert.equal((pack(id).ui || {}).art, undefined, `${id} has no ui.art`);
  const { publicPack, getPack } = require("../server/packs");
  assert.ok(publicPack(getPack("zombie")).ui.art.lottie.moon);
  assert.equal(((publicPack(getPack("ipl")) || {}).ui || {}).art, undefined);
});

test("art: files are served, and the whole finale stays light", async () => {
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  try {
    const types = { ".json": /json/, ".svg": /svg/, ".webp": /webp/, ".js": /javascript/ };
    let weight = 0;
    for (const rel of [...allRels().map((r) => `${art.base}/${r}`), art.player, "/pack-art.js"]) {
      const res = await fetch(origin + rel);
      assert.equal(res.status, 200, `${rel} loads`);
      assert.match(res.headers.get("content-type") || "", types[path.extname(rel)], `${rel} content type`);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.length > 200, `${rel} is not empty`);
      weight += buf.length;
    }
    // Everything the Zombie theme can load for art, raw bytes (no gzip): player + helper + animations + images + icons.
    assert.ok(weight < 600 * 1024, `art weighs ${Math.round(weight / 1024)} KB, budget 600 KB`);
  } finally {
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});

test("art helper: lobby banner and config are inert without art", () => {
  const A = require("../public/pack-art.js");
  const esc = (s) => String(s);
  assert.equal(A.lobbyHtml(esc), "", "no config, no banner");
  A.configure(art);
  assert.match(A.lobbyHtml(esc), /zart-lobby/);
  assert.match(A.lobbyHtml(esc), /fluent-person-zombie\.svg/);
  A.configure(null);
  assert.equal(A.lobbyHtml(esc), "");
});

async function openFinale(browser, origin, ctx, { reduced = false, pack: packId = "zombie" } = {}) {
  const b = await browser.createBrowserContext();
  const page = await b.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const requests = [];
  page.on("request", (r) => requests.push(r.url().replace(origin, "")));
  if (reduced) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.setViewport({ width: 360, height: 800 });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".theme-card");
  await page.type("#name", "Ashu");
  await page.evaluate((id) => document.querySelector(`.theme-card[data-pack="${id}"]`).click(), packId);
  await page.evaluate(() => document.querySelector('[data-mode="last-stand"]')?.click());
  await page.evaluate(() => document.querySelector("#create").click());
  await page.waitForSelector("#lobby-theme");
  return { page, b, errors, requests };
}

const waitFn = (pg, fn, arg) => pg.waitForFunction(fn, { polling: 100, timeout: 15000 }, arg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const emit = (page, event, payload) => page.evaluate((event, payload) => new Promise((resolve) => {
  window.IplApp.socket.emit(event, payload, (res) => resolve(res || { ok: true }));
}), event, payload);

async function playToResults(page, ctx, b, origin) {
  const code = await page.evaluate(() => window.IplApp.state.code);
  const guest = await b.newPage();
  await guest.setViewport({ width: 360, height: 800 });
  await guest.goto(origin, { waitUntil: "domcontentloaded" });
  await waitFn(guest, () => window.IplApp && IplApp.socket && IplApp.socket.connected);
  assert.equal((await emit(guest, "joinRoom", { name: "Bea", code })).ok, true);
  await waitFn(page, () => window.IplApp.state.franchises.length >= 2);
  assert.equal((await emit(page, "startAuction", {})).ok, true);
  const room = ctx.manager.get(code);
  if (room.playerIntro) room.finishPlayerIntro();
  await waitFn(page, () => window.IplApp.state.phase === "auction");
  room.autoFill();
  room.beginCaptainPhase();
  await waitFn(page, () => window.IplApp.state.phase === "captains");
  room.finishCaptains();
  await waitFn(page, () => window.IplApp.state.phase === "results");
  await page.waitForSelector("#nights-next");
}

test("art at 360px: lobby banner, intro, every night, boss and final stay inside the card and clear of the buttons", { skip: !fs.existsSync(CHROME), timeout: 180000 }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  try {
    const { page, b, errors, requests } = await openFinale(browser, origin, ctx);
    await page.waitForSelector(".zart-lobby", { timeout: 10000 });
    assert.equal(await overflow(page), 0, "lobby does not overflow with the banner");
    const banner = await page.evaluate(() => {
      const el = document.querySelector(".zart-lobby"); const r = el.getBoundingClientRect(); const img = el.querySelector("img");
      return { w: r.width, left: r.left, right: r.right, imgOk: img.complete && img.naturalWidth > 0, text: el.innerText, bg: getComputedStyle(el).backgroundImage };
    });
    assert.ok(banner.left >= 0 && banner.right <= 360 && banner.w > 200);
    assert.ok(banner.imgOk, "zombie emoji loads");
    assert.match(banner.text, /Last Light/);
    assert.match(banner.bg, /skyline\.webp/, "skyline background is applied from the pack's art block");
    assert.ok(!requests.some((u) => /lottie/.test(u)), "the Lottie player is not fetched in the lobby");

    await playToResults(page, ctx, b, origin);
    await sleep(200);
    const checkCard = async (label) => {
      const m = await page.evaluate(() => {
        const card = document.querySelector("#main .nights"); const cr = card.getBoundingClientRect();
        const scene = card.querySelector(".zart-scene"); const sr = scene && scene.getBoundingClientRect();
        const covered = [];
        for (const id of ["nights-next", "nights-skip", "nights-replay"]) {
          const btn = document.getElementById(id); if (!btn) continue;
          const r = btn.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!(hit === btn || btn.contains(hit))) covered.push(id);
        }
        const wide = [...card.querySelectorAll("*")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > cr.right + 1 || r.left < cr.left - 1) && !e.closest(".zart-scene"); }).length;
        return { hasScene: Boolean(scene), inside: sr ? sr.left >= cr.left - 1 && sr.right <= cr.right + 1 : false, sceneH: sr ? sr.height : 0, pe: scene ? getComputedStyle(scene).pointerEvents : "", covered, wide, kind: card.dataset.scene, sc: card.dataset.scenario };
      });
      assert.ok(m.hasScene, `${label}: art scene present`);
      assert.ok(m.inside, `${label}: scene sits inside the card`);
      assert.ok(m.sceneH >= 60 && m.sceneH <= 100, `${label}: scene height ${m.sceneH}`);
      assert.equal(m.pe, "none", `${label}: art never takes taps`);
      assert.deepEqual(m.covered, [], `${label}: no button is covered by art`);
      assert.equal(m.wide, 0, `${label}: nothing in the card pokes out`);
      assert.equal(await overflow(page), 0, `${label}: no horizontal overflow`);
      return m;
    };
    assert.equal((await checkCard("intro")).kind, "intro");
    await waitFn(page, () => document.querySelector('#main .zart-moon[data-state="playing"] svg'));
    const total = await page.evaluate(() => window.IplApp.state.tournament.beats.length);
    const seen = [];
    for (let i = 1; i <= total; i++) {
      await page.evaluate(() => document.getElementById("nights-next").click());
      await page.waitForSelector(".nights-teams");
      const m = await checkCard(`night ${i}`);
      seen.push(m.kind);
      const d = await page.evaluate(() => {
        const card = document.querySelector("#main .nights");
        const ico = card.querySelector(".zart-ico");
        return {
          ico: ico ? getComputedStyle(ico).maskImage || getComputedStyle(ico).webkitMaskImage : "",
          zombies: card.querySelectorAll(".zart-z").length,
          threat: card.querySelector(".nights-threat .zart-lottie")?.dataset.lottie,
          alarm: Boolean(card.querySelector(".zart-alarm")),
          moon: Boolean(card.querySelector(".zart-moon")),
          sc: card.dataset.scenario,
        };
      });
      assert.match(d.ico, /\/packs\/zombie\/art\/icons\//, `night ${i}: scenario icon is a game-icons mask`);
      if (m.kind === "boss") {
        assert.equal(d.threat, "radioactive");
        assert.ok(d.alarm && !d.moon, "boss night gets the alarm light, not the moon");
        assert.ok(d.zombies >= 5, "boss night brings the big horde");
      } else {
        assert.equal(d.threat, "biohazard");
        assert.ok(d.moon && !d.alarm);
        assert.equal(d.zombies > 0, art.hordeScenarios.includes(d.sc), `night ${i} (${d.sc}) horde strip matches the pack's horde list`);
      }
      await waitFn(page, () => [...document.querySelectorAll("#main .zart-lottie")].every((e) => e.dataset.state === "playing" || e.dataset.state === "failed"));
      assert.equal(await page.evaluate(() => [...document.querySelectorAll("#main .zart-lottie")].some((e) => e.dataset.state === "failed")), false, `night ${i}: every animation loaded`);
    }
    assert.equal(seen[seen.length - 1], "boss");
    await page.evaluate(() => document.getElementById("nights-next").click());
    await page.waitForSelector(".nights-rank");
    const fin = await checkCard("final");
    const dawn = await page.evaluate(() => ({ dawn: document.querySelector("#main .nights").dataset.dawn, cls: document.querySelector(".zart-scene").className, lotties: [...document.querySelectorAll("#main .zart-lottie")].map((e) => e.dataset.lottie) }));
    if (dawn.dawn === "1") {
      assert.ok(/is-dawn/.test(dawn.cls));
      for (const k of ["tent", "sunrise", "trophy"]) assert.ok(dawn.lotties.includes(k), `dawn shows ${k}`);
    } else {
      assert.ok(!/is-dawn/.test(dawn.cls), "a wipe gets no dawn");
    }
    assert.equal(fin.kind, "final");
    assert.ok(requests.some((u) => /lottie_light\.min\.js/.test(u)), "the Lottie player loads once the finale starts");
    assert.equal(requests.filter((u) => /lottie_light\.min\.js/.test(u)).length, 1);
    assert.deepEqual(errors, [], "no client errors");
    // Credits live in the rules sheet.
    await page.evaluate(() => document.getElementById("open-rules").click());
    await sleep(150);
    const rules = await page.evaluate(() => { const c = document.getElementById("rules-credits"); return { hidden: c.hidden, text: c.innerText }; });
    assert.equal(rules.hidden, false);
    assert.match(rules.text, /game-icons\.net/);
    assert.match(rules.text, /Noto Emoji Animation/);
    assert.equal(await overflow(page), 0);
  } finally {
    await browser.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});

test("art: a lost survivor swaps the skull glyph for the game-icons skull; horde and boss variants render from data", { skip: !fs.existsSync(CHROME), timeout: 120000 }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  try {
    const { page, b } = await openFinale(browser, origin, ctx);
    await page.waitForSelector(".zart-lobby", { timeout: 10000 });
    const res = await page.evaluate(async () => {
      const S = window.IplSevenNights; const A = window.IplPackArt;
      const teams = [{ name: "A very long camp name that keeps going and going", color: "#ff7a1a" }, { name: "Bea", color: "#9bd45a" }];
      const mk = (team, hp, alive, lost) => ({ team, hp, alive, pass: !lost, damage: lost ? 30 : 0, lost, out: false });
      const t = {
        beats: [
          { type: "scenario", scenario: { id: "highway", name: "Highway Pileup", text: "Walk the wrecks.", difficulty: 58.7 }, results: [mk(teams[0].name, 70, 2, { id: "x", name: "Chatur Ramalingam", fate: "wandered off to give a speech at the horde and was never seen again." }), mk("Bea", 100, 3)] },
          { type: "boss", scenario: { id: "horde", name: "The Dawn Horde", text: "All of them.", difficulty: 79 }, results: [mk(teams[0].name, 40, 2), mk("Bea", 90, 3)] },
        ],
        positions: [{ name: teams[0].name, startHp: 100 }, { name: "Bea", startHp: 100 }],
      };
      const out = {};
      for (const shown of [1, 2]) {
        document.getElementById("main").innerHTML = S.nightHtml({ t, shown, teams, squadSize: 3, mark: () => "" });
        const card = document.querySelector("#main .nights"); A.enhanceNights(card);
        await new Promise((r) => setTimeout(r, 200));
        const g = card.querySelector(".skull-glyph");
        out[shown] = {
          glyph: g ? { mask: getComputedStyle(g).maskImage || getComputedStyle(g).webkitMaskImage, w: g.offsetWidth, size: getComputedStyle(g).fontSize } : null,
          zombies: card.querySelectorAll(".zart-z").length,
          scroll: document.documentElement.scrollWidth - window.innerWidth,
          title: card.querySelector(".nights-title").getBoundingClientRect().right <= card.getBoundingClientRect().right,
        };
      }
      return out;
    });
    assert.match(res[1].glyph.mask, /death-skull\.svg/, "skull glyph is the game-icons skull");
    assert.equal(Math.round(res[1].glyph.w), 14);
    assert.equal(res[1].glyph.size, "0px", "the unicode glyph itself is hidden");
    assert.equal(res[1].zombies, 4, "a horde night shows four walkers");
    assert.equal(res[2].zombies, 6, "the boss night shows six");
    assert.equal(res[1].scroll, 0);
    assert.equal(res[2].scroll, 0);
    assert.ok(res[1].title && res[2].title);
    await b.close();
  } finally {
    await browser.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});

test("art: prefers-reduced-motion gets stills (no CSS motion, Lottie parked on one frame)", { skip: !fs.existsSync(CHROME), timeout: 180000 }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  try {
    const { page, b, errors } = await openFinale(browser, origin, ctx, { reduced: true });
    await playToResults(page, ctx, b, origin);
    assert.equal(await page.evaluate(() => IplPackArt.reduced()), true);
    await waitFn(page, () => document.querySelector('#main .zart-moon[data-state="still"] svg'));
    // Jump to a night with a horde so the walkers are on screen.
    let seen = false;
    for (let i = 0; i < 8 && !seen; i++) {
      await page.evaluate(() => document.getElementById("nights-next").click());
      await page.waitForSelector(".nights-teams");
      seen = await page.evaluate(() => document.querySelectorAll("#main .zart-z").length > 0);
    }
    assert.ok(seen, "reached a horde night");
    await waitFn(page, () => [...document.querySelectorAll("#main .zart-lottie")].every((e) => e.dataset.state === "still" || e.dataset.state === "failed"));
    const s = await page.evaluate(() => ({
      fog: getComputedStyle(document.querySelector(".zart-fog")).animationName,
      z: getComputedStyle(document.querySelector(".zart-z")).animationName,
      z2: getComputedStyle(document.querySelector(".zart-z"), "::after").animationName,
      states: [...document.querySelectorAll("#main .zart-lottie")].map((e) => e.dataset.state),
      playing: IplPackArt.live.filter((x) => !x.anim.isPaused).length,
    }));
    assert.equal(s.fog, "none");
    assert.equal(s.z, "none");
    assert.equal(s.z2, "none");
    assert.ok(s.states.length > 0 && s.states.every((x) => x === "still"));
    assert.equal(s.playing, 0, "no animation is running");
    assert.equal(await overflow(page), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});

test("art: IPL and Movie never fetch Zombie art or the Lottie player", { skip: !fs.existsSync(CHROME), timeout: 120000 }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  try {
    for (const id of ["ipl", "movie"]) {
      const { page, requests } = await openFinale(browser, origin, ctx, { pack: id });
      await sleep(600);
      assert.deepEqual(requests.filter((u) => /pack-art|lottie|\/art\//.test(u)), [], `${id} lobby fetches no art`);
      assert.equal(await page.evaluate(() => Boolean(document.querySelector(".zart-lobby, .zart-scene"))), false);
      assert.equal(await page.evaluate(() => document.getElementById("rules-credits").hidden), true);
      assert.equal(await page.evaluate(() => Array.from(document.documentElement.style).filter((p) => p.startsWith("--zart")).length), 0);
    }
  } finally {
    await browser.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});
