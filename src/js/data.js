    // ============================================================
    // data.js - Immutable Configuration (SPECIFICATION.md Parts I-II)
    // ============================================================
window.__bootLog && window.__bootLog('Main script tag reached and executing.');
const VERSION = "0.5.0";
const DAY = 86400000;
const LUNAR_CYCLE = 29.53059; // synodic month -- phase (New Moon -> New Moon)
const SIDEREAL_MONTH = 27.32166; // sidereal month -- Moon's position against the zodiac
const SOLAR_YEAR = 365.24219;
const SEAL_COUNT = 360;

const CONFIG = {
  autosaveInterval: 30000,
  dayStartHour: 6,
  dayEndHour: 18,
  // Each net happiness point shifts duration by this fraction (see
  // resolveHappiness()). E.g. +2 points -> 1 + 2*0.15 = 1.3x duration.
  happinessDurationWeight: 0.15,
  // How much more likely the lunar-phase-matched behaviour is,
  // relative to each of the other 7 behaviours (a bias, not a rule --
  // e.g. 3 means the matched behaviour is 3x as likely as any other single one).
  behaviourPhaseBiasWeight: 3,
  // Live "Company" points (relational maxims, recomputed every tick)
  // are capped at +/- this, kept separate from the baked-in
  // "Placement" points (dignity + sect) so crowding can't swamp everything.
  relationalPointsCap: 4,
  // "Placement" happiness (see resolveHappiness()): points for
  // landing in a clan's domicile/detriment location, and for
  // arriving during/against the seal's sect (day/night).
  dignityPoints: { domicile: 2, detriment: -2 },
  sectPoints: { ofSect: 1, contrary: -1 },
  // Emergence lifecycle (Active->Peak->Fading->Resolved): fraction of
  // total duration elapsed at each transition. An emergence starts
  // Active immediately (no separate Approaching state) -- Peak and
  // Fading are the only transitions to schedule. Shared by the
  // engine's scheduling (triggerEmergence) and the UI's countdown
  // display (render) -- change here, not in both places.
  lifecycleFractions: { peak: 0.5, fading: 0.8 },
  // Default target clock time for the daily Morning Emergence, used
  // both for a fresh world state and as the Observatory's displayed
  // fallback before state has loaded.
  defaultMorningSealTime: "06:00",
  // Weighted strength roll, used by any trigger whose strength isn't
  // fixed (Stochastic, Morning) -- Major deliberately tiny: given its
  // multi-day duration, even a small fraction compounds (via arrival
  // rate x duration) into "always several around," which kills the
  // rarity. ~1% keeps it a genuine, occasional upgrade.
  strengthWeights: { MINOR: 70, MODERATE: 29, MAJOR: 1 },
  // Base stochastic arrival rate (per day) at NEUTRAL busyness
  // (New/Full Moon multiplier applies on top of this). The
  // Observatory's rate control still works as a personal multiplier
  // on this base -- its default value (2) is "neutral" (1x).
  stochasticBaseRatePerDay: 8,
  stochasticRateNeutralValue: 2,
  // Busy/quiet shaping: raw wave (0 at New Moon, 1 at Full Moon) is
  // raised to this exponent before scaling by the peak multiplier --
  // higher exponent = longer near-empty trough, sharper peak, rather
  // than gently bobbing around a baseline.
  busyQuietPeakMultiplier: 5,
  busyQuietExponent: 2.5,
  // Tides: semidiurnal, two highs per 24h50m (the lunar day, not the
  // solar one -- real tides run on the Moon's transit, not the Sun's).
  // Threshold shapes how wide the "currently high tide" window is
  // around each peak (cosine height, -1..1); 0.85 gives roughly a
  // ~2 hour window either side of peak out of each ~12h25m half-cycle.
  tidePeriodMs: (24 * 60 + 50) * 60 * 1000,
  tideHighThreshold: 0.85
};

// --- Catalogue Generator (SPEC §8) ---
// Species: wheel(x,6,5,1) -> exactly 60 seals each
const SPECIES = ["Grey", "Harbour", "Harp", "Ringed", "Hooded", "Walrus"];

// Species doubles as house signification (SPEC has no equivalent --
// designer's addition): the one seal trait fixed permanently at
// generation and otherwise unused, playing the role real charts give
// houses -- a domain of life a placement is read through, independent
// of and unrelated to the planetary/zodiacal meanings above (Clan
// dignity, Sect, Temperament, Aspect). Loosely based on the 12
// classical houses, not a 1:1 map (6 species) and not paired
// oppositions the way CLAN_DIGNITY's domicile/detriment is -- each
// species gets one primary signification. Secondaries are chosen
// independently of the classical house-pairings (deliberately not
// mirroring them, e.g. HEALTH sits under COVERT rather than beside
// WORK the way 6th-house tradition would put them together). Grey/
// SELF has no secondary on purpose -- rich enough alone, the root
// the others radiate from rather than a peer with its own pairing.
const SPECIES_SIGNIFICATION = {
  Grey: { primary: "SELF", secondary: null },
  Harbour: { primary: "HOME", secondary: "MONEY" },
  Harp: { primary: "LOGISTICS", secondary: "WORK" },
  Ringed: { primary: "COVERT", secondary: "HEALTH" },
  Hooded: { primary: "LOVE", secondary: "GROUPS" },
  Walrus: { primary: "OTHER", secondary: "REGARD" }
};

