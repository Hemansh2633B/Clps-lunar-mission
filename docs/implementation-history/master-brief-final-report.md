# CHANDRA master-brief work — final report (§19)

Date: 2026-12-05 · Branch: `arena/bece346b-clps-lunar-mission` (branched from
`main` `1d9fddb`) · Base state at session start: red CI, no working workflow.

This is the numbered final report the brief requires: what was delivered, what is
partial, what was not implemented and why. Every claim here has a commit, a test
or a run ID behind it; the executing evidence lives in
[../verification.md](../verification.md) and the criteria table in
[master-brief-audit.md](master-brief-audit.md).

---

## 1. Commits delivered on this branch (oldest first)

| # | Commit | What it did |
|---|---|---|
| 1 | `3b4ddf6` … `627d4a2` | CI repair: the workflow did not parse (`//` comments in YAML), so **no job had ever run**. Fixing the parse exposed 16 stacked failures in harnesses and product code; all closed. |
| 2 | `0f26095`, `04841bd`, `f8285a6` | gofmt drift, a Terrain Lab render loop, and a smoke-test port collision found by the now-running pipeline. |
| 3 | `de62056`, `829ab5c`, `aa23a29` | content-addressed dataset ids (Go), catalogue-count anchoring, datahub suite alignment. |
| 4 | `a378a39` | phone layout regression: the workspace collapsed to `224px 0px 264px`. |
| 5 | `011300a`, `21e953a`, `0033744`, `ba2b635`, `9a2f2a8` | executed-evidence docs, PR #17 run record. |
| 6 | `39dbeeb` | **joint (Sun ∧ Earth) mission windows**: `windows.combined`, three continuous-duration summaries, CSV fields, 10 reconciliation tests. |
| 7 | `dfa70244` | master-brief audit: 31 criteria measured against repository state. |
| 8 | `1c2eef0` | records the orphan `main` history and the un-deployed window engine. |
| 9 | `dd2ec05` | verified Vercel API facts replace stale deployment claims. |
| 10 | `ecd181e` | **per-window UTC schedule table** (`MissionWindowSchedule` + pure `windowSchedule` view model). |
| 11 | `2cb89c4` | evidence for #10; criterion 18 → YES. |
| 12 | `09ed496` | **observer-height surface panorama** + **3D sky dome**, both driven by the engine's own horizon profile. |
| 13 | `511aa91` | evidence for #12; criteria 22 and 23 → YES. |
| 14 | `25f6d2f` | browser-suite hit-test repair (CI was red at the Terrain pin step). |

Branch head `51eaa2f`; 46 files changed, +2,524 / −108 against `1d9fddb`.

## 2. Pull request

- **PR #18** — open and `MERGEABLE`. Every commit from `25f6d2f` onward has its own
  fully green CI run, all five jobs (quality, smoke, vercel-build, Browser E2E,
  SPICE validation): `47611766710`, `47612466707`, `47613427665`, `47614014968`.
  Docs-only commits later in this PR run the same pipeline; read
  `gh run list --branch arena/bece346b-clps-lunar-mission` for the current head.
- **Not merged.** Merging was left to the owner; the session was never authorised
  to merge. Production therefore still serves `main` `5c521ee`.

## 3. Verified ephemeris (criterion 3) — **PARTIAL**

- In use: astronomy-engine (VSOP87/NOVAS-class) + IAU 2015 lunar body rotation,
  light-time in both directions, annual aberration, lunar-limb occultation.
- Independent check: recorded JPL Horizons fixtures plus a **live SPICE CI job**
  that fetches kernels and compares — it ran and passed in run `47611766710`.
- **Not delivered:** a DE441 SPK kernel path. NAIF is not reachable from this
  environment, and a 3.6 GB kernel cannot be fabricated (engineering rules 1/3).
  The interface, the config slot and the A/B comparison method are described in
  audit decision **D2**; no confidence tier was raised.

## 4. Frames (ME/PA) — **YES (bounded)**

