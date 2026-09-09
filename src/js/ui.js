    // ui.js - Presentation Logic & Time Warp Controller
    // ============================================================

console.log("[HauloutUI] Script evaluation started.");

let state = null;
let simTimeMs = Date.now();
let lastRealTime = Date.now();
let lastSaveTime = Date.now();
let timeMultiplier = 1;
let observatoryInitialized = false;
let isRunning = false;

// Asks the browser (not this chat session) for the actual device's
// location, so sunrise/sunset/moonrise/moonset reflect wherever the
// person actually is. Fire-and-forget: doesn't block startup, and
// the placeholder scheme keeps working in the meantime. Once
// resolved, clears the astronomical cache and re-polls so the
// display picks up real times immediately rather than waiting for
// the calendar day to change.
function requestUserLocation() {
  if (!navigator.geolocation) {
    window.__bootLog && window.__bootLog('Geolocation not available in this browser -- using placeholder sun/moon times.');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (position) => {
      userLocation = { lat: position.coords.latitude, lon: position.coords.longitude };
      astronomicalCache = { dateKey: null, lat: null, lon: null };
      window.__bootLog && window.__bootLog(`Location acquired (${userLocation.lat.toFixed(2)}, ${userLocation.lon.toFixed(2)}) -- switching to real sun/moon times.`);
      if (isRunning) poll();
    },
    (err) => {
      window.__bootLog && window.__bootLog(`Geolocation unavailable (${err.message}) -- using placeholder sun/moon times.`);
    },
    { timeout: 10000, maximumAge: 3600000 }
  );
}

function start() {
  if (isRunning) {
    console.log("[HauloutUI] start() was called, but application loop is already active. Bailing.");
    return;
  }

  window.__bootLog && window.__bootLog('start() called.');
  console.log("[HauloutUI] Initializing loop sequence.");
  isRunning = true;
  requestUserLocation();

  try {
    window.__bootLog && window.__bootLog('Loading state...');
    const loadedState = loadState();
    setEngineState(loadedState);
    window.__bootLog && window.__bootLog('State loaded OK.');

    sealDex = loadSealDex();
    window.__bootLog && window.__bootLog('Sealdex loaded OK.');

    if (loadedState && loadedState.meta && loadedState.meta.currentTime) {
      simTimeMs = new Date(loadedState.meta.currentTime).getTime();
    } else {
      simTimeMs = Date.now();
    }

    lastRealTime = Date.now();
    lastSaveTime = Date.now();

    window.__bootLog && window.__bootLog('Calling first poll()...');
    poll();
    window.__bootLog && window.__bootLog('First poll() completed OK.');

    setInterval(poll, 1000);
    setupUIEventListeners();
    window.__bootLog && window.__bootLog('Event listeners bound. Startup complete.');
    console.log("[HauloutUI] Initialization loop bound successfully.");
  } catch (err) {
    window.__bootLog && window.__bootLog('FATAL in start(): ' + err.name + ': ' + err.message + '\n' + (err.stack || ''));
    console.error("[HauloutUI] Critical failure during startup sequence:", err);
  }
}

// ARCHITECTURE §7-8: Environment. When the browser has granted
// geolocation (see requestUserLocation() in start()), sunrise,
// sunset, solar noon/midnight, and moonrise/moonset are all real,
// computed for that location -- not developer placeholders. Falls
// back to the old fixed-hour placeholder scheme if location is
// unavailable or hasn't resolved yet.
function readEnvironment(specificTime) {
  const simTime = specificTime || new Date(simTimeMs);

  if (userLocation) {
    const astro = getAstronomicalTimesForDay(simTime, userLocation.lat, userLocation.lon);
    return {
      time: simTime,
      sunrise: astro.sunrise,
      sunset: astro.sunset,
      solarNoon: astro.solarNoon,
      solarMidnight: astro.solarMidnight,
      moonrise: astro.moonrise,
      moonset: astro.moonset,
      solarPosition: calculateZodiac(simTime, SOLAR_YEAR),
      lunarPosition: calculateZodiac(simTime, SIDEREAL_MONTH)
    };
  }

  const y = simTime.getFullYear(), m = simTime.getMonth(), d = simTime.getDate();
  const sunrise = new Date(y, m, d, CONFIG.dayStartHour, 0, 0);
  const sunset = new Date(y, m, d, CONFIG.dayEndHour, 0, 0);
  const nextSunrise = new Date(sunrise.getTime() + DAY);
  return {
    time: simTime,
    sunrise,
    sunset,
    solarNoon: new Date((sunrise.getTime() + sunset.getTime()) / 2),
    solarMidnight: new Date((sunset.getTime() + nextSunrise.getTime()) / 2),
    moonrise: new Date(y, m, d, 22, 0, 0),
    moonset: new Date(y, m, d, 10, 0, 0),
    solarPosition: calculateZodiac(simTime, SOLAR_YEAR),
    lunarPosition: calculateZodiac(simTime, SIDEREAL_MONTH)
  };
}

function poll() {
  const nowReal = Date.now();
  const deltaReal = nowReal - lastRealTime;
  lastRealTime = nowReal;

  const previousSimTime = new Date(simTimeMs);
  simTimeMs += deltaReal * timeMultiplier;
  const currentSimTime = new Date(simTimeMs);

  if (timeMultiplier > 1) {
    let runner = new Date(previousSimTime.getTime());
    let safety = 0;
    while (runner < currentSimTime && safety < 1440) {
      runner.setMinutes(runner.getMinutes() + 1);
      if (runner > currentSimTime) break;
      tick(readEnvironment(runner));
      safety++;
    }
  }

  const env = readEnvironment(currentSimTime);
  state = tick(env);

  if (nowReal - lastSaveTime >= CONFIG.autosaveInterval) {
    saveState(state);
    lastSaveTime = nowReal;
  }

  render(state, env);
}

function formatCountdown(ms) {
  if (ms <= 0) return "Reached";
  const totalSecs = Math.floor(ms / 1000);
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = totalSecs % 60;
  return `${h > 0 ? h + "h " : ""}${m}m ${s}s`;
}

