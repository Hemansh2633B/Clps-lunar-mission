# CI governance · CHANDRA

**Last verified:** 2026-12-05. The current five-job CI contract is recorded in
**§10**, which supersedes §8. §9 records the last branch-push result observed
before the workflow parse failure. Historical sections are kept for context, but
§10 is authoritative for the current job inventory, check names and local
commands. This document records the CI contract, verified action pins, and owner
configuration actions. Claims here are limited to what was actually verified via
GitHub Actions and the GitHub API.

## 1. Required checks (owner action needed)

The current workflow defines **five** jobs. For pull requests to `main`, the
owner should require **all five** by their exact check names (also listed in §10):

1. `Typecheck · build · unit · geometry · native backend · parity`
2. `Live-endpoint smoke test (health, config, Horizons, LOLA, imagery)` —
   starts the dev stack, then exercises `/api/health`, `/api/config`, one
   Horizons query, one LOLA dry-run plan and imagery-layer availability.
3. `Vercel build output (Go function executed locally)`
4. `Browser E2E (mission · terrain · space · onboarding · data hub)` — includes
   the responsive layout smoke plus planner, tutorial, scientific-export, and
   data-feature Playwright suites.
5. `Independent SPICE validation (fetched kernels)` — runs on pull requests,
   manual dispatches, and pushes to `main`; it is intentionally skipped on
   pushes to non-main branches.

**Branch-protection status (verified 2026-11-07; re-checked for v1.10 and
v1.11 — still `protected: false`, still owner action outstanding):**
- `GET /repos/Hemansh2633B/Clps-lunar-mission/branches/main` reports
  `protected: false` (v1.11 re-read; the rename has not happened).
- The branch-protection API returns **403 "Resource not accessible by
  integration"** for this environment's token, so protection can be neither
  enabled nor read in detail from here. **No claim is made that protection is
  enabled.** The owner must enable it manually:
  Settings → Branches → Add rule for `main` → "Require status checks to pass
  before merging" → add the three exact names above (they appear in the picker
  after the first PR run) → optionally "Require branches to be up to date".

## 2. Action pins (verified via `releases/latest` + commit API, 2026-11-07)

All actions are pinned to full commit SHAs with the version as a comment:

| Action | Version | SHA |
|---|---|---|
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.1.0 | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
| `actions/setup-python` | v7.1.0 | `6d4fd22b20465ccc0f7354476588e8df7c9ca0e0` |
| `actions/upload-artifact` | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |

These replace the deprecated floating `@v4`/`@v5` majors used through v1.8.
To update: re-query `repos/<action>/releases/latest`, resolve the tag to a
commit SHA, update both the SHA and the comment, and let CI prove the change.

## 3. Honesty rules (enforced by the workflow itself)

- **No unavailable NASA downloads.** Ordinary CI never fetches DEMs or kernels
  from NASA hosts. The DEM API runs without a configured DEM so the real-mode
  no-DEM safeguard is exercised; story persona tests mock DEM responses at the
  network boundary only.
- **Skipped ≠ passed.** The `quality` job runs pytest with `-rs` and prints an
  explicit "Independent SPICE validation: SKIPPED in this job" notice when
  kernels are absent. The separate `spice-validation` job fetches checksummed
  kernels from public GitHub mirrors and **fails** (asserts kernel presence)
  rather than silently skipping; its 26 frame tests then run for real.
- **Failure evidence.** The browser job uploads `browser-screenshots` on every
  run (`if: always()`) and `devfull-log` (the dev-server/API log) on failure
  (`if: failure()`), so a red run is diagnosable without re-running.

## 4. The v1.8 CI failure and its resolution (historical record)

- Post-merge run **42379651272** (push, `03c3522`, 2026-11-07): `quality` ✓,
  `spice-validation` ✓, `browser` ✗ — failed at step "Run story tutorial E2E
  (personas A–E)", job 128424372732. Personas A–C passed; Persona D timed out
  waiting for `.terrain-lab [role="alert"]`; Persona E never ran.