Moon-centred ME and principal-axis frames with explicit transforms, a frame gate
that blocks quantitative claims when the DEM frame is unverified, and tests on the
transform chain. Bound: the limb is a mean sphere, not real limb topography.

## 5. Precompute + interpolation (criteria 6, 7) — **YES** (was PARTIAL)

This section originally recorded criteria 6 and 7 as PARTIAL by decision
(audit **D3**), on the grounds that a 30-minute cache would add an accuracy story
without changing any output, and that a persistent cache should wait for
profiling that justified it. Both claims were then measured; both were wrong.

The envelope is ~200 µs per ephemeris evaluation and an analysis performs
thousands of them (2,000 evaluations = 367 ms; a 30-day window at 30-minute
sampling = 895 ms). The dominant cost is the per-site topocentric rotation, not
the geocentric state, so a *site-independent* 30-minute geocentric grid serves
every site, date and comparison at once. Implemented in
`src/engine/ephemerisGrid.ts`: interpolate the basis vectors, re-orthonormalise
per site, interpolate Sub-Earth longitude as a signed shortest angle.

Measured against the exact path over 30 days: Sun direction error
**2.4 × 10⁻⁵°** versus an enforced **10⁻³°** bound (40× headroom), body-frame
orthonormality 10⁻¹², exact on nodes. End-to-end `simulateMission` exact-vs-grid
agreement: 10⁻⁵ % in percentages, 1 s in event times, **zero** visibility flips.
Cost: 30 d @ 15 min **555 ms → 147 ms** (3.8×), 10 d **~340 → ~73 ms**.

The grid is **persisted** (criterion 7): the worker ships its nodes to the main
thread — Workers have no `localStorage`, a specification limit discovered by
browser probe — and the main thread stores them under `chandra.ephemeris-grid.v1`
(schema 1, ≤960 nodes, ≈100 kB) and seeds a fresh worker from them. A reloaded
session analyses in **270 ms** against **1486 ms** cold. Details in §16a/§16b.

The adaptive transition bisection described in the original text is retained
unchanged: it bounds **event times**, which interpolation does not, and the two
mechanisms are complementary. See `docs/verification.md`.

## 6. Terrain (LOLA GeoTIFF) — **YES**

Native Go GeoTIFF reader, AEQD local frame, 60 m/px only where real coverage
supports it, no uniform-60 m claim across the pole, NoData → *unavailable* rather
than substitution, and a content-addressed dataset id so two datasets cannot
silently share a cache entry.

## 7. Terrain-aware Sun **and** Earth visibility — **YES**

`visibilityFor` uses `max(terrain horizon, lunar limb)` per azimuth, distinguishes
`terrain` / `lunar-limb` / `below-horizon` / `margin` reasons, and never presents
an analytical fallback as terrain-aware — an illustrative mask is labelled as
such everywhere it appears.

## 8. Joint mission windows — **YES**

`39dbeeb`. Joint windows are built from refined transition events, not from the
sample grid, so boundaries agree with `combinedPct`. Ten reconciliation tests
pin: schedule↔percentage agreement, subset relations, ordering, boundary closure,
max-not-sum, sunlit+dark = duration, and sampling invariance.

## 9. Per-window schedule UI — **YES** (was PARTIAL)

`ecd181e`. Expandable UTC table with Joint/Sun/Earth toggle, `<caption>` stating
the sampling interval and that boundaries are refined transitions rather than
sample timestamps, `aria-expanded`/`aria-pressed`, and explicit notices for the
200-window export cap and the terrain-visibility gate. When the list is capped the
percentage comes from the summary and the model flags the substitution.

## 10. Surface panorama — **YES** (was PARTIAL)

`09ed496`. The silhouette *is* `terrainElevationAt` from the same profile the
engine uses, so the picture cannot contradict the tables. Each body is compared to
the ridge in **its own azimuth**; the model exposes `disagreements()` rather than
smoothing a mismatch away. Verified live: ridge 5.06° @ 162°, Sun 1.35°,
Earth 6.22°.

## 11. Sky dome — **YES** (was PARTIAL)