function formatTimestamp(ts) {
  const d = new Date(ts);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

// Renders every notification the engine has produced -- exact
// message (title + body), timestamp, and category -- with no
// summarization or filtering.
function renderNotifications(currentState) {
  const el = document.getElementById("notifications-viewport");
  if (!el) return;

  if (currentState.log.notifications.length === 0) {
    el.innerHTML = `<p style="font-size:13px; color:var(--text-muted); font-style:italic; margin:4px 0;">No notifications yet.</p>`;
    return;
  }

  el.innerHTML = currentState.log.notifications.map(n => `
    <div style="border-bottom:1px solid var(--border-color); padding:6px 2px; font-size:14px;">
      <div style="display:flex; justify-content:space-between; align-items:baseline; gap:6px;">
        <span class="badge" style="background:var(--accent-muted); color:#fff; font-size:11px; padding:1px 4px; border-radius:2px;">${n.type}</span>
        <span style="color:var(--text-muted); font-size:12px; font-family:monospace; white-space:nowrap;">${formatTimestamp(n.timestamp)}</span>
      </div>
      <div style="margin-top:2px; color:var(--text-main);"><strong>${n.title}</strong></div>
      <div style="color:var(--text-muted); font-size:13px;">${n.body}</div>
    </div>
  `).join("");
}

// Long-run figures over the full recorded journal history -- however
// much of it actually exists yet, described honestly by its real
// span rather than assumed to be a year. Category/strength counts
// are scoped to "Seal Surface" entries specifically (the only ones
// that carry a real emergence category and a strength in their
// text); Tide/Resolved are counted separately since they're a
// different kind of entry.
function journalStats(journal) {
  if (journal.length === 0) return null;
  const timestamps = journal.map(j => new Date(j.timestamp).getTime());
  const earliest = Math.min(...timestamps), latest = Math.max(...timestamps);
  const spanDays = Math.max(1, Math.round((latest - earliest) / DAY));

  const surfaceEntries = journal.filter(j => j.title === "Seal Surface");
  const categoryCounts = { SOLAR: 0, LUNAR: 0, MORNING: 0, STOCHASTIC: 0 };
  const strengthCounts = { Minor: 0, Moderate: 0, Major: 0 };
  surfaceEntries.forEach(j => {
    if (categoryCounts[j.category] !== undefined) categoryCounts[j.category]++;
    const afterDash = j.text.split("-- ")[1];
    const strengthWord = afterDash ? afterDash.split(" ")[0] : null;
    if (strengthWord && strengthCounts[strengthWord] !== undefined) strengthCounts[strengthWord]++;
  });

  const dayCounts = {};
  surfaceEntries.forEach(j => {
    const day = new Date(j.timestamp).toISOString().slice(0, 10);
    dayCounts[day] = (dayCounts[day] || 0) + 1;
  });
  let busiestDay = null, busiestCount = 0;
  Object.entries(dayCounts).forEach(([day, count]) => { if (count > busiestCount) { busiestDay = day; busiestCount = count; } });

  return {
    total: journal.length,
    earliest: new Date(earliest), latest: new Date(latest), spanDays,
    surfaceCount: surfaceEntries.length,
    categoryCounts, strengthCounts,
    tideCount: journal.filter(j => j.title === "Tide").length,
    resolvedCount: journal.filter(j => j.title === "Emergence Resolved").length,
    synthesisCount: journal.filter(j => j.category === "SYNTHESIS").length,
    busiestDay, busiestCount
  };
}

const JOURNAL_RESULT_CAP = 100;
let journalCategoryFilter = "";

function renderJournalPanel(currentState) {
  const el = document.getElementById("journal-panel");
  if (!el) return;

  const journal = currentState.log.journal || [];
  const stats = journalStats(journal);

  const statsHtml = stats ? `
    <div style="border:1px solid var(--border-color); border-radius:4px; padding:8px; margin-bottom:10px; background:rgba(0,0,0,0.15); font-size:13px; line-height:1.6;">
      <h4 style="margin:0 0 4px 0; font-size:14px; color:var(--accent);">Long-Run Figures</h4>
      <p style="margin:0; color:var(--text-muted); font-size:12px;">Covering ${stats.spanDays} day${stats.spanDays === 1 ? "" : "s"}, since ${stats.earliest.toLocaleDateString()}.</p>
      <p style="margin:4px 0 0 0;">${stats.surfaceCount} seals surfaced: Solar ${stats.categoryCounts.SOLAR}, Lunar ${stats.categoryCounts.LUNAR}, Morning ${stats.categoryCounts.MORNING}, Stochastic ${stats.categoryCounts.STOCHASTIC}.</p>
      <p style="margin:2px 0 0 0;">By strength: Minor ${stats.strengthCounts.Minor}, Moderate ${stats.strengthCounts.Moderate}, Major ${stats.strengthCounts.Major}.</p>
      <p style="margin:2px 0 0 0;">${stats.resolvedCount} resolved, ${stats.tideCount} tide displacement${stats.tideCount === 1 ? "" : "s"}, ${stats.synthesisCount} notable Synthesis moment${stats.synthesisCount === 1 ? "" : "s"}.</p>
      ${stats.busiestDay ? `<p style="margin:2px 0 0 0;">Busiest day: ${new Date(stats.busiestDay).toLocaleDateString()} (${stats.busiestCount} seals).</p>` : ""}
    </div>
  ` : `<p style="color:var(--text-muted); font-style:italic;">No history recorded yet.</p>`;

  const filtered = journalCategoryFilter ? journal.filter(j => j.category === journalCategoryFilter) : journal;
  const shown = filtered.slice(0, JOURNAL_RESULT_CAP);
  const listHtml = shown.length ? shown.map(j => `
    <div style="border-bottom:1px solid var(--border-color); padding:6px 2px; font-size:13px;">
      <div style="display:flex; justify-content:space-between; align-items:baseline; gap:6px;">
        <strong style="color:var(--text-main);">${j.title}</strong>
        <span style="color:var(--text-muted); font-size:11px; font-family:monospace; white-space:nowrap;">${formatTimestamp(j.timestamp)}</span>
      </div>
      <div style="color:var(--text-muted);">${j.text}</div>
    </div>
  `).join("") + (filtered.length > JOURNAL_RESULT_CAP ? `<p style="color:var(--text-muted); font-style:italic; margin:4px 0 0 0;">+${filtered.length - JOURNAL_RESULT_CAP} more -- narrow your filter to see them.</p>` : "")
    : `<p style="color:var(--text-muted); font-style:italic;">No entries match.</p>`;

  el.innerHTML = `
    <div style="padding:10px;">
      <h3 style="margin:0 0 8px 0; font-size:16px; color:var(--accent);">Journal</h3>
      <p style="margin:0 0 10px 0; font-size:13px; color:var(--text-muted);">Every surfacing, resolution, and tide displacement, in order.</p>
      ${statsHtml}
      <select id="journal-filter" style="background:var(--bg-primary); color:var(--text-main); border:1px solid var(--border-color); padding:4px; border-radius:4px; margin-bottom:8px;">
        <option value="">All categories</option>
        <option value="SOLAR" ${journalCategoryFilter === "SOLAR" ? "selected" : ""}>Solar</option>
        <option value="LUNAR" ${journalCategoryFilter === "LUNAR" ? "selected" : ""}>Lunar</option>
        <option value="MORNING" ${journalCategoryFilter === "MORNING" ? "selected" : ""}>Morning</option>
        <option value="STOCHASTIC" ${journalCategoryFilter === "STOCHASTIC" ? "selected" : ""}>Stochastic</option>
        <option value="SYSTEM" ${journalCategoryFilter === "SYSTEM" ? "selected" : ""}>System (tide/resolved)</option>
        <option value="SYNTHESIS" ${journalCategoryFilter === "SYNTHESIS" ? "selected" : ""}>Synthesis (notable moments)</option>
      </select>
      <div id="journal-list">${listHtml}</div>
    </div>
  `;
}

// null (polar day/night at extreme latitudes -- see isLocationIcy's
// neighbor isMatchingTime, which tolerates the same nulls).
function isDaytime(currentEnv) {
  if (currentEnv.sunrise && currentEnv.sunset) {
    const t = currentEnv.time.getTime();
    return t >= currentEnv.sunrise.getTime() && t < currentEnv.sunset.getTime();
  }
  const hour = currentEnv.time.getHours();
  return hour >= CONFIG.dayStartHour && hour < CONFIG.dayEndHour;
}

// Background state: tide, moon, sun, iciness -- the frame every
// placement below is read inside of. Global (not per-seal), shown
// once at the top of the Readings panel. Tide/moon/sun are each a
// single global fact; iciness is per-location, so it's a list.
function composeBackgroundState(currentEnv) {
  const tide = `${isHighTide(currentEnv.time) ? "High" : "Low"} ${isSpringTide(currentEnv.time) ? "Spring" : "Neap"} Tide`;
  const moon = `${lunarPhase(currentEnv.time)}, in ${currentEnv.lunarPosition.sign} ${currentEnv.lunarPosition.degree}\u00b0`;
  const sun = `${isDaytime(currentEnv) ? "Day" : "Night"}, Sun in ${currentEnv.solarPosition.sign} ${currentEnv.solarPosition.degree}\u00b0`;
  const icyLocations = LOCATIONS.filter(loc => isLocationIcy(loc.name, currentEnv.time)).map(loc => loc.name);
  const icy = icyLocations.length ? `Icy: ${icyLocations.join(", ")}` : "No locations icy";
  return { tide, moon, sun, icy };
}

// Mechanical delineation for one presence -- the literal,
// un-compressed technical read. Tier 1 (Identity: Species/House,
// Temperament, Mode/Age -- fixed, no context needed) and tier 2
// (Standing: Clan dignity/"Placement", Chronotype -- solo, from
// resolveHappiness). "Meeting" (tier 3, internally still named
// Aspect) is deliberately NOT here -- it's pairwise, not a
// property of one seal, and reads far more clearly as its own table
// (see composeAspectTable) than folded into a run-on sentence per
// seal. Company (the relational maxims themselves) is likewise kept
// separate (see composeCompanyClauses) for the same reason -- each
// factor is really about a specific other seal, not a solo fact
// about this one. Background state is separate too
// (composeBackgroundState), since it's global, not per-seal. Reuses
// presence.happiness rather than recomputing it, since it's already
// resolved once at trigger time.
function composeDelineation(presence) {
  const seal = presence.seal;
  const sig = SPECIES_SIGNIFICATION[seal.species];

  const dignityFactor = presence.happiness.factors.find(f => f.label === "Home Ground" || f.label === "Hostile Ground" || f.label === "Neutral Ground");
  const sectFactor = presence.happiness.factors.find(f => f.label === "In Rhythm" || f.label === "Out of Rhythm");

  return {
    domain: `About ${describeSpeciesSignification(sig)}.`,
    temperament: `${TEMPERAMENT_SIGNIFICATION[seal.temperament]}.`,
    mode: `${MODE_SIGNIFICATION[seal.mode]}.`,
    dignity: dignityFactor ? `${dignityFactor.label} at ${presence.location}.` : null,
    sect: sectFactor ? `${sectFactor.label}.` : null
  };
}

// Company: the relational maxims themselves (Rival Clan, Courtship,
// Overcrowded, etc.) -- distinct from Aspect, which is the geometric
// angle between two placements; Company is *why* a meeting has the
// character it does. One clause per factor, attributed to whichever
// other seal it came from where the rule is pairwise; solo factors
// (Juvenile Alone, Overcrowded) have no "against" and stand alone.
function composeCompanyClauses(presence) {
  const factors = (presence.company && presence.company.factors) || [];
  if (factors.length === 0) return ["Alone -- no other seal present to keep company with."];
  return factors.map(f => f.against ? `${f.label} with ${formatSealName(f.against)} (#${f.against.number}).` : `${f.label}.`);
}

// Color for a Meeting type -- shared by the wheel chart and the
// Meetings table, one source instead of two copies.
function meetingColor(aspect) {
  return aspect === "Tense" ? "#a8695c" : aspect === "Apart" ? "#8b7a95" : aspect === "Friendly" ? "#4d7d68" : "var(--text-muted)";
}

// Every unique pair of currently-present seals and the aspect
// between them -- one row per pair, not per seal (so a 4-seal scene
// is 6 rows, not 4 sentences each repeating the same 3 facts back
// from a different angle).
function composeAspectTable(presences) {
  const rows = [];
  for (let i = 0; i < presences.length; i++) {
    for (let j = i + 1; j < presences.length; j++) {
      const a = presences[i], b = presences[j];
      rows.push({
        sealA: a.seal, locA: a.location,
        sealB: b.seal, locB: b.location,
        aspect: locationAspect(a.location, a.seal, b.location, b.seal)
      });
    }
  }
  return rows;
}

// Synthesis checklist -- a literal translation of Tracy Marks' chart-
// reading algorithm, as far as this system has a real equivalent for
// each item (several classical items -- angles, nodes, retrograde-
// count-as-planets -- don't have one and are left out rather than
// faked). Every row is computed live from data that already exists
// elsewhere; nothing new is tracked. "Notable" (the source material's
// "circle it") thresholds are adapted from the source's fixed ~14
// points to this system's variable, usually much smaller, count of
// currently-present seals.
// Occupancy Pattern -- the real "planetary pattern" concept
// (Bundle/Bowl/Splash/etc.), adapted to this system's 8 fixed
// points and given names that fit a coastline instead of a chart.
// Classified from the largest empty gap between occupied wheel
// positions, same underlying method real chart software uses
// (sort positions, find gaps, read the shape from them).
function classifyOccupancyPattern(presences) {
  const occupiedLocations = [...new Set(presences.map(p => p.location))];
  if (occupiedLocations.length < 2) {
    return { pattern: "N/A", detail: occupiedLocations.length === 0 ? "No seals present." : "Only one location occupied." };
  }
  const angles = occupiedLocations.map(loc => WHEEL_ANGLES[loc]).sort((a, b) => a - b);
  const gaps = angles.map((a, i) => {
    const next = angles[(i + 1) % angles.length];
    return ((next - a + 360) % 360) || 360;
  });
  const sortedGaps = [...gaps].sort((a, b) => b - a);
  const maxGap = sortedGaps[0], secondGap = sortedGaps[1] || 0;
  const occupiedSpan = 360 - maxGap;

  if (occupiedSpan <= 135) return { pattern: "Huddle", detail: `All occupied locations within a ${occupiedSpan}\u00b0 span.` };
  if (maxGap < 60) return { pattern: "Scatter", detail: `Spread widely -- largest empty stretch only ${maxGap}\u00b0.` };
  if (secondGap >= 60 && Math.abs(maxGap - secondGap) < 45) return { pattern: "Split", detail: `Two comparable empty stretches (${maxGap}\u00b0 and ${secondGap}\u00b0) divide the occupied locations into two clusters.` };
  if (occupiedSpan <= 202) return { pattern: "Bay", detail: `All occupied locations within a ${occupiedSpan}\u00b0 span.` };
  return { pattern: "Procession", detail: `Occupies about ${occupiedSpan}\u00b0, one clear empty stretch of ${maxGap}\u00b0.` };
}

// Configurations -- Grand Trine and T-Square equivalents, translated
// by relationship-type pattern among 3 seals rather than by degree.
// Raft: three seals all mutually Friendly -- real pinniped
// terminology for a group resting together, which is exactly what a
// Grand Trine's all-harmonious triangle represents.
// Crosscurrent: two seals Apart, a third Tense to both -- caught
// between the two shores, the real shape a T-Square has. Note: under
// the current strictly-binary chronotype rule this can't actually
// occur (Tense is the exact complement of a two-value split, so
// nothing can be Tense to two things already Tense to each other) --
// left in as-is rather than removed, since that's a property of the
// current mechanics, not a fixed limit.
function detectConfigurations(presences) {
  const configs = [];
  const aspectBetween = {};
  composeAspectTable(presences).forEach(r => {
    aspectBetween[[r.sealA.number, r.sealB.number].sort((a, b) => a - b).join("-")] = r.aspect;
  });
  const between = (a, b) => aspectBetween[[a, b].sort((x, y) => x - y).join("-")];
  const nums = presences.map(p => p.seal.number);

  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      for (let k = j + 1; k < nums.length; k++) {
        if (between(nums[i], nums[j]) === "Friendly" && between(nums[i], nums[k]) === "Friendly" && between(nums[j], nums[k]) === "Friendly") {
          configs.push({ type: "Raft", seals: [nums[i], nums[j], nums[k]] });
        }
      }
    }
  }
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      if (between(nums[i], nums[j]) !== "Apart") continue;
      for (let k = 0; k < nums.length; k++) {
        if (k === i || k === j) continue;
        if (between(nums[i], nums[k]) === "Tense" && between(nums[j], nums[k]) === "Tense") {
          configs.push({ type: "Crosscurrent", seals: [nums[i], nums[j], nums[k]] });
        }
      }
    }
  }
  return configs;
}

// Stationary equivalent -- locations whose icy state will flip
// within the next real day. Shores and Iceberg never change, so
// they're excluded rather than always reporting "no."
function stationaryLocations(time) {
  return LOCATIONS.filter(loc => loc.category !== "Shore" && loc.name !== "Iceberg").map(loc => {
    const now = isLocationIcy(loc.name, time);
    const soon = isLocationIcy(loc.name, new Date(time.getTime() + DAY));
    return now !== soon ? { name: loc.name, turning: now ? "about to thaw" : "about to ice over" } : null;
  }).filter(Boolean);
}

// Meeting/Company Divergence -- Haulout-native, not an astrology
// translation. Company factors only ever exist between co-located
// seals (recomputeCompany groups presences by location), so this
// asks: among seals that are Together, does the relational read
// (Company) actually agree with simple proximity, or is a pair
// sharing a spot while their Company factors are net negative
// (Rival Clan grating on Courtship, etc.)?
function detectDivergence(presences) {
  const results = [];
  const byLocation = {};
  presences.forEach(p => { (byLocation[p.location] = byLocation[p.location] || []).push(p); });
  Object.values(byLocation).forEach(group => {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i], b = group[j];
        const factorsAB = (a.company?.factors || []).filter(f => f.against && f.against.number === b.seal.number);
        const sign = factorsAB.reduce((sum, f) => sum + f.points, 0);
        if (sign < 0) results.push({ sealA: a.seal, sealB: b.seal, labels: factorsAB.map(f => f.label) });
      }
    }
  });
  return results;
}

// Emergence Category Balance -- Solar/Lunar/Morning/Stochastic split
// among what's currently active, same tally shape as Element but
// answering why each seal showed up rather than what it is.
function categoryBalance(activeEmergences) {
  const counts = { SOLAR: 0, LUNAR: 0, MORNING: 0, STOCHASTIC: 0 };
  activeEmergences.forEach(e => { counts[TYPE_TO_CATEGORY[e.type] || "STOCHASTIC"]++; });
  return counts;
}

// Behavioural Harmony -- how many present seals are doing the lunar-
// phase-favored behaviour (BEHAVIOUR_BY_PHASE already computes this
// internally for the bias weighting; never surfaced anywhere until now).
function behaviouralHarmony(presences, time) {
  const matched = BEHAVIOUR_BY_PHASE[lunarPhase(time)];
  const harmonious = presences.filter(p => p.behaviour && p.behaviour.type === matched);
  return { matched, harmonious };
}

// Dynamism -- the spread between the longest-running and most-
// recently-arrived active emergence. A wide spread means a mixed
// scene of old-timers and brand-new arrivals; a narrow one means
// everything currently present started around the same moment.
function measureDynamism(activeEmergences, time) {
  if (activeEmergences.length === 0) return null;
  const sorted = [...activeEmergences].sort((a, b) => new Date(a.created) - new Date(b.created));
  const oldest = sorted[0], newest = sorted[sorted.length - 1];
  const spread = new Date(newest.created).getTime() - new Date(oldest.created).getTime();
  return { oldest, newest, spread, oldestAge: time.getTime() - new Date(oldest.created).getTime(), newestAge: time.getTime() - new Date(newest.created).getTime() };
}

// Mutual reception -- every pair of present seals of different clans
// where each is sitting at the other's Home Ground.
function detectMutualReception(presences) {
  const results = [];
  for (let i = 0; i < presences.length; i++) {
    for (let j = i + 1; j < presences.length; j++) {
      const pi = presences[i], pj = presences[j];
      const diA = CLAN_DIGNITY[pi.seal.clan], diB = CLAN_DIGNITY[pj.seal.clan];
      if (pi.seal.clan !== pj.seal.clan && diA && diB && pi.location === diB.domicile && pj.location === diA.domicile) {
        results.push({ sealA: pi.seal, sealB: pj.seal });
      }
    }
  }
  return results;
}

// Session-only tracking (not persisted with state) of which
// Synthesis-notable facts are currently logged, so the journal
// records the ONSET of a notable condition once, not every poll
// while it persists. A reload may re-log an already-ongoing
// condition once -- an acceptable minor redundancy against the
// complexity of extending the save schema just for this.
let loggedSynthesisFacts = new Set();

// Wires Synthesis's notable moments into the Journal -- reuses the
// exact same detectors composeSynthesis draws from (detectConfigurations,
// detectMutualReception, measureDynamism), so nothing about what
// counts as "notable" is duplicated or can drift out of sync with
// what the Synthesis screen itself shows.
function logNotableSynthesis(state, currentEnv) {
  const presences = state.world.presences || [];
  const activeEmergences = state.world.activeEmergences || [];
  const currentFacts = new Set();

  detectConfigurations(presences).filter(c => c.type === "Raft").forEach(c => {
    const key = "raft:" + [...c.seals].sort((a, b) => a - b).join(",");
    currentFacts.add(key);
    if (!loggedSynthesisFacts.has(key)) {
      const names = c.seals.map(n => formatSealName(presences.find(p => p.seal.number === n).seal)).join(", ");
      appendJournal(state, currentEnv.time, "Raft Formed", `${names} settled into a Raft -- all mutually Friendly.`, "SYNTHESIS");
    }
  });

  detectMutualReception(presences).forEach(r => {
    const key = "reception:" + [r.sealA.number, r.sealB.number].sort((a, b) => a - b).join(",");
    currentFacts.add(key);
    if (!loggedSynthesisFacts.has(key)) {
      appendJournal(state, currentEnv.time, "Mutual Reception", `${formatSealName(r.sealA)} and ${formatSealName(r.sealB)} each stand on the other's Home Ground.`, "SYNTHESIS");
    }
  });

  const dynamism = measureDynamism(activeEmergences, currentEnv.time);
  if (dynamism && dynamism.spread > 3 * 60 * 60 * 1000) {
    const key = "dynamism-spike";
    currentFacts.add(key);
    if (!loggedSynthesisFacts.has(key)) {
      appendJournal(state, currentEnv.time, "Dynamism Spike", `A spread of ${formatMsToReadable(dynamism.spread)} between the longest-running and newest arrivals.`, "SYNTHESIS");
    }
  }

  loggedSynthesisFacts = currentFacts;
}

