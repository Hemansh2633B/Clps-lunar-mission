# LOLA product assumptions — confirmed vs assumed

**Product:** `lola-ldem-80s-20mpp-adj` (`backend/lola/lola.go:47-60`, `LDEM80S20M`)
**Source:** NASA PGDA `https://pgda.gsfc.nasa.gov/data/LOLA_20mpp/LDEM_80S_20MPP_ADJ.TIF`
**Status:** Live PGDA is outside the sandbox allowlist, so **none of the assumptions below are verified against the live PGDA product label**. This record marks each assumption `CONFIRMED` (by code inspection / existing test evidence / product documentation already reviewed) or `ASSUMED` (requires live capture).

## Assumption fields (LDEM80S20M.Assumptions)

| Field | Assumed value | Status | Evidence source | What would verify it live |
|-------|---------------|--------|-----------------|---------------------------|
| `vertical_unit` | `m` | ASSUMED | Code accepts `m` or `km` explicitly and never infers units from the raster (`terrain.Inspect`); `data/README.md` §Configuration: "confirmed in the product label." | PGDA product label / XML metadata for `LDEM_80S_20MPP_ADJ.TIF` stating vertical units are metres |
| `value_kind` | `elevation` | ASSUMED | Code accepts `elevation` or `radius` explicitly and never infers it (`terrain.Inspect`). | PGDA product label stating heights are elevation above a datum (not radius from centre) |
| `elevation_reference` | `LOLA surface height relative to the 1737.4 km reference sphere; verify against product documentation before mission use` | ASSUMED | The assumption string itself flags verification as required; `data/README.md` §Configuration: write the documented vertical datum explicitly. | PGDA product label documenting the vertical datum |
| `elevation_reference_radius_m` | `1737400.0` | ASSUMED | Matches `backend/terrain/model.go` `DefaultLunarRadiusM` and the spherical radius declared by the third-party verification fixture (`docs/verification.md` "Real projected-DEM path": radius 1,737,400 m). Not confirmed against the live PGDA label. | PGDA product label / GeoTIFF GeoKeys declaring SemiMajor = SemiMinor = 1 737 400 m |
| `lunar_reference_frame` | `MOON_ME (JPL DE421)` | ASSUMED | `data/README.md` §Configuration documents MOON_ME / DE421 for NASA PGDA polar products; the verification fixture declares MOON_ME. Not confirmed against the live PGDA label. | PGDA product label / GeoTIFF citation keys declaring the body-fixed frame and ephemeris realisation |

**Bottom line:** all five assumption fields are `ASSUMED` pending verification against the live PGDA product label. The runtime checker added in this workstream (`backend/lola/lola.go` `ValidateAssumptions`) flags mismatches between the assumed values and the actual GeoTIFF metadata read at acquisition time, but it cannot confirm the config-supplied fields (`vertical_unit`, `value_kind`, `elevation_reference`, `lunar_reference_frame`) — those can only be confirmed from the product documentation.

## Confirmed by code inspection / existing evidence

The following are `CONFIRMED` without touching live PGDA:

- **Host allowlist** — `pgda.gsfc.nasa.gov` and `pds-geosciences.wustl.edu` (HTTPS only) are the only fetchable hosts; covered by `TestOnlyAllowlistedHostsAreContacted` in `backend/lola/lola_test.go` (`backend/lola/lola.go:88-94`).
- **Product family** — `Products` (`lola.go:79-85`) lists six south-polar LOLA products, all from PGDA, all MOON_ME (DE421), all cloud-optimised GeoTIFFs. Confirmed by reading the static map.
- **GeoTIFF CRS/geotransform is the authority** — `Product.Comments` and `CoverageNote` state the exact footprint is determined from the source GeoTIFF georeferencing, never from a fabricated polygon (`lola.go:34-40`).
- **Datum/frame never inferred** — `terrain.Inspect` requires `elevation_reference`, `vertical_unit`, `value_kind`, `elevation_reference_radius_m` and `lunar_reference_frame` explicitly and rejects placeholders (`backend/terrain/dem.go:81-153`).

## Runtime assumption checking

`ValidateAssumptions(p Product, d *terrain.DEM) []AssumptionCheck` (`backend/lola/lola.go`) runs on every acquisition in `OpenRemote` and records confirmed vs assumed in the DEM provenance under `assumption_checks`. It compares:

- `elevation_reference_radius_m` vs the CRS-declared lunar sphere radius (`d.Info.LunarRadiusM`)
- `NominalResolutionM` vs the actual pixel resolution derived from the GeoTIFF geotransform (`d.Info.SourceResolution`)
- that the CRS is a projected lunar CRS (not geographic/Earth)

The four config-supplied fields are reported as not raster-verifiable and remain assumptions. A mismatch does not refuse an acquisition; it is recorded so operators can see which assumptions held and which did not.

## What changes at live capture

When `CHANDRA_LIVE_TESTS=1` and network access to PGDA are available, `TestLiveLOLA` (`backend/lola/lola_test.go:342`) acquires a real subset from `LDEM80S20M`. The assumption checker would then compare the live product's GeoTIFF metadata against the five assumed values, and any `confirmed: false` entry would be promoted from `ASSUMED` to `CONFIRMED` (or corrected) in this document.