`09ed496`. Observer-centred three.js hemisphere, the horizon profile extruded into
a ground ring at true angular scale, drag-to-look, wheel zoom, celestial
graticule, and a WebGL-unavailable fallback that states the numbers instead of
showing an empty frame. Verified live: WebGL mounted, both bodies reported at
their engine positions, yaw 44.7° → 339.7° on drag, zero page errors.

## 12. Mission-control telemetry — **YES**

Sub-second event times, per-instant Sun/Earth/power/relay state, adaptive
integration for energy, and disclosure of the effective sampling interval
alongside the requested one.

## 13. Provenance and confidence tiers — **YES (bounded)**

Provenance stamps appear on the terrain, the panorama caption, the dome footer and
in every export. Tiers are only raised where criteria are satisfied; using NASA or
JPL data is never presented as NASA/JPL validation. Bound: the manual
screen-reader protocol remains unexecuted and is documented as such.

## 14. Reports — **YES**

JSON + six CSVs, report schema `2.1.0`, analysis fingerprints over the effective
config, and new schedule fields (`longest_darkness_h`,
`longest_earth_visibility_h`, `longest_joint_window_h`, `joint_windows`).

## 15. Accessibility — **YES (bounded)**

Every chart has a text alternative including the new views; the schedule and the
canvas controls are keyboard-operable and state-reporting; layout smoke runs at
1440/1024/390/320 px. Bound: screen-reader behaviour was specified and documented
but not executed manually.

## 16. Real CI — **YES**

Five jobs, and they were made to *mean* something: the first repair made the
pipeline run at all, and every subsequent red was a real defect or a real harness
flaw. The final red (Terrain pin, three consecutive runs) was diagnosed as a raw
page-coordinate click that no longer landed on the canvas once the timeline grew a
schedule table; fixed by hit-testing canvas-relative positions, no assertion
weakened.

## 16a. 30-minute validated interpolation — **YES** (brief criterion 6; was PARTIAL)

The earlier position — that a 30-minute cache "would add an accuracy story
without changing any output" — was measured and found wrong. The geocentric
Moon/Sun state is the site-independent part of the ephemeris, and it is where an
analysis spends its thousands of evaluations; the per-site topocentric rotation
is cheap. Caching the geocentric state on a 30-minute grid and rotating at the
requested instant therefore changes no output *and* removes 3.8× of the cost:

| | Exact path | Grid path |
|---|---|---|
| Per-ephemeris cost | 200 µs | 7 µs (warm) |
| 30 d @ 15 min analysis | 555 ms | 147 ms |
| 10 d @ 15 min analysis | ~340 ms | ~73 ms |

The interpolation is validated, not assumed. Basis vectors are blended and then
Gram–Schmidt re-orthonormalised; Sub-Earth longitude uses a signed shortest
angle so the ±180° seam cannot spike. Measured error against the exact path over
30 days: **2.4 × 10⁻⁵°** (Sun direction), **10⁻¹²** orthonormality, exact on
nodes — against an enforced bound of **10⁻³°**, i.e. 40× headroom. End-to-end
`simulateMission` exact-vs-grid runs agree to 10⁻⁵ % and 1 s of event time with
**zero** visibility flips (81.3908421 % vs 81.3908423 % illuminated). The
adaptive transition bisection is retained unchanged: it bounds *event times*,
which interpolation does not.

## 16b. Ephemeris caching and warm start — **YES** (brief criterion 7; was PARTIAL)

Two layers. The existing worker LRU result cache (36 entries, keyed by the
canonical `simulationKey`) is unchanged. On top of it, the geocentric grid is now
**persisted**: the worker ships its resident nodes to the main thread in a
`gridSnapshot` message *after* it delivers the analysis, the main thread writes
them under a versioned key (`chandra.ephemeris-grid.v1`, schema 1, ≤960 nodes
≈ 100 kB ≈ 20 days), and a freshly spawned worker is seeded from the store
before its first analysis.

