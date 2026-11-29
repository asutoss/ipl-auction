"use strict";
// Movie Cast at 360px: the opening-weekend reveal, then the ranking.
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

const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome-stable";

test("Movie Cast at 360px: picker, genre card, four reveals with crores and ratings, final ranking, no horizontal overflow", { skip: !fs.existsSync(CHROME), timeout: 120000 }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  const waitFn = (pg, fn) => pg.waitForFunction(fn, { polling: 100 });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
    await page.evaluate(() => document.querySelector('.theme-card[data-pack="movie"]').click());
    assert.equal(await page.evaluate(() => document.documentElement.dataset.pack), "movie");
    await page.evaluate(() => document.querySelector('[data-mode="short-film"]').click());
    await page.evaluate(() => document.querySelector("#create").click());
    await page.waitForSelector("#lobby-theme");
    const code = await page.evaluate(() => window.IplApp.state.code);
    const guest = await ctxB.newPage();
    await guest.setViewport({ width: 360, height: 800 });
    await guest.goto(origin, { waitUntil: "domcontentloaded" });
    await waitFn(guest, () => window.IplApp && IplApp.socket && IplApp.socket.connected);
    assert.equal((await emit(guest, "joinRoom", { name: "Bea", code })).ok, true);
    await waitFn(page, () => window.IplApp.state.franchises.length >= 2);
    assert.equal(await overflow(page), 0);
    const lobbyText = await page.evaluate(() => document.body.innerText);
    assert.match(lobbyText, /Short Film/i);
    assert.doesNotMatch(lobbyText, /IPL|wicket|ration/i);

    assert.equal((await emit(page, "startAuction", {})).ok, true);
    const room = ctx.manager.get(code);
    if (room.playerIntro) room.finishPlayerIntro();
    await waitFn(page, () => window.IplApp.state.phase === "auction");
    assert.equal(await overflow(page), 0);
    room.autoFill();
    room.beginCaptainPhase();
    await waitFn(page, () => window.IplApp.state.phase === "captains");
    assert.equal(await overflow(page), 0);
    room.finishCaptains();
    await waitFn(page, () => window.IplApp.state.phase === "results");
    await page.waitForSelector("#nights-next");
    assert.equal(await overflow(page), 0);
    const intro = await page.evaluate(() => ({ title: document.querySelector(".nights-title").textContent, genre: document.querySelector(".sc-genre")?.textContent || "", want: window.IplApp.state.tournament.genre.name }));
    assert.ok(intro.genre.includes(intro.want), "genre card is shown");

    const total = await page.evaluate(() => window.IplApp.state.tournament.beats.length);
    assert.equal(total, 4);
    const titles = [];
    for (let i = 1; i <= total; i++) {
      await page.evaluate(() => document.getElementById("nights-next").click());
      await page.waitForSelector(".nights-teams");
      await sleep(80);
      const view = await page.evaluate(() => ({
        title: document.querySelector(".nights-title").textContent,
        rows: [...document.querySelectorAll(".nights-row")].map((r) => r.querySelector(".nights-hp b").textContent),
        boss: document.querySelector(".nights").classList.contains("is-boss"),
        progress: document.querySelectorAll(".nights-progress i.done").length,
      }));
      assert.equal(view.rows.length, 2);
      assert.ok(view.rows.every((r) => r.trim().length > 0 && !/NaN|undefined/.test(r)), "each studio shows a number");
      assert.equal(view.progress, i);
      assert.equal(view.boss, i === total);
      titles.push(view.title);
      assert.equal(await overflow(page), 0, `reveal ${i} overflows`);
    }
    assert.equal(new Set(titles).size, 4);
    await page.evaluate(() => document.getElementById("nights-next").click());
    await page.waitForSelector(".nights-rank");
    const final = await page.evaluate(() => ({
      ranks: [...document.querySelectorAll(".nights-rank")].map((r) => r.dataset.teamName),
      server: window.IplApp.state.tournament.positions.map((p) => p.name),
      text: document.body.innerText,
    }));
    assert.deepEqual(final.ranks, final.server, "the on-screen ranking is the server ranking");
    assert.match(final.text, /cr/);
    assert.equal(await overflow(page), 0);
    assert.deepEqual(errors, [], "no client errors");
    await page.evaluate(() => document.querySelector(".nights-rank").click());
    await sleep(300);
    assert.equal(await overflow(page), 0);
  } finally {
    await browser.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});
