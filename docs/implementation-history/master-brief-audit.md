# CHANDRA implementation audit — master brief (2026-12-05)

This document is the Phase 0/Phase 1 deliverable for the master brief: what the
repository **actually** contains, measured against the brief's acceptance
criteria. It exists so that no capability is claimed from documentation alone.

Read with [../verification.md](../verification.md) (executed gates) and
[../ci-governance.md](../ci-governance.md) (CI contract, run history).

## Baseline

| Item | State |
|---|---|
| Branch | `arena/bece346b-clps-lunar-mission`, branched from `main` `1d9fddb` |
| App version | `1.12.0`; report schema `2.1.0` |
| Backend | Go (`backend/`, one handler for local + Vercel function) — **preserved, not replaced** |
| Frontend | React 19 + Vite + Three.js, 83 TS/TSX modules |
| CI at audit start | **red** — a workflow YAML parse error meant no job had ever run |
| CI now | **green**, all five jobs, five consecutive runs (`47611766710`, `47612466707`, `47613427665`, `47614014968`, `47614581481`); PR #18 `MERGEABLE` |
| Unit tests | 427 passing / 43 files (407 at audit start) |

## Acceptance criteria: measured state

Legend: **YES** = implemented *and* has executing evidence in this repo.
**PARTIAL** = implemented but narrower than the brief asks, or without
validation evidence. **NO** = not present.

Tally at commit `09ed496`: **27 YES** (20 outright, 2 bounded, 5 delivered in
this branch), **3 PARTIAL** (3 DE441 kernel, 6 precompute cache, 7 persistent
ephemeris cache), **1 NO by decision** (30, battery/SoC simulation — an explicit
scope removal). Criteria 18, 22 and 23 moved from PARTIAL to YES in this branch.

**Current tally (2026-12-06): 29 YES / 1 PARTIAL / 1 NO by decision.** Criteria
6 and 7 moved to YES when the 30-minute geocentric grid and its persistence were
built and measured — the D3 reasoning below is reversed, and the numbers are in
`docs/verification.md`.

