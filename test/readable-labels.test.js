"use strict";
// Readable labels: Zombie and Movie show icon + full word instead of CMB / FGT / CLD style codes.
// IPL keeps its codes exactly as they were.
process.env.POWER_REVEAL_MS = "0";
process.env.SOLD_REVEAL_MS = "0";
process.env.LAST_TEAM_FILL_MS = "0";
process.env.PLAYER_INTRO_MS = "0";
process.env.RESULTS_REVEAL_STEP_MS = "0";
process.env.FINAL_MATCH_MS = "0";
process.env.AUTOFILL_REVEAL_MS = "0";
process.env.CREATE_LIMIT = "0";
process.env.ALLOW_TEST_TIMERS = "1";
process.env.CAPTAIN_TIMER_MS = "180000";
process.env.LOT_START_MS = "180000";
process.env.BID_TIMER_MS = "180000";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome-stable";
const readPack = (id) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "packs", id, "pack.json"), "utf8"));

test("pack data: every role and stat has a unique icon; Zombie says First aid, Movie says Co-lead", () => {
  for (const id of ["zombie", "movie"]) {
    const pack = readPack(id);
    const icons = [...pack.roles.map((r) => r.icon), ...pack.stats.map((s) => s.icon)];
    assert.ok(icons.every((i) => typeof i === "string" && i.length > 0), `${id}: icon on every role and stat`);
    assert.equal(new Set(icons).size, icons.length, `${id}: no icon is used twice`);
    for (const r of pack.roles) {
      assert.ok(r.title && r.plural, `${id}/${r.id}: title and plural for the chips`);
      assert.ok(!/^[A-Z]{2,4}$/.test(r.title), `${id}/${r.id}: title is a full word`);
    }
    assert.ok(pack.currency.icon, `${id}: currency icon for the ring bubbles`);
  }
  const zombie = readPack("zombie");
  assert.equal(zombie.stats.find((s) => s.id === "medic").label, "First aid");
  assert.notEqual(zombie.stats.find((s) => s.id === "medic").label, zombie.roles.find((r) => r.id === "MED").title, "stat and role no longer share a name");
  assert.equal(readPack("movie").roles.find((r) => r.id === "COL").title, "Co-lead");
  assert.equal(zombie.currency.icon, "🥫");
  assert.equal(readPack("movie").currency.icon, "₹");
  assert.equal(readPack("movie").currency.suffix, " cr");
});

test("IPL data carries no icons", () => {
  const { loadPack } = require("../server/packs");
  const pack = loadPack("ipl");
  assert.ok(pack && Array.isArray(pack.roles) && pack.roles.length >= 4);
  for (const r of pack.roles) assert.equal(r.icon, undefined, r.id);
  for (const s of pack.stats || []) assert.equal(s.icon, undefined, s.id);
  assert.equal(pack.currency && pack.currency.icon, undefined);
});

const CODES = {
  zombie: /\b(FGT|SCT|ENG|DRF|CMB|STL|TEC|GRT)\b/,
  movie: /\b(LED|CLD|COL|VIL|CMD|SUP|CAM|STR|ACT|ACN|CMY|BOX)\b/,
};

