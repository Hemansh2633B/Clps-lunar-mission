# Multiscale terrain: experimental primitives and remaining design

The existing horizon is a local, sampled DEM product; it is not a regional horizon. This document describes a design boundary, not an integrated planner visibility feature or real-data validation claim.

Keep separate source records and per-azimuth envelopes for local and regional DEMs, plus the independent body limb. Each record must retain the measured product identifier, checksum, frame, datum, units, native resolution, acquisition and coverage; resampling must not be represented as improved source resolution. Reject incompatible or unverified frame/datum combinations. Coverage must be tracked by azimuth and distance intervals, including NoData and footprint boundaries; empty coverage is unknown, not flat.

For a spherical reference radius R, observer radial distance r₀ and sample radial distance r at central angle θ, its observer-frame elevation is `atan2(r cos θ − r₀, r sin θ)`. θ must come from the geodesic between the observer and the sample, not planar distance. At each azimuth, form a maximum over valid samples, with explicit angular and radial sampling limitations and conservative coverage. The local and regional envelopes remain separately inspectable. Their maximum is meaningful only when data are compatible and required coverage is established; the lunar-body limb remains separate. A discrete ray alone cannot prove that narrow or subpixel obstructions are absent. Pole meridians and azimuth conventions need explicit numerical tests.

Uncertainty must use a documented error model and account for both observer and obstacle elevations, correlation, sample geometry and missing terrain. Product error grids must not automatically be treated as guaranteed bounds or statistical confidence intervals. Propagate justified bounds through a maximum envelope and clearance before classification; unknown or incomplete inputs remain indeterminate. Do not reinterpret azimuth-bin half-width as vertical error.

Implementation requires bounded raster traversal in a worker or backend, tests for geometry/NoData/coverage, source inspection, and export compatibility. Prior live NASA subset evidence exists at an older commit, but it does not validate regional sampling. DE441 support similarly requires an optional explicit provider with kernel checksum, coverage, frame/time-scale metadata and no silent fallback; no runtime provider is implemented by this proposal.

## Experimental sampled-ray primitives

`src/terrain/multiscale.ts` provides a bounded great-circle ray sampling adapter (at most 50,000 points) and computes a spherical sampled-ray envelope from explicitly supplied distances and heights, preserves individual layer source IDs and native resolutions, checks frame and datum compatibility and unions declared radial coverage. Input layer intervals must lie within the requested interval so outside obstacles cannot incorrectly establish an obstruction. Missing heights or gaps remain incomplete. If supplied **hard** observer and obstacle bounds include discretization/representation error, monotonic spherical geometry gives lower/upper envelopes by varying observer and obstacle heights in opposite directions. The maximum of the individual lower bounds and the maximum of upper bounds bound the maximum over the supplied samples. Body-limb threshold and body angular bounds are kept separate for clearance classification. These are interval bounds, not statistical confidence intervals.

Coverage is a caller assertion and is not established by the module. Sampling a ray alone cannot prove continuous 2D terrain coverage or the absence of narrow ridges. The separate backend sampling route described below is used in Terrain Lab for inspection; neither these primitives nor the regional samples update planner visibility or the mission report. Terrain Lab can export a separately labelled JSON/CSV sampled-inspection artifact carrying source, sampling, coverage and limitation metadata; it is not a mission report or analysis fingerprint. No claim of complete visibility is justified until a source-specific coverage and error model is validated. Synthetic unit tests check pole ray orientation, algebra, gaps, NoData and a distant ridge; they are not validation against measured lunar terrain. Runtime is linear in supplied samples and storage in layers; no benchmark has been performed.

## Native regional inspection path

`POST /api/terrain/regional-horizon` opens an existing configured/acquired GeoTIFF using the same dataset store and decoder as the local API. It samples native raster bilinear stencils along great-circle rays using the source CRS and an observer height supplied from the local terrain build. It rejects unrecognized/mismatched frames, different datum or sphere radii and synthetic-tagged sources. NoData or out-of-footprint stencils produce missing samples; actual I/O errors fail the request. The observer tangent angle uses the formula above. Azimuth is north through east. Each ray retains valid/total sample counts and the distance of its sampled maximum. The local and regional sampled maxima are displayed separately; their displayed maximum is only a nominal inspection, not a mission mask.

Requests are limited to 200 km, 50–10,000 m radial spacing, azimuth steps dividing 360, and at most 100,000 samples; they run in the Go API with request cancellation and the existing heavy-operation semaphore. The native raster block cache bounds memory, but access patterns and latency have not been benchmarked on a real regional DEM. Source resolution is reported at the observer and varies with projection/location; it is not the same as radial sample spacing. Coverage between points and directions, interpolation smoothing and narrow ridges remain unresolved. The UI classifies coverage as incomplete and uncertainty unavailable even when every sampled stencil is valid. There is no validated hard uncertainty or complete regional visibility inference. The existing acquisition route is unchanged and still limited to 20 km crops; larger regional coverage requires an operator-configured, independently validated DEM, not an invented URL.


## Stabilization audit

The backend uses spherical destination points and tangent-frame elevation, bounded
to 200 km and 100,000 samples with context cancellation. Bilinear stencils require
valid pixels; missing or out-of-coverage data are unknown, not flat terrain.
Compatibility checks compare recognized frame category, datum and radius, but
same-category aliases and source metadata are assertions, not independent frame
validation. Sampling does not establish continuous coverage. Terrain Lab
comparison and JSON/CSV are separate inspection artifacts, with incomplete
coverage disclosed; they do not affect mission visibility or reports. Desktop and
mobile fixture tests do not constitute validation on real lunar terrain.
