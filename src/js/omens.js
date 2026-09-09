// ============================================================
// omens.js - Omen Voice (Stage 3 selection + Stage 4 voice)
//
// Upstream deliberately stopped at structured facts:
//   Stage 1  facts          listQuerentFacts / composeDelineation
//   Stage 2  cleaning       distinctSealCount
//   Stage 3  SELECTION      <-- this file
//   Stage 4  VOICE          <-- this file
//
// LAW OF GROUNDING: no clause may appear in a reading unless a
// mechanic produced it. Every function here maps input verdicts to
// output phrases one-to-one; nothing is invented, only selected,
// compressed and phrased. Synonym choice is seeded via
// seededRandom(key + salt) so the SAME moment always reads the same,
// while different moments vary. All functions are pure.
// ============================================================

// --- Stage 3: salience scoring -------------------------------
// Higher = more worth saying. Scores hand-tuned to reward EXTREMITY
// and CHANGE, punish middling states -- an omen that says everything
// says nothing. First-pass weights, not derived from anything.

function fortuneSalience(f) {
  if (f.level === "quiet") return 0;
  const levelScore = { bad: 3, good: 2, mixed: 1 }[f.level] || 0;
  return levelScore + ((f.trend === "rising" || f.trend === "falling") ? 1 : 0);
}

function coherenceSalience(c) {
  const gap = { discordant: 2, coherent: 1.5, mixed: 0.5 }[c.gapVerdict] || 0;
  const aspect = { harmonious: 1.5, discordant: 1.5, mixed: 0.5 }[c.aspectVerdict] || 0;
  return gap + aspect;
}

const TURNOVER_VERDICTS = { quiet: 0, steady: 0.5, gathering: 2, scattering: 2 };

function abundanceSalience(a) {
  return { empty: 2.5, overflowing: 2.5, sparse: 1.5, full: 1.5, moderate: 0.5 }[abundanceLevel(a)] || 0;
}

const KINSHIP_VERDICTS = { quiet: 0, neutral: 0.5, kinship: 1.5, strangeness: 1.5 };

function rankDomainConcepts(omens) {
  return [
    { key: "fortune", score: fortuneSalience(omens.fortune) },
    { key: "coherence", score: coherenceSalience(omens.coherence) },
    { key: "turnover", score: TURNOVER_VERDICTS[turnoverVerdict(omens.turnover)] },
    { key: "abundance", score: abundanceSalience(omens.abundance) },
    { key: "kinship", score: KINSHIP_VERDICTS[omens.kinship.verdict] }
  ].sort((a, b) => b.score - a.score);
}

// --- Stage 4: voice ------------------------------------------
// Each concept has 2-3 frames; the seed picks among them so repeat
// sightings don't drone, while re-reading one sighting is stable.
// Frames may be functions taking the concept's data.

const DOMAIN_VOICE = {
  fortune: {
    bad: [
      f => `The tide runs against this domain${f.trend === "falling" ? ", and still falling" : f.trend === "rising" ? ", though turning" : ""}.`,
      f => `Something sits wrong here${f.trend === "falling" ? " and deepening" : ""}.`
    ],
    good: [
      f => `The water favors it${f.trend === "rising" ? ", and rising still" : ""}.`,
      f => `Ease along this shore${f.trend === "rising" ? " -- growing ease" : ""}.`
    ],
    mixed: [() => `Neither favor nor foul weather.`]
  },
  coherence: {
    coherent_harmonious: [() => `Place and company agree; the wider sky nods along.`],
    coherent_mixed: [() => `Inner footing sure, though the sky holds its opinion.`],
    coherent_discordant: [() => `Sure of footing, at odds with the sky.`],
    mixed_harmonious: [() => `Company and place pull apart, but gently, under a kind sky.`],
    mixed_discordant: [() => `Footing unsure, and the sky no kinder.`],
    discordant_harmonious: [() => `Torn between place and company, yet the sky smiles on it.`],
    mixed_mixed: [],
    discordant_discordant: [() => `Nothing agrees with anything. Rough water.`],
    discordant_mixed: [() => `Place against company, the sky undecided.`]
  },
  turnover: {
    gathering: [() => `They are drawing in.`, () => `More arriving than leaving.`],
    scattering: [() => `They are slipping away.`, () => `More leaving than arriving.`],
    steady: [], // below salience threshold unless forced
    quiet: []
  },
  abundance: {
    overflowing: [() => `Every ledge is taken.`],
    full: [() => `The rocks sit crowded but not strained.`],
    moderate: [() => `A fair few about.`],
    sparse: [() => `Only a handful hold the ground.`],
    empty: [() => `The rocks stand empty.`]
  },
  kinship: {
    kinship: [() => `Those present are of a mind.`, () => `Kin recognize kin here.`],
    strangeness: [() => `Strangers share this ground warily.`, () => `Little common ground among them.`],
    neutral: [],
    quiet: []
  }
};