- **Root cause (reproduced experimentally):** a fresh Terrain Lab mount builds
  an illustrative synthetic model first; the v1.8 test relied on the
  config-triggered auto-real build winning a race before "Compute 360° horizon"
  was clicked. On CI the compute ran against the synthetic grid, the mocked
  `/api/horizon` (unknown frame) was never called, and no import alert could
  appear. A delayed-API reproduction confirmed: mode `synthetic` at click,
  0 horizon API calls, 0 alerts; fast-API: mode `real`, 1 call, alert present.
- **Fix (commit `23c4117`):** both Terrain Lab visits select "Real lunar DEM"
  explicitly, build, wait for the model to be identified as real, and assert
  the mocked horizon endpoint was actually exercised. Verified green on real
  CI run **42383009327** (step 10 "Run story tutorial E2E (personas A–E)":
  success) before any further changes were layered on.

## 5. Local suite contract (historical v1.11)

The v1.11 Python-backend command list below is retained as history only. The
current Go-backend local suite contract is in §8. Skips are reported as skips
in docs/verification.md, never as passes.

```
npm run typecheck && npm run build
npm test
npm run test:python
npm run test:geometry
npm run test:parity
npm run test:browser
npm run test:story
npm run test:exports
```

Optional, not required checks and not part of every release battery:

```
npm run bench:identity    # canonical-key sanity benchmark, no CI threshold
npm run test:real-dem     # needs the fetched verification fixture + backend :8001
```

`.github/workflows/real-dem-fixture.yml` is a **workflow_dispatch-only** optional
smoke job. It fetches the third-party gap-filled downsample from GitHub, builds,
starts the backend with that fixture and runs the real-DEM browser smoke. It is
not one of the three required branch-protection checks and does not validate the
source datum/frame as a science product. The equivalent local smoke was executed
for v1.11 (see verification.md); the workflow itself has not been dispatched in
GitHub Actions from this environment.

## 6. Repository rebrand (2026-11-08)

The application moved from `final draft 1/` to the repository root; the
workflow's `working-directory` default and path-qualified cache/artifact
entries were removed accordingly. The three required check names are
unchanged.

**GitHub rename — owner action outstanding.** The canonical repository name
is `Hemansh2633B/chandra`. Both `PATCH /repos/Hemansh2633B/Clps-lunar-mission`
and the GraphQL `updateRepository` mutation return **403 "Resource not
accessible by integration"** for this environment's token (verified
2026-11-08), so the rename could not be performed here. The owner must rename
via Settings → General → Repository name → `chandra`, and set the description
to "Open-source lunar mission planning and analysis workbench." GitHub
redirects the old URL after a rename. Until then, clone URLs pointing at
`chandra` will 404 and the old slug remains canonical.


## 7. v1.11 GitHub metadata re-read (owner actions still outstanding)

Read-only GitHub API checks during the v1.11 integrity work returned:

- `full_name`: `Hemansh2633B/Clps-lunar-mission` (rename to `chandra` **not** done)
- `description`: `keep working ` (not the proposed product description)
- `default_branch`: `main`
- `main.protected`: `false`
- local `origin`: `https://github.com/Hemansh2633B/Clps-lunar-mission.git`

No rename, description edit or branch-protection write was attempted again after
the earlier 403s; this environment's token cannot perform them. Owner checklist:

1. Settings → General → Repository name → `chandra`; description →
   `Open-source lunar mission planning and analysis workbench.`
2. Update local remote: `git remote set-url origin https://github.com/Hemansh2633B/chandra.git`.
3. Settings → Branches → Add rule for `main` → require the three exact checks:
   - `Typecheck · build · unit · geometry · parity · Python`
   - `Browser E2E (mission · terrain · space · onboarding)`
   - `Independent SPICE validation (fetched kernels)`
4. Re-read `GET /repos/Hemansh2633B/chandra` and
   `GET /repos/Hemansh2633B/chandra/branches/main` before claiming success.
