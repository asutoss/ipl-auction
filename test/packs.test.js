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

test("Zombie is listed as coming soon and cannot be chosen", () => {
  const z = getPack("zombie");
  assert.equal(z.status, "coming-soon");
  assert.equal(isSelectable(z), false);
  const pub = listPublicPacks();
  assert.deepEqual(pub.map((p) => p.id), ["ipl", "zombie"]);
  assert.equal(pub[0].selectable, true);
  assert.equal(pub[1].selectable, false);
  assert.equal(pub[1].modes, undefined);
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

test("host can keep IPL, cannot pick coming-soon packs, guests cannot choose", () => {
  const { GameRoom } = require("../server/game");
  const { players, meta } = loadPlayers();
  const room = new GameRoom({ code: "PACKTF", allPlayers: players, meta, mode: "rapid" });
  room.addPlayer("Ann", "s1");
  room.addPlayer("Bob", "s2");
  assert.equal(room.setPack("Ann", "ipl").ok, true);
  assert.match(room.setPack("Ann", "zombie").error, /coming soon/);
  assert.match(room.setPack("Ann", "nope").error, /Unknown/);
  assert.match(room.setPack("Bob", "ipl").error, /host/);
});

test("sockets: createRoom takes a packId, refuses coming-soon packs, and /api/packs lists both", async () => {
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
    assert.deepEqual(body.packs.map((p) => [p.id, p.selectable]), [["ipl", true], ["zombie", false]]);
    const health = await (await fetch(`${url}/api/health`)).json();
    assert.deepEqual(health.packs.map((p) => p.id), ["ipl", "zombie"]);

    const a = await connect();
    const bad = await ack(a, "createRoom", { name: "Ann", mode: "rapid", packId: "zombie" });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /coming soon/);
    const unknown = await ack(a, "createRoom", { name: "Ann", mode: "rapid", packId: "nope" });
    assert.equal(unknown.ok, false);
    const ok = await ack(a, "createRoom", { name: "Ann", mode: "rapid", packId: "ipl" });
    assert.equal(ok.ok, true);
    assert.equal(ctx.manager.get(ok.code).packId, "ipl");
    assert.equal((await ack(a, "setPack", { packId: "zombie" })).ok, false);
    assert.equal((await ack(a, "setPack", { packId: "ipl" })).ok, true);

    const b = await connect();
    const dflt = await ack(b, "createRoom", { name: "Bob", mode: "bullet" });
    assert.equal(dflt.ok, true);
    assert.equal(ctx.manager.get(dflt.code).packId, "ipl");
  } finally {
    for (const s of sockets) s.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});

const fs = require("fs");
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome-stable";

test("360px theme picker: IPL selected, Zombie coming soon and inert, no overflow, lobby shows the host picker", { skip: !fs.existsSync(CHROME) }, async () => {
  const puppeteer = require("puppeteer-core");
  const { start } = require("../server/index");
  const ctx = await start(0);
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 360, height: 800 });
    await page.goto(`http://127.0.0.1:${ctx.port}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".theme-card");
    const home = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cards: [...document.querySelectorAll(".theme-card")].map((b) => {
        const r = b.getBoundingClientRect();
        return { id: b.dataset.pack, disabled: b.disabled, checked: b.getAttribute("aria-checked"), inView: r.left >= 0 && r.right <= window.innerWidth, h: r.height, badge: Boolean(b.querySelector(".theme-badge")) };
      }),
    }));
    assert.equal(home.overflow, 0);
    assert.deepEqual(home.cards.map((c) => [c.id, c.disabled, c.checked, c.badge]), [["ipl", false, "true", false], ["zombie", true, "false", true]]);
    assert.ok(home.cards.every((c) => c.inView && c.h >= 44));
    await page.type("#name", "Ashu");
    await page.evaluate(() => document.querySelector('.theme-card[data-pack="zombie"]').click());
    assert.equal(await page.evaluate(() => document.querySelector(".theme-card.selected").dataset.pack), "ipl");
    await page.click("#create");
    await page.waitForSelector("#lobby-theme");
    const lobby = await page.evaluate(() => ({
      pack: window.IplApp.state.pack.id,
      html: document.documentElement.dataset.pack,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cards: [...document.querySelectorAll("#lobby-theme .theme-card")].map((b) => [b.dataset.pack, b.disabled]),
    }));
    assert.equal(lobby.pack, "ipl");
    assert.equal(lobby.html, "ipl");
    assert.equal(lobby.overflow, 0);
    assert.deepEqual(lobby.cards, [["ipl", false], ["zombie", true]]);
  } finally {
    await browser.close();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(() => resolve()));
  }
});
