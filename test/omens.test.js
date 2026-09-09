const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createContext, evaluate } = require("./helpers/load");

const ctx = createContext();

// Fixture lives inside the vm so every reference resolves in-realm.
evaluate(ctx, `
  function makeTestOmens() {
    return {
      fortune: { level: "good", trend: "rising", avg: 2.1 },
      coherence: { avgGap: 0.8, gapVerdict: "coherent", friendlyPairs: 3, tensePairs: 0, aspectVerdict: "harmonious" },
      turnover: { arrived: 4, departed: 1, stayed: 5, lifecycleMix: { Active: 2, Peak: 3, Fading: 0 } },
      abundance: { count: 9, fullness: 0.72, strengthMix: { MINOR: 1, MODERATE: 6, MAJOR: 2 } },
      kinship: { verdict: "kinship", relationalPoints: 2, speciesDiversity: 2, clanDiversity: 3 }
    };
  }
`);

test("voice law: quiet domain keeps upstream's exact quiet line", () => {
  const quiet = evaluate(ctx, `composeDomainOmenReading(
    { fortune: { level: "quiet", trend: "unknown" }, coherence: {}, turnover: {}, abundance: {}, kinship: {} },
    "k")`);
  assert.match(quiet, /^Nothing stirring here right now\.$/);
});

test("determinism: same omens + same key produce identical text", () => {
  const a = evaluate(ctx, `composeDomainOmenReading(makeTestOmens(), "seed-1")`);
  const b = evaluate(ctx, `composeDomainOmenReading(makeTestOmens(), "seed-1")`);
  assert.equal(a, b);
});

test("variation: different keys may phrase differently (over 20 keys)", () => {
  const texts = new Set(evaluate(ctx,
    `Array.from({length: 20}, (_, i) => composeDomainOmenReading(makeTestOmens(), "key-" + i))`));
  assert.ok(texts.size > 1, "expected phrasing variation across seeds");
});

test("selection: high-salience facts surface; low-salience stay silent", () => {
  const text = evaluate(ctx, `composeDomainOmenReading(makeTestOmens(), "sel")`).toLowerCase();
  assert.ok(text.includes("favor") || text.includes("ease"), "fortune leads when present: " + text);
  // steady turnover and neutral kinship are below threshold and absent
  assert.ok(!text.includes("balance"), text);
});

test("querent voice: empty delta reads as held-fast; grounded counts appear", () => {
  const still = evaluate(ctx, `composeQuerentReading("Morning",
    { seal: generateSeal(1), castAt: new Date(0), arrived: [], departed: [], stayed: [{}],
      newEmergences: [], resolvedEmergences: [], lunarPhaseThen: "Full Moon", lunarPhaseNow: "Full Moon",
      busyQuietThen: 2, busyQuietNow: 2.2 }, "q1")`);
  assert.match(still, /holds exactly/);

  const moving = evaluate(ctx, `composeQuerentReading("Solar",
    { seal: generateSeal(2), castAt: new Date(0),
      arrived: [{}, {}], departed: [{}], stayed: [],
      newEmergences: [{ sealNumber: 1 }, { sealNumber: 2 }, { sealNumber: 3 }], resolvedEmergences: [],
      lunarPhaseThen: "New Moon", lunarPhaseNow: "Waxing Crescent",
      busyQuietThen: 1, busyQuietNow: 4 }, "q2")`);
  assert.match(moving, /drawn in|outnumber/);
  assert.match(moving, /3 new meanings/);
  assert.match(moving, /new moon to waxing crescent/);
});