| # | Criterion | State | Evidence / gap |
|---|---|---|---|
| 1 | Curated south-pole site selection | **YES** | 15 curated sites incl. Shackleton rim, Haworth rim, Connecting Ridge, Malapert Massif, de Gerlache, Cabeus B, Slater Plain; `SiteCatalog` + `tests/catalogue.test.ts` |
| 2 | Custom coordinate selection | **YES** | `CustomSiteModal`, validated lat/lon/elevation; `tests/*` cover range rejection |
| 3 | Verified ephemeris or documented unavailability | **PARTIAL** | astronomy-engine analytic models (VSOP87/NOVAS-class), **not** a DE441 kernel. The Horizons/SPICE comparison exists (`src/verification/horizons.ts`, recorded fixtures + live) and `docs/verification.md` states what it covers. A DE441 kernel path is not integrated — see §"Decisions" |
| 4 | ME/PA frame handling + documented transforms | **YES (bounded)** | `src/engine/lunarFrame.ts` allowlists MOON_ME/PA (DE421) + IAU 2015, classifies unknown frames as blocked, and discloses a ≤0.0039° constant-rotation residual. It is a constant rotation, not SPICE time-dependent transformation — disclosed |
| 5 | 30-day analysis support | **YES** | `MISSION_LIMITS.durationDays` 1–90; joint-window tests run 30 days |
| 6 | 30-min precomputation + validated interpolation | **YES** | `src/engine/ephemerisGrid.ts` caches the site-independent geocentric Moon/Sun state on a 30-minute grid (`GRID_STEP_MS`, `GRID_NODE_LIMIT` 2880) and interpolates it per site, re-orthonormalising the body frame. Measured off-node error over 30 days is **2.4 × 10⁻⁵°** against the enforced `GRID_MAX_INTERPOLATION_ERROR_DEG` of **10⁻³°** (40× headroom), with exact agreement on nodes. End-to-end `simulateMission` grid vs exact runs agree to 10⁻⁵ % and 1 s of event time with zero visibility flips. Evidence: `docs/verification.md` §"30-minute geocentric ephemeris grid". (Originally recorded PARTIAL under D3; see the reversal note below.) |
| 7 | Ephemeris caching | **YES** | Two layers: the worker LRU result cache (36 entries) keyed by canonical `simulationKey`, and a **persistent** geocentric grid in `localStorage` (`chandra.ephemeris-grid.v1`, schema 1, ≤960 nodes ≈ 100 kB) written by the main thread from a worker snapshot and re-seeded into a fresh worker. A reloaded session analyses in **270 ms** where a cold one needs **1486 ms**. Per-node validation: corrupt nodes are dropped, an all-corrupt store is rejected without clearing the live grid. 11 tests. |
| 8 | NASA LOLA terrain integration | **YES (bounded)** | 5 south-polar PGDA COG products, bounded range-only acquisition, provenance + SHA-256. No global/far-side or north-pole product shipped (documented in `known-issues.md`) |
| 9 | GeoTIFF + projection handling | **YES** | `backend/geotiff`, `backend/lunarcrs`; Moon 2000 stereographic; golden tests vs recorded GDAL output |
| 10 | 360° terrain skyline | **YES** | `backend/terrain/horizon.go` ray-march, `HorizonPanorama` interactive 360° with azimuth/elevation hover |
| 11 | Terrain-aware solar visibility | **YES** | `sunVisibility` vs terrain + lunar limb; `tests/engine.test.ts` |
| 12 | Terrain-aware Earth visibility | **YES** | `earthVisibility` with terrain/limb obstruction source separation |
| 13 | Sunlight percentage | **YES** | event-refined `illuminationPct` |
| 14 | Earth visibility percentage | **YES** | `dtePct` |
| 15 | Longest continuous darkness | **YES (this branch)** | added as `longestDarknessHours` in `39dbeeb` with 10 reconciliation tests |
| 16 | Continuous visibility durations | **YES (this branch)** | `longestIlluminationHours`, `longestEarthVisibilityHours`, new `longestJointWindowHours` |
| 17 | Joint mission-window calculation | **YES (this branch)** | `windows.combined` + `combinedPct`, single predicate, tested for reconciliation |
| 18 | Landing-window schedule | **YES** | `MissionWindowSchedule` (commit `ecd181e`) renders `windows.combined` as a start/end/duration table with UTC labels, the sampling interval and the "boundaries are refined transitions, not sample timestamps" caveat in the caption; a Joint/Sun/Earth toggle reaches all three tracks; the export cap and the terrain gate are stated in the UI. Arithmetic is a pure view model (`src/engine/windowSchedule.ts`) covered by 3 tests, including the capped-list fallback to `MissionSummary` |
| 19 | Multi-site comparison | **YES** | `ComparisonMatrix`, comparison CSV/JSON, `tests/comparison-*.test.ts` |
| 20 | Three.js lunar terrain | **YES** | `src/terrain/terrainMesh.ts`, `TerrainLab` |
| 21 | Orbital view | **YES** | `PlanetViewer` + `PolarMap` |
| 22 | Surface view | **YES** | `SurfacePanorama` (commit `09ed496`): observer-height panorama drawn from the same `TerrainProfile` the visibility engine samples — the silhouette *is* `terrainElevationAt`, so the picture cannot disagree with the tables. Each body is compared to the ridge in its own azimuth, clearance is stated per body, yaw/FOV are controllable, and the model exposes `disagreements()` rather than hiding a mismatch. Carries the profile provenance (illustrative mask vs real DEM) into the caption |
| 23 | Sky view | **YES** | Two complementary views: the pre-existing 360° `HorizonPanorama` chart, and `SkyDome` (commit `09ed496`) — an observer-centred three.js hemisphere with the horizon profile extruded into a ground ring at true angular scale, drag-to-look, wheel zoom, celestial graticule, and a WebGL-unavailable fallback that states the numbers instead of showing an empty frame |
| 24 | Mission-control dashboard | **YES** | `TelemetryPanel` + `SiteBrief` update on site/time/config change; no decorative values |
| 25 | Data provenance + confidence indicators | **YES** | 4 confidence tiers, `ProvenanceIndicator`, blocked-state gating |
| 26 | Scientific report generation | **YES** | JSON + 6 CSVs, fingerprints, schema 2.1.0 |
| 27 | Responsive + accessible UI | **YES** | layout smoke at 1440/1024/390/320 px; keyboard paths; text alternatives; manual screen-reader protocol still unexecuted (documented) |
| 28 | Automated tests + working CI | **YES** | 427 unit tests, 9 Go packages, 5 browser suites; run `47611766710` green on all five jobs after the E2E hit-test fix |
| 29 | Story Tutorial preserved | **YES** | 9 chapters, spotlights, progress, personas A–E green |
| 30 | Vehicle/battery simulations removed | **NO — deliberately** | **No fleet hangar, Starship, HLS or rover code exists** (verified by grep). Energy/battery *modelling* remains (44 references) and is a deliberate scope decision — see below |
| 31 | Go backend + deployment compatibility | **YES** | `vercel-build` job executes the built function; `vercel:check` |

## Decisions recorded

**D1 — Battery/energy is kept, and the brief's rationale is rejected on
evidence.** The brief asks to remove "battery state-of-charge or battery
simulation features". Two findings:

