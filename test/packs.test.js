process.env.CREATE_LIMIT = "0";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getPack, listPackIds, listPublicPacks, publicPack, isSelectable, validateManifest, DEFAULT_PACK_ID } = require("../server/packs");
const { MODES, DEFAULT_MODE, ROLES, listModes } = require("../server/rules");
const { loadPlayers } = require("../server/players");

test("IPL is the default pack and feeds rules and the item pool", () => {
  const ipl = getPack();
  assert.equal(DEFAULT_PACK_ID, "ipl");
  assert.equal(ipl.id, "ipl");
  assert.equal(ipl.status, "ready");
  assert.equal(MODES, ipl.modes);
  assert.equal(DEFAULT_MODE, "classical");
  assert.deepEqual(ROLES, ["BAT", "WK", "AR", "BOWL"]);
  assert.deepEqual(listModes().map((m) => m.id), ["classical", "rapid", "bullet"]);
  assert.equal(loadPlayers().players.length, 337);
  assert.equal(loadPlayers("ipl").players.length, 337);
});

test("every pack on disk has a valid manifest", () => {
  const ids = listPackIds();
  assert.ok(ids.includes("ipl"));
  assert.equal(ids[0], "ipl");
  for (const id of ids) {
    const pack = getPack(id);
    assert.deepEqual(validateManifest(pack), [], id);
  }
});

test("Zombie is a ready, selectable gauntlet pack with five stats and three modes", () => {
  const z = getPack("zombie");
  assert.equal(z.status, "ready");
  assert.equal(isSelectable(z), true);
  assert.equal(z.family, "gauntlet");
  assert.deepEqual(z.stats.map((s) => s.id), ["combat", "stealth", "medic", "tech", "grit"]);
  assert.deepEqual(Object.keys(z.modes), ["last-stand", "safehouse", "convoy"]);
  assert.equal(z.defaultMode, "safehouse");
  const pub = listPublicPacks();
  assert.deepEqual(pub.map((p) => p.id), ["ipl", "movie", "zombie"]);
  assert.equal(pub[0].selectable, true);
  assert.equal(pub[2].selectable, true);
  assert.deepEqual(pub[2].modes.map((m) => m.id), ["last-stand", "safehouse", "convoy"]);
  assert.equal(pub[2].finale.renderer, "seven-nights");
  assert.equal(pub[2].features.boosters, false);
});

test("public pack data hides server paths and unknown packs do not load", () => {
  const pub = publicPack(getPack("ipl"));
  assert.equal(pub.dir, undefined);
  assert.equal(pub.itemsPath, undefined);
  assert.deepEqual(pub.modes.map((m) => m.id), ["classical", "rapid", "bullet"]);
  assert.equal(getPack("nope"), null);
  assert.equal(getPack("../etc"), null);
});

test("manifest validation catches broken packs", () => {
  const base = JSON.parse(JSON.stringify(getPack("ipl")));
  assert.deepEqual(validateManifest(base), []);
  const badQuota = JSON.parse(JSON.stringify(base));
  badQuota.modes.rapid.squadSize = 6;
  assert.match(validateManifest(badQuota).join(), /quota sums to 5/);
  const badRole = JSON.parse(JSON.stringify(base));
  badRole.modes.rapid.quota.GHOST = 0;
  assert.match(validateManifest(badRole).join(), /unknown role GHOST/);
  const badDefault = { ...base, defaultMode: "zzz" };
  assert.match(validateManifest(badDefault).join(), /defaultMode/);
  assert.match(validateManifest({ id: "x", name: "X", status: "weird" }).join(), /status/);
});

test("a room carries its pack, and the finale resolver comes from the manifest", () => {
  const { GameRoom } = require("../server/game");
  const { getResolver } = require("../server/finale");
  const { players, meta } = loadPlayers();
  const room = new GameRoom({ code: "PACKTE", allPlayers: players, meta, mode: "rapid" });
  assert.equal(room.packId, "ipl");
  assert.equal(room.pack.finale.resolver, "ipl-tournament");
  assert.equal(typeof getResolver(room.pack.finale.resolver).resolve, "function");
  assert.throws(() => getResolver("nope"), /Unknown finale resolver/);
  room.addPlayer("Ann", "s1");
  const st = room.getState("Ann");
  assert.equal(st.pack.id, "ipl");
  assert.equal(st.pack.selectable, true);
  assert.equal(st.pack.dir, undefined);
});