5. Optional: choose and add a LICENSE; enable a static demo host only after the
   base-path asset fixes in `docs/product-design.md` are implemented and verified.

## 8. v1.12: current four-job Go CI contract and check names

v1.12 replaces the Python backend with a native Go one. The workflow changed
accordingly; the lists in §1, §5 and §7 describe v1.11.

**Jobs and exact check names** (for branch protection, require all four):

1. `Typecheck · build · unit · geometry · native backend · parity` — adds
   `npm run test:go` (gofmt, `go vet`, Go tests) and the static Vercel
   configuration check; no Python.
2. `Vercel build output (Go function executed locally)` — runs `vercel build`
   and executes the built function through a local Lambda-runtime emulator.
   It proves the deployable artifact, not a live deployment.
3. `Browser E2E (mission · terrain · space · onboarding · data hub)` — includes
   the responsive layout smoke (`npm run test:layout`), the three v1.11
   interaction suites, and the self-contained data-feature suite
   (`npm run test:datahub`), which also exercises the production
   Content-Security-Policy.
4. `Independent SPICE validation (fetched kernels)` — unchanged in purpose; now
   the only job that installs Python, for `tools/spice-evidence/`.

**Additional action pin** (verified via `releases/latest` and the commit API on
2026-11-14):

| Action | Version | SHA |
|---|---|---|
| `actions/setup-go` | v7.0.0 | `b7ad1dad31e06c5925ef5d2fc7ad053ef454303e` |

**Honesty rules, restated for v1.12:**

- Ordinary CI contacts no NASA, JPL or LROC host. Service integrations run
  against recorded fixtures and loopback servers. The live tests are opt-in
  (`CHANDRA_LIVE_TESTS=1`) and never run in CI.
- Go tests that need the real-LOLA verification fixture skip in CI and report
  as skipped.
- The browser-E2E step runs with `CHANDRA_E2E_TIMEOUT_SCALE: '3'` (software-
  rendered headless Chromium on a GPU-less runner); the responsive-layout smoke
  and the other suites run with their default patience. The scaling changes
  how long a wait tolerates, never what it asserts.

**Local suite contract** (replaces the block in §5):

```
npm run typecheck && npm run build
npm test                  # vitest
npm run test:go           # gofmt, go vet, go test
npm run test:geometry
npm run test:parity       # TypeScript ↔ Go
npm run vercel:check      # add -- --build to build and execute the function
npm run test:datahub      # self-contained; needs the build above
npm run test:browser      # needs npm run dev:full on :5173/:8000
npm run test:story
npm run test:exports
```

**Owner checklist** (replaces item 3 of §7): require the **five** check names
from §10 — the four in this section plus
`Live-endpoint smoke test (health, config, Horizons, LOLA, imagery)`, which
v1.12's CI does not yet gate on. The repository rename, description and branch
protection remain owner actions; they were not attempted in v1.12 and the
2026-12-05 repair did not attempt them either (§14 records what the repair
*could* and *could not* do from the sandbox).

## 9. Far-side analysis branch CI verification (2026-11-21)