for (const [id, mode, want] of [
  ["zombie", "safehouse", { quota: /Fighters/, role: /Fighter|Scout|Medic|Engineer|Drifter/, stat: /Combat/, icon: "🥫", flex: "DRF" }],
  ["movie", "feature", { quota: /Co-lead/, role: /Lead|Co-lead|Villain|Comic Relief|Supporting|Cameo/, stat: /Star Power/, icon: "₹", flex: "CAM" }],
]) {
  test(`${id} at 360px: chips, labelled ring rows, '+N more', docked emote button`, { skip: !fs.existsSync(CHROME), timeout: 120000 }, async () => {
    const puppeteer = require("puppeteer-core");
    const { start } = require("../server/index");
    const ctx = await start(0);
    const origin = `http://127.0.0.1:${ctx.port}`;
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
    const waitFn = (pg, fn) => pg.waitForFunction(fn, { polling: 100, timeout: 20000 });
    const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const emit = (page, event, payload) => page.evaluate((event, payload) => new Promise((resolve) => {
      window.IplApp.socket.emit(event, payload, (res) => resolve(res || { ok: true }));
    }), event, payload);
    try {
      const ctxB = await browser.createBrowserContext();
      const page = await ctxB.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.setViewport({ width: 360, height: 800 });
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".theme-card");
      await page.type("#name", "Ashu");
      await page.evaluate((p) => document.querySelector(`.theme-card[data-pack="${p}"]`).click(), id);
      await page.evaluate((m) => document.querySelector(`[data-mode="${m}"]`).click(), mode);
      await page.evaluate(() => document.querySelector("#create").click());
      await page.waitForSelector("#lobby-theme");
      const code = await page.evaluate(() => window.IplApp.state.code);
      // lobby composition line uses chips with full words
      const lobby = await page.evaluate(() => ({ chips: [...document.querySelectorAll(".lobby-mode .comp-chip")].map((c) => c.textContent.trim()), text: document.querySelector(".lobby-mode").textContent }));
      assert.ok(lobby.chips.length >= 4, "lobby shows a chip per role");
      assert.doesNotMatch(lobby.text, CODES[id]);
      const guest = await ctxB.newPage();
      await guest.setViewport({ width: 360, height: 800 });
      await guest.goto(origin, { waitUntil: "domcontentloaded" });
      await waitFn(guest, () => window.IplApp && IplApp.socket && IplApp.socket.connected);
      assert.equal((await emit(guest, "joinRoom", { name: "Bea", code })).ok, true);
      await waitFn(page, () => window.IplApp.state.franchises.length >= 2);
      assert.equal((await emit(page, "startAuction", {})).ok, true);
      const room = ctx.manager.get(code);
      if (room.playerIntro) room.finishPlayerIntro();
      await waitFn(page, () => window.IplApp.state.phase === "auction" && document.getElementById("auction-hub"));
      await new Promise((r) => setTimeout(r, 600));

      // lot card: quota chips in words, role chip in the ring, no codes anywhere in the auction view
      const lot = await page.evaluate(() => ({
        quota: [...document.querySelectorAll(".lot-quota .comp-chip")].map((c) => c.textContent.trim()),
        tag: (document.querySelector(".hub .hub-meta .tag") || {}).textContent || "",
        main: document.getElementById("main").innerText,
        bubbles: [...document.querySelectorAll(".ring-bubble")].map((b) => ({ pts: b.querySelector(".ring-bubble-pts").textContent, need: (b.querySelector(".ring-bubble-need") || {}).textContent || "" })),
      }));
      assert.ok(lot.quota.length >= 4);
      assert.match(lot.quota.join(" "), want.quota);
      assert.match(lot.tag, want.role);
      assert.doesNotMatch(lot.main, CODES[id], "no short codes on the lot card");
      assert.ok(lot.bubbles.length >= 2);
      for (const b of lot.bubbles) {
        assert.ok(b.pts.startsWith(want.icon), `bubble ${b.pts} starts with ${want.icon}`);
        assert.match(b.need, /^\d+ left$/);
      }

      // emote button is the third button in the bid bar and no longer floats
      const dock = await page.evaluate(() => {
        const d = document.getElementById("emote-dock");
        const bar = document.getElementById("bid-actions");
        return { inBar: Boolean(bar && bar.contains(d)), docked: d.classList.contains("is-docked"), fixed: getComputedStyle(d).position, hidden: d.hidden };
      });
      assert.deepEqual(dock, { inBar: true, docked: true, fixed: "static", hidden: false });
      // it survives a bid-bar rebuild
      await page.evaluate(() => IplApp.patchAuction());
      assert.equal(await page.evaluate(() => document.getElementById("bid-actions").contains(document.getElementById("emote-dock"))), true);

      // ring tap: five labelled rows, the best two in bold, all inside the hub
      await page.evaluate(() => document.getElementById("auction-hub").click());
      await new Promise((r) => setTimeout(r, 300));
      const ring = await page.evaluate(() => {
        const hub = document.getElementById("auction-hub").getBoundingClientRect();
        const rows = [...document.querySelectorAll("#hub-rating .hub-stat")];
        return {
          n: rows.length,
          best: rows.filter((r) => r.classList.contains("is-best")).length,
          labels: rows.map((r) => r.querySelector(".hub-stat-label").textContent.trim()),
          values: rows.map((r) => r.querySelector(".hub-stat-value").textContent.trim()),
          inside: rows.every((r) => { const b = r.getBoundingClientRect(); return b.left >= hub.left && b.right <= hub.right && b.top >= hub.top && b.bottom <= hub.bottom; }),
          clipped: rows.map((r) => { const l = r.querySelector(".hs-word"); return l.scrollWidth - l.clientWidth; }),
        };
      });
      assert.equal(ring.n, 5);
      assert.equal(ring.best, 2);
      assert.ok(ring.labels.every((l) => l.replace(/[^\p{L}\s-]/gu, "").trim().length >= 4), `full names: ${ring.labels}`);
      assert.match(ring.labels.join(" "), want.stat);
      assert.ok(ring.values.every((v) => /^\d+$/.test(v)));
      assert.equal(ring.inside, true, "rows fit inside the ring");
      assert.ok(ring.clipped.every((c) => c <= 0), "no label is cut off");
      await page.evaluate(() => document.getElementById("auction-hub").click());

      // squad / cast rows: role chips, full words
      const squad = await page.evaluate(() => [...document.querySelectorAll("#side-slots .slot .r")].map((r) => ({ chip: Boolean(r.querySelector(".role-chip")), text: r.textContent.trim() })));
      assert.ok(squad.length >= 3);
      assert.ok(squad.every((s) => s.chip && s.text.length > 4), JSON.stringify(squad));

      // leader / headliner picker: best two in words, '+N more' expands without picking
      room.autoFill();
      room.beginCaptainPhase();
      await waitFn(page, () => window.IplApp.state.phase === "captains" && document.querySelector(".pick .stat-line"));
      const before = await page.evaluate(() => {
        const pick = document.querySelector(".pick .stat-line");
        return { shown: [...pick.querySelectorAll(".sl-best .sl-stat")].map((s) => s.textContent.trim()), more: pick.querySelector(".sl-best .stat-more").textContent.trim(), bold: pick.querySelectorAll(".sl-best .is-best").length, role: document.querySelector(".pick .role-chip").textContent.trim(), allVisible: getComputedStyle(pick.querySelector(".sl-all")).display };
      });
      assert.equal(before.shown.length, 2);
      assert.equal(before.bold, 2);
      assert.equal(before.more, "+3 more");
      assert.equal(before.allVisible, "none");
      assert.ok(before.role.length > 4);
      await page.evaluate(() => document.querySelector(".pick .stat-more").click());
      const after = await page.evaluate(() => {
        const pick = document.querySelector(".pick .stat-line");
        return { open: pick.classList.contains("is-open"), all: [...pick.querySelectorAll(".sl-all .sl-stat")].length, allVisible: getComputedStyle(pick.querySelector(".sl-all")).display, bestVisible: getComputedStyle(pick.querySelector(".sl-best")).display, captain: window.IplApp.state.you.captainId };
      });
      assert.equal(after.open, true);
      assert.equal(after.all, 5);
      assert.notEqual(after.allVisible, "none");
      assert.equal(after.bestVisible, "none");
      assert.equal(after.captain, null, "tapping '+N more' does not pick the leader");
      // the open state survives a re-render
      room.bump("captains");
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(await page.evaluate(() => document.querySelector(".pick .stat-line").classList.contains("is-open")), true);
      assert.equal(await overflow(page), 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      await new Promise((resolve) => ctx.server.close(() => resolve()));
    }
  });
}