function composeSynthesis(currentState, currentEnv) {
  const presences = currentState.world.presences || [];
  const activeEmergences = currentState.world.activeEmergences || [];
  const n = presences.length;
  const rows = [];

  // Predominant / weakest Temperament.
  const temperamentCounts = { Sanguine: 0, Choleric: 0, Melancholic: 0, Phlegmatic: 0 };
  presences.forEach(p => { temperamentCounts[p.seal.temperament]++; });
  const temperamentEntries = Object.entries(temperamentCounts);
  const topTemperament = temperamentEntries.reduce((a, b) => (b[1] > a[1] ? b : a));
  rows.push({
    item: "Predominant Temperament",
    finding: n > 0 ? `${topTemperament[0]} (${topTemperament[1]} of ${n})` : "No seals present",
    notable: n >= 2 && topTemperament[1] > n / 2
  });
  const missingTemperaments = temperamentEntries.filter(([, c]) => c === 0).map(([k]) => k);
  rows.push({
    item: "Weakest Temperament",
    finding: n === 0 ? "No seals present" : missingTemperaments.length ? `Absent: ${missingTemperaments.join(", ")}` : "All represented",
    notable: n > 0 && missingTemperaments.length > 0
  });

  // Icy locations -- this system's retrograde-planet-count equivalent.
  const icyCount = LOCATIONS.filter(loc => isLocationIcy(loc.name, currentEnv.time)).length;
  rows.push({
    item: "Icy Locations",
    finding: `${icyCount} of ${LOCATIONS.length}`,
    notable: icyCount === 0 || icyCount > 3
  });

  // Seals at Home Ground -- "planet in own sign/house."
  const atHome = presences.filter(p => (p.happiness?.factors || []).some(f => f.label === "Home Ground"));
  rows.push({
    item: "Seals at Home Ground",
    finding: atHome.length ? atHome.map(p => formatSealName(p.seal)).join(", ") : "None",
    notable: atHome.length > 0
  });

  // Most aspected / unaspected seals.
  const meetingRows = composeAspectTable(presences).filter(r => r.aspect !== "Together");
  const meetingCounts = {};
  presences.forEach(p => { meetingCounts[p.seal.number] = 0; });
  meetingRows.forEach(r => { meetingCounts[r.sealA.number]++; meetingCounts[r.sealB.number]++; });
  let mostAspected = null;
  Object.entries(meetingCounts).forEach(([num, c]) => { if (!mostAspected || c > mostAspected.count) mostAspected = { num: Number(num), count: c }; });
  rows.push({
    item: "Most Aspected Seal",
    finding: mostAspected && mostAspected.count > 0
      ? `${formatSealName(presences.find(p => p.seal.number === mostAspected.num).seal)} -- ${mostAspected.count} meeting(s)`
      : "None",
    notable: !!mostAspected && mostAspected.count >= 2
  });
  const unaspected = presences.filter(p => meetingCounts[p.seal.number] === 0);
  rows.push({
    item: "Unaspected Seals",
    finding: n <= 1 ? "N/A (fewer than 2 present)" : unaspected.length ? unaspected.map(p => formatSealName(p.seal)).join(", ") : "None",
    notable: n > 1 && unaspected.length > 0
  });

  // Predominant / absent Meeting type.
  const typeCounts = { Together: 0, Friendly: 0, Tense: 0, Apart: 0 };
  composeAspectTable(presences).forEach(r => { typeCounts[r.aspect]++; });
  const totalPairs = Object.values(typeCounts).reduce((a, b) => a + b, 0);
  const topType = Object.entries(typeCounts).reduce((a, b) => (b[1] > a[1] ? b : a));
  rows.push({
    item: "Predominant Meeting Type",
    finding: totalPairs > 0 ? `${topType[0]} (${topType[1]} of ${totalPairs})` : "No pairs",
    notable: totalPairs > 0 && topType[1] > totalPairs / 2
  });
  const absentTypes = Object.entries(typeCounts).filter(([, c]) => c === 0).map(([k]) => k);
  rows.push({
    item: "Absent Meeting Type",
    finding: totalPairs === 0 ? "No pairs" : absentTypes.length ? absentTypes.join(", ") : "All types present",
    notable: totalPairs > 0 && absentTypes.length > 0
  });

  // Sun/Moon (Solar/Lunar seal) & relationship.
  const solarSeal = currentState.currentSolarSeal, lunarSeal = currentState.currentLunarSeal;
  let sunMoonFinding = "Not yet resolved today.";
  let sunMoonNotable = false;
  if (solarSeal && lunarSeal) {
    const solarPresence = presences.find(p => p.seal.number === solarSeal.number);
    const lunarPresence = presences.find(p => p.seal.number === lunarSeal.number);
    if (solarPresence && lunarPresence) {
      const aspect = locationAspect(solarPresence.location, solarPresence.seal, lunarPresence.location, lunarPresence.seal);
      sunMoonFinding = `${formatSealName(solarSeal)} & ${formatSealName(lunarSeal)}: ${aspect}`;
      sunMoonNotable = true;
    } else {
      sunMoonFinding = `${formatSealName(solarSeal)} (Sun) & ${formatSealName(lunarSeal)} (Moon) -- not concurrently present`;
    }
  }
  rows.push({ item: "Sun/Moon Seals & Relationship", finding: sunMoonFinding, notable: sunMoonNotable });

  // Mutual reception -- two present seals of different clans, each
  // sitting at the other's Home Ground.
  const mutualReceptions = detectMutualReception(presences);
  rows.push({
    item: "Mutual Reception",
    finding: mutualReceptions.length ? mutualReceptions.map(r => `${formatSealName(r.sealA)} & ${formatSealName(r.sealB)}`).join("; ") : "None found",
    notable: mutualReceptions.length > 0
  });

  // Strongest Meeting -- highest-intensity pairing currently active.
  let strongest = null;
  meetingRows.forEach(r => {
    const wa = sealLineIntensity(activeEmergences, r.sealA.number);
    const wb = sealLineIntensity(activeEmergences, r.sealB.number);
    const weight = (wa.weight + wb.weight) / 2;
    if (!strongest || weight > strongest.weight) strongest = { r, weight };
  });
  rows.push({
    item: "Strongest Meeting",
    finding: strongest ? `${formatSealName(strongest.r.sealA)} \u2194 ${formatSealName(strongest.r.sealB)}: ${strongest.r.aspect} (${strongest.weight.toFixed(1)})` : "No meetings",
    notable: !!strongest && strongest.weight >= 3
  });

  // Occupancy Pattern.
  const patternResult = classifyOccupancyPattern(presences);
  rows.push({
    item: "Occupancy Pattern",
    finding: patternResult.pattern === "N/A" ? patternResult.detail : `${patternResult.pattern} -- ${patternResult.detail}`,
    notable: patternResult.pattern === "Huddle" || patternResult.pattern === "Split"
  });

  // Configurations (Raft/Crosscurrent).
  const configs = detectConfigurations(presences);
  rows.push({
    item: "Configurations",
    finding: configs.length
      ? configs.map(c => `${c.type} (${c.seals.map(n => formatSealName(presences.find(p => p.seal.number === n).seal)).join(", ")})`).join("; ")
      : "None found",
    notable: configs.length > 0
  });

  // Locations about to turn (stationary equivalent).
  const turning = stationaryLocations(currentEnv.time);
  rows.push({
    item: "Locations About to Turn",
    finding: turning.length ? turning.map(t => `${t.name} (${t.turning})`).join(", ") : "None within a day",
    notable: turning.length > 0
  });

  // Meeting/Company Divergence.
  const divergent = detectDivergence(presences);
  rows.push({
    item: "Meeting/Company Divergence",
    finding: divergent.length
      ? divergent.map(d => `${formatSealName(d.sealA)} & ${formatSealName(d.sealB)} together, but ${d.labels.join(", ")}`).join("; ")
      : "None found",
    notable: divergent.length > 0
  });

  // Emergence Category Balance.
  const catCounts = categoryBalance(activeEmergences);
  const catTotal = Object.values(catCounts).reduce((a, b) => a + b, 0);
  const topCat = Object.entries(catCounts).reduce((a, b) => (b[1] > a[1] ? b : a));
  rows.push({
    item: "Emergence Category Balance",
    finding: catTotal > 0 ? Object.entries(catCounts).map(([k, v]) => `${k} ${v}`).join(", ") : "No active emergences",
    notable: catTotal > 0 && topCat[1] > catTotal / 2
  });

  // Behavioural Harmony.
  const harmony = behaviouralHarmony(presences, currentEnv.time);
  rows.push({
    item: "Behavioural Harmony",
    finding: n > 0 ? `${harmony.harmonious.length} of ${n} doing ${harmony.matched} (today's favored behaviour)` : "No seals present",
    notable: n > 0 && harmony.harmonious.length / n > 0.5
  });

  // Dynamism -- longest-running vs newest arrival.
  const dynamism = measureDynamism(activeEmergences, currentEnv.time);
  rows.push({
    item: "Dynamism",
    finding: dynamism
      ? `Longest-running: started ${formatMsToReadable(dynamism.oldestAge)} ago. Newest: started ${formatMsToReadable(dynamism.newestAge)} ago. Spread: ${formatMsToReadable(dynamism.spread)}.`
      : "No active emergences",
    notable: !!dynamism && dynamism.spread > 3 * 60 * 60 * 1000
  });

  // Group into sections mirroring Tracy Marks' A/B/C structure, named
  // for what they actually are here rather than the astrology terms.
  // No section D: the source's "Preliminary Synthesis" was the
  // point-tallied Strongest Planets/Signs/Houses ranking, already
  // flagged as a dodge and deliberately left unbuilt.
  const SECTION_MEMBERSHIP = {
    "A: The Scene as a Whole": [
      "Predominant Temperament", "Weakest Temperament", "Icy Locations",
      "Occupancy Pattern", "Emergence Category Balance", "Behavioural Harmony",
      "Sun/Moon Seals & Relationship", "Dynamism"
    ],
    "B: Individual Standing": [
      "Seals at Home Ground", "Most Aspected Seal", "Unaspected Seals", "Locations About to Turn"
    ],
    "C: Meetings & Relationships": [
      "Predominant Meeting Type", "Absent Meeting Type", "Strongest Meeting",
      "Configurations", "Mutual Reception", "Meeting/Company Divergence"
    ]
  };
  return Object.entries(SECTION_MEMBERSHIP).map(([title, items]) => ({
    title,
    rows: items.map(item => rows.find(r => r.item === item)).filter(Boolean)
  }));
}

