# Implementation history

Release reports and design records, kept as written at the time. Each file
carries a banner marking it historical; paths and branch names inside reports
up to v1.10 refer to the pre-restructure layout (`final draft 1/`, uppercase
doc filenames), and reports up to v1.11 describe the former Python backend.
For current behavior read the root [README](../../README.md) and the current
docs one level up.

| File | Release | What it records |
|---|---|---|
| [master-brief-final-report.md](master-brief-final-report.md) | §19 report · 2026-12 | Numbered final report for the master brief: commits, partials, non-implementations and the owner decisions they need |
| [master-brief-audit.md](master-brief-audit.md) | audit · 2026-12 | The 31 acceptance criteria measured against repository state, plus decisions D1–D3 |
| [v1.12-native-data.md](v1.12-native-data.md) | v1.12 · 2026-11 | Native Go backend, Vercel deployment, Polar Map correction and imagery layers, Lunar Data Hub, Horizons verification, LOLA acquisition |
| [v1.11-integrity.md](v1.11-integrity.md) | v1.11 · 2026-11 | Exact analysis identity, session size cap, coarse-energy disclosure |
| [v1.10-scientific-exports.md](v1.10-scientific-exports.md) | v1.10 · 2026-11-07 | Scientific export formats, reproducibility contract, session integrity |
| [v1.9-reliability.md](v1.9-reliability.md) | v1.9 · 2026-11-07 | CI recovery, tutorial integrity, blocked-analysis gates |
| [v1.9-terrain-frames-feasibility.md](v1.9-terrain-frames-feasibility.md) | v1.9 research · 2026-11-07 | Regional terrain & per-epoch frame study (research only, not implemented) |
| [v1.8-story-briefing.md](v1.8-story-briefing.md) | v1.8 · 2026-11 | THE 14-DAY WINDOW interactive briefing |
| [v1.7-product-hardening.md](v1.7-product-hardening.md) | v1.7 · 2026-11 | Onboarding, workflow guide, accessibility, UTC inputs |
| [prototype-port.md](prototype-port.md) | pre-v1.7 | Feature-by-feature map of the original prototype into the app |

Earlier history (v1.0–v1.6) lives in the release sections of
[../verification.md](../verification.md) and in git history. The original
hackathon design sketch is archived at
[../architecture/hackathon-sketch.md](../architecture/hackathon-sketch.md).