test("host can switch theme in the lobby (mode and purse reset), guests cannot, unknown packs are refused", () => {
  const { GameRoom } = require("../server/game");
  const { players, meta } = loadPlayers();
  const room = new GameRoom({ code: "PACKTF", allPlayers: players, meta, mode: "rapid" });
  room.addPlayer("Ann", "s1");
  room.addPlayer("Bob", "s2");
  assert.equal(room.setPack("Ann", "ipl").ok, true);
  assert.match(room.setPack("Ann", "nope").error, /Unknown/);
  assert.match(room.setPack("Bob", "ipl").error, /host/);
  assert.match(room.setPack("Ann", "zombie").error, /not available in this room/);
  room.loadPackPool = (id) => loadPlayers(id);
  assert.match(room.setPack("Bob", "zombie").error, /host/);
  assert.equal(room.setPack("Ann", "zombie").ok, true);
  assert.equal(room.packId, "zombie");
  assert.equal(room.mode.id, "safehouse");
  assert.equal(room.purseLakhs, 50);
  assert.equal(room.allPlayers.length, 117);
  assert.equal(room.getState("Ann").pack.id, "zombie");
  assert.equal(room.setMode("Ann", "convoy").ok, true);
  assert.equal(room.purseLakhs, 100);
  assert.equal(room.franchises[0].purseLakhs, 100);
  assert.match(room.setMode("Ann", "classical").error, /Unknown/);
  assert.equal(room.setPack("Ann", "ipl").ok, true);
  assert.equal(room.mode.id, "classical");
  assert.equal(room.allPlayers.length, 337);
});