function renderSynthesisTable(sections) {
  return sections.map(section => `
    <h5 style="margin:10px 0 3px 0; font-size:12px; color:var(--text-muted); letter-spacing:0.03em;">${section.title}</h5>
    <table style="width:100%; border-collapse:collapse; font-size:12px; margin-bottom:4px;">
      <tbody>
        ${section.rows.map(r => `
          <tr style="border-bottom:1px solid var(--border-color); opacity:${r.notable ? "1" : "0.45"};">
            <td style="padding:3px 4px; white-space:nowrap;${r.notable ? " font-weight:bold; color:var(--accent);" : ""}">${r.item}</td>
            <td style="padding:3px 4px;">${r.finding}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `).join("");
}


// Fixed wheel position for each location, degrees clockwise from
// top. Iceberg and Sandy Shoal -- the two locations belonging
// to neither shore -- sit on the horizontal diameter. Broad Rock
// and Rugged Rock, both Day chronotype (Near Shore's own two
// rocks), sit at true top and bottom -- the requirement that top and
// bottom share a chronotype. Two properties fall out of this rather
// than being separately chosen: Near Shore and Far Shore still land
// directly opposite each other (on the other diagonal), and Gentle
// Pebble/The Needle -- both Night chronotype, Far Shore's own two
// rocks -- end up opposite each other too, mirroring the Boulder
// pair.
const WHEEL_ANGLES = {
  "Broad Rock": 0, "Near Shore": 45, "Iceberg": 90, "Hollow Pebble": 135,
  "Rugged Rock": 180, "Far Shore": 225, "Sandy Shoal": 270, "The Needle": 315
};

function wheelPoint(locationName, radius, cx, cy) {
  const rad = (WHEEL_ANGLES[locationName] * Math.PI) / 180;
  return { x: cx + radius * Math.sin(rad), y: cy - radius * Math.cos(rad) };
}

// The chart: a real picture of who's where and how they relate,
// built on the same fixed geography as the horizon-hero (just laid
// out as a circle here instead of a coastline) rather than a
// separate, disconnected visualization. Together (same location)
// draws no line -- two markers sharing a point already shows it.
// Marker shape per Temperament, inspired by the classical elemental
// glyphs (Fire/Air/Water/Earth) rather than invented from scratch --
// the same Choleric/Sanguine/Phlegmatic/Melancholic correspondence
// TEMPERAMENT_QUALITY's Hot/Cold split is already drawn from.
// Fire (Choleric): plain up triangle. Air (Sanguine): up triangle
// with a bar. Water (Phlegmatic): plain down triangle. Earth
// (Melancholic): down triangle with a bar.
const TEMPERAMENT_SHAPE = { Choleric: "fire", Sanguine: "air", Phlegmatic: "water", Melancholic: "earth" };

// Marker color per Age -- palest for Juvenile, green for Adult,
// greyest for Elder.
const AGE_COLOR = { Juvenile: "#cfe3d8", Adult: "#3f6b58", Elder: "#7d8c88" };

function sealMarkerSVG(x, y, seal) {
  const r = 6.5;
  const shape = TEMPERAMENT_SHAPE[seal.temperament];
  const color = AGE_COLOR[seal.mode];
  const up = `${x.toFixed(1)},${(y - r).toFixed(1)} ${(x - r * 0.87).toFixed(1)},${(y + r * 0.5).toFixed(1)} ${(x + r * 0.87).toFixed(1)},${(y + r * 0.5).toFixed(1)}`;
  const down = `${x.toFixed(1)},${(y + r).toFixed(1)} ${(x - r * 0.87).toFixed(1)},${(y - r * 0.5).toFixed(1)} ${(x + r * 0.87).toFixed(1)},${(y - r * 0.5).toFixed(1)}`;
  const bar = `<line x1="${(x - r * 0.55).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + r * 0.55).toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--text-main)" stroke-width="1.2"/>`;
  const points = (shape === "fire" || shape === "air") ? up : down;
  const barMarkup = (shape === "air" || shape === "earth") ? bar : "";
  return `<polygon points="${points}" fill="${color}" stroke="var(--text-main)" stroke-width="1"/>${barMarkup}`;
}

// Standalone Temperament/Age glyph for use outside the wheel chart
// (the Home cards) -- same shape/color as the chart markers, just
// wrapped in its own small fixed-size SVG rather than placed at wheel
// coordinates.
function sealGlyphIcon(seal) {
  return `<svg width="16" height="16" viewBox="0 0 16 16" style="display:block;">${sealMarkerSVG(8, 8, seal)}</svg>`;
}

// Line weight and applying/separating for a seal's current
// emergence(s), for the chart -- thickest at Peak, thick while
// Active, thin while Fading. A seal with several concurrent
// emergences is represented by its most intense one. Fading counts
// as separating (dashed); everything else (still building or fully
// underway) counts as applying (solid) -- the real classical
// applying/separating distinction, translated from "is the aspect
// getting closer to exact" into "is this emergence getting closer
// to ending."
const LIFECYCLE_WEIGHT = { Active: 2.5, Peak: 3.5, Fading: 1 };

function sealLineIntensity(activeEmergences, sealNumber) {
  const mine = activeEmergences.filter(e => e.sealNumber === sealNumber);
  if (mine.length === 0) return { weight: 1.5, fading: false };
  let weight = 1;
  let fading = false;
  mine.forEach(e => {
    weight = Math.max(weight, LIFECYCLE_WEIGHT[e.lifecycleState] || 1.5);
    if (e.lifecycleState === "Fading") fading = true;
  });
  return { weight, fading };
}

// Chart display preferences -- view-only settings, not game state,
// so not persisted with the world. simplifyLines collapses duplicate
// lines when several seals share a location (which otherwise
// produces one line per SEAL pair, even though most of those lines
// are the same location-to-location aspect repeated).
let chartSettings = { simplifyLines: false, showIceTideMarkers: true, lineThickness: 1, showLabels: true };

function shapeSwatchSVG(shape, fillColor) {
  const r = 6, cx = 8, cy = 8;
  const up = `${cx},${(cy - r).toFixed(1)} ${(cx - r * 0.87).toFixed(1)},${(cy + r * 0.5).toFixed(1)} ${(cx + r * 0.87).toFixed(1)},${(cy + r * 0.5).toFixed(1)}`;
  const down = `${cx},${(cy + r).toFixed(1)} ${(cx - r * 0.87).toFixed(1)},${(cy - r * 0.5).toFixed(1)} ${(cx + r * 0.87).toFixed(1)},${(cy - r * 0.5).toFixed(1)}`;
  const bar = `<line x1="${(cx - r * 0.55).toFixed(1)}" y1="${cy}" x2="${(cx + r * 0.55).toFixed(1)}" y2="${cy}" stroke="var(--text-main)" stroke-width="1.2"/>`;
  const points = (shape === "fire" || shape === "air") ? up : down;
  const barMarkup = (shape === "air" || shape === "earth") ? bar : "";
  return `<svg width="14" height="14" viewBox="0 0 16 16" style="vertical-align:middle; margin-right:5px;"><polygon points="${points}" fill="${fillColor}" stroke="var(--text-main)" stroke-width="1"/>${barMarkup}</svg>`;
}

function colorSwatchSVG(color) {
  return `<svg width="14" height="14" viewBox="0 0 16 16" style="vertical-align:middle; margin-right:5px;"><circle cx="8" cy="8" r="6" fill="${color}" stroke="var(--text-main)" stroke-width="1"/></svg>`;
}

function renderChart(presences, activeEmergences, time) {
  const cx = 150, cy = 150, ringR = 110, labelR = 132, sealR = 82;

  const byLocation = {};
  presences.forEach(p => {
    if (!byLocation[p.location]) byLocation[p.location] = [];
    byLocation[p.location].push(p);
  });

  const locationMarkup = Object.keys(WHEEL_ANGLES).map(loc => {
    const pt = wheelPoint(loc, ringR, cx, cy);
    const labelPt = wheelPoint(loc, labelR, cx, cy);
    const locData = LOCATIONS.find(l => l.name === loc);
    const icy = time && isLocationIcy(loc, time);
    const submerged = time && locData.capacity !== Infinity && getEffectiveCapacity(loc, time) === 0;
    const dotFill = icy ? "#f2f8fa" : "var(--text-muted)";
    let markerMarkup = "";
    if (chartSettings.showIceTideMarkers && (icy || submerged)) {
      const markers = [icy ? "I" : null, submerged ? "T" : null].filter(Boolean).join("");
      const markerPt = wheelPoint(loc, ringR - 12, cx, cy);
      markerMarkup = `<text x="${markerPt.x.toFixed(1)}" y="${markerPt.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="8" font-weight="bold" fill="${icy ? '#7fb8cc' : 'var(--sea-top)'}">${markers}</text>`;
    }
    return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3" fill="${dotFill}" stroke="var(--text-muted)" stroke-width="0.5"/>
      ${markerMarkup}
      ${chartSettings.showLabels ? `<text x="${labelPt.x.toFixed(1)}" y="${labelPt.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="9" fill="var(--text-muted)">${loc}</text>` : ""}`;
  }).join("");

  const sealPositions = {};
  const sealMarkup = [];
  Object.entries(byLocation).forEach(([loc, group]) => {
    const basePt = wheelPoint(loc, sealR, cx, cy);
    group.forEach((p, i) => {
      // Multiple seals at one location stack vertically around the
      // anchor point rather than overlapping exactly.
      const y = basePt.y + (i - (group.length - 1) / 2) * 12;
      sealPositions[p.seal.number] = { x: basePt.x, y };
      sealMarkup.push(sealMarkerSVG(basePt.x, y, p.seal));
    });
  });

  const meetingRows = composeAspectTable(presences).filter(r => r.aspect !== "Together");
  let lineMarkup;
  if (chartSettings.simplifyLines) {
    // Collapse to one line per (location pair, aspect type), drawn
    // location-to-location rather than seal-to-seal -- weight is the
    // strongest of whatever got merged, dashed if any of them were
    // separating, so the merged line still shows the most urgent
    // thing true of that pairing rather than an arbitrary one.
    const merged = new Map();
    meetingRows.forEach(r => {
      const key = [r.locA, r.locB].sort().join("|") + "|" + r.aspect;
      const intensityA = sealLineIntensity(activeEmergences, r.sealA.number);
      const intensityB = sealLineIntensity(activeEmergences, r.sealB.number);
      const weight = (intensityA.weight + intensityB.weight) / 2;
      const dashed = intensityA.fading || intensityB.fading;
      const existing = merged.get(key);
      if (!existing || weight > existing.weight) {
        merged.set(key, { locA: r.locA, locB: r.locB, aspect: r.aspect, weight, dashed: dashed || (existing ? existing.dashed : false) });
      } else if (dashed) {
        existing.dashed = true;
      }
    });
    lineMarkup = [...merged.values()].map(m => {
      const a = wheelPoint(m.locA, sealR, cx, cy), b = wheelPoint(m.locB, sealR, cx, cy);
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${meetingColor(m.aspect)}" stroke-width="${(m.weight * chartSettings.lineThickness).toFixed(1)}"${m.dashed ? ' stroke-dasharray="4,3"' : ""} opacity="0.85"/>`;
    }).join("");
  } else {
    lineMarkup = meetingRows.map(r => {
      const a = sealPositions[r.sealA.number], b = sealPositions[r.sealB.number];
      const intensityA = sealLineIntensity(activeEmergences, r.sealA.number);
      const intensityB = sealLineIntensity(activeEmergences, r.sealB.number);
      const weight = (intensityA.weight + intensityB.weight) / 2;
      const dashed = intensityA.fading || intensityB.fading;
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${meetingColor(r.aspect)}" stroke-width="${(weight * chartSettings.lineThickness).toFixed(1)}"${dashed ? ' stroke-dasharray="4,3"' : ""} opacity="0.85"/>`;
    }).join("");
  }

  return `
    <svg viewBox="0 0 300 300" style="width:100%; max-width:280px; display:block; margin:0 auto;">
      <circle cx="${cx}" cy="${cy}" r="${ringR}" fill="none" stroke="var(--border-color)" stroke-width="1"/>
      ${lineMarkup}
      ${locationMarkup}
      ${sealMarkup.join("")}
    </svg>
  `;
}

// Positions the Sun and Moon glyphs along the horizon-hero's sky
// arc, from the same real astronomical data everything else uses
// (currentEnv.sunrise/sunset/moonrise/moonset). x sweeps left-to-
// right across the rise->set window; y arcs up from the horizon at
// rise/set to its highest point at the window's midpoint (solar/
// lunar noon isn't exactly that midpoint in reality, but it's a
// close enough visual approximation for this). Below the horizon
// (or when rise/set data isn't available, e.g. the no-geolocation
// placeholder branch) the glyph fades out rather than vanishing
// abruptly.
function positionOnArc(time, riseTime, setTime) {
  if (!riseTime || !setTime) return null;
  const rise = riseTime.getTime();
  let set = setTime.getTime();
  if (set <= rise) set += DAY; // window wraps past midnight (e.g. moonrise 22:00 / moonset 10:00)
  const t = time.getTime();
  for (const tc of [t, t + DAY, t - DAY]) {
    if (tc >= rise && tc <= set) {
      const frac = (tc - rise) / (set - rise);
      const x = 60 + frac * 880;
      const y = 108 - Math.sin(frac * Math.PI) * 80;
      return { visible: true, x, y };
    }
  }
  return { visible: false };
}

// Which shoreline shape represents which real LOCATION. Opacity is
// driven live from getEffectiveCapacity -- the same function the
// coast-viewport cards use -- so a rock here dims exactly when (and
// by exactly how much) it's actually tide-restricted: a Big Rock at
// ordinary high tide (capacity 3->1) dims partway, any rock reduced
// to 0 fades to near-invisible, and Shores/Iceberg (never
// tide-reduced) always render at full opacity. A floor keeps a
// "submerged" shape as a faint hint rather than vanishing outright.
const HORIZON_DECOR = [
  { name: "Near Shore", elementId: "deco-near-shore" },
  { name: "Broad Rock", elementId: "deco-big-smooth" },
  { name: "Rugged Rock", elementId: "deco-big-sharp" },
  { name: "Sandy Shoal", elementId: "deco-mixed" },
  { name: "Iceberg", elementId: "deco-iceberg" },
  { name: "Hollow Pebble", elementId: "deco-small-smooth" },
  { name: "The Needle", elementId: "deco-small-sharp" },
  { name: "Far Shore", elementId: "deco-far-shore" }
];

// Seal silhouettes for the horizon banner. SEAL_SLOTS gives, per
// location, anchor points along each rock's rendered top edge (in the
// SVG's 0-1000 x space) -- lengths deliberately match each
// location's capacity, shores capped at 5 so they never look like
// colonies. renderHorizon fills slots left-to-right with the
// presences actually at that rock, posed by current behaviour:
// Sleep lies flat, Banana Pose curls, everything else props its head
// up. Rebuilt only when the (location, pose) multiset changes, so the
// per-tick render loop does not churn DOM.
const SEAL_SLOTS = {
  "Near Shore": [[15,108],[38,104],[62,105],[86,109],[110,114]],
  "Broad Rock": [[140,103],[158,101],[176,104]],
  "Rugged Rock": [[272,108],[290,105],[306,107]],
  "Sandy Shoal": [[406,110],[428,110]],
  "Iceberg": [[548,92],[562,95]],
  "Hollow Pebble": [[676,111]],
  "The Needle": [[795,106]],
  "Far Shore": [[890,110],[915,104],[940,101],[965,104],[990,109]]
};

function sealBlobSVG(x, y, pose) {
  const t = "translate(" + x + "," + y + ")";
  if (pose === "Swim" || pose === "Surface") {
    // In the water, not on the rock: head + back breaking the surface,
    // offset left-and-below the rock-top anchor so it reads as
    // floating just off the haul-out.
    return "<g transform=\"translate(" + (x - 12) + "," + (y + 8) + "\"><circle cx=\"0\" cy=\"0\" r=\"2.2\"/><circle cx=\"3.2\" cy=\"0.8\" r=\"1.3\"/></g>";
  }
  if (pose === "Banana Pose") return "<path transform=\"" + t + "\" d=\"M0,0 C3,-6 12,-7 16,-2 C11,-4 4,-3 0,0 Z\"/>";
  if (pose === "Sleep") return "<g transform=\"" + t + "\"><ellipse cx=\"8\" cy=\"0\" rx=\"9\" ry=\"2.2\"/><circle cx=\"15.5\" cy=\"-1\" r=\"2\"/></g>";
  return "<g transform=\"" + t + "\"><ellipse cx=\"8\" cy=\"0\" rx=\"8.5\" ry=\"2.6\"/><circle cx=\"15\" cy=\"-2.4\" r=\"2.3\"/></g>";
}