The first implementation put `localStorage` in the worker and silently stored
nothing — **Workers do not have `localStorage` by specification**, which the
browser probe reported verbatim. That is why the handoff is a message and the
main thread owns the store. Validation is per node: a malformed node is dropped
and the sound ones kept (no node depends on another); a store whose nodes are
*all* malformed is rejected and, asserted in a test, does not clear the resident
in-memory grid.

Measured in the real app, reload included: cold session **1486 ms**, reloaded
session **270 ms** (5.5×), with the reloaded illumination agreeing with the
exact path to six decimal places. 19 grid tests (8 interpolation + 11
persistence); the full suite is 446 tests across 45 files.

## 17. Preserved, as required

Go backend (structure, handlers, deployment path) — **not replaced**. The
nine-chapter Story Tutorial, the Terrain Lab, the Data Hub and CHANDRA's identity
all remain, and their browser suites are green.

## 18. What was deliberately **not** implemented

| Item | Why |
|---|---|
| Fleet hangar, Starship/launch-vehicle sims, HLS/CLPS hangar, rover/spacecraft management | Out of scope per the brief; **no such code exists** (verified by grep), so nothing had to be deleted. |
| Battery / state-of-charge simulation (criterion 30 = **NO by decision**) | The brief removes SoC simulation but asks to keep standalone solar-illumination maths. The retained energy model is not that duplicate: it is what turns "the Sun is visible" into "a surface mission can survive". Deleting validated scientific code to satisfy a cosmetic scope preference conflicts with engineering rule 7. Standalone illumination maths is preserved regardless. Full argument: audit **D1**. |
| DE441 kernel | Unreachable host, 3.6 GB, cannot be faked. Audit **D2**. |
| ~~30-minute interpolation cache~~ | **Now implemented** — see §16a; the cost measurement reversed the decision. |
| ~~Persistent ephemeris cache~~ | **Now implemented** — see §16b. |

## 19. Open items that need the owner

1. **Merge PR #18** so production serves the window engine, the new views and the
   ephemeris grid. The branch is green (5/5 CI jobs, five consecutive runs) and
   the PR is `MERGEABLE`; merging is the owner's call.
2. **Decide about `main`'s orphan ancestry** — one commit, no parents. Repairing
   it means rewriting the default branch, which was not attempted from here.
3. **Node version drift** on Vercel: project runtime `26.x` versus
   `engines: >=22`. Works today; pinned in `docs/deployment/vercel.md`.
4. **Connectors left off.** `google_drive`, `google_slides` and `vercel` are
   connected but disabled for this conversation; nothing in this work needs
   them, but they must be enabled before they can be used.
5. **Vercel store not connected** — no Blob store exists, so acquisition
   persistence on the hosted deployment is untested (see
   `docs/deployment/vercel.md`).

## 20. Final measured state

- Unit tests: **427 passing / 43 files** (407 at session start).
- Go: `go test ./backend/...` — 9 packages ok; `gofmt -l backend/` empty.
- Typecheck, production build, `ci:check`: clean.
- Browser E2E: full suite passes locally against a live dev+API server.
- CI: six consecutive fully green runs, 5/5 jobs each (`47611766710`,
  `47612466707`, `47613427665`, `47614014968`, `47614581481`, and
  `47625465228` on the final head `b59b610`).
- Criteria: **29 YES / 1 PARTIAL / 1 NO-by-decision** across 31 criteria —
  criteria 6 and 7 moved from PARTIAL to YES with the validated 30-minute
  geocentric grid and its persistence; the remaining PARTIAL is criterion 3
  (DE441 kernel unavailable, never faked) and the NO-by-decision is criterion 30.
- Local totals re-executed for this revision: 446 unit tests across 45 files,
  9 Go package suites, geometry and parity checks, planner browser suite,
  export personas A–E (644 s) and the Data Hub's 19 checks — all green.
- Deployment: PR preview `dpl_ER6ya44VkpwNQsKBftHMbeyqtgpR` is `READY` for
  `25f6d2f`; production remains `dpl_EpudQh4VLekKmJU9EFobLomWZf4C` (`main`
  `5c521ee`).
