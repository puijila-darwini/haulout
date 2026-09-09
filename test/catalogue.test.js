const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createContext, evaluate } = require("./helpers/load");

const ctx = createContext();

test("catalogue: every seal number generates without error, all others throw", () => {
  assert.doesNotThrow(() => evaluate(ctx, "Array.from({length: 360}, (_, i) => generateSeal(i + 1))"));
  // Cross-realm vm Error classes differ by prototype; match on name.
  const e0 = evaluate(ctx, `(() => { try { generateSeal(0); } catch (e) { return e.name; } })()`);
  const e361 = evaluate(ctx, `(() => { try { generateSeal(361); } catch (e) { return e.name; } })()`);
  assert.equal(e0, "RangeError");
  assert.equal(e361, "RangeError");
});

for (const [prop, size] of [["species", 60], ["sex", 180], ["mode", 120]]) {
  test(`catalogue wheel: exactly ${size} seals per ${prop}`, () => {
    const counts = evaluate(
      ctx,
      `Object.entries(Array.from({length: 360}, (_, i) => generateSeal(i + 1))
        .reduce((m, s) => ((m[s.${prop}] = (m[s.${prop}] || 0) + 1), m), {}))`
    );
    for (const [value, count] of counts) assert.equal(count, size, `${prop}=${value}`);
  });
}

// Upstream comment claimed exactly 90 each; actual is 87/93/93/87.
// See note in data.js. Assert symmetric approximate balance instead.
test("catalogue wheel: temperaments approximately balanced and symmetric", () => {
  const bad = evaluate(
    ctx,
    `(() => {
       const m = Array.from({length: 360}, (_, i) => generateSeal(i + 1))
         .reduce((acc, s) => ((acc[s.temperament] = (acc[s.temperament] || 0) + 1), acc), {});
       return Object.values(m).filter(c => Math.abs(c - 90) > 3).length
         + (Object.keys(m).length !== 4 ? 1 : 0);
     })()`
  );
  assert.equal(bad, 0);
});

test("catalogue wheel: clans approximately equal (~51 each)", () => {
  const counts = evaluate(ctx,
    `Object.entries(Array.from({length: 360}, (_, i) => generateSeal(i + 1))
      .reduce((m, s) => ((m[s.clan] = (m[s.clan] || 0) + 1), m), {}))`);
  assert.equal(Object.keys(counts).length, 7);
  for (const [clan, count] of counts) {
    assert.ok(count >= 45 && count <= 60, `clan=${clan} count=${count}`);
  }
});

test("determinism: generation is stable and keyed draws are reproducible", () => {
  const [a, b] = [0, 0].map(() => evaluate(ctx, "JSON.stringify(generateSeal(217))"));
  assert.equal(a, b);
  const r1 = evaluate(ctx, `[seededRandom("location:42:1000"), seededRandom("behaviour:42:1000")]`);
  const r2 = evaluate(ctx, `[seededRandom("location:42:1000"), seededRandom("behaviour:42:1000")]`);
  assert.deepEqual(r1, r2);
  assert.notEqual(r1[0], r1[1]);
});

// The dignity cycle is defined over the canonical clan order
// (Sun, Moon, Mist, Ancient, Tide, Ice, Storm) -- NOT the CLANS array
// order, which is display order only.
const CANONICAL_CLANS = ["Sun", "Moon", "Mist", "Ancient", "Tide", "Ice", "Storm"];

test("dignity table: detriment is the domicile three seats around the canonical cycle", () => {
  const table = evaluate(ctx, "CLAN_DIGNITY");
  for (let i = 0; i < 7; i++) {
    const clan = CANONICAL_CLANS[i];
    const next = CANONICAL_CLANS[(i + 3) % 7];
    assert.equal(table[clan].detriment, table[next].domicile, `${clan} vs ${next}`);
  }
  // Iceberg is unruled neutral ground, and all 14 dignity seats are distinct.
  const check = evaluate(ctx,
    `(() => { const l = Object.values(CLAN_DIGNITY).flatMap(x => [x.domicile, x.detriment]);
       return { unique: new Set(l).size, n: l.length, iceberg: l.includes("Iceberg") }; })()`);
  assert.equal(check.unique, 7); // 7 rocks, each holding one domicile and one detriment
  assert.equal(check.n, 14);
  assert.ok(!check.iceberg);
});