let __sealSceneKey = "";
function renderHorizon(currentEnv, currentState) {
  const skyTop = document.getElementById("sky-stop-top");
  const skyBottom = document.getElementById("sky-stop-bottom");
  const seaTop = document.getElementById("sea-stop-top");
  const seaBottom = document.getElementById("sea-stop-bottom");
  const sunEl = document.getElementById("sun-glyph");
  const moonEl = document.getElementById("moon-glyph");
  const moonShadowEl = document.getElementById("moon-shadow-circle");
  if (!sunEl || !moonEl || !moonShadowEl) return;

  for (const decor of HORIZON_DECOR) {
    const el = document.getElementById(decor.elementId);
    if (!el) continue;
    const loc = LOCATIONS.find(l => l.name === decor.name);
    if (!loc) continue;
    if (loc.capacity === Infinity) {
      el.style.opacity = "1";
    } else {
      const effectiveCapacity = getEffectiveCapacity(decor.name, currentEnv.time);
      el.style.opacity = String(Math.max(0.15, effectiveCapacity / loc.capacity));
    }
    const base = el.querySelector(".rock-base");
    const rim = el.querySelector(".rock-top");
    // Icy turns a rock white, independent of (and layered under) the
    // tide opacity above. Shores are never icy and use a different
    // base color; Iceberg keeps its own dedicated pale color rather
    // than being overridden -- both excluded here.
    if (base) {
      if (loc.category === "Shore") {
        base.style.fill = isDaytime(currentEnv) ? "var(--rock-light)" : "#2c3a3d";
      } else if (decor.name !== "Iceberg") {
        base.style.fill = isLocationIcy(decor.name, currentEnv.time) ? "#f2f8fa" : "var(--rock-color)";
      }
    }
    if (rim) rim.style.opacity = isDaytime(currentEnv) ? "0.45" : "0.12";
  }

  // Sky/sea darken for night rather than staying a flat daytime tone
  // regardless of the hour.
  const day = isDaytime(currentEnv);
  if (skyTop) skyTop.style.stopColor = day ? "var(--sky-top)" : "var(--sky-top-night)";
  if (skyBottom) skyBottom.style.stopColor = day ? "var(--sky-bottom)" : "var(--sky-bottom-night)";
  if (seaTop) seaTop.style.stopColor = day ? "var(--sea-top)" : "var(--sea-top-night)";
  if (seaBottom) seaBottom.style.stopColor = day ? "var(--sea-bottom)" : "var(--sea-bottom-night)";

  // Sun/moon x is in the same 0-1000 unit space the background SVG's
  // viewBox uses, converted here to a left% (the SVG's width maps
  // 1:1 to the container's actual width); y is left as px since the
  // viewBox height (170) already matches the container's fixed
  // 170px height exactly, a 1:1 vertical scale regardless of the
  // container's width. Positioning these as real absolutely-placed
  // circles outside the (deliberately non-uniformly stretched) SVG
  // is what keeps them circular instead of squashed into ovals.
  const sunPos = positionOnArc(currentEnv.time, currentEnv.sunrise, currentEnv.sunset);
  if (sunPos && sunPos.visible) {
    sunEl.style.left = (sunPos.x / 10) + "%";
    sunEl.style.top = sunPos.y + "px";
    sunEl.style.opacity = "1";
  } else {
    sunEl.style.opacity = "0";
  }

  const moonPos = positionOnArc(currentEnv.time, currentEnv.moonrise, currentEnv.moonset);
  if (moonPos && moonPos.visible) {
    moonEl.style.left = (moonPos.x / 10) + "%";
    moonEl.style.top = moonPos.y + "px";
    moonEl.style.opacity = "1";

    // Phase as a crescent, computed in the moon glyph's own local
    // 40x40 viewBox (center 20,20, r=16) -- independent of the
    // horizon banner's coordinate space entirely. Two same-radius
    // circles separated by distance d: d=0 (full overlap) reads as
    // New Moon, d>=2r (no overlap) reads as Full Moon -- an
    // approximation of the illuminated-fraction curve
    // (1-cos(2*pi*phase))/2, not real terminator geometry, but a
    // recognizable crescent/gibbous shape. The shadow circle is
    // clipped to the moon disc's own boundary (see the <clipPath> in
    // the markup) so it reads as one moon with a bite taken out of
    // it, not two independent floating shapes.
    const phase = moonAgeFraction(currentEnv.time);
    const r = 16;
    const illuminatedFraction = (1 - Math.cos(2 * Math.PI * phase)) / 2;
    const d = 2 * r * illuminatedFraction;
    const direction = phase < 0.5 ? 1 : -1;
    moonShadowEl.setAttribute("cx", 20 + direction * d);
    moonShadowEl.setAttribute("cy", 20);
    // Phase-matched shadow fill: the bite must be the color of the sky
    // BEHIND the moon (night vars at night), not a hardcoded day tone --
    // this decouples the glyph from the --sky-bottom default (old bug).
    moonShadowEl.style.fill = day ? "var(--sky-bottom)" : "var(--sky-bottom-night)";

    // Moonlight glint on the water, directly below the moon.
    const glint = document.getElementById("moon-glint");
    if (glint) {
      const mx = moonPos.x;
      glint.setAttribute("points", (mx - 10) + ",110 " + (mx + 10) + ",110 " + (mx + 4) + ",170 " + (mx - 4) + ",170");
      glint.style.opacity = "0.14";
    }
  } else {
    moonEl.style.opacity = "0";
    const glint = document.getElementById("moon-glint");
    if (glint) glint.style.opacity = "0";
  }

  // Stars and wave lines: night shows stars, calmer stroke on water.
  const starField = document.getElementById("star-field");
  if (starField) starField.style.opacity = day ? "0" : "0.85";
  const waves = document.getElementById("wave-lines");
  if (waves) waves.style.stroke = day ? "rgba(255,255,255,0.35)" : "rgba(233,230,214,0.12)";

  // Live seal layer: fill slots from actual presences, rebuilt only
  // when the scene (location + pose multiset) actually changes.
  const sealLayer = document.getElementById("seal-layer");
  if (sealLayer && currentState) {
    const byLoc = {};
    (currentState.world.presences || []).forEach(p => {
      (byLoc[p.location] = byLoc[p.location] || []).push(p.behaviour ? p.behaviour.type : "Surface");
    });
    const parts = [];
    const sceneKey = HORIZON_DECOR.map(d => (byLoc[d.name] || []).sort().join("|")).join(";");
    if (sceneKey !== __sealSceneKey) {
      __sealSceneKey = sceneKey;
      for (const decor of HORIZON_DECOR) {
        const slots = SEAL_SLOTS[decor.name] || [];
        const poses = (byLoc[decor.name] || []).slice(0, slots.length);
        poses.forEach((pose, i) => {
          const [sx, sy] = slots[i];
          parts.push(sealBlobSVG(sx, sy, pose));
        });
      }
      sealLayer.innerHTML = parts.join("");
      sealLayer.style.fill = day ? "#7a7264" : "#232e31";
    } else {
      sealLayer.style.fill = day ? "#7a7264" : "#232e31";
    }
  }
}

function renderReadings(currentState, currentEnv) {
  const el = document.getElementById("readings-panel");
  if (!el) return;

  const bg = composeBackgroundState(currentEnv);
  const bgHtml = `
    <div style="border:1px solid var(--border-color); border-radius:4px; padding:8px; margin-bottom:10px; background:rgba(0,0,0,0.15);">
      <h4 style="margin:0 0 4px 0; font-size:14px; color:var(--accent);">Background State</h4>
      <p style="margin:0; font-size:14px; line-height:1.6;">
        Tide: ${bg.tide}<br>
        Moon: ${bg.moon}<br>
        Sun: ${bg.sun}<br>
        ${bg.icy}
      </p>
    </div>
  `;

  // Querent charts, voiced (omens.js). Seeded by chart name + cast
  // instant so a reading holds steady until the next cast replaces
  // the significator -- re-reading one chart never re-rolls it.
  const now = currentEnv.time;
  const charts = [
    ["Morning", currentState.querent.morning],
    ["Solar", currentState.querent.solar],
    ["Lunar", currentState.querent.lunar]
  ];
  const chartsHtml = charts.map(([name, sig]) => {
    const delta = computeQuerentDelta(sig, currentState, now);
    const seed = `${name}:${delta ? new Date(delta.castAt).toISOString() : "uncast"}`;
    const reading = composeQuerentReading(name, delta, seed);
    return `<p style="margin:0 0 6px 0; font-size:14px; line-height:1.5;"><span style="color:var(--accent); font-weight:bold;">${name}.</span> ${reading}</p>`;
  }).join("");

  const presences = currentState.world.presences || [];
  const pointColor = (p) => p > 0 ? '#22c55e' : p < 0 ? '#ef4444' : 'var(--text-muted)';
  const chartsBlock = `
    <div style="border:1px solid var(--border-color); border-radius:4px; padding:8px; margin-bottom:10px;">
      <h4 style="margin:0 0 4px 0; font-size:14px; color:var(--accent);">The Charts</h4>
      ${chartsHtml}
    </div>
  `;

  let bodyHtml;
  if (presences.length === 0) {
    bodyHtml = `<p style="color:var(--text-muted); font-style:italic; font-size:15px;">No seals currently present.</p>`;
  } else {
    bodyHtml = presences.map(presence => {
      const seal = presence.seal;
      const d = composeDelineation(presence);
      const clauses = [d.domain, d.temperament, d.mode, d.dignity, d.sect].filter(Boolean);
      const happiness = presence.happiness || { points: 0, factors: [] };
      const company = presence.company || { points: 0, factors: [] };
      const now = currentEnv.time.getTime();
      const myEmergences = currentState.world.activeEmergences.filter(e => e.sealNumber === presence.sealNumber);

      const emergenceRows = myEmergences.map(e => {
        const start = new Date(e.created).getTime();
        const end = new Date(e.expires).getTime();
        const dur = end - start;
        return `
          <div style="border-top: 1px dashed var(--border-color); padding-top: 4px; margin-top: 4px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="font-size:13px; color:var(--text-muted);">Strength: <strong>${e.strength}</strong> | ${e.type}</span>
              <span class="badge status-${e.lifecycleState.toLowerCase()}" style="font-size:12px; padding:1px 4px;">${e.lifecycleState}</span>
            </div>
            <div style="background: rgba(0,0,0,0.15); padding: 6px; border-radius: 3px; font-family: monospace; font-size: 13px; line-height: 1.3; border: 1px solid var(--border-color); display: grid; grid-template-columns: 1fr 1fr; gap: 2px 8px; margin-top:4px;">
              <div>&bull; Peak: ${now < start + dur * CONFIG.lifecycleFractions.peak ? formatCountdown((start + dur * CONFIG.lifecycleFractions.peak) - now) : "\u2713"}</div>
              <div>&bull; Fade: ${now < start + dur * CONFIG.lifecycleFractions.fading ? formatCountdown((start + dur * CONFIG.lifecycleFractions.fading) - now) : "\u2713"}</div>
              <div style="color: #ef4444; grid-column: span 2; border-top: 1px dashed var(--border-color); margin-top: 2px; padding-top: 2px;">&bull; Remaining: ${formatCountdown(end - now)}</div>
            </div>
            <button class="btn terminate-btn" data-emergence-id="${e.id}" style="font-size: 12px; border-color:#ef4444; color:#ef4444; padding: 2px; width: 100%; margin-top:4px;">Force End</button>
          </div>
        `;
      }).join("");

      return `
        <div id="reading-${seal.number}" style="border-bottom:1px solid var(--border-color); padding:8px 0;">
          <h4 style="margin:0 0 4px 0; color:var(--accent); font-size:15px;">${formatSealName(seal)} <span style="color:var(--text-muted); font-weight:normal;">#${seal.number}</span></h4>
          <p style="margin:0; font-size:14px; line-height:1.5;">${clauses.join(" ")}</p>
          <p style="margin:6px 0 0 0; font-size:13px; color:var(--text-muted);">Behaviour: <strong>${formatBehaviourLabel(presence, currentState)}</strong></p>
          <p style="margin:2px 0 0 0; font-size:13px; color:var(--text-muted);">
            Placement: <span style="color:${pointColor(happiness.points)};" title="${happiness.factors.map(f => f.label).join(', ')}">${happiness.points >= 0 ? '+' : ''}${happiness.points}</span>
            &nbsp;|&nbsp;
            Company: <span style="color:${pointColor(company.points)};">${company.points >= 0 ? '+' : ''}${company.points}</span>
          </p>
          <p style="margin:2px 0 0 0; font-size:13px; color:var(--text-muted);">${composeCompanyClauses(presence).join(" ")}</p>
          ${emergenceRows}
        </div>
      `;
    }).join("");
  }

  const aspectRows = composeAspectTable(presences);
  const aspectColor = meetingColor;
  let aspectHtml = "";
  if (presences.length >= 2) {
    aspectHtml = `
      <h4 style="margin:14px 0 4px 0; font-size:14px; color:var(--accent);">Meetings</h4>
      <table style="width:100%; border-collapse:collapse; font-size:14px;">
        <thead>
          <tr style="border-bottom:1px solid var(--border-color); text-align:left; color:var(--text-muted);">
            <th style="padding:3px 4px; font-weight:normal;">Seal</th>
            <th style="padding:3px 4px; font-weight:normal;">Seal</th>
            <th style="padding:3px 4px; font-weight:normal;">Meeting</th>
          </tr>
        </thead>
        <tbody>
          ${aspectRows.map(r => `
            <tr style="border-bottom:1px solid var(--border-color);">
              <td style="padding:3px 4px;">${formatSealName(r.sealA)} #${r.sealA.number} <span style="color:var(--text-muted);">(${r.locA})</span></td>
              <td style="padding:3px 4px;">${formatSealName(r.sealB)} #${r.sealB.number} <span style="color:var(--text-muted);">(${r.locB})</span></td>
              <td style="padding:3px 4px; color:${aspectColor(r.aspect)}; font-weight:bold;">${r.aspect}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
  }

  const tallyBy = (key) => {
    const counts = {};
    presences.forEach(p => { counts[p.seal[key]] = (counts[p.seal[key]] || 0) + 1; });
    return counts;
  };
  const tempCounts = tallyBy("temperament");
  const ageCounts = tallyBy("mode");
  const chartHtml = presences.length > 0 ? `
    <div style="margin-bottom:10px;">
      <div style="display:flex; flex-wrap:wrap; gap:10px; font-size:11px; color:var(--text-muted); margin-bottom:4px; justify-content:center;">
        <label style="display:flex; align-items:center; gap:4px;"><input type="checkbox" id="chart-simplify" class="chart-setting" ${chartSettings.simplifyLines ? "checked" : ""}>Simplify lines</label>
        <label style="display:flex; align-items:center; gap:4px;"><input type="checkbox" id="chart-ice-tide" class="chart-setting" ${chartSettings.showIceTideMarkers ? "checked" : ""}>Ice/tide markers (I/T)</label>
        <label style="display:flex; align-items:center; gap:4px;"><input type="checkbox" id="chart-labels" class="chart-setting" ${chartSettings.showLabels ? "checked" : ""}>Place labels</label>
        <label style="display:flex; align-items:center; gap:4px;">Line weight
          <select id="chart-thickness" class="chart-setting" style="background:var(--bg-primary); color:var(--text-main); border:1px solid var(--border-color); border-radius:3px;">
            <option value="0.5" ${chartSettings.lineThickness === 0.5 ? "selected" : ""}>Thin</option>
            <option value="1" ${chartSettings.lineThickness === 1 ? "selected" : ""}>Normal</option>
            <option value="1.75" ${chartSettings.lineThickness === 1.75 ? "selected" : ""}>Thick</option>
          </select>
        </label>
      </div>
      ${renderChart(presences, currentState.world.activeEmergences, currentEnv.time)}
      <div style="display:flex; gap:10px; margin-top:6px;">
        <div style="flex:1;">${guideTable(["Temperament", "Count"], TEMPERAMENTS.map(t => [`${shapeSwatchSVG(TEMPERAMENT_SHAPE[t], "var(--text-muted)")}${t}`, tempCounts[t] || 0]))}</div>
        <div style="flex:1;">${guideTable(["Age", "Count"], MODES.map(m => [`${colorSwatchSVG(AGE_COLOR[m])}${m}`, ageCounts[m] || 0]))}</div>
      </div>
    </div>
  ` : "";

  const synthesisHtml = `
    <div style="border:1px solid var(--border-color); border-radius:4px; padding:8px; margin-bottom:10px; background:rgba(0,0,0,0.15);">
      <h4 style="margin:0 0 4px 0; font-size:14px; color:var(--accent);">Synthesis</h4>
      <p style="margin:0 0 6px 0; font-size:11px; color:var(--text-muted);">A checklist, not a ranking -- greyed rows are present but not currently notable.</p>
      ${renderSynthesisTable(composeSynthesis(currentState, currentEnv))}
    </div>
  `;

  el.innerHTML = `
    <div style="padding:10px;">
      <h3 style="margin:0 0 8px 0; font-size:16px; color:var(--accent);">Readings</h3>
      <p style="margin:0 0 10px 0; font-size:13px; color:var(--text-muted);">Mechanical delineation -- Identity, Standing, Company, and Meetings.</p>
      ${bgHtml}
      ${chartsBlock}
      ${chartHtml}
      ${synthesisHtml}
      ${bodyHtml}
      ${aspectHtml}
    </div>
  `;
}

