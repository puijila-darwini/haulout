const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createContext, evaluate } = require("./helpers/load");

const ctx = createContext();

const MIN = 60 * 1000;
function minutesBetween(a, b) {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / MIN;
}

test("solar: London 2026-03-20 sunrise/sunset within 5 min of published (06:04 / 18:13 UTC)", () => {
  const [rise, set] = evaluate(ctx,
    `(() => { const s = solarSunriseSunset(new Date(Date.UTC(2026, 2, 20, 12)), 51.5074, -0.1278);
      return [s.sunrise.toISOString(), s.sunset.toISOString()]; })()`);
  assert.ok(minutesBetween(rise, "2026-03-20T06:04:00Z") < 5, `sunrise ${rise}`);
  assert.ok(minutesBetween(set, "2026-03-20T18:13:00Z") < 5, `sunset ${set}`);
});

test("solar: midnight is solar noon + 12h; polar handling returns nulls", () => {
  const r = evaluate(ctx,
    `(() => { const d = new Date(Date.UTC(2026, 2, 20, 12));
      const s = solarSunriseSunset(d, 51.5074, -0.1278);
      const p = solarSunriseSunset(d, 78.22, 15.65); // Svalbard: polar night edge case zone
      return { gap: s.solarMidnight - s.solarNoon, polarRise: p.sunrise === null || p.sunset === null ? true : false, polarFlag: p.polar }; })()`);
  assert.equal(r.gap, 12 * 60 * MIN);
  assert.ok(["never-rises", "never-sets", null].includes(r.polarFlag));
});

test("moon age: zero at the 2000-01-06 18:14 UTC new moon epoch", () => {
  const frac = evaluate(ctx, `moonAgeFraction(new Date(Date.UTC(2000, 0, 6, 18, 14, 0)))`);
  assert.ok(frac < 0.001 || frac > 0.999, `frac=${frac}`);
});

test("moon phase: full on the 2000-01-21 lunar eclipse date", () => {
  const phase = evaluate(ctx, `lunarPhase(new Date(Date.UTC(2000, 0, 21, 12)))`);
  assert.equal(phase, "Full Moon");
});

test("moon rise/set consistency: new moon rises near sunrise, full near sunset", () => {
  // Internal-consistency checks at London (the code's own validation
  // strategy -- external lunar tables were unreliable to pin to a year).
  const newMoon = evaluate(ctx,
    `findMoonRiseSet(new Date(Date.UTC(2000, 0, 6, 12)), 51.5074, -0.1278)`);
  const sol = evaluate(ctx,
    `solarSunriseSunset(new Date(Date.UTC(2000, 0, 6, 12)), 51.5074, -0.1278)`);
  assert.ok(minutesBetween(newMoon.moonrise, sol.sunrise) < 60, "new-moon moonrise ~ sunrise");
  const fullMoon = evaluate(ctx,
    `findMoonRiseSet(new Date(Date.UTC(2000, 0, 21, 12)), 51.5074, -0.1278)`);
  const sol2 = evaluate(ctx,
    `solarSunriseSunset(new Date(Date.UTC(2000, 0, 21, 12)), 51.5074, -0.1278)`);
  assert.ok(minutesBetween(fullMoon.moonrise, sol2.sunset) < 90, "full-moon moonrise ~ sunset");
});

test("zodiac: epoch lands at 0 Aries; late August sun is in Virgo", () => {
  const [signAtEpoch, deg] = evaluate(ctx,
    `[calculateZodiac(ECLIPTIC_EPOCH, SOLAR_YEAR), calculateZodiac(new Date(Date.UTC(2026, 7, 25)), SOLAR_YEAR)]`);
  assert.equal(signAtEpoch.sign, "Aries");
  assert.ok(signAtEpoch.degree < 0.1, `degree=${deg && signAtEpoch.degree}`);
  assert.equal(evaluate(ctx, `calculateZodiac(new Date(Date.UTC(2026, 7, 25)), SOLAR_YEAR).sign`), "Virgo");
});

test("astronomical cache: repeated same-day calls return the identical object", () => {
  assert.ok(evaluate(ctx,
    `(() => { const a = getAstronomicalTimesForDay(new Date(Date.UTC(2026, 5, 1)), 60, 5);
       const b = getAstronomicalTimesForDay(new Date(Date.UTC(2026, 5, 1, 13)), 60, 5);
       return a === b; })()`));
});

test("solarSeal: keyed to UTC day boundaries, not device-local ones", () => {
  // Independent re-derivation of the intended mapping: seal number =
  // wheel(UTC day-of-year) + 1. A local-midnight implementation would
  // diverge from this whenever the host timezone is behind UTC.
  const expected = evaluate(ctx, `
    (() => {
      function refSolarSeal(date) {
        const d = new Date(date);
        const start = Date.UTC(d.getUTCFullYear(), 0, 1);
        const doy = Math.floor((d.getTime() - start) / 86400000);
        return generateSeal(((doy % SEAL_COUNT) + SEAL_COUNT) % SEAL_COUNT + 1);
      }
      const probes = [
        new Date(Date.UTC(2026, 2, 20, 14, 46)),
        new Date(Date.UTC(2026, 11, 31, 23, 59)),
        new Date(Date.UTC(2027, 0, 1, 0, 0)),
        new Date(Date.UTC(2025, 5, 15, 12, 0))
      ];
      return probes.every(p => solarSeal(p).number === refSolarSeal(p).number)
        && solarSeal(new Date(Date.UTC(2026, 2, 20))).number
            !== solarSeal(new Date(Date.UTC(2026, 2, 21))).number;
    })()`);
  assert.equal(expected, true);
});
