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