// What each signification keyword above actually means, spelled
// out -- the keyword alone (e.g. "SELF") reads as a bare label;
// this is what a reading or the Sealdex guide actually says.
const SIGNIFICATION_GLOSS = {
  SELF: "the self, on its own terms",
  OTHER: "another individual, faced directly",
  HOME: "home and belonging",
  MONEY: "what's owned, what's spent",
  LOGISTICS: "the practical journey, getting somewhere",
  WORK: "routine, the daily grind",
  COVERT: "what's hidden, kept out of sight",
  HEALTH: "the body's hidden processes",
  LOVE: "romance and courtship",
  GROUPS: "community, shared ventures",
  REGARD: "reputation, how something is seen"
};

// Full unpacked description for a species' signification, primary
// (and secondary, if any) run together as one phrase -- what
// composeDelineation's domain clause and the Sealdex guide both
// draw from, instead of either one showing bare keywords.
function describeSpeciesSignification(sig) {
  const primaryDesc = SIGNIFICATION_GLOSS[sig.primary];
  return sig.secondary ? `${primaryDesc}, or ${SIGNIFICATION_GLOSS[sig.secondary]}` : primaryDesc;
}

// The three home-screen digest domains -- Haulout's six species
// significations paired down along an outward-material /
// outward-social / inward-personal axis. Used only by the front-page
// digest cards; the Sealdex, Synthesis, and Readings views still show
// all six significations at full native resolution.
const FRONT_PAGE_DOMAINS = [
  { key: "practical", label: "Practical Life", species: ["Harbour", "Harp"] },
  { key: "relationships", label: "Relationships", species: ["Hooded", "Walrus"] },
  { key: "self", label: "Self & Hidden", species: ["Grey", "Ringed"] }
];

// Sex: wheel(x+phase,2,7,phase%2) -> exactly 180 seals each
const SEXES = ["Male", "Female"];
// Mode/Age: wheel(x,3,5,phase) -> exactly 120 seals each
const MODES = ["Juvenile", "Adult", "Elder"];
// Mode as individual signification -- an energy/readiness gloss,
// independent of Temperament, consistent with (not a departure from)
// the existing Company maxims below (Juvenile Alone, Elder Craves
// Solitude already imply this same reading).
const MODE_SIGNIFICATION = {
  Juvenile: "untested, eager, restless without company",
  Adult: "capable, established, comfortable carrying its own weight",
  Elder: "settled, set in its ways, has earned its solitude"
};
// Temperament: wheel(x,4,11,phase+decan). NOTE (ox, 2026-08-25): the
// original comment claimed "exactly 90 seals each"; actual distribution
// over the 360 is Sanguine 87 / Choleric 93 / Melancholic 93 / Phlegmatic
// 87 -- symmetric but not equal, since offset=phase+decan is not constant
// across x. Left as-is: correcting it would re-assign every seal's
// temperament. Test asserts approximate balance only.
const TEMPERAMENTS = ["Sanguine", "Phlegmatic", "Choleric", "Melancholic"];
// Temperament as individual signification -- personality, the level
// people actually read a sign at (nobody says "you're Fire"). The
// classical Hot/Cold/Wet/Dry humor mechanics below are the
// infrastructure this is built on, not the delineation itself --
// kept separate on purpose, not merged into or derived from this.
const TEMPERAMENT_SIGNIFICATION = {
  Sanguine: "sociable, enthusiastic, easily excited, optimistic to a fault",
  Choleric: "driven, decisive, quick to act and quick to anger, impatient with delay",
  Melancholic: "reflective, cautious, detail-minded, prone to worry",
  Phlegmatic: "steady, easygoing, conflict-averse, slow to stir and slow to stop"
};
// Classical hot/cold quality and full oppositions, used by relational maxims.
const TEMPERAMENT_QUALITY = { Sanguine: "Hot", Choleric: "Hot", Melancholic: "Cold", Phlegmatic: "Cold" };
const TEMPERAMENT_OPPOSITE = { Sanguine: "Melancholic", Melancholic: "Sanguine", Choleric: "Phlegmatic", Phlegmatic: "Choleric" };
// Clan: wheel(x,7,11,3) -> approximately equal
const CLANS = ["Storm", "Mist", "Ice", "Ancient", "Tide", "Moon", "Sun"];