GitHub Actions run [44917565022](https://github.com/Hemansh2633B/Clps-lunar-mission/actions/runs/44917565022)
verified commit `650bc97` on `arena/764accb8-clps-lunar-mission` after the
far-side site catalogue, occultation/relay geometry, terrain-incidence, LOLA
metadata and export changes. Results:

- `Typecheck · build · unit · geometry · native backend · parity`: **passed**,
  including `gofmt`, `go vet`, all Go tests, and TypeScript/Go horizon parity.
- `Vercel build output (Go function executed locally)`: **passed**.
- `Browser E2E (mission · terrain · space · onboarding · data hub)`: **passed**,
  including the data-feature suite.
- `Independent SPICE validation (fetched kernels)`: **skipped by the workflow
  condition**, as expected for a push to a non-main feature branch. This run
  does not count SPICE validation as passed.


## 10. The five-job CI contract (current, 2026-12-05)

§10 supersedes §8's four-job list. The workflow at `.github/workflows/ci.yml`
defines exactly five jobs. Job **IDs** (used by `needs:`) differ from the
**check names** branch protection references, so both are listed.

| # | Job id | Exact check name | Depends on | Python? | Triggers |
|---|---|---|---|---|---|
| 1 | `quality` | `Typecheck · build · unit · geometry · native backend · parity` | — | no | all |
| 2 | `smoke-test` | `Live-endpoint smoke test (health, config, Horizons, LOLA, imagery)` | `quality` | no | all |
| 3 | `vercel-build` | `Vercel build output (Go function executed locally)` | — | no | all |
| 4 | `spice-validation` | `Independent SPICE validation (fetched kernels)` | — | **yes** (only job) | PR, dispatch, push→`main` |
| 5 | `browser` | `Browser E2E (mission · terrain · space · onboarding · data hub)` | — | no | all |

### 10.1 Workflow triggers and permissions

- `on.push.branches`: `main` and `arena/**`. A push to any other branch
  (`feat/…`, `chore/…`) does **not** trigger CI; that work is validated by
  opening a pull request targeting `main`.
- `on.pull_request.branches`: `main`.
- `on.workflow_dispatch`: available for manual runs.
- `permissions: contents: read` only. No job writes to the repository; the SPICE
  job reads kernels from public GitHub mirrors using the run-scoped
  `github.token` (passed as `GH_TOKEN` for `fetch_spice_kernels.py`).
- No `concurrency:` group is defined. Two pushes to the same PR therefore run
  two full workflow instances; this is deliberate (no cancelled evidence) and
  costs runner minutes — a change here must be recorded in this document.

### 10.2 Job conditions

Only `spice-validation` is conditional:

```yaml
if: github.event_name == 'workflow_dispatch' || github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main')
```

Consequence, and it is a real gap rather than a nicety: on a push to an
`arena/**` branch the SPICE job is **skipped**, which GitHub renders as a neutral
check rather than a red one. A skipped SPICE job is never a passed SPICE job.
PR runs and `main` runs do execute it. §9 records a branch-push run where this
job was skipped; that run did not validate SPICE.

`smoke-test` declares `needs: quality`, so a failing quality job skips the smoke
test rather than running it against a broken build. The other three jobs are
independent and run in parallel.

### 10.3 What the `quality` job runs, in order

1. `npm ci`
2. `npm run typecheck`
3. `npm run build`
4. `npm test` (vitest)
5. `npm run test:geometry`
6. `npm run test:go` (gofmt, `go vet`, Go tests)
7. `npm run test:parity` (TypeScript ↔ native Go horizon parity)
8. `npm run vercel:check` (static configuration checks)
9. `node scripts/ci-workflow-check.mjs` (dependency-free workflow guard — §11)

### 10.4 The 2026-12-05 workflow parse failure (root cause)

Run
[47527371032](https://github.com/Hemansh2633B/Clps-lunar-mission/actions/runs/47527371032)
on `main` failed with *"This run likely failed because of a workflow file issue"*
and produced **zero jobs**.

**Root cause.** Two JavaScript-style comments were introduced inside the
`jobs:` block, immediately above `smoke-test:`:

```yaml
  # CI-gated smoke test against the live dev stack: /api/health, /api/config,
  // one Horizons query, one LOLA plan (dry run), imagery-layer availability.
  // Runs against loopback fixtures only — no live NASA/JPL traffic.
```

YAML recognises only `#` as a comment introducer. `//` is not a comment, so the
parser read line 50 as a mapping key and reported
`could not find expected ':'` at line 51. GitHub rejects the **entire** workflow
file in that case; it is not a per-job error, so every check silently disappears
from the PR rather than failing.

**Repair.** Both lines were changed to `#`; no job, step, condition, trigger or
permission was altered. Verified with a YAML parser and with the new guard.

**Prevention.** The `quality` job now runs `scripts/ci-workflow-check.mjs`
(§11), which fails on `//`-as-comment, tab indentation, duplicate top-level
keys, unpinned `uses:` refs, and any drift from the five-job inventory and check
names in §10.

### 10.5 Second `quality`-job failure found at the same commit (catalogue drift)

Fixing the workflow exposed a genuine, pre-existing test failure that the parse
error had been masking: `tests/data-hub.test.ts` failed its "known categories and
labelled enums" case because the `lola-ldem-companions` card in
`backend/catalog/catalogue.json` carried `availability: "ingested"` and a
free-text `integration` sentence. Neither was a declared union member, so
`AVAILABILITY_LABEL[s.availability]` was `undefined`.

This was a data/label defect, not a test defect: the card appeared in the Data
Hub with a blank availability chip. It was corrected as
`availability: "remote-range"` (the ERR companion grid is read by bounded HTTP
range requests from PGDA; no local copy exists) and a new declared
`terrain-uncertainty` integration category. A regression test now asserts the
data file's member set equals the declared union set, so this class of drift
cannot return silently.

## 11. Workflow guard (`scripts/ci-workflow-check.mjs`)

A dependency-free Node script, deliberately not built on a YAML library so it
cannot fail for install reasons. It enforces only invariants that are always
wrong, never style:

| Check | Why |
|---|---|
| `//` used as a comment | The exact defect that broke run 47527371032. |
| Tab indentation | YAML forbids tabs as indentation. |
| Duplicate top-level keys | Silent last-wins override of `on:`/`jobs:`. |
| `uses:` not pinned to a 40-hex SHA | Non-reproducible CI; supply-chain risk. |
| Missing/extra job in the five-job list | Branch protection references exact names; a renamed job silently un-gates a merge. |
| Missing `permissions:` block | Least privilege is part of the contract. |

It prints a non-fatal `note:` for a pin without a version comment. Run it
locally with `npm run ci:check`.

## 12. Local verification of this CI repair (executed 2026-12-05)

Environment: Linux sandbox, Node 22, npm 10. The sandbox had no Go toolchain
(no `go`, `gofmt`, and no route to `go.dev`); one was later unpacked from the
PyPI `go-bin` wheel (**Go 1.27.4**) purely to *execute* the repository's own
commands. Nothing was added to `package.json`, `package-lock.json`, `go.mod`,
or any workflow.

| Command | Result |
|---|---|
| `python3 -c "yaml.safe_load(…)"` on both workflows | parsed before repair: **FAIL** (`line 50/51`); after: **PASS** |
| `npm run ci:check` | **PASS** (2 files) |
| `npm run ci:check` with one `//` comment re-inserted | **FAIL as intended** (exit 1) — the guard demonstrably catches the regression |
| `npm run typecheck` | **PASS** |
| `npm test` | **PASS** — 41 files, 407 tests, after the catalogue fix (405 before it, 1 failing) |
| `npm run test:geometry` | **PASS** |
| `npm run build` | **PASS** (8.1 s) |
| `go test ./backend/...` (Go 1.27.4) | **PASS** — all 9 packages: catalog, frames, geotiff, horizons, httpapi, lola, lunarcrs, store, terrain |
| `gofmt -l backend/` | **PASS** — no output; all 34 files formatted |
| `node scripts/layout-smoke.mjs` | **PASS** — desktop, tablet, 390 px, 320 px; clock disclosure; mobile reading order; no horizontal overflow; every region non-zero-width and inside the viewport |
| `node scripts/story-browser-test.mjs` | personas **A–D PASS**; persona E's final flow verified separately (the glossary focus race, entry 11) |
| `node scripts/export-browser-test.mjs` | personas **A–D PASS**; persona E needs the native API, so the definitive verdict is CI |
| `node scripts/datahub-browser-test.mjs` (with the local Go toolchain) | **PASS — 19/19 checks**, from a production `dist/` build: Polar Map first-principles geometry, Moon Trek/LROC layers, Data Hub, recorded JPL Horizons verification, and a full range-only LOLA acquisition with content-addressed dataset id |
| Full GitHub Actions run | **`47551845020` — SUCCESS**, all five jobs: `quality` ✓ · `vercel-build` ✓ · `smoke-test` ✓ · `browser` ✓ (layout → browser E2E → story → exports → datahub, **every step**) · `spice-validation` skipped by design on a non-`main` branch |

## 12a. Latest run record (2026-12-06)

Six consecutive runs on `arena/bece346b-clps-lunar-mission` were fully green,
5/5 jobs each: **`47611766710`**, **`47612466707`**, **`47613427665`**,
**`47614014968`**, **`47614581481`**, and **`47625465228`** on head `b59b610`
(the grid + documentation commit), where all five jobs — including
`spice-validation`, `browser` and `smoke-test` — reported success. PR #18 is
`MERGEABLE`. The local
verification for the same tree (446 unit tests / 45 files, Go, geometry, parity,
planner browser suite, export personas A–E, Data Hub 19 checks) is recorded in
[verification.md](verification.md); `npm run ci:check` and `npm run vercel:check`
are both clean.

## 13. Failure chain discovered after the parse repair (2026-12-05)

Fixing the YAML parse error did not make CI green. It made CI *run*, which then
exposed a chain of pre-existing failures that the parse error had been masking.
This section records each one, its real root cause, and its resolution. Every
entry below was diagnosed from an actual GitHub Actions run and, where the
environment allowed, reproduced locally.

| # | Job | Symptom after the parse fix | Root cause | Resolution |
|---|---|---|---|---|
| 1 | `quality` | `npm test` failed: "known categories and labelled enums" | `backend/catalog/catalogue.json` card `lola-ldem-companions` carried `availability: "ingested"` and a free-text `integration` sentence. Neither is a declared union member, so the Data Hub rendered a blank chip. | Data corrected (`remote-range`, new declared `terrain-uncertainty` integration) plus a regression test that pins the data's member set to the declared union set. |
| 2 | `quality` | `gofmt needs to be run on: backend/terrain/dem.go backend/lola/lola.go` | `dem.go` added two struct fields below a comment without re-aligning the run; `lola.go` had lost closing-brace indentation and had misaligned map-literal keys. | Formatted with a real gofmt. Proven whitespace-only: the files are byte-identical after deleting every space and tab. All 34 Go files verified clean. |
| 3 | `browser` | `ASSERT FAILED: timeline chart has a text alternative` | The timeline panel is collapsed by default; the chart and its labelled scrubber genuinely are not in the DOM at load. | The test opens the panel through the labelled toggle and asserts the stronger sequence: collapsed → `aria-pressed` false → click → `aria-pressed` true → chart label → one labelled scrubber. Assertions added, none removed. |
| 4 | `browser` | `ASSERT FAILED: surface inspection pins` | A fixed 200 ms sleep raced the post-click raycast on a software renderer. | Waits for the panel to be visible and for its text to read `PINNED` (SCALE-aware), then runs the unchanged assertion. |
| 5 | `smoke-test` | `API exited with code 1 ... bind: address already in use` | The step pre-started `npm run dev:full` on ports 8000/5173, then ran `scripts/smoke-test.mjs`, which **by design** starts its own API and dev server on the same ports. Every endpoint check had passed first. | The step now runs the script alone and lets it own the server lifecycle. |
| 6 | `browser` | `Maximum update depth exceeded` (page error, caught by the console-error gate) | `TerrainLab.build()` ended with `setForm(f)` where `f` is a fresh object each call, and the initial-model `useEffect` listed `build` as a dependency. Each build created a new `build` identity, re-running the effect. | `setForm` returns the previous state when the built parameters are unchanged, and the initial-model effect depends on `backend` only, calling the latest `build` through a ref. |
| 7 | `browser` | `strict mode violation: getByRole('button', {name:'South pole'}) resolved to 2 elements` | The site catalogue's "South pole" tab and the Planet viewer's "South pole" camera preset share the same accessible name. | The preset locator is scoped to `.planet-view` (the viewer panel, not the WebGL mount div — verified locally: 2 unscoped, 1 scoped) and asserts the count is 1. |
| 8 | `browser` | `locator.click: Timeout ... waiting for getByRole('button', {name:'all'})` | The catalogue renders exactly three tabs (`South pole`, `2024 Regions`, `Custom`); a button named "all" has never existed. | Clicks the real `South pole` tab, scoped to `.site-rail`, and asserts the polar list is restored (12 sites, Malapert Massif present). |
| 9 | `browser` | `locator.fill: Timeout ... getByLabel('Mission start date (UTC)')` | The UTC start date/time inputs live in the collapsed timeline panel, and the panel closes again after the Space views re-render the console. | Both places (main page and the second timezone context) open the panel first and wait for the field, asserting it really was collapsed beforehand. |
| 10 | `story` | `locator.evaluate: Timeout ... [data-tour="slip"]` | Product defect: chapters 2 and 5 spotlight `scrubber`/`slip`, both inside the collapsed timeline, and nothing opened it — the learner had to guess. | `App.tsx` now auto-opens the timeline for an active chapter whose target is `scrubber` or `slip`. It only auto-opens, never auto-closes, and changes no chapter content. |
| 11 | `story` (persona E) | `glossary deep-linked` read the Field Guide search box immediately after `.drawer` appeared | Harness race, not a product bug: the Field Guide applies `glossaryFocus` in an effect *after* mount. Reproduced in isolation — the query is correct ~400 ms later. | Waits for the focused query to be non-empty, then makes the same assertion. |
| 12 | `layout`, `exports` | `locator.waitFor: Timeout ... locator('.site-rail').first() to be visible` (93 retries) | **Product defect.** `@media (max-width: 1200px)` sits *later* in the stylesheet than the `@media (max-width: 900px)` single-column rule, at equal specificity. On a 390 px viewport the workspace therefore stayed `224px 0px 264px`: the site catalogue rail computed to **0 px wide** (the catalogue was unreachable on a phone) and the analysis column was clipped at 224 px. Confirmed with screenshots and computed geometry before and after. | The 900 px block re-asserts `grid-template-columns: minmax(0, 1fr)`. The layout smoke now asserts every core region is non-zero-width and ends inside the viewport, so a zero-width rail fails loudly instead of merely "existing". |
| 13 | `exports` | `locator.fill: Timeout ... getByLabel('Mission start date (UTC)')` | The UTC fields live in the collapsible timeline; the suite opened it only in the main page, not after reloads. | Both fill sites are preceded by a helper that opens the panel only when `aria-pressed` is `false`. |
| 14 | `exports` | `page.waitForSelector('.site-rail')` timed out immediately after `reload()` | `reload()` resolves at the load event, but the React tree restores the persisted session a tick later; the first `.site-rail` node was detached before it ever became visible. Probes showed the rail present and 252 px wide within ~590 ms. | `awaitConsoleReady()` waits on the *locator* for the header, the rail and the first site row after every reload/navigation. |
| 15 | `datahub` | `locator.innerText: Timeout ... .panel-header` filtered by `'Landing sites'` | Stale harness selector: the panel is titled **South-pole sites**; nothing has ever matched that text. This step had never executed before, because `layout` and `exports` failed ahead of it. | Anchored to `.site-rail .panel-header .chip` and cross-checked against the rendered row count, so a stale label now fails with real numbers instead of a timeout. |
| 16 | `datahub` | `ASSERT FAILED: the acquired dataset is selected as soon as the download is reported done (got "acq-1")` | **Product defect.** An acquired subset was stored under the scalar acquisition-stream counter (`acq-1`, `acq-2`, …). That id carried no provenance, could collide with an `acq-N` record persisted by an earlier process, and made re-acquiring the same window look like a new dataset. | Dataset ids are content-addressed: `<product>-<sha256[:12]>` of the subset just written. The counter now names only the SSE stream. A Go end-to-end test asserts the derived id, that it differs from the stream id, and that re-acquiring the same window overwrites rather than duplicates. |

Rules applied throughout, and worth preserving:

- **No assertion was deleted or relaxed.** Where a test was wrong about the
  product, the assertion was replaced with a stronger one that encodes the real
  behaviour (entries 3, 8, 12, 15). Where the product was wrong, the product was
  fixed and the test now pins the corrected behaviour (entries 5, 6, 10, 12, 16).
- **Diagnosability is part of the contract.** Action logs live in Azure blob
  storage, which is not reachable from every review environment, and GitHub
  shows at most ~10 annotations per step. Every failing gate now tees its log
  and calls `scripts/ci-failure-summary.mjs`, which emits the failing
  assertion, the Playwright actionability call log, and Go failure lines — a few
  annotations that actually explain the failure. The step exit code is always
  propagated verbatim through `PIPESTATUS`; the summariser never changes it.

### 13.1 Environment limits on this verification

The sandbox had **no Go toolchain** (`go`/`gofmt` absent, `go.dev` not
routable). `gofmt` was first applied with the `@wasm-fmt/gofmt` package in a
scratch directory; the Go tests were later run with a Go 1.27.4 toolchain
unpacked from the PyPI `go-bin` wheel. Both were scratch-only and were never
added to the repository or to CI.

Playwright's own Chromium CDN is also unreachable, so the browser suites ran
through the repository's documented fallback (`@sparticuz/chromium`, with
`CHROMIUM_PATH` pointing at the extracted binary). Setting
`CHANDRA_BROWSER_CI=1` locally instead forces Playwright's own Chromium and
fails to launch — that flag belongs to CI only.

Two limits remain, and they are why the CI run is the definitive verdict rather
than any local one:

- GitHub's action **logs** live in Azure blob storage and could not be
  downloaded from this sandbox. Every diagnosis above came from the check-run
  *annotations* (fed by `scripts/ci-failure-summary.mjs`) plus a targeted local
  reproduction — never from a guess.
- `npm run test:exports` persona E and the `datahub` step need the native API.
  The local runs validated the A–D prefix for exports; CI validated the whole
  step after the content-addressed dataset id landed (entry 16).

## 14. Owner actions: what this repair could and could not do (2026-12-05)

Section 8 and the standing note in `docs/known-issues.md` list three owner
actions: rename the repository, set its description, and enable branch
protection with the exact CI check names. Those were re-examined here rather
than assumed outstanding.

| Action | Attempted here? | Result |
|---|---|---|
| Rename `Clps-lunar-mission` → `chandra` | **No — owner action** | Deliberately left to the owner: the repository name is the module path in `go.mod`, the checkout path in every CI job, the remote on every existing clone, and the Vercel project binding. It is a coordinated change, not a repo setting. |
| Repository description | **No — owner action** | Currently `keep working ` (trailing space). Cosmetic product metadata, not reviewable as a code change; no code path depends on it. |
| Branch protection on `main` | **No — token scope** | `GET /repos/…/branches/main/protection` returns **403 "Resource not accessible by integration"**. The protection state could not even be *read*, so nothing is claimed about whether it is configured. `permissions.admin` is true, so this is a token-scope limit rather than a permission one. |

The exact check names to configure when protection is enabled are the five
strings in the §10 table, verbatim:

```
Typecheck · build · unit · geometry · native backend · parity
Live-endpoint smoke test (health, config, Horizons, LOLA, imagery)
Vercel build output (Go function executed locally)
Browser E2E (mission · terrain · space · onboarding · data hub)
Independent SPICE validation (fetched kernels)
```

Note the distinction: `quality`, `smoke-test`, `vercel-build`, `browser` and
`spice-validation` are the *job ids* used by `needs:`; branch protection matches
the *names* above. **Do not** require `Independent SPICE validation` on
`arena/**` pushes — the workflow skips it there by design, and
required-but-skipped checks block merges.