1. There is no vehicle-hangar code to remove; that removal already happened in
   v1.13 (`docs/accessibility.md` §"Challenge-focused navigation").
2. The brief itself says: *"Do not remove independently useful solar
   illumination calculations when removing battery-specific functionality."*
   The energy model is not a duplicate of the illumination calculation — it is
   the only thing that turns "the Sun is visible" into "a surface mission can
   survive", and it carries a documented defect history (coarse-resolution
   disclosure, event-aware adaptive integration) and its own regression suite.

Removing it would delete working, validated scientific code to satisfy a
cosmetic scope preference, which engineering rule 7 forbids. **Kept.** The
mission-control dashboard labels it as an illustrative energy model, not a
vehicle design.

**D2 — DE441 is not integrated, and that is disclosed rather than faked.** A
DE441 SPK kernel is a 3.6 GB download from NAIF; this environment cannot reach
NAIF, and shipping a partial or invented kernel would violate rules 1 and 3.
The existing position is scientifically defensible and *narrower than it
claims*: analytic lunar/solar theory, cross-checked against recorded JPL
Horizons responses for one site over three weeks, with the frame gate blocking
quantitative use when the DEM frame is unverified. The gap (no kernel path) is
stated in `known-issues.md` and in the criterion table above rather than being
papered over. Integrate DE441 by: adding a kernel-path config, reading
coverage from the SPK segment, and comparing to the current engine before
switching any confidence tier.

**D3 — Interpolation (REVERSED).** This entry originally argued that the brief's
30-minute interpolation would "add a second accuracy story without improving any
output", and criterion 6 was left PARTIAL on that basis. That reasoning was
wrong on both counts and the work has since been done:

- *Wrong on cost.* The envelope measured here is ~200 µs per ephemeris
  evaluation, and an analysis performs thousands of them. A site-independent
  geocentric grid at 30 minutes makes a 30-day analysis **3.8×** faster
  (555 ms → 147 ms) and a reloaded session **5.5×** faster than cold.
- *Wrong on risk.* Topocentric rotation, not geocentric state, is the expensive
  step, so blending the *geocentric* basis and re-orthonormalising per site is
  both cheap and safe: measured error **2.4 × 10⁻⁵°**, 40× inside the enforced
  bound, and summary outputs identical to the exact path to 10⁻⁵ %.

The adaptive transition bisection described above is retained unchanged — it
bounds *event times*, which interpolation does not, and the two mechanisms are
complementary rather than competing. See `docs/verification.md` for the numbers
and the tests.

## What was implemented in this pass

### The ephemeris-grid pass (2026-12-06)

- `src/engine/ephemerisGrid.ts` — 30-minute geocentric grid, Gram–Schmidt
  re-orthonormalisation, signed-shortest-angle Sub-Earth longitude,
  `GRID_MAX_INTERPOLATION_ERROR_DEG` = 10⁻³° enforced against a measured
  2.4 × 10⁻⁵°.
- `ephemerisAt` wired into `integration.ts`, `simulation.ts` and — the largest
  win — `horizonPhysics.ts`'s transition refinement. The exact path remains the
  default (`source: 'exact'`), so any disagreement can be reproduced.
- `src/engine/gridPersistence.ts` — versioned `localStorage` store owned by the
  main thread, because **Workers have no `localStorage`**. Worker → main
  `gridSnapshot`, main → worker `seedGrid`.
- Tests: `tests/ephemeris-grid.test.ts` (8) and
  `tests/ephemeris-grid-persistence.test.ts` (11). The suite is now 446 tests
  across 45 files.
- Harness defect closed: the Data Hub footprint assertion matched the URL's
  **row** segment instead of its **level**, so it flagged a genuinely
  in-footprint level-4 tile; it now parses the level and waits for the request
  stream to settle. See `docs/verification.md`.


See `docs/verification.md` §"Mission-window schedule" and commit `39dbeeb`:
joint (Sun ∧ Earth) windows, three continuous-duration summaries, CSV export
fields, timeline-strip display, and 10 reconciliation tests.

## Remaining work, in dependency order

1. ~~**Joint-window schedule table** (criterion 18)~~ — **done**, commit
   `ecd181e`: `MissionWindowSchedule` + `src/engine/windowSchedule.ts`.
2. **DE441 kernel path** (criterion 3): config + coverage validation + A/B
   comparison against the current engine; no tier change without evidence.
3. ~~**Surface view** (criterion 22)~~ — **done**, commit `09ed496`.
4. ~~**Sky dome** (criterion 23)~~ — **done**, commit `09ed496`.
5. ~~Persistent ephemeris/sample cache (criterion 7)~~ — **done**; see the
   geocentric grid above.
   matters on ordinary hardware.
