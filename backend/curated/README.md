# Repository-curated terrain datasets

This is a read-only, build-time catalogue. It is separate from the mutable acquisition store; GitHub is never written by the application. The current manifest is **empty**: no reviewed lunar raster has yet been added. Consequently this feature does not make runtime downloads persistent, and existing production remains unchanged until a future reviewed deployment.

To add a small dataset in a reviewed pull request:

1. Obtain a native GeoTIFF legally and retain the source product, acquisition method/date, pixel window, license/attribution, original checksum, CRS, NoData, vertical units, datum and reference frame documentation. Independently validate scientific assumptions; a checksum only establishes byte identity. Do not include private user-generated material.
2. Copy the file as `backend/curated/data/curated-<slug>.geotiff`. This is still a GeoTIFF; the extension keeps it distinct from the excluded raw `.tif` datasets. Each file is limited to 5 MiB, the complete catalogue to 10 MiB and 20 entries. Larger rasters belong in suitable external storage, not Git history.
3. Add an entry to `data/manifest.json`: `id`, `file`, lowercase SHA-256 of the **stored bytes**, and `options` with `vertical_unit`, `value_kind`, `elevation_reference`, `elevation_reference_radius_m`, `lunar_reference_frame` and source provenance. For a downloaded subset retain its actual `subset_provenance` and limitations. Never mark an assumed frame/datum or synthetic/derived raster as independently verified.
4. Run `npm run test:go`, `npm run vercel:check`, and exercise `/api/datasets`, metadata and real-mode terrain at covered and uncovered locations. Review the file and manifest in the PR. Only a build from a commit containing the files embeds them.

At startup the entire manifest fails closed on malformed names, duplicate IDs, unlisted files, excess size, or checksum mismatch. Individual rasters must still pass the existing GeoTIFF/metadata inspection. An embedded catalogue is versioned and read-only, not a claim that acquired datasets or user state persist. Git history is not a general-purpose object store.