// Seed vocabulary for the Sealdex tag editor (long TBD, per the
// label that used to sit there). Four themes, all fixed/always-known
// traits -- no history needed to offer them, unlike dignity or
// chronotype which depend on where a seal happens to be sitting.
// suggestedTagsForSeal surfaces only one seal's own four value-groups
// (~20 words) out of the full ~100-word bank, not the whole thing.
const TAG_VOCAB_TEMPERAMENT = {
  Sanguine: ["warm", "buoyant", "sociable", "impulsive", "easygoing", "quick-to-laugh"],
  Phlegmatic: ["calm", "steady", "unhurried", "reserved", "imperturbable", "mild"],
  Choleric: ["driven", "fierce", "restless", "commanding", "headstrong", "quick-tempered"],
  Melancholic: ["wary", "private", "precise", "brooding", "exacting", "pensive"]
};
const TAG_VOCAB_MODE = {
  Juvenile: ["playful", "green", "eager", "unsettled", "curious", "untested"],
  Adult: ["capable", "grounded", "assured", "dependable", "purposeful", "in-their-prime"],
  Elder: ["weathered", "patient", "storied", "slow", "wise", "set-in-their-ways"]
};
const TAG_VOCAB_CLAN = {
  Sun: ["radiant", "open", "forthright", "generous", "self-assured"],
  Moon: ["changeable", "introspective", "private", "tidal", "receptive"],
  Mist: ["elusive", "ambiguous", "unreadable", "quicksilver", "in-between"],
  Ancient: ["traditional", "storied", "unhurried", "rooted", "dignified"],
  Tide: ["rhythmic", "restless", "cyclical", "insistent", "drawn-elsewhere"],
  Ice: ["cold", "resilient", "unyielding", "isolate", "enduring"],
  Storm: ["volatile", "intense", "sudden", "electric", "unpredictable"]
};
const TAG_VOCAB_SIGNIFICATION = {
  Grey: ["singular", "introspective", "self-contained", "private", "independent"],
  Harbour: ["domestic", "rooted", "careful", "provident", "house-proud"],
  Harp: ["industrious", "orderly", "dutiful", "efficient", "methodical"],
  Ringed: ["secretive", "elusive", "guarded", "watchful", "hidden"],
  Hooded: ["devoted", "tender", "sociable", "communal", "affectionate"],
  Walrus: ["watchful", "image-conscious", "proud", "outward-facing", "reputation-minded"]
};
function suggestedTagsForSeal(seal) {
  return [...new Set([
    ...(TAG_VOCAB_TEMPERAMENT[seal.temperament] || []),
    ...(TAG_VOCAB_MODE[seal.mode] || []),
    ...(TAG_VOCAB_CLAN[seal.clan] || []),
    ...(TAG_VOCAB_SIGNIFICATION[seal.species] || [])
  ])];
}

// --- Geography (SPEC §11-12), doubling as the seven classical
// planets, plus Iceberg -- an eighth place standing in for the
// trans-Saturnian planets (Uranus/Neptune/Pluto), added outside the
// SPEC's original seven. Shores are the luminaries; Mixed is
// Mercury (neutral); Smooth rocks are the benefics, Sharp rocks the
// malefics; Big/Small are the major/minor of each pair. ---
// Small Rock capacity is fixed at 1 (SPEC). Big Rock capacity is a
// "small fixed number", reference implementation: 3 (SPEC verbatim).
// Mixed Rock capacity is explicitly "implementation-defined" (SPEC);
// 2 is this implementation's choice. Shore is unlimited. Iceberg's
// capacity of 2 is likewise this implementation's choice (not SPEC).
// Order here is display order (see coast-viewport render loop) --
// nothing else in the codebase reads LOCATIONS by index, only by
// name. Near Shore's own cluster (itself, Broad Rock, Grim
// Boulder -- Day sect) leads, then the two floaters that belong to
// neither shore, then Hollow Pebble/The Needle (Far Shore's
// Night-sect cluster), with Far Shore itself last.
const LOCATIONS = [
  { name: "Near Shore", category: "Shore", capacity: Infinity, planet: "Sun" },
  { name: "Broad Rock", category: "Big Rock", capacity: 3, planet: "Jupiter" },
  { name: "Rugged Rock", category: "Big Rock", capacity: 3, planet: "Saturn" },
  { name: "Sandy Shoal", category: "Mixed Rock", capacity: 2, planet: "Mercury" },
  { name: "Iceberg", category: "Iceberg", capacity: 2, planet: "Outer Planets" },
  { name: "Hollow Pebble", category: "Small Rock", capacity: 1, planet: "Venus" },
  { name: "The Needle", category: "Small Rock", capacity: 1, planet: "Mars" },
  { name: "Far Shore", category: "Shore", capacity: Infinity, planet: "Moon" }
];

