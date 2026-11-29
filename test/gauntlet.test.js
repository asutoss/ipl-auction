const test = require("node:test");
const assert = require("node:assert/strict");
const { resolve, validateConfig, profile, script, drawDeck } = require("../server/finale/gauntlet");
const { getResolver } = require("../server/finale");
const { config, team, member } = require("./fixtures/gauntlet-placeholder");

const clone = (x) => JSON.parse(JSON.stringify(x));

test("config validation accepts the fixture and names each fault", () => {
  assert.deepEqual(validateConfig(config), []);
  const bad = clone(config);
  bad.scenarios[0].weights = { luck: 1 };
  bad.scenarios[1].difficulty = 0;
  bad.scenarios[2].id = "s1";
  bad.scenarios[3].lethality = 2;
  bad.deckSize = 99;
  const msg = validateConfig(bad).join(" | ");
  assert.match(msg, /unknown stat luck/);
  assert.match(msg, /difficulty must be positive/);
  assert.match(msg, /duplicate id s1/);
  assert.match(msg, /lethality must be 0 to 1/);
  assert.match(msg, /deckSize/);
  assert.match(validateConfig(null).join(), /config is required/);
  assert.match(validateConfig(config, { items: [{ id: "x", stats: { combat: 1 } }] }).join(), /missing stats \(first: x\)/);
  assert.throws(() => resolve([team("A", 50)], 1, { config: bad }), /Invalid gauntlet config/);
});

test("same seed gives the same result, and team order does not matter", () => {
  const teams = [team("Alpha", 55), team("Bravo", 60), team("Cobra", 50)];
  const a = resolve(teams, 77, { config });
  const b = resolve(clone(teams).reverse(), 77, { config });
  assert.deepEqual(a, b);
  const c = resolve(teams, 78, { config });
  assert.notDeepEqual(a.beats, c.beats);
});

test("every team faces the same deck, easiest first, boss last", () => {
  const teams = [team("Alpha", 90), team("Bravo", 90)];
  const r = resolve(teams, 5, { config });
  assert.equal(r.deck.length, config.deckSize + 1);
  assert.equal(r.deck[r.deck.length - 1].id, "boss");
  const diffs = r.beats.filter((b) => b.type === "scenario").map((b) => b.scenario.difficulty);
  assert.deepEqual(diffs, [...diffs].sort((x, y) => x - y));
  assert.deepEqual(drawDeck(config, 5).map((s) => s.id), r.deck.map((s) => s.id));
  assert.notDeepEqual(drawDeck(config, 5).map((s) => s.id), drawDeck(config, 6).map((s) => s.id));
  for (const beat of r.beats) {
    for (const row of beat.results) assert.ok(r.positions.some((p) => p.name === row.team));
  }
});

test("positions are complete, survivors first, fallen teams ranked by how far they got", () => {
  const teams = [team("Strong", 95), team("Mid", 62), team("Weak", 25), team("Fragile", 10)];
  for (let seed = 1; seed <= 60; seed++) {
    const r = resolve(teams, seed, { config });
    assert.deepEqual(r.positions.map((p) => p.position), [1, 2, 3, 4]);
    assert.equal(new Set(r.positions.map((p) => p.name)).size, 4);
    let seenFallen = false;
    let prevCleared = Infinity;
    for (const p of r.positions) {
      if (!p.survived) {
        seenFallen = true;
        assert.ok(p.fellAt >= 0 && p.title.startsWith("Fell at"));
      } else {
        assert.equal(seenFallen, false, "a survivor ranked below a fallen team");
        assert.ok(p.hp > 0 && p.alive > 0);
      }
      if (!p.survived) {
        assert.ok(p.cleared <= prevCleared || prevCleared === Infinity);
        prevCleared = p.cleared;
      }
    }
    assert.equal(r.champion, r.positions[0].name);
    assert.deepEqual(r.survivors, r.positions.filter((p) => p.survived).map((p) => p.name));
  }
});

test("stronger squads win far more often than weak ones", () => {
  const teams = [team("Strong", 90), team("Weak", 40)];
  let strongWins = 0;
  for (let seed = 1; seed <= 200; seed++) if (resolve(teams, seed, { config }).champion === "Strong") strongWins++;
  assert.ok(strongWins >= 170, `strong won ${strongWins}/200`);
});

test("hp never goes up, eliminated teams stop being tested, and lost members shrink the squad", () => {
  const teams = [team("Weak", 30), team("Mid", 55)];
  let sawLoss = false;
  for (let seed = 1; seed <= 40; seed++) {
    const r = resolve(teams, seed, { config });
    for (const name of ["Weak", "Mid"]) {
      const rows = r.beats.flatMap((b) => b.results).filter((x) => x.team === name);
      let hp = Infinity;
      let alive = Infinity;
      let out = false;
      for (const row of rows) {
        assert.equal(out, false, "tested after elimination");
        assert.ok(row.hp <= hp && row.alive <= alive);
        hp = row.hp;
        alive = row.alive;
        if (row.lost) sawLoss = true;
        if (row.out) out = true;
      }
      const pos = r.positions.find((p) => p.name === name);
      assert.equal(pos.alive, 5 - pos.lost.length);
    }
  }
  assert.ok(sawLoss);
});

test("the leader boost lifts a team's profile and results", () => {
  const withLead = team("Lead", 50);
  const noLead = team("Nolead", 50, { captain: false });
  assert.ok(profile(withLead, config).combat > profile(noLead, config).combat);
  assert.equal(profile(noLead, config).combat, 250);
  assert.equal(profile(withLead, config).combat, 250 + 50 * 0.2);
  let leadWins = 0;
  for (let seed = 1; seed <= 300; seed++) if (resolve([withLead, noLead], seed, { config }).champion === "Lead") leadWins++;
  assert.ok(leadWins > 160, `lead won ${leadWins}/300`);
});

test("one-person teams and missing stats do not crash", () => {
  const solo = { name: "Solo", franchise: { color: "#fff" }, squad: [member("x", 70)], captainId: null };
  const blank = { name: "Blank", franchise: { color: "#fff" }, squad: [{ player: { id: "y", name: "y" } }], captainId: null };
  const r = resolve([solo, blank], 3, { config });
  assert.equal(r.positions.length, 2);
  assert.deepEqual(r.positions.map((p) => p.position), [1, 2]);
  assert.ok(r.positions.every((p) => Number.isFinite(p.hp) && p.hp >= 0));
});

test("script ends with standings, and the registry exposes the gauntlet resolver", () => {
  const r = resolve([team("A", 60), team("B", 50)], 9, { config });
  const beats = script(r);
  assert.equal(beats[beats.length - 1].type, "standings");
  assert.equal(beats.length, r.beats.length + 1);
  const viaRegistry = getResolver("gauntlet").resolve([team("A", 60), team("B", 50)], 9, { config });
  assert.deepEqual(viaRegistry, r);
});