test("sockets: createRoom and setPack take a packId, unknown packs fail, and /api/packs lists both", async () => {
  const { io: ioc } = require("socket.io-client");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const url = `http://127.0.0.1:${ctx.port}`;
  const sockets = [];
  const connect = () => new Promise((resolve, reject) => {
    const s = ioc(url, { transports: ["websocket"], forceNew: true, reconnection: false });
    sockets.push(s);
    s.once("connect", () => resolve(s));
    s.once("connect_error", reject);
  });
  const ack = (s, ev, payload) => new Promise((resolve) => s.emit(ev, payload, resolve));
  try {
    const res = await fetch(`${url}/api/packs`);
    const body = await res.json();
    assert.equal(body.defaultPack, "ipl");
    assert.deepEqual(body.packs.map((p) => [p.id, p.selectable]), [["ipl", true], ["movie", true], ["zombie", true]]);
    const health = await (await fetch(`${url}/api/health`)).json();
    assert.deepEqual(health.packs.map((p) => p.id), ["ipl", "movie", "zombie"]);

    const a = await connect();
    const badMode = await ack(a, "createRoom", { name: "Ann", mode: "rapid", packId: "zombie" });
    assert.equal(badMode.ok, false);
    assert.match(badMode.error, /Unknown game type for Zombie/);
    const unknown = await ack(a, "createRoom", { name: "Ann", mode: "rapid", packId: "nope" });
    assert.equal(unknown.ok, false);
    const ok = await ack(a, "createRoom", { name: "Ann", mode: "rapid", packId: "ipl" });
    assert.equal(ok.ok, true);
    assert.equal(ctx.manager.get(ok.code).packId, "ipl");
    assert.equal((await ack(a, "setPack", { packId: "nope" })).ok, false);
    assert.equal((await ack(a, "setPack", { packId: "zombie" })).ok, true);
    assert.equal(ctx.manager.get(ok.code).packId, "zombie");
    assert.equal((await ack(a, "setMode", { mode: "last-stand" })).ok, true);
    assert.equal(ctx.manager.get(ok.code).mode.squadSize, 3);
    assert.equal((await ack(a, "setPack", { packId: "ipl" })).ok, true);

    const b = await connect();
    const dflt = await ack(b, "createRoom", { name: "Bob", mode: "bullet" });
    assert.equal(dflt.ok, true);
    assert.equal(ctx.manager.get(dflt.code).packId, "ipl");

    const c = await connect();
    const zr = await ack(c, "createRoom", { name: "Cy", mode: "convoy", packId: "zombie" });
    assert.equal(zr.ok, true);
    const zroom = ctx.manager.get(zr.code);
    assert.equal(zroom.packId, "zombie");
    assert.equal(zroom.mode.id, "convoy");
    assert.equal(zroom.purseLakhs, 100);
    assert.equal(zroom.allPlayers.length, 117);
    const zdef = await ack(await connect(), "createRoom", { name: "Di", packId: "zombie" });
    assert.equal(ctx.manager.get(zdef.code).mode.id, "safehouse");
  } finally {
    for (const s of sockets) s.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});

const fs = require("fs");
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome-stable";

test("360px theme picker: all three themes selectable, picking Zombie re-themes and swaps the game types, switching back restores IPL, no overflow", { skip: !fs.existsSync(CHROME) }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  const snap = (page) => page.evaluate(() => ({
    html: document.documentElement.dataset.pack,
    title: document.title,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    selected: (document.querySelector(".theme-card.selected") || {}).dataset && document.querySelector(".theme-card.selected").dataset.pack,
    modes: [...document.querySelectorAll("[data-mode]")].map((b) => b.dataset.mode),
    cards: [...document.querySelectorAll(".theme-card")].map((b) => {
      const r = b.getBoundingClientRect();
      return { id: b.dataset.pack, disabled: b.disabled, inView: r.left >= 0 && r.right <= window.innerWidth, h: r.height };
    }),
  }));
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 360, height: 800 });
    await page.goto(`http://127.0.0.1:${ctx.port}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".theme-card");
    const home = await snap(page);
    assert.equal(home.overflow, 0);
    assert.equal(home.selected, "ipl");
    assert.deepEqual(home.cards.map((c) => [c.id, c.disabled]), [["ipl", false], ["movie", false], ["zombie", false]]);
    assert.ok(home.cards.every((c) => c.inView && c.h >= 44));
    const iplModes = home.modes;
    assert.ok(iplModes.length >= 3 && !iplModes.includes("safehouse"));
    await page.type("#name", "Ashu");
    await page.evaluate(() => document.querySelector('.theme-card[data-pack="zombie"]').click());
    const z = await snap(page);
    assert.equal(z.selected, "zombie");
    assert.equal(z.html, "zombie");
    assert.equal(z.overflow, 0);
    assert.deepEqual(z.modes, ["last-stand", "safehouse", "convoy"]);
    assert.match(z.title, /Last Light|Zombie/i);
    // Movie Cast is selectable too, with its own game types.
    await page.evaluate(() => document.querySelector('.theme-card[data-pack="movie"]').click());
    const mv = await snap(page);
    assert.equal(mv.selected, "movie");
    assert.equal(mv.html, "movie");
    assert.equal(mv.overflow, 0);
    assert.deepEqual(mv.modes, ["short-film", "feature", "ensemble"]);
    assert.match(mv.title, /Marquee|Movie/i);
    // Switching back restores the IPL game types and chrome.
    await page.evaluate(() => document.querySelector('.theme-card[data-pack="ipl"]').click());
    const back = await snap(page);
    assert.equal(back.html, "ipl");
    assert.equal(back.title, home.title);
    assert.deepEqual(back.modes, iplModes);
    // Create a Zombie room: the lobby carries the pack and the host picker.
    await page.evaluate(() => document.querySelector('.theme-card[data-pack="zombie"]').click());
    await page.evaluate(() => document.querySelector("#create").click());
    await page.waitForSelector("#lobby-theme");
    const lobby = await page.evaluate(() => ({
      pack: window.IplApp.state.pack.id,
      html: document.documentElement.dataset.pack,
      mode: window.IplApp.state.mode && window.IplApp.state.mode.id,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cards: [...document.querySelectorAll("#lobby-theme .theme-card")].map((b) => [b.dataset.pack, b.disabled]),
    }));
    assert.equal(lobby.pack, "zombie");
    assert.equal(lobby.html, "zombie");
    assert.equal(lobby.overflow, 0);
    assert.deepEqual(lobby.cards, [["ipl", false], ["movie", false], ["zombie", false]]);
  } finally {
    await browser.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});