function pickVariant(frames, seedKey, data) {
  if (!frames || frames.length === 0) return null;
  return frames[Math.floor(seededRandom(seedKey) * frames.length)](data);
}

// Domain reading for the front-page card. Selection rule: fortune
// leads when anything stirs; up to two supporting concepts join it,
// ranked by salience, ties broken by fixed concept order. Quiet
// domains keep upstream's exact line.
function composeDomainOmenReading(omens, seedKey) {
  if (omens.fortune.level === "quiet") return "Nothing stirring here right now.";
  const ranked = rankDomainConcepts(omens).filter(r => r.score > 1);
  const chosen = ["fortune"].concat(ranked.map(r => r.key)).filter((k, i, a) =>
    a.indexOf(k) === i && (k === "fortune" ? true : ranked.find(r => r.key === k))
  ).slice(0, 3);

  const sentences = [];
  for (const key of chosen) {
    let frameSet, data;
    if (key === "fortune") {
      frameSet = DOMAIN_VOICE.fortune[omens.fortune.level];
      data = omens.fortune;
    } else if (key === "coherence") {
      frameSet = DOMAIN_VOICE.coherence[`${omens.coherence.gapVerdict}_${omens.coherence.aspectVerdict}`] || [];
      data = omens.coherence;
    } else if (key === "turnover") {
      const v = turnoverVerdict(omens.turnover);
      frameSet = v === "steady" ? [] : DOMAIN_VOICE.turnover[v];
      data = omens.turnover;
    } else if (key === "abundance") {
      frameSet = DOMAIN_VOICE.abundance[abundanceLevel(omens.abundance)];
      data = omens.abundance;
    } else {
      frameSet = DOMAIN_VOICE.kinship[omens.kinship.verdict];
      data = omens.kinship;
    }
    const line = pickVariant(frameSet, `${seedKey}:${key}`, data);
    if (line) sentences.push(line);
  }
  return sentences.join(" ") || "Nothing stirring here right now.";
}

// Querent (horary) reading: the delta between a chart's cast and now,
// spoken. Grounded strictly in diffWorldSnapshots outputs plus the
// two re-derived phase/busyQuiet pairs.
function composeQuerentReading(chartName, delta, seedKey) {
  if (!delta) return "The chart has not yet been cast.";
  const s = [];

  const arrivals = delta.arrived.length, departures = delta.departed.length;
  const newEm = distinctSealCount(delta.newEmergences);
  const resolvedEm = distinctSealCount(delta.resolvedEmergences);

  if (arrivals > departures) s.push(pickVariant([
    () => `Since the ${chartName} chart was cast, the coast has drawn in.`,
    () => `Newcomers outnumber leavers since the ${chartName} chart.`
  ], seedKey + ":arr"));
  else if (departures > arrivals) s.push(pickVariant([
    () => `Since the ${chartName} chart was cast, the coast has thinned.`,
    () => `Leavings outweigh arrivals since the ${chartName} chart.`
  ], seedKey + ":dep"));
  else if (arrivals === 0 && departures === 0) s.push(`The coast holds exactly as when the ${chartName} chart was cast.`);
  else s.push(`Comings and goings balance since the ${chartName} chart.`);

  if (newEm > 0 && resolvedEm > 0) s.push(`${newEm === 1 ? "One new meaning has surfaced" : newEm + " new meanings have surfaced"} even as ${resolvedEm === 1 ? "one fades" : resolvedEm + " fade"}.`);
  else if (newEm > 0) s.push(newEm === 1 ? `One new meaning has surfaced.` : `${newEm} new meanings have surfaced.`);
  else if (resolvedEm > 0) s.push(resolvedEm === 1 ? `One meaning has quietly resolved.` : `${resolvedEm} meanings have quietly resolved.`);

  if (delta.lunarPhaseThen !== delta.lunarPhaseNow) {
    s.push(`The moon has moved from ${delta.lunarPhaseThen.toLowerCase()} to ${delta.lunarPhaseNow.toLowerCase()}.`);
  }
  const bwDelta = delta.busyQuietNow - delta.busyQuietThen;
  if (Math.abs(bwDelta) >= 1) {
    s.push(bwDelta > 0
      ? `The water busies.`
      : `The water settles toward quiet.`);
  }
  if (s.length === 1) s.push(`Nothing else has moved worth naming.`);
  return s.join(" ");
}
