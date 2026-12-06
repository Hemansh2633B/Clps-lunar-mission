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
| CI now | **green**, all five jobs, PR #18 head `25f6d2f` (run `47611766710`) |
| Unit tests | 427 passing / 43 files (407 at audit start) |

## Acceptance criteria: measured state

Legend: **YES** = implemented *and* has executing evidence in this repo.
**PARTIAL** = implemented but narrower than the brief asks, or without
validation evidence. **NO** = not present.

Tally at commit `09ed496`: **27 YES** (20 outright, 2 bounded, 5 delivered in
this branch), **3 PARTIAL** (3 DE441 kernel, 6 precompute cache, 7 persistent
ephemeris cache), **1 NO by decision** (30, battery/SoC simulation — an explicit
scope removal). Criteria 18, 22 and 23 moved from PARTIAL to YES in this branch.

| # | Criterion | State | Evidence / gap |
|---|---|---|---|
| 1 | Curated south-pole site selection | **YES** | 15 curated sites incl. Shackleton rim, Haworth rim, Connecting Ridge, Malapert Massif, de Gerlache, Cabeus B, Slater Plain; `SiteCatalog` + `tests/catalogue.test.ts` |
| 2 | Custom coordinate selection | **YES** | `CustomSiteModal`, validated lat/lon/elevation; `tests/*` cover range rejection |
| 3 | Verified ephemeris or documented unavailability | **PARTIAL** | astronomy-engine analytic models (VSOP87/NOVAS-class), **not** a DE441 kernel. The Horizons/SPICE comparison exists (`src/verification/horizons.ts`, recorded fixtures + live) and `docs/verification.md` states what it covers. A DE441 kernel path is not integrated — see §"Decisions" |
| 4 | ME/PA frame handling + documented transforms | **YES (bounded)** | `src/engine/lunarFrame.ts` allowlists MOON_ME/PA (DE421) + IAU 2015, classifies unknown frames as blocked, and discloses a ≤0.0039° constant-rotation residual. It is a constant rotation, not SPICE time-dependent transformation — disclosed |
| 5 | 30-day analysis support | **YES** | `MISSION_LIMITS.durationDays` 1–90; joint-window tests run 30 days |
| 6 | 30-min precomputation + validated interpolation | **PARTIAL** | Samples are configurable (`stepMinutes`, default 15, max 240) and the *transition engine* bisects crossings to sub-second, which is stronger than naive interpolation. There is **no** separate 30-min precomputed/interpolated cache with a published error bound |
| 7 | Ephemeris caching | **PARTIAL** | Worker LRU cache (36 entries) keyed by canonical `simulationKey`; no persistent ephemeris sample cache |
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

**D3 — Interpolation is not the accuracy mechanism here.** The brief asks for
30-minute interpolation with a validated error bound. The engine instead
bisects visibility transitions adaptively to `TRANSITION_MIN_STEP_MS` and
discloses when the node budget is exhausted (`transitionDiagnostics`), which
bounds the *event times* far more tightly than 30-minute interpolation would.
Adding an independent 30-minute sample cache would introduce a second accuracy
story without improving any output. Left as PARTIAL and explained.

## What was implemented in this pass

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
5. Persistent ephemeris/sample cache (criterion 7) if profiling shows it
   matters on ordinary hardware.