test("IPL at 360px keeps its short codes, 50p bubbles and floating emote button", { skip: !fs.existsSync(CHROME), timeout: 120000 }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  const emit = (page, event, payload) => page.evaluate((event, payload) => new Promise((resolve) => {
    window.IplApp.socket.emit(event, payload, (res) => resolve(res || { ok: true }));
  }), event, payload);
  try {
    const ctxB = await browser.createBrowserContext();
    const page = await ctxB.newPage();
    await page.setViewport({ width: 360, height: 800 });
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".theme-card");
    await page.type("#name", "Ashu");
    await page.evaluate(() => document.querySelector("#create").click());
    await page.waitForSelector("#lobby-theme");
    const code = await page.evaluate(() => window.IplApp.state.code);
    const guest = await ctxB.newPage();
    await guest.setViewport({ width: 360, height: 800 });
    await guest.goto(origin, { waitUntil: "domcontentloaded" });
    await guest.waitForFunction(() => window.IplApp && IplApp.socket && IplApp.socket.connected);
    await emit(guest, "joinRoom", { name: "Bea", code });
    await page.waitForFunction(() => window.IplApp.state.franchises.length >= 2);
    assert.equal((await emit(page, "startAuction", {})).ok, true);
    const room = ctx.manager.get(code);
    if (room.playerIntro) room.finishPlayerIntro();
    await page.waitForFunction(() => window.IplApp.state.phase === "auction" && document.getElementById("auction-hub"));
    await new Promise((r) => setTimeout(r, 600));
    const ipl = await page.evaluate(() => ({
      pack: document.documentElement.dataset.pack,
      chips: document.querySelectorAll(".role-chip, .comp-chip, .stat-line").length,
      lede: [...document.querySelectorAll("#main .lede")].map((l) => l.textContent).join(" | "),
      slot: [...document.querySelectorAll("#side-slots .slot .r")].map((r) => r.textContent.trim()),
      pts: [...document.querySelectorAll(".ring-bubble-pts")].map((e) => e.textContent.trim()),
      need: [...document.querySelectorAll(".ring-bubble-need")].map((e) => e.textContent.trim()),
      dock: (() => { const d = document.getElementById("emote-dock"); return { docked: d.classList.contains("is-docked"), fixed: d.classList.contains("is-fixed"), parent: d.parentElement.tagName }; })(),
      tag: (document.querySelector(".hub .hub-meta .tag") || {}).textContent || "",
    }));
    assert.equal(ipl.pack, "ipl");
    assert.equal(ipl.chips, 0);
    assert.match(ipl.lede, /\d BAT · \d WK/);
    assert.ok(ipl.slot.every((s) => /^[A-Z]{2,4}$/.test(s)), ipl.slot.join());
    assert.ok(ipl.pts.every((p) => /^\d+p$/.test(p)), ipl.pts.join());
    assert.ok(ipl.need.every((n) => /^\d+$/.test(n)), ipl.need.join());
    assert.deepEqual(ipl.dock, { docked: false, fixed: true, parent: "BODY" });
    assert.match(ipl.tag, /^[A-Z]{2,4}$/);
  } finally {
    await browser.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});