// Front-page digest: three status cards for the merged domains
// (Practical Life / Relationships / Self & Hidden), sitting between
// the horizon-hero scene and the coast-viewport location grid. The
// paragraph below each dot is now the VOICED omen reading
// (composeDomainOmenReading, omens.js) -- Stage 3 selection + Stage 4
// voice over the five domain omens. Seeded by UTC day + domain key so
// text holds steady across per-tick re-renders but varies day to day.
// summarizeDomainQualitatively remains in engine.js as the plain,
// unvoiced fallback for debug views.
function renderDomainDigest(currentState) {
  const el = document.getElementById("domain-digest");
  if (!el) return;

  const digest = computeDomainDigest(currentState);
  el.innerHTML = digest.map(d => {
    const domain = FRONT_PAGE_DOMAINS.find(fd => fd.key === d.key);
    const dayKey = (currentState.meta.currentTime || new Date()).toISOString().slice(0, 10);
    const summary = composeDomainOmenReading(computeDomainOmens(domain, currentState), `${dayKey}:${d.key}`);
    return `
    <div class="domain-card">
      <div class="domain-card-head">
        <span class="domain-dot" style="background:${d.color};"></span>
        <span class="domain-card-label">${d.label}</span>
      </div>
      <p class="domain-card-stub">${summary}</p>
    </div>
  `;
  }).join("");
}

function render(currentState, currentEnv) {
  const clockEl = document.getElementById("sim-clock");
  if (clockEl) {
    clockEl.textContent = `${currentEnv.time.toLocaleDateString()} ${currentEnv.time.toLocaleTimeString()}`;
  }

  renderDomainDigest(currentState);

  const coast = document.getElementById("coast-viewport");
  if (!coast) return;

  // Querent significators surface by marking their own existing seal
  // card (if still present) or a faded ghost card at their
  // last-known location (if not) -- see locateQuerentSignificators.
  const querentMarkers = locateQuerentSignificators(currentState, currentEnv.time);
  const presentTagsBySeal = {};
  querentMarkers.filter(m => m.status === "present").forEach(m => {
    (presentTagsBySeal[m.sealNumber] = presentTagsBySeal[m.sealNumber] || new Set()).add(m.chart);
  });
  const ghostsByLocation = {};
  querentMarkers.filter(m => m.status === "ghost").forEach(m => {
    (ghostsByLocation[m.location] = ghostsByLocation[m.location] || []).push(m);
  });
  const querentChartIcon = { morning: CATEGORY_ICON.MORNING, solar: CATEGORY_ICON.SOLAR, lunar: CATEGORY_ICON.LUNAR, stochastic: "\u2022" };

  coast.innerHTML = LOCATIONS.map(loc => {
    const presencesHere = (currentState.world.presences || []).filter(p => p.location === loc.name);
    const icy = isLocationIcy(loc.name, currentEnv.time);
    const effectiveCapacity = getEffectiveCapacity(loc.name, currentEnv.time);
    const tideRestricted = effectiveCapacity < loc.capacity;
    const tideUnavailable = tideRestricted && effectiveCapacity === 0;

    let contentHtml = tideUnavailable
      ? `<p class="empty-msg" style="color: var(--accent); font-style: italic; font-size: 14px; padding: 12px; margin: 0; background: rgba(0,0,0,0.15); border: 1px dashed var(--accent-muted); border-radius: 4px;">
        Submerged
      </p>`
      : `<p class="empty-msg" style="color: var(--text-muted); font-style: italic; font-size: 14px; padding: 12px; margin: 0; background: rgba(0,0,0,0.15); border: 1px dashed var(--border-color); border-radius: 4px;">
        Empty Station
      </p>`;

    if (presencesHere.length > 0) {
      contentHtml = presencesHere.map(presence => {
        const seal = presence.seal;
        const myEmergences = currentState.world.activeEmergences.filter(e => e.sealNumber === presence.sealNumber);
        const lifecycleState = myEmergences[0]?.lifecycleState || "Active";
        const happiness = presence.happiness || { points: 0 };
        const company = presence.company || { points: 0 };
        const mood = moodLabel(happiness.points + company.points);
        const category = myEmergences[0] ? TYPE_TO_CATEGORY[myEmergences[0].type] : null;
        const icon = (category && CATEGORY_ICON[category]) || "\u{1F9AD}";
        const querentTags = [...(presentTagsBySeal[seal.number] || [])];
        const querentBadgeRow = querentTags.length > 0
          ? `<div style="display:flex; gap:3px; margin-bottom:3px;">${querentTags.map(c => `<span title="${c.charAt(0).toUpperCase() + c.slice(1)} significator" style="font-size:12px;">${querentChartIcon[c]}</span>`).join("")}</div>`
          : "";

        return `
          <div class="emergence-card-slim" data-seal-number="${seal.number}" style="cursor:pointer; border-left: 3px solid ${querentTags.length ? "#c9a227" : "var(--accent)"}; background: var(--bg-primary); padding: 8px 10px; border-radius: 4px; display:flex; align-items:center; gap:8px; min-width:min(220px, 100%); box-sizing: border-box;">
            <div style="flex-shrink:0; display:flex; flex-direction:column; align-items:center; gap:2px;">
              <span style="font-size:20px; line-height:1;">${icon}</span>
              ${sealGlyphIcon(seal)}
            </div>
            <div style="flex:1; min-width:0;">
              ${querentBadgeRow}
              <div style="font-size:14px; font-weight:bold; color:var(--accent); line-height:1.3;">${formatSealName(seal)} <span style="color:var(--text-muted); font-weight:normal;">#${seal.number}</span></div>
              <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${formatBehaviourLabel(presence, currentState)}</div>
              <div style="font-size:12px; color:var(--text-muted);">${mood}</div>
            </div>
            <span class="badge status-${lifecycleState.toLowerCase()}" style="font-size:11px; padding:2px 5px; flex-shrink:0;">${lifecycleState}</span>
            <button type="button" class="tag-jump-btn" data-seal-number="${seal.number}" title="Tag this seal" style="flex-shrink:0; background:none; border:none; font-size:16px; padding:2px 4px; cursor:pointer; color:var(--text-muted);">\u{1F3F7}\uFE0F</button>
          </div>
        `;
      }).join("");
    }

    const ghostsHere = ghostsByLocation[loc.name] || [];
    const ghostHtml = ghostsHere.map(ghost => `
      <div class="ghost-significator-card" style="border-left: 3px dashed var(--text-muted); background: transparent; padding: 8px 10px; border-radius: 4px; display:flex; align-items:center; gap:8px; min-width:min(220px, 100%); box-sizing: border-box; opacity: 0.55;">
        <div style="flex-shrink:0; display:flex; flex-direction:column; align-items:center; gap:2px;">
          <span style="font-size:20px; line-height:1;">${querentChartIcon[ghost.chart]}</span>
          ${sealGlyphIcon(ghost.seal)}
        </div>
        <div style="flex:1; min-width:0;">
          <div style="font-size:14px; font-weight:bold; color:var(--text-muted); line-height:1.3;">${formatSealName(ghost.seal)} <span style="font-weight:normal;">#${ghost.seal.number}</span></div>
          <div style="font-size:12px; color:var(--text-muted); font-style:italic;">${ghost.chart.charAt(0).toUpperCase() + ghost.chart.slice(1)} significator -- last seen here</div>
        </div>
      </div>
    `).join("");

    return `
      <div class="location-zone" style="background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; padding: 10px; display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 15px; align-items: center;">
        <div style="border-right: 2px solid var(--accent-muted); padding-right: 8px;">
          <h3 style="margin: 0; font-size: 16px; color: var(--accent); font-weight: bold;">${loc.name}</h3>
          <div style="min-height: 20px; margin-top: 2px;">${icy ? '<span title="Icy -- emergences here pass 50% more slowly" style="color:#7dd3fc; font-size:15px;">\u2744</span>' : ''}${tideRestricted ? ` <span title="High tide -- ${tideUnavailable ? 'unavailable (submerged)' : `capacity reduced to ${effectiveCapacity}`}" style="color:#38bdf8; font-size:15px;">${tideUnavailable ? '\u{1F30A}\u{1F30A}' : '\u{1F30A}'}</span>` : ''}</div>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">${contentHtml}${ghostHtml}</div>
      </div>
    `;
  }).join("");

  renderHorizon(currentEnv, currentState);
  renderNotifications(currentState);
  renderSealdexPanel();
  renderReadings(currentState, currentEnv);
  renderObservatory(currentState, currentEnv);
  renderJournalPanel(currentState);
}

