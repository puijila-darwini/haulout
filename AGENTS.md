# haulout

Working copy of HAULOUT (https://chessgas.neocities.org/haulout/), a pure-observation seal-watching sim built on a hidden classical astrology engine. Pulled 2026-09-09 from `small/ox/haulout-ox/` (ox-alpha's development copy, week of 2026-08-25) into standalone project `small/haulout/`.

Upstream site is the designer's sketch; this folder is where the app is developed toward an Android app with persistent state and scheduled notifications.

Source of truth for sync: **https://github.com/puijila-darwini/Haulout** (primary) + **https://chessgas.neocities.org/haulout/** (deployed). On 2026-09-09 sync check: `index.html` (root) pristine upstream reference matches both live `curl https://chessgas.neocities.org/haulout/` and `curl https://raw.githubusercontent.com/puijila-darwini/Haulout/main/index.html` — sha256 `6c11a5f64fd4080cc8f0a97cf2abe69183f3cad5d09e1031c2538ff115d25ca8`, 206 KB. No drift. `README.md` + `LICENSE` pulled from GitHub to local `small/haulout/`.

## State of the art (2026-08-25, intake from ox)

- Single-file app: `index.html` (~210KB) = data + engine + UI combined. Comment headers already draw module seams (data.js / haulout.js / ui.js).
- Engine fully deterministic from wall-clock time: FNV-1a -> mulberry32 seeded draws keyed by (decision, seal, time). Preserve for offline notification scheduling.
- Real astronomy: NOAA solar + Meeus lunar position/rise-set, validated to ~2 min. Don't touch without tests.

## Known issues (from ox review 2026-08-25)

1. Clock mixing: astronomy all-UTC but solarSeal() builds day-of-year from LOCAL time and isMatchingTime() compares local hours/minutes.
2. Moon phase shadow glyph filled with var(--sky-bottom) — couples glyph to background.
3. State vs determinism: full world persisted to localStorage while recomputable from seed. Target: Sealdex + watermark only durable.
4. Aspect system now wired (see progress log correction), Company excludes it deliberately.
5. Omen interpretation stage 3+4 done for domain omens; querent readings wired late 2026-08-25.

## Plan of record

1. Split into modules along comment seams; tests for pure layer (astro vs tables; catalogue counts).
2. Fix clock unification (UTC everywhere; local only at display).
3. Wire Aspect into Company/rendering (now done per correction).
4. Omen interpretation, two-stage deterministic (semantic scoring + surface grammar, seeded by sighting id).
5. Android port (Kotlin): pure engine verified against JS corpus; Room persistence (sealdex + watermark); AlarmManager 7-day batch; UI last.

## Conventions

- **Root `index.html` stays pristine upstream reference** — do not edit. Work happens in `src/` (split: `src/js/data.js`, `engine.js`, `ui.js`, `omens.js` + `src/index.html`).
- Tests: `node --test` (no framework) — 22 passing as of 2026-08-25.
- Server: `node server.js` serves `src/` on `127.0.0.1:8138` no-cache. Also check `http://127.0.0.1:8138` after changes.
- Scratch files: `~/ai/tmp/<task>/`, not here.

## Progress log

- 2026-08-25 (ox): Split into src/, 22 tests passing, solarSeal UTC fix, omens.js domain + querent readings wired.
- 2026-09-09: Pulled copy from `small/ox/haulout-ox/` → `small/haulout/` (`cp -a`). Verified sync with live Neocities haulout (hash match). Patched AGENTS.md for new path. Ready for standalone development.