// --- Aspect (stub -- not yet wired into rendering or Company).
// Sect: Near Shore's cluster (itself, Broad Rock, Rugged Rock) is
// Day; Far Shore's cluster (itself, Hollow Pebble, The Needle) is
// Night -- the real classical diurnal/nocturnal sect division (Sun/
// Jupiter/Saturn vs Moon/Venus/Mars). Sandy Shoal and Iceberg
// are deliberately absent: Mercury's sect classically follows context
// rather than being fixed, and the outer planets Iceberg stands
// in for predate the sect system entirely, so neither gets a table
// entry -- both resolve per the individual seal present instead
// (same "Day"/"Night" split used for sect in resolveHappiness),
// including when aspecting each other.
const LOCATION_SECT = {
  "Near Shore": "Day",
  "Broad Rock": "Day",
  "Rugged Rock": "Day",
  "Far Shore": "Night",
  "Hollow Pebble": "Night",
  "The Needle": "Night"
};

// Meeting between two (location, seal) pairs -- what a player sees;
// internally still resolved from location/sect exactly as before.
// Together if the same location; Apart specifically for the two
// Shores (the one fixed relationship between them, settled
// independent of chronotype -- distinct from ordinary tension
// between rocks); otherwise Friendly if same chronotype or Tense if
// opposite -- chronotype resolved per-location where fixed
// (LOCATION_SECT), falling back to the seal's own where not (Restless
// Ledge, Iceberg).
function locationAspect(locA, sealA, locB, sealB) {
  if (locA === locB) return "Together";
  const shores = new Set(["Near Shore", "Far Shore"]);
  if (shores.has(locA) && shores.has(locB)) return "Apart";
  const sectOf = (loc, seal) => LOCATION_SECT[loc] || (seal.sex === "Male" ? "Day" : "Night");
  return sectOf(locA, sealA) === sectOf(locB, sealB) ? "Friendly" : "Tense";
}

// --- Clan dignity (SPEC has no equivalent; these are placeholder
// concepts per the designer, mapped now as essential dignity: each
// clan has a domicile location (rules it, strengthened) and a
// detriment location (weakened) -- mirroring how a planet rules one
// sign and is in detriment in the opposite one. Detriment here is
// the domicile of the clan three seats around this list (a fixed,
// deterministic 7-cycle since 7 has no natural "opposite" pairing
// the way the 12-sign zodiac does). Iceberg is deliberately
// absent from this table -- unruled neutral ground, always
// Peregrine. ---
const CLAN_DIGNITY = {
  Sun: { domicile: "Near Shore", detriment: "Broad Rock" },
  Moon: { domicile: "Far Shore", detriment: "Hollow Pebble" },
  Mist: { domicile: "Sandy Shoal", detriment: "Rugged Rock" },
  Ancient: { domicile: "Broad Rock", detriment: "The Needle" },
  Tide: { domicile: "Hollow Pebble", detriment: "Near Shore" },
  Ice: { domicile: "Rugged Rock", detriment: "Far Shore" },
  Storm: { domicile: "The Needle", detriment: "Sandy Shoal" }
};

// --- Icy cycle: a location "goes icy" periodically, based loosely
// on its planet's real retrograde cadence -- frequency and typical
// span, simplified to a repeating cycle rather than a true
// ephemeris. Shores (Sun, Moon) are exempt: luminaries never
// actually appear retrograde, so they're absent from this table on
// purpose. While icy, emergences there pass 50% more slowly. ---
const ICY_CYCLES = {
  "Sandy Shoal": { cycleDays: 105, icyDays: 21 }, // Mercury: ~3.5x/yr, ~3wk each
  "Hollow Pebble": { cycleDays: 584, icyDays: 42 },  // Venus: ~every 19mo, ~6wk
  "The Needle": { cycleDays: 780, icyDays: 72 },  // Mars: ~every 26mo, ~10wk
  "Broad Rock": { cycleDays: 399, icyDays: 120 },// Jupiter: ~every 13mo, ~4mo
  "Rugged Rock": { cycleDays: 378, icyDays: 140 }   // Saturn: ~every 12.4mo, ~4.5mo
};

// --- Behaviour: a property of a seal's current PRESENCE, not of
// any individual emergence (overriding SPEC §23 here -- a seal can
// only be doing one thing at a time, even with several concurrent
// emergences). Split into SOLO (always available) and SOCIAL (only
// eligible with 2+ seals at the same location -- otherwise simply
// absent from the pool, not just unlikely). "Rest" folded into
// "Haul Out" as a duplicate concept. Social behaviours are
// deliberately NOT biased by Company/Placement -- pure chance among
// the three when eligible, so odd outcomes (a happy seal fighting)
// stay possible rather than quietly ruled out. ---
const SOLO_BEHAVIOURS = ["Surface", "Haul Out", "Bark", "Banana Pose", "Sleep", "Swim"];
const SOCIAL_BEHAVIOURS = ["Play", "Mate", "Fight"];