function renderObservatory(currentState, currentEnv) {
  const obsEl = document.getElementById("observatory-panel");
  if (!obsEl) return;

  if (!observatoryInitialized) {
    obsEl.innerHTML = `
      <h2 style="border-bottom: 2px solid var(--accent); padding-bottom: 5px; font-size: 1.1rem; margin-top:0;">Observatory Controls</h2>

      <div class="collapsible-section">
        <h3 class="accordion-header">Warp Configuration Engine</h3>
        <div class="accordion-content">
          <label style="font-size:14px; color:var(--accent);">Time Multiplier:</label>
          <select id="obs-time-multiplier" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); width: 100%; padding: 4px; border-radius: 4px; margin-top: 4px; margin-bottom: 8px;">
            <option value="1">1x Real-Time</option>
            <option value="60">60x Speed</option>
            <option value="288">288x Warp</option>
            <option value="1440">1440x Warp</option>
          </select>

          <label style="font-size:14px; color:var(--accent); display:block; margin-bottom:2px;">Stochastic Sighting Rate (base is lunar-modulated):</label>
          <select id="obs-stochastic-rate" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); width: 100%; padding: 4px; border-radius: 4px; margin-bottom: 8px;">
            <option value="0">Off</option>
            <option value="1">Low (0.5x)</option>
            <option value="2">Normal (1x)</option>
            <option value="5">High (2.5x)</option>
          </select>

          <label style="font-size:14px; color:var(--accent); display:block; margin-bottom:2px;">Morning Seal Sighting Target Time:</label>
          <input type="time" id="obs-morning-time" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); width: 100%; padding: 4px; border-radius: 4px;">
        </div>
      </div>

      <div class="collapsible-section"><h3 class="accordion-header">Coordinates</h3><div class="accordion-content" style="font-size:14px;" id="val-panel-2"></div></div>
      <div class="collapsible-section"><h3 class="accordion-header">State Backup &amp; Persistence</h3><div class="accordion-content"><button class="btn btn-sm block-btn" id="obs-manual-save">Force Save State</button><button class="btn btn-sm block-btn" id="obs-clear-save" style="margin-top:4px; color:#ef4444; border-color:#ef4444;">Wipe Memory</button></div></div>
      <div class="collapsible-section"><h3 class="accordion-header">Scheduler Queue</h3><div class="accordion-content" style="font-size:13px;" id="val-panel-4"></div></div>
      <div class="collapsible-section"><h3 class="accordion-header">Querent Charts (raw facts, no voice yet)</h3><div class="accordion-content" style="font-size:13px;" id="val-panel-5"></div></div>
      <div class="collapsible-section"><h3 class="accordion-header">Domain Omens (raw facts, no voice yet)</h3><div class="accordion-content" style="font-size:13px;" id="val-panel-6"></div></div>

      <div class="collapsible-section">
        <h3 class="accordion-header">Sighting Injector</h3>
        <div class="accordion-content">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:4px; margin-bottom:4px;">
            <button class="btn btn-sm inject-btn" data-category="SOLAR">Solar</button>
            <button class="btn btn-sm inject-btn" data-category="LUNAR">Lunar</button>
            <button class="btn btn-sm inject-btn" data-category="MORNING">Morning</button>
            <button class="btn btn-sm inject-btn" data-category="STOCHASTIC">Stochastic</button>
          </div>
          <input type="number" id="obs-seal-override" placeholder="Seal Number Override (1-360)" style="background:var(--bg-primary); color:var(--text-main); border:1px solid var(--border-color); width:100%; box-sizing:border-box; padding:4px;">
        </div>
      </div>
    `;
    observatoryInitialized = true;
    document.getElementById("obs-time-multiplier").value = timeMultiplier;
    document.getElementById("obs-stochastic-rate").value = currentState.config.stochasticRate ?? CONFIG.stochasticRateNeutralValue;
    document.getElementById("obs-morning-time").value = currentState.config.morningSealTime ?? CONFIG.defaultMorningSealTime;
  }

  const p2 = document.getElementById("val-panel-2");
  if (p2) {
    const solar = currentState.currentSolarSeal;
    const lunar = currentState.currentLunarSeal;
    const fmt = (d) => d ? new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "\u2014";
    const locationLine = userLocation
      ? `<p style="color:#4ade80;">Location: (${userLocation.lat.toFixed(2)}, ${userLocation.lon.toFixed(2)}) -- real times</p>`
      : `<p style="color:var(--text-muted);">Location: unavailable -- placeholder times</p>`;
    p2.innerHTML = `${locationLine}<p>Sunrise: ${fmt(currentEnv.sunrise)} &middot; Sunset: ${fmt(currentEnv.sunset)}</p><p>Solar Noon: ${fmt(currentEnv.solarNoon)} &middot; Solar Midnight: ${fmt(currentEnv.solarMidnight)}</p><p>Moonrise: ${fmt(currentEnv.moonrise)} &middot; Moonset: ${fmt(currentEnv.moonset)}</p><p>Sun Position: ${currentEnv.solarPosition.sign} ${currentEnv.solarPosition.degree}\u00b0</p><p>Moon Position: ${currentEnv.lunarPosition.sign} ${currentEnv.lunarPosition.degree}\u00b0</p><p>Today's Solar Seal: ${solar ? `${formatSealName(solar)} #${solar.number}` : "\u2014"}</p><p>Today's Lunar Seal: ${lunar ? `${formatSealName(lunar)} #${lunar.number}` : "\u2014"}</p>`;
  }

  const p4 = document.getElementById("val-panel-4");
  if (p4) p4.textContent = `Queue Size: ${currentState.log.scheduledEvents.length} scheduled events.`;

  const p5 = document.getElementById("val-panel-5");
  if (p5) {
    const now = currentState.meta.currentTime || new Date();
    const charts = [
      ["Morning", computeQuerentDelta(currentState.querent.morning, currentState, now)],
      ["Solar", computeQuerentDelta(currentState.querent.solar, currentState, now)],
      ["Lunar", computeQuerentDelta(currentState.querent.lunar, currentState, now)]
    ];
    const blocks = charts.map(([name, delta]) =>
      `<p style="color:var(--accent); margin-bottom:2px;"><strong>${name}</strong></p>` +
      listQuerentFacts(name, delta).map(f => `<p style="margin:0 0 2px 0;">${f}</p>`).join("")
    );
    blocks.push(
      `<p style="color:var(--accent); margin-bottom:2px;"><strong>Stochastic</strong></p>` +
      listStochasticFacts(currentState, now).map(f => `<p style="margin:0 0 2px 0;">${f}</p>`).join("")
    );
    p5.innerHTML = blocks.join("<hr style=\"border-color:var(--border-color); margin:6px 0;\">");
  }

  const p6 = document.getElementById("val-panel-6");
  if (p6) {
    const domainBlocks = FRONT_PAGE_DOMAINS.map(domain => {
      const omens = computeDomainOmens(domain, currentState);
      const facts = listDomainOmenFacts(domain, omens);
      return `<p style="color:var(--accent); margin-bottom:2px;"><strong>${facts[0]}</strong></p>` +
        facts.slice(1).map(f => `<p style="margin:0 0 2px 0;">${f}</p>`).join("");
    });
    p6.innerHTML = domainBlocks.join("<hr style=\"border-color:var(--border-color); margin:6px 0;\">");
  }
}

let sealdexInitialized = false;

