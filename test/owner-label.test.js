"use strict";
// The word for a co-owner follows the pack: IPL "co-owner", Zombie "camp boss", Movie "producer".
process.env.CREATE_LIMIT = "0";
process.env.ALLOW_TEST_TIMERS = "1";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { getPack, publicPack, ownerWords } = require("../server/packs");
const { GameRoom } = require("../server/game");
const { loadPlayers } = require("../server/players");
const { themeText } = require("../public/vocab");

const WORDS = { ipl: ["co-owner", "co-owners"], zombie: ["camp boss", "camp bosses"], movie: ["producer", "producers"] };

function room(packId) {
  const { meta, players } = loadPlayers(packId);
  const r = new GameRoom({ code: "OWN", packId, mode: undefined, allPlayers: players, meta, seed: 3 });
  r.addPlayer("A", "s1");
  return r;
}

test("each pack names its co-owner: IPL keeps co-owner, Zombie camp boss, Movie producer", () => {
  for (const [id, [one, many]] of Object.entries(WORDS)) {
    assert.deepEqual(ownerWords(getPack(id)), { owner: one, ownerPlural: many }, id);
  }
  assert.deepEqual(ownerWords(null), { owner: "co-owner", ownerPlural: "co-owners" });
  assert.equal(publicPack(getPack("zombie")).vocab.owner, "camp boss");
  assert.equal(publicPack(getPack("movie")).vocab.ownerPlural, "producers");
  assert.equal(publicPack(getPack("ipl")).vocab.owner, undefined, "IPL pack file is untouched; the default lives in code");
});

test("Zombie and Movie pack text never says co-owner (only the swap table mentions it)", () => {
  for (const id of ["zombie", "movie"]) {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "packs", id, "pack.json"), "utf8"));
    const { textSwaps, ...rest } = raw;
    assert.doesNotMatch(JSON.stringify(rest), /co-?owner/i, `${id} pack.json`);
    assert.ok(textSwaps.some(([from]) => from === "co-owner") && textSwaps.some(([from]) => from === "co-owners"), `${id} swaps`);
  }
  assert.match(getPack("zombie").ui.rules[0], /camp name and a camp boss\./);
  assert.match(getPack("movie").ui.rules[0], /studio name and a producer\./);
});

test("the swap table catches stray co-owner wording, in any case, and leaves protected names alone", () => {
  const z = getPack("zombie");
  assert.equal(themeText("Pick a co-owner. Co-owners are shown.", z), "Pick a camp boss. Camp bosses are shown.");
  assert.equal(themeText("CO-OWNER", getPack("movie")), "PRODUCER");
  assert.equal(themeText("Co-owner Rahul", z, ["Co-owner Rahul"]), "Co-owner Rahul");
  assert.equal(themeText("Pick a co-owner.", getPack("ipl")), "Pick a co-owner.");
});

test("character-pick errors from the server use the pack's word; IPL wording is unchanged", () => {
  for (const [id, [one]] of Object.entries(WORDS)) {
    const r = room(id);
    assert.equal(r.selectCharacter("A", "nobody-here").error, `Unknown ${one}.`, id);
    const taken = r.findByName("A").franchise && r.findByName("A").franchise.id;
    assert.ok(taken, "A holds a character");
    r.addPlayer("B", "s2");
    assert.equal(r.selectCharacter("B", taken).error, `That ${one} is already taken.`, id);
  }
  assert.equal(room("ipl").selectCharacter("A", "nobody-here").error, "Unknown co-owner.");
});

const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome-stable";
test("lobby picker at 360px: heading and hint use the pack word and still fit", { skip: !fs.existsSync(CHROME), timeout: 90000 }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const origin = `http://127.0.0.1:${ctx.port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  try {
    for (const [id, [one, many]] of Object.entries(WORDS)) {
      const bctx = await browser.createBrowserContext();
      const page = await bctx.newPage();
      await page.setViewport({ width: 360, height: 800 });
      await page.goto(`${origin}/`, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForSelector(".theme-card");
      await page.type("#name", "Ashutosh");
      await page.evaluate((id) => document.querySelector(`.theme-card[data-pack="${id}"]`).click(), id);
      await page.evaluate(() => document.querySelector("#create").click());
      await page.waitForSelector("#choose-character h3", { timeout: 20000 });
      await new Promise((r) => setTimeout(r, 400));
      const got = await page.evaluate(() => {
        const h = document.querySelector("#choose-character h3");
        const hint = document.querySelector("#choose-character .hint");
        return { h: h.textContent, hint: hint.textContent, hFits: h.scrollWidth <= h.clientWidth + 1, hintFits: hint.scrollWidth <= hint.clientWidth + 1, overflow: document.documentElement.scrollWidth - window.innerWidth };
      });
      assert.equal(got.h.toLowerCase(), `choose your ${one}`, id);
      assert.match(got.hint.toLowerCase(), new RegExp(`^greyed-out ${many} are taken`), id);
      assert.ok(got.hFits && got.hintFits, `${id} heading/hint fit`);
      assert.equal(got.overflow, 0, `${id} no horizontal overflow`);
      await bctx.close();
    }
  } finally {
    await browser.close();
    ctx.server.close();
  }
});