// --- Lunar phases (8, classical division of the synodic month) --
// biases (not determines) which SOLO behaviour is more likely.
// 8 doesn't divide evenly into 6 solo behaviours, so Haul Out and
// Sleep each cover two phases -- the two "quarter" phases both lean
// Haul Out, and the two "dark" phases (New Moon / Waning Crescent)
// both lean Sleep. ---
const LUNAR_PHASES = ["New Moon", "Waxing Crescent", "First Quarter", "Waxing Gibbous", "Full Moon", "Waning Gibbous", "Last Quarter", "Waning Crescent"];
const BEHAVIOUR_BY_PHASE = {
  "New Moon": "Sleep",
  "Waxing Crescent": "Surface",
  "First Quarter": "Haul Out",
  "Waxing Gibbous": "Bark",
  "Full Moon": "Banana Pose",
  "Waning Gibbous": "Swim",
  "Last Quarter": "Haul Out",
  "Waning Crescent": "Sleep"
};

// --- Astronomical zodiac wheel, used ONLY for solar/lunar POSITION
// display (SPEC §29 Reference Components). Never used for seal
// identity: SPEC §1 explicitly excludes zodiacal signs from the
// seal vocabulary. ---
const ZODIAC = [
  { sign: "Aries", symbol: "♈" }, { sign: "Taurus", symbol: "♉" },
  { sign: "Gemini", symbol: "♊" }, { sign: "Cancer", symbol: "♋" },
  { sign: "Leo", symbol: "♌" }, { sign: "Virgo", symbol: "♍" },
  { sign: "Libra", symbol: "♎" }, { sign: "Scorpio", symbol: "♏" },
  { sign: "Sagittarius", symbol: "♐" }, { sign: "Capricorn", symbol: "♑" },
  { sign: "Aquarius", symbol: "♒" }, { sign: "Pisces", symbol: "♓" }
];

// --- Strength (SPEC §22): discrete, drives Persistence -- variable
// duration between five minutes and one month, like a transit.
// Minor is deliberately tiny -- "sealspotting and you see one head
// peek out", not a lounging presence. ---
const STRENGTHS = {
  MINOR: { label: "Minor", minDurationMs: 5 * 60 * 1000, maxDurationMs: 20 * 60 * 1000 },
  MODERATE: { label: "Moderate", minDurationMs: 20 * 60 * 1000, maxDurationMs: 3 * 24 * 60 * 60 * 1000 },
  MAJOR: { label: "Major", minDurationMs: 3 * 24 * 60 * 60 * 1000, maxDurationMs: 30 * 24 * 60 * 60 * 1000 }
};

    // Emergence types: single source of truth for the type label and
    // its notification category, instead of ~16 raw string literals
    // scattered across createEmergences/triggerEmergence/
    // forceCategorizedEmergence, with category previously re-derived
    // via fragile type.includes("Dawn")-style substring matching.
    const EMERGENCE_TYPES = {
      DAWN: { type: "Dawn Emergence", category: "SOLAR" },
      NOON: { type: "Noon Emergence", category: "SOLAR" },
      DUSK: { type: "Dusk Emergence", category: "SOLAR" },
      MIDNIGHT: { type: "Midnight Emergence", category: "SOLAR" },
      MOONRISE: { type: "Moonrise Emergence", category: "LUNAR" },
      MOONSET: { type: "Moonset Emergence", category: "LUNAR" },
      PHASE: { type: "Phase Emergence", category: "LUNAR" },
      MORNING: { type: "Morning Emergence", category: "MORNING" },
      STOCHASTIC: { type: "Stochastic Emergence", category: "STOCHASTIC" }
    };
    const TYPE_TO_CATEGORY = {};
    Object.values(EMERGENCE_TYPES).forEach(e => { TYPE_TO_CATEGORY[e.type] = e.category; });

    // The six solar/lunar "clock" emergences (SPEC §17) share one
    // shape: fire once when sim-time matches a named point in the
    // environment, using that day's solar or lunar seal. Was six
    // near-identical copy-pasted if-blocks in createEmergences.
    const SOLAR_LUNAR_TRIGGERS = [
      { envKey: "sunrise", typeKey: "DAWN", sealSource: "solar" },
      { envKey: "solarNoon", typeKey: "NOON", sealSource: "solar" },
      { envKey: "sunset", typeKey: "DUSK", sealSource: "solar" },
      { envKey: "solarMidnight", typeKey: "MIDNIGHT", sealSource: "solar" },
      { envKey: "moonrise", typeKey: "MOONRISE", sealSource: "lunar" },
      { envKey: "moonset", typeKey: "MOONSET", sealSource: "lunar" }
    ];

    // ============================================================
    // Sealdex - the one deliberately shared store between the
    // engine and UI layers. Seals have no names and no lore -- only
    // an optional appellation, which modifies how they're referred
    // to wherever mentioned as an individual (coast cards,
    // notifications, journal, Observatory). Keyed by seal number,
    // persisted independently of the sim's world state so it
    // survives a "Wipe Memory".
    // ============================================================