function guideTable(headers, rows) {
  return `
    <table style="width:100%; border-collapse:collapse; font-size:12px; margin-bottom:10px;">
      <thead><tr style="border-bottom:1px solid var(--border-color); text-align:left; color:var(--text-muted);">${headers.map(h => `<th style="padding:2px 4px; font-weight:normal;">${h}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(r => `<tr style="border-bottom:1px solid var(--border-color);">${r.map(c => `<td style="padding:2px 4px;">${c}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>`;
}

function renderSealdexPanel() {
  const el = document.getElementById("sealdex-panel");
  if (!el) return;

  if (!sealdexInitialized) {
    const speciesRows = SPECIES.map(s => {
      const sig = SPECIES_SIGNIFICATION[s];
      const label = sig.secondary ? `${sig.primary} / ${sig.secondary}` : sig.primary;
      return [s, `${label} -- ${describeSpeciesSignification(sig)}`];
    });
    const temperamentRows = TEMPERAMENTS.map(t => [t, TEMPERAMENT_SIGNIFICATION[t]]);
    const modeRows = MODES.map(m => [m, MODE_SIGNIFICATION[m]]);
    const clanRows = CLANS.map(c => [c, CLAN_DIGNITY[c].domicile, CLAN_DIGNITY[c].detriment]);
    const chronotypeRows = Object.entries(LOCATION_SECT).map(([loc, sect]) => [loc, sect === "Day" ? "Day-type" : "Night-type"]);

    el.innerHTML = `
      <h2 style="border-bottom: 2px solid var(--accent); padding-bottom: 5px; font-size: 1.1rem; margin-top:0;">Sealdex</h2>
      <p style="font-size:13px; color:var(--text-muted); margin-top:-4px;">Seals have no names or lore -- only an optional appellation. Encounters are tracked automatically.</p>

      <details style="margin-bottom:12px; border:1px solid var(--border-color); border-radius:4px; padding:6px 10px;">
        <summary style="cursor:pointer; font-size:14px; color:var(--accent); font-weight:bold;">How to Read a Seal</summary>
        <div style="margin-top:6px;">
          <p style="font-size:12px; color:var(--text-muted); margin:0 0 4px 0;">Species -- what an appearance is about.</p>
          ${guideTable(["Species", "Means"], speciesRows)}

          <p style="font-size:12px; color:var(--text-muted); margin:0 0 4px 0;">Temperament -- the seal's own personality, regardless of where it goes or who it meets.</p>
          ${guideTable(["Temperament", "Personality"], temperamentRows)}

          <p style="font-size:12px; color:var(--text-muted); margin:0 0 4px 0;">Age -- the seal's current stage of life.</p>
          ${guideTable(["Age", "Reads as"], modeRows)}

          <p style="font-size:12px; color:var(--text-muted); margin:0 0 4px 0;">Placement -- each clan's one strong spot (Home Ground) and one weak spot (Hostile Ground); anywhere else, that clan is just on Neutral Ground.</p>
          ${guideTable(["Clan", "Home Ground", "Hostile Ground"], clanRows)}

          <p style="font-size:12px; color:var(--text-muted); margin:0 0 4px 0;">Chronotype -- Day-type or Night-type. A seal keeps to one or the other; showing up somewhere that matches is "In Rhythm," somewhere that doesn't is "Out of Rhythm." Mixed and Iceberg have no fixed chronotype -- they follow whichever seal is there.</p>
          ${guideTable(["Place", "Chronotype"], chronotypeRows)}

          <p style="font-size:12px; color:var(--text-muted); margin:0 0 4px 0;">Meeting -- when two seals are out at once, how their two places relate.</p>
          ${guideTable(["Meeting", "When"], [
            ["Together", "Same place"],
            ["Friendly", "Different places, same chronotype"],
            ["Tense", "Different places, opposite chronotype"],
            ["Apart", "Near Shore and Far Shore specifically"]
          ])}

          <p style="font-size:13px; margin:8px 0 0 0;"><strong>Company</strong> -- beyond Meetings, specific pairings and shared behaviour carry their own weight (rival clans grating on each other, shared behaviour putting two seals at ease). <strong>Strength</strong> and lifecycle say how big a deal an appearance is and where it sits in unfolding. <strong>Background</strong> -- tide, moon, sun, ice -- is the mood of the moment everything above gets read against.</p>
        </div>
      </details>

      <label style="font-size:14px; color:var(--accent); display:block; margin-bottom:2px;">Seal Number (1-${SEAL_COUNT})</label>
      <div style="display:flex; gap:4px; margin-bottom:8px;">
        <input type="number" id="sealdex-lookup" min="1" max="${SEAL_COUNT}" placeholder="e.g. 74" style="flex-grow:1; background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px;">
        <button class="btn btn-sm" id="sealdex-load">Look Up</button>
      </div>

      <div id="sealdex-identity" style="font-size:14px; margin-bottom:8px;"></div>

      <div id="sealdex-editor" class="hidden">
        <label style="font-size:14px; color:var(--accent); display:block; margin-bottom:2px;">Appellation</label>
        <input type="text" id="sealdex-appellation" placeholder="e.g. Stormwalker" style="width:100%; box-sizing:border-box; background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px; margin-bottom:8px;">

        <label style="font-size:14px; color:var(--accent); display:block; margin-bottom:2px;">Tags (comma-separated)</label>
        <input type="text" id="sealdex-tags" placeholder="e.g. calm, coastal" style="width:100%; box-sizing:border-box; background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px; margin-bottom:4px;">
        <div id="sealdex-tag-suggestions" style="display:flex; flex-wrap:wrap; gap:4px; margin-bottom:8px;"></div>

        <label style="font-size:14px; color:var(--accent); display:block; margin-bottom:2px;">Notes</label>
        <textarea id="sealdex-notes" rows="3" style="width:100%; box-sizing:border-box; background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px; margin-bottom:8px; font-family:inherit;"></textarea>

        <button class="btn btn-sm block-btn" id="sealdex-save">Save</button>
      </div>

      <h3 style="margin-top:16px; font-size:15px; border-top:1px solid var(--border-color); padding-top:8px;">Sealdex Stats</h3>
      <div id="sealdex-stats" style="font-size:13px;"></div>

      <h3 style="margin-top:16px; font-size:15px; border-top:1px solid var(--border-color); padding-top:8px;">Catalogue Search</h3>
      <p style="font-size:12px; color:var(--text-muted); margin:0 0 6px 0;">Every seal's Species, Temperament, Mode, Clan and Sex is fixed and knowable -- search the whole population of ${SEAL_COUNT}, not just who you've met.</p>
      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:6px; margin-bottom:6px;">
        <select id="cat-species" class="cat-filter" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px;"><option value="">Any Species</option>${SPECIES.map(s => `<option value="${s}">${s}</option>`).join("")}</select>
        <select id="cat-temperament" class="cat-filter" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px;"><option value="">Any Temperament</option>${TEMPERAMENTS.map(t => `<option value="${t}">${t}</option>`).join("")}</select>
        <select id="cat-mode" class="cat-filter" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px;"><option value="">Any Mode</option>${MODES.map(m => `<option value="${m}">${m}</option>`).join("")}</select>
        <select id="cat-clan" class="cat-filter" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px;"><option value="">Any Clan</option>${CLANS.map(c => `<option value="${c}">${c}</option>`).join("")}</select>
        <select id="cat-sex" class="cat-filter" style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px;"><option value="">Any Sex</option>${SEXES.map(s => `<option value="${s}">${s}</option>`).join("")}</select>
        <input type="text" id="cat-tag" class="cat-filter" placeholder="Tag contains..." style="background: var(--bg-primary); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px; border-radius: 4px;">
      </div>
      <label style="font-size:13px; display:flex; align-items:center; gap:6px; margin-bottom:8px;"><input type="checkbox" id="cat-show-all" class="cat-filter">Include seals I haven't met</label>
      <div id="sealdex-list" style="font-size:13px;"></div>
    `;
    sealdexInitialized = true;
  }
  renderSealdexList();
  renderSealdexStats();
}

function sealdexLookup(number) {
  const identityEl = document.getElementById("sealdex-identity");
  const editorEl = document.getElementById("sealdex-editor");
  if (!identityEl || !editorEl) return;

  if (!number || number < 1 || number > SEAL_COUNT) {
    identityEl.innerHTML = `<p style="color:#ef4444;">Enter a number between 1 and ${SEAL_COUNT}.</p>`;
    editorEl.classList.add("hidden");
    return;
  }

  const seal = generateSeal(number);
  const entry = sealDex[number] || {};
  const timesSeen = entry.timesSeen || 0;

  let historyHtml = `<p style="margin:2px 0 0 0; color:var(--text-muted); font-style:italic;">Never encountered yet.</p>`;
  if (timesSeen > 0) {
    const fmt = (iso) => new Date(iso).toLocaleDateString();
    const topLocation = entry.locationCounts
      ? Object.entries(entry.locationCounts).sort((a, b) => b[1] - a[1])[0][0]
      : null;
    historyHtml = `<p style="margin:2px 0 0 0; color:var(--text-muted);">Seen ${timesSeen} time${timesSeen === 1 ? '' : 's'} &middot; First: ${fmt(entry.firstSeen)} &middot; Last: ${fmt(entry.lastSeen)}${topLocation ? ` &middot; Usually at ${topLocation}` : ''}</p>`;
  }

  identityEl.innerHTML = `<p style="margin:0;"><strong>${formatSealName(seal)}</strong> <span style="color:var(--text-muted);">#${seal.number}</span></p><p style="margin:2px 0 0 0; color:var(--text-muted);">${seal.sex} ${seal.mode} &middot; ${seal.temperament} &middot; ${seal.clan} Clan</p>${historyHtml}`;

  document.getElementById("sealdex-appellation").value = entry.appellation || "";
  document.getElementById("sealdex-tags").value = (entry.tags || []).join(", ");
  document.getElementById("sealdex-notes").value = entry.notes || "";
  document.getElementById("sealdex-tag-suggestions").innerHTML = suggestedTagsForSeal(seal).map(word =>
    `<button type="button" class="tag-suggestion-chip" data-word="${word}" style="font-size:12px; padding:2px 8px; border-radius:12px; border:1px solid var(--border-color); background:var(--bg-primary); color:var(--text-muted); cursor:pointer;">+ ${word}</button>`
  ).join("");
  editorEl.dataset.sealNumber = number;
  editorEl.classList.remove("hidden");
}

function sealdexSave() {
  const editorEl = document.getElementById("sealdex-editor");
  const number = parseInt(editorEl.dataset.sealNumber, 10);
  if (!number) return;

  const appellation = document.getElementById("sealdex-appellation").value.trim();
  const tags = document.getElementById("sealdex-tags").value.split(",").map(t => t.trim()).filter(Boolean);
  const notes = document.getElementById("sealdex-notes").value;

  const existing = sealDex[number] || {};
  const hasManualData = appellation || tags.length > 0 || notes;
  const hasHistory = existing.timesSeen > 0;

  if (!hasManualData && !hasHistory) {
    delete sealDex[number];
  } else {
    sealDex[number] = { ...existing, appellation: appellation || null, tags, notes };
  }

  saveSealDex();
  renderSealdexList();
  renderSealdexStats();
  sealdexLookup(number);
  if (state) render(state, readEnvironment());
}

const CATALOGUE_RESULT_CAP = 80;

function renderSealdexList() {
  const el = document.getElementById("sealdex-list");
  if (!el) return;

  const speciesFilter = document.getElementById("cat-species")?.value || "";
  const temperamentFilter = document.getElementById("cat-temperament")?.value || "";
  const modeFilter = document.getElementById("cat-mode")?.value || "";
  const clanFilter = document.getElementById("cat-clan")?.value || "";
  const sexFilter = document.getElementById("cat-sex")?.value || "";
  const tagFilter = (document.getElementById("cat-tag")?.value || "").trim().toLowerCase();
  const showAll = document.getElementById("cat-show-all")?.checked || false;

  // Candidate pool: every met seal always; every seal 1..SEAL_COUNT
  // only when "include unmet" is checked -- met-only was the
  // original default behaviour, so an unfiltered fresh load looks
  // the same as before.
  const knownNumbers = new Set(Object.keys(sealDex).map(Number));
  const pool = showAll
    ? Array.from({ length: SEAL_COUNT }, (_, i) => i + 1)
    : Array.from(knownNumbers);

  const matches = pool.filter(num => {
    const seal = generateSeal(num);
    if (speciesFilter && seal.species !== speciesFilter) return false;
    if (temperamentFilter && seal.temperament !== temperamentFilter) return false;
    if (modeFilter && seal.mode !== modeFilter) return false;
    if (clanFilter && seal.clan !== clanFilter) return false;
    if (sexFilter && seal.sex !== sexFilter) return false;
    if (tagFilter) {
      const tags = sealDex[num]?.tags || [];
      if (!tags.some(t => t.toLowerCase().includes(tagFilter))) return false;
    }
    return true;
  });

  // Met seals first (most recently seen first, matching the
  // original list's order), then unmet ones by number.
  matches.sort((a, b) => {
    const aKnown = knownNumbers.has(a), bKnown = knownNumbers.has(b);
    if (aKnown && bKnown) return new Date(sealDex[b].lastSeen) - new Date(sealDex[a].lastSeen);
    if (aKnown !== bKnown) return aKnown ? -1 : 1;
    return a - b;
  });

  if (matches.length === 0) {
    el.innerHTML = `<p style="color:var(--text-muted); font-style:italic;">${showAll || speciesFilter || temperamentFilter || modeFilter || clanFilter || sexFilter || tagFilter ? "No seals match." : "No seals encountered yet."}</p>`;
    return;
  }

  const shown = matches.slice(0, CATALOGUE_RESULT_CAP);
  const rowsHtml = shown.map(num => {
    const seal = generateSeal(num);
    const entry = sealDex[num];
    const met = !!entry;
    const seenLabel = met && entry.timesSeen ? ` <span style="color:var(--text-muted);">(&times;${entry.timesSeen})</span>` : "";
    const unmetLabel = met ? "" : ` <span style="color:var(--text-muted); font-style:italic;">Unmet</span>`;
    return `<div class="sealdex-entry" data-seal-number="${num}" style="padding:4px 2px; border-bottom:1px solid var(--border-color); cursor:pointer;">${formatSealName(seal)} <span style="color:var(--text-muted);">#${num}</span>${seenLabel}${unmetLabel}</div>`;
  }).join("");

  const moreNote = matches.length > CATALOGUE_RESULT_CAP
    ? `<p style="color:var(--text-muted); font-style:italic; margin:4px 0 0 0;">+${matches.length - CATALOGUE_RESULT_CAP} more matching -- narrow your filters to see them.</p>`
    : "";

  el.innerHTML = rowsHtml + moreNote;
}

// Sealdex-wide stats -- how many of the catalogue you've actually
// met, broken down by clan and species, plus a couple of standout
// individual seals. Purely derived from sealDex + generateSeal, no
// new tracking.
function renderSealdexStats() {
  const el = document.getElementById("sealdex-stats");
  if (!el) return;

  const numbers = Object.keys(sealDex).map(Number);
  if (numbers.length === 0) {
    el.innerHTML = `<p style="color:var(--text-muted); font-style:italic;">No seals encountered yet.</p>`;
    return;
  }

  const metSeals = numbers.map(n => ({ num: n, seal: generateSeal(n), entry: sealDex[n] }));

  const countBy = (key) => {
    const counts = {};
    metSeals.forEach(({ seal }) => { counts[seal[key]] = (counts[seal[key]] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  };
  const clanCounts = countBy("clan");
  const speciesCounts = countBy("species");

  const mostSeen = metSeals.reduce((a, b) => (b.entry.timesSeen || 0) > (a.entry.timesSeen || 0) ? b : a);
  const longestKnown = metSeals.reduce((a, b) => new Date(b.entry.firstSeen) < new Date(a.entry.firstSeen) ? b : a);

  el.innerHTML = `
    <p style="margin:0 0 4px 0;">Met <strong>${numbers.length}</strong> of ${SEAL_COUNT} seals.</p>
    <p style="margin:0 0 4px 0; color:var(--text-muted);">By Clan: ${clanCounts.map(([k, v]) => `${k} (${v})`).join(", ")}</p>
    <p style="margin:0 0 4px 0; color:var(--text-muted);">By Species: ${speciesCounts.map(([k, v]) => `${k} (${v})`).join(", ")}</p>
    <p style="margin:0 0 4px 0; color:var(--text-muted);">Most seen: ${formatSealName(mostSeen.seal)} #${mostSeen.num} (&times;${mostSeen.entry.timesSeen || 0})</p>
    <p style="margin:0; color:var(--text-muted);">Longest known: ${formatSealName(longestKnown.seal)} #${longestKnown.num} (since ${new Date(longestKnown.entry.firstSeen).toLocaleDateString()})</p>
  `;
}

// Shows the named screen, hides the rest, and updates which
// bottom-tab-bar button reads as active. The five screens (and their
// content containers -- coast-viewport, sealdex-panel, notifications-
// viewport, observatory-panel, readings-panel) keep rendering every
// poll regardless of which is visible, same as the old side-panel
// scheme did; this only changes which one is shown.
function switchTab(name) {
  document.querySelectorAll(".tab-screen").forEach(el => el.classList.add("hidden"));
  document.getElementById(`screen-${name}`)?.classList.remove("hidden");
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-tab") === name);
  });
}

function setupUIEventListeners() {
  document.getElementById("bottom-tab-bar")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (btn) switchTab(btn.getAttribute("data-tab"));
  });

  const sealdexPanel = document.getElementById("sealdex-panel");
  sealdexPanel?.addEventListener("click", (e) => {
    if (e.target.id === "sealdex-load") {
      sealdexLookup(parseInt(document.getElementById("sealdex-lookup").value, 10));
    }
    if (e.target.id === "sealdex-save") {
      sealdexSave();
    }
    if (e.target.classList.contains("tag-suggestion-chip")) {
      const word = e.target.getAttribute("data-word");
      const tagsInput = document.getElementById("sealdex-tags");
      const existing = tagsInput.value.split(",").map(t => t.trim()).filter(Boolean);
      if (!existing.some(t => t.toLowerCase() === word.toLowerCase())) {
        tagsInput.value = [...existing, word].join(", ");
      }
    }
    const entry = e.target.closest(".sealdex-entry");
    if (entry) {
      const num = parseInt(entry.getAttribute("data-seal-number"), 10);
      document.getElementById("sealdex-lookup").value = num;
      sealdexLookup(num);
    }
  });

  sealdexPanel?.addEventListener("change", (e) => {
    if (e.target.classList.contains("cat-filter")) renderSealdexList();
  });
  sealdexPanel?.addEventListener("input", (e) => {
    if (e.target.id === "cat-tag") renderSealdexList();
  });

  document.getElementById("coast-viewport")?.addEventListener("click", (e) => {
    const tagBtn = e.target.closest(".tag-jump-btn");
    if (tagBtn) {
      const num = parseInt(tagBtn.getAttribute("data-seal-number"), 10);
      switchTab("sealdex");
      const lookupInput = document.getElementById("sealdex-lookup");
      if (lookupInput) lookupInput.value = num;
      sealdexLookup(num);
      return;
    }
    const card = e.target.closest(".emergence-card-slim");
    if (card) {
      const num = card.getAttribute("data-seal-number");
      switchTab("readings");
      document.getElementById(`reading-${num}`)?.scrollIntoView?.({ block: "start" });
    }
  });

  document.getElementById("readings-panel")?.addEventListener("click", (e) => {
    if (e.target.classList.contains("terminate-btn")) {
      forceResolveEmergence(state, e.target.getAttribute("data-emergence-id"));
      poll();
    }
  });

  document.getElementById("readings-panel")?.addEventListener("change", (e) => {
    if (e.target.id === "chart-simplify") {
      chartSettings.simplifyLines = e.target.checked;
      renderReadings(state, readEnvironment());
    }
    if (e.target.id === "chart-ice-tide") {
      chartSettings.showIceTideMarkers = e.target.checked;
      renderReadings(state, readEnvironment());
    }
    if (e.target.id === "chart-labels") {
      chartSettings.showLabels = e.target.checked;
      renderReadings(state, readEnvironment());
    }
    if (e.target.id === "chart-thickness") {
      chartSettings.lineThickness = parseFloat(e.target.value);
      renderReadings(state, readEnvironment());
    }
  });

  document.getElementById("journal-panel")?.addEventListener("change", (e) => {
    if (e.target.id === "journal-filter") {
      journalCategoryFilter = e.target.value;
      renderJournalPanel(state);
    }
  });

  const obs = document.getElementById("observatory-panel");
  obs?.addEventListener("change", (e) => {
    if (e.target.id === "obs-time-multiplier") {
      timeMultiplier = parseInt(e.target.value, 10);
      lastRealTime = Date.now();
    }
    if (e.target.id === "obs-stochastic-rate") {
      updateStochasticRate(state, parseInt(e.target.value, 10));
    }
    if (e.target.id === "obs-morning-time") {
      updateMorningSealTime(state, e.target.value);
    }
  });

  obs?.addEventListener("click", (e) => {
    if (e.target.id === "obs-manual-save") { saveState(state); poll(); }
    if (e.target.id === "obs-clear-save") { try { localStorage.removeItem("haulout_world_state"); } catch (err) {} location.reload(); }
    if (e.target.classList.contains("inject-btn")) {
      const category = e.target.getAttribute("data-category");
      forceCategorizedEmergence(state, category, document.getElementById("obs-seal-override").value);
      poll();
    }
  });
}

// Any string JSON.parse encounters that looks exactly like
// JSON.stringify(new Date()) output gets revived back into a real
// Date -- regardless of key name or nesting depth. Replaces the old
// approach of manually listing every field that happened to hold a
// Date (which already caused one real bug: applyIcyDilation's
// e.expires.getTime() crashed on reload because it wasn't on the
// list, even though it never showed up in a fresh-state boot test).
// A generic reviver means new nested Date fields -- like the
// querent snapshots -- are correct by construction, with nothing to
// remember to add here.
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function reviveDates(key, value) {
  return (typeof value === "string" && ISO_DATE_RE.test(value)) ? new Date(value) : value;
}

function saveState(s) { try { localStorage.setItem("haulout_world_state", JSON.stringify(s)); } catch(e){} }
// Defense-in-depth against exactly the bug that just crashed a real
// phone: the version-string check below only catches a stale save
// IF the version was actually bumped when the shape changed -- and
// that's a step a human or an AI can simply forget, which is
// exactly what happened. This checks the actual shape independent
// of the version string, so a structurally incompatible save gets
// discarded even if some future edit forgets to bump VERSION again.
function isStructurallyValidState(p) {
  return !!p && typeof p === "object"
    && typeof p.meta === "object" && p.meta !== null
    && typeof p.world === "object" && p.world !== null
    && Array.isArray(p.world.presences) && Array.isArray(p.world.activeEmergences)
    && typeof p.config === "object" && p.config !== null
    && typeof p.log === "object" && p.log !== null
    && Array.isArray(p.log.journal) && Array.isArray(p.log.notifications) && Array.isArray(p.log.scheduledEvents)
    && typeof p.querent === "object" && p.querent !== null
    && typeof p.dayStart === "object" && p.dayStart !== null;
}

function loadState() {
  try {
    const raw = localStorage.getItem("haulout_world_state");
    if (!raw) return createWorldState();
    const p = JSON.parse(raw, reviveDates);
    if (p.version !== VERSION || !isStructurallyValidState(p)) {
      console.warn("[HauloutUI] Saved state is incompatible with this version (version mismatch or shape check failed). Discarding.");
      return createWorldState();
    }
    return p;
  } catch(e) { return createWorldState(); }
}

// ============================================================
// STARTUP (Architecture Part 2 §5): data -> engine -> ui are all
// already defined above in this same script, in that order, so
// startup can be invoked directly with no load-order handshake.
// ============================================================
start();