let sealDex = {}; // { [sealNumber]: { appellation: string|null, tags: string[], notes: string } }
let userLocation = null; // { lat, lon } once/if geolocation resolves; null = using placeholder times

function loadSealDex() {
  try {
    const raw = localStorage.getItem("haulout_sealdex");
    return raw ? JSON.parse(raw) : {};
  } catch (e) { return {}; }
}

function saveSealDex() {
  try { localStorage.setItem("haulout_sealdex", JSON.stringify(sealDex)); } catch (e) {}
}

// Auto-tracked encounter history, called once per new Presence (not
// per emergence -- a seal picking up a second concurrent meaning
// isn't a new "sighting"). Purely additive: never touches
// Placement/Company/Strength/Behaviour or any other system, and
// never overwrites a person's manual appellation/tags/notes.
function recordSealEncounter(sealNumber, location, time) {
  const existing = sealDex[sealNumber] || {};
  const locationCounts = { ...(existing.locationCounts || {}) };
  locationCounts[location] = (locationCounts[location] || 0) + 1;

  sealDex[sealNumber] = {
    appellation: existing.appellation || null,
    tags: existing.tags || [],
    notes: existing.notes || "",
    timesSeen: (existing.timesSeen || 0) + 1,
    firstSeen: existing.firstSeen || new Date(time).toISOString(),
    lastSeen: new Date(time).toISOString(),
    locationCounts
  };
  saveSealDex();
}

// Species display label. Override: a walrus isn't a seal, so it's
// referred to as just "Walrus", not "Walrus Seal".
function speciesLabel(species) {
  return species === "Walrus" ? "Walrus" : `${species} Seal`;
}

function formatSealName(seal) {
  const label = speciesLabel(seal.species);
  const entry = sealDex[seal.number];
  if (entry && entry.appellation) {
    return `the ${entry.appellation} ${label}`;
  }
  return label;
}

const SOCIAL_VERBS = { Play: "Playing with", Mate: "Mating with", Fight: "Fighting with" };
const LOOKING_TO = { Play: "Looking to play...", Mate: "Looking to mate...", Fight: "Looking to fight..." };

// Renders a Presence's current behaviour, resolving the partner's
// live name for social behaviours (reciprocal -- partner might have
// since moved on to something else, in which case this reads as
// seeking rather than doing: "Looking to play..." not just "Play").
function formatBehaviourLabel(presence, state) {
  const b = presence.behaviour;
  const verb = SOCIAL_VERBS[b.type];
  if (verb) {
    if (b.partnerNumber != null) {
      const partner = (state.world.presences || []).find(p => p.sealNumber === b.partnerNumber);
      if (partner) return `${verb} ${formatSealName(partner.seal)}`;
    }
    return LOOKING_TO[b.type];
  }
  return b.type;
}

// Angular position along the ecliptic, used only for solar/lunar
// POSITION display and announcement text -- never for seal identity
// (SPEC §1 excludes zodiacal signs from the seal vocabulary itself).
// Ecliptic longitude 0 degrees (start of Aries) is defined at the
// March equinox, not January 1 -- using Jan 1 as the zero-point here
// was a real bug, not a simplification: it shifted every zodiac
// position (solar and lunar both, since they share this function) by
// roughly 2 signs, e.g. reporting the Sun in Libra during real Leo
// season. 2026's March equinox: March 20, 2026, 14:46 UTC (NASA/
// timeanddate.com). Not re-derived per year since this whole system
// already treats the tropical year length as a fixed average
// (SOLAR_YEAR) rather than solving for the true equinox each time --
// a several-hour equinox drift year to year is well within that same
// tolerance.
const ECLIPTIC_EPOCH = new Date(Date.UTC(2026, 2, 20, 14, 46, 0));

function calculateZodiac(date, period) {
  const d = new Date(date);
  const diffDays = (d - ECLIPTIC_EPOCH) / DAY;
  let longitude = ((diffDays / period) * 360) % 360;
  if (longitude < 0) longitude += 360;
  return {
    sign: ZODIAC[Math.floor(longitude / 30)].sign,
    degree: parseFloat((longitude % 30).toFixed(1)),
    longitude: parseFloat(longitude.toFixed(1))
  };
}

// ============================================================
// Real astronomy: sunrise/sunset/solar noon (NOAA/Meeus solar
// position algorithm) and moonrise/moonset (Meeus low-precision
// lunar position + horizon-crossing search). Validated against
// published reference data for London, 2026-03-20: computed
// 06:02/18:12 UTC vs published 06:04/18:13 UTC (within ~1-2 min).
// Lunar side validated by internal consistency (new moon rises
// within minutes of sunrise; full moon rises near sunset), since
// external reference tables proved hard to pin to a specific year.
// ============================================================
function deg2rad(d) { return d * Math.PI / 180; }
function rad2deg(r) { return r * 180 / Math.PI; }
function julianDay(date) { return (date.getTime() / 86400000) + 2440587.5; }

function solarSunriseSunset(date, lat, lon) {
  const JD = julianDay(date);
  const JC = (JD - 2451545) / 36525;
  const geomMeanLongSun = (280.46646 + JC * (36000.76983 + JC * 0.0003032)) % 360;
  const geomMeanAnomSun = 357.52911 + JC * (35999.05029 - 0.0001537 * JC);
  const eccentEarthOrbit = 0.016708634 - JC * (0.000042037 + 0.0000001267 * JC);
  const sunEqCtr = Math.sin(deg2rad(geomMeanAnomSun)) * (1.914602 - JC * (0.004817 + 0.000014 * JC))
    + Math.sin(deg2rad(2 * geomMeanAnomSun)) * (0.019993 - 0.000101 * JC)
    + Math.sin(deg2rad(3 * geomMeanAnomSun)) * 0.000289;
  const sunTrueLong = geomMeanLongSun + sunEqCtr;
  const sunAppLong = sunTrueLong - 0.00569 - 0.00478 * Math.sin(deg2rad(125.04 - 1934.136 * JC));
  const meanObliqEcliptic = 23 + (26 + ((21.448 - JC * (46.815 + JC * (0.00059 - JC * 0.001813)))) / 60) / 60;
  const obliqCorr = meanObliqEcliptic + 0.00256 * Math.cos(deg2rad(125.04 - 1934.136 * JC));
  const sunDeclin = rad2deg(Math.asin(Math.sin(deg2rad(obliqCorr)) * Math.sin(deg2rad(sunAppLong))));
  const varY = Math.tan(deg2rad(obliqCorr / 2)) * Math.tan(deg2rad(obliqCorr / 2));
  const eqOfTime = 4 * rad2deg(
    varY * Math.sin(2 * deg2rad(geomMeanLongSun))
    - 2 * eccentEarthOrbit * Math.sin(deg2rad(geomMeanAnomSun))
    + 4 * eccentEarthOrbit * varY * Math.sin(deg2rad(geomMeanAnomSun)) * Math.cos(2 * deg2rad(geomMeanLongSun))
    - 0.5 * varY * varY * Math.sin(4 * deg2rad(geomMeanLongSun))
    - 1.25 * eccentEarthOrbit * eccentEarthOrbit * Math.sin(2 * deg2rad(geomMeanAnomSun))
  );

  let cosHA = Math.cos(deg2rad(90.833)) / (Math.cos(deg2rad(lat)) * Math.cos(deg2rad(sunDeclin))) - Math.tan(deg2rad(lat)) * Math.tan(deg2rad(sunDeclin));
  const polar = cosHA > 1 ? "never-rises" : cosHA < -1 ? "never-sets" : null;
  cosHA = Math.max(-1, Math.min(1, cosHA));
  const hourAngle = rad2deg(Math.acos(cosHA));

  const solarNoonUTCMinutes = 720 - 4 * lon - eqOfTime;
  const sunriseUTCMinutes = solarNoonUTCMinutes - hourAngle * 4;
  const sunsetUTCMinutes = solarNoonUTCMinutes + hourAngle * 4;

  const minutesToDate = (baseDate, m) => {
    const dayStart = Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate());
    return new Date(dayStart + m * 60000);
  };
  const solarNoon = minutesToDate(date, solarNoonUTCMinutes);
  return {
    sunrise: polar ? null : minutesToDate(date, sunriseUTCMinutes),
    sunset: polar ? null : minutesToDate(date, sunsetUTCMinutes),
    solarNoon,
    solarMidnight: new Date(solarNoon.getTime() + 12 * 60 * 60 * 1000),
    polar
  };
}

// Meeus low-precision lunar position (Astronomical Algorithms ch.
// 47, main periodic terms only -- a few arcminutes accuracy, ample
// for rise/set to within a few minutes).
function moonEclipticPosition(date) {
  const JD = julianDay(date);
  const T = (JD - 2451545.0) / 36525;
  const Lp = 218.3164477 + 481267.88123421 * T;
  const D = 297.8501921 + 445267.1114034 * T;
  const M = 357.5291092 + 35999.0502909 * T;
  const Mp = 134.9633964 + 477198.8675055 * T;
  const F = 93.2720950 + 483202.0175233 * T;
  const sinDeg = (x) => Math.sin(deg2rad(((x % 360) + 360) % 360));

  const lon = Lp + 6.289 * sinDeg(Mp) + 1.274 * sinDeg(2 * D - Mp) + 0.658 * sinDeg(2 * D)
    + 0.214 * sinDeg(2 * Mp) - 0.186 * sinDeg(M) - 0.114 * sinDeg(2 * F);
  const lat = 5.128 * sinDeg(F) + 0.281 * sinDeg(Mp + F) + 0.278 * sinDeg(Mp - F) + 0.173 * sinDeg(2 * D - F);
  return { lon: ((lon % 360) + 360) % 360, lat };
}

function eclipticToEquatorial(lon, lat, date) {
  const JD = julianDay(date);
  const T = (JD - 2451545.0) / 36525;
  const obliquity = 23.439291 - 0.0130042 * T;
  const lonR = deg2rad(lon), latR = deg2rad(lat), oblR = deg2rad(obliquity);
  const ra = rad2deg(Math.atan2(
    Math.sin(lonR) * Math.cos(oblR) - Math.tan(latR) * Math.sin(oblR),
    Math.cos(lonR)
  ));
  const dec = rad2deg(Math.asin(
    Math.sin(latR) * Math.cos(oblR) + Math.cos(latR) * Math.sin(oblR) * Math.sin(lonR)
  ));
  return { ra: (ra + 360) % 360, dec };
}

function greenwichSiderealTime(date) {
  const JD = julianDay(date);
  const T = (JD - 2451545.0) / 36525;
  const GST = 280.46061837 + 360.98564736629 * (JD - 2451545.0) + 0.000387933 * T * T - T * T * T / 38710000;
  return ((GST % 360) + 360) % 360;
}

function moonAltitudeAt(date, lat, lon) {
  const pos = moonEclipticPosition(date);
  const eq = eclipticToEquatorial(pos.lon, pos.lat, date);
  const GST = greenwichSiderealTime(date);
  const LST = (GST + lon + 360) % 360;
  let HA = LST - eq.ra;
  HA = ((HA + 180) % 360 + 360) % 360 - 180;
  const HAr = deg2rad(HA), decR = deg2rad(eq.dec), latR = deg2rad(lat);
  return rad2deg(Math.asin(Math.sin(decR) * Math.sin(latR) + Math.cos(decR) * Math.cos(latR) * Math.cos(HAr)));
}

// Moonrise/set via sampling + linear interpolation across the
// horizon crossing. h0 = 0.125 deg is the standard approximate
// target altitude for the Moon (accounts for parallax outweighing
// refraction + semidiameter, unlike the Sun).
function findMoonRiseSet(date, lat, lon) {
  const h0 = 0.125;
  const dayStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  let prevAlt = moonAltitudeAt(dayStart, lat, lon) - h0;
  let rise = null, set = null;
  for (let m = 10; m <= 1440; m += 10) {
    const t = new Date(dayStart.getTime() + m * 60000);
    const alt = moonAltitudeAt(t, lat, lon) - h0;
    if (prevAlt < 0 && alt >= 0 && !rise) {
      const frac = -prevAlt / (alt - prevAlt);
      rise = new Date(dayStart.getTime() + (m - 10 + 10 * frac) * 60000);
    }
    if (prevAlt >= 0 && alt < 0 && !set) {
      const frac = prevAlt / (prevAlt - alt);
      set = new Date(dayStart.getTime() + (m - 10 + 10 * frac) * 60000);
    }
    prevAlt = alt;
  }
  return { moonrise: rise, moonset: set };
}

// Cached per calendar day + coordinates -- moonrise/moonset needs a
// 144-sample search, too expensive to redo on every tick, especially
// during time-warp catch-up replay.
let astronomicalCache = { dateKey: null, lat: null, lon: null };

function getAstronomicalTimesForDay(date, lat, lon) {
  const dateKey = `${date.getUTCFullYear()}-${date.getUTCMonth()}-${date.getUTCDate()}`;
  if (astronomicalCache.dateKey === dateKey && astronomicalCache.lat === lat && astronomicalCache.lon === lon) {
    return astronomicalCache;
  }
  const solar = solarSunriseSunset(date, lat, lon);
  const { moonrise, moonset } = findMoonRiseSet(date, lat, lon);
  astronomicalCache = {
    dateKey, lat, lon,
    sunrise: solar.sunrise, sunset: solar.sunset,
    solarNoon: solar.solarNoon, solarMidnight: solar.solarMidnight,
    moonrise, moonset
  };
  return astronomicalCache;
}

    // ============================================================
