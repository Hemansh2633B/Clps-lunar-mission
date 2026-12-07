# Repository lunar data: provenance and use

Main commit `6d16a44` contains the `chandra-data/` files introduced by PR #21. These bytes were already in GitHub. In [Actions run 47778271225](https://github.com/Hemansh2633B/Clps-lunar-mission/actions/runs/47778271225), complete files downloaded over HTTPS directly from the NASA PGDA product listing returned HTTP 200 and matched both repository surface-file SHA-256 values below. This comparison establishes identity with the files served by PGDA at that time, not scientific correctness or a chain of custody for the original GitHub upload. It does not verify other layers or NAC files.

## LOLA 5 m south-pole sites

The [NASA GSFC Planetary Geodesy Data Archive product 78](https://pgda.gsfc.nasa.gov/products/78) identifies Site01 as Connecting Ridge and Site04 as Shackleton rim. Its archive lists `_surf` (surface-interpolated height, metres), `_ldec` (number of LOLA spots per pixel), `_slp` (slope in degrees), `_toterr` (RMS height uncertainty, metres), and `_slperr` (RMS slope uncertainty, degrees). NASA describes the 5 m GeoTIFFs as south-polar stereographic, MOON_ME DE421, and notes approximately 90% of the 5 m pixels are interpolated. The [archive README](https://pgda.gsfc.nasa.gov/data/LOLA_5mpp/README) describes pixel-registered X/Y coordinates as pixel centres; its text alone does not establish the vertical reference radius. RMS is **not** a hard bound, and neither 5 m pixel spacing nor a count grid establishes true 5 m accuracy.

Required citation: Barker, M. K., et al. (2021), “Improved LOLA elevation maps for south pole landing sites: Error estimates and their impact on illumination conditions,” *Planetary and Space Science* 203, 105119, https://doi.org/10.1016/j.pss.2020.105119. The site numbering references Mazarico et al. (2011), https://doi.org/10.1016/j.icarus.2010.10.030. Product page and file URLs are in each crop's manifest provenance.

| Repository surface source | SHA-256 of source bytes | Embedded crop ID | Crop SHA-256 |
| --- | --- | --- | --- |
| `Site01_final_adj_5mpp_surf.tif` | `3ba7b97cb00a2bcf21189c3aeb535f65afc21207154ab9f0d43c5bdc1f7e747e` | `curated-pgda-site01-local` | `6a8874d29a546a6cbe0c810f5a1fcdfa608f584a4a04961894cdd58408f491de` |
| `Site04_final_adj_5mpp_surf.tif` | `38ff70dbdf2f066c2cfa94a646c3a59d653ce7f6b4528b15fc1b43ee397ce758` | `curated-pgda-site04-local` | `a211ccd4ea4e145f164dc3220aec60bd9ba9da085e4a5e4f8d538c1e1762d569` |

The native Go subsetter preserved source pixel values, GeoTIFF keys, NoData and scale, and verified the interpolated landing height after serialization. Site01 crop centre is −89.5°, 222°E, pixel window `[1484,1167,574,573]`; Site04 is −89.7668°, 188.13°E, window `[1370,1370,460,460]`. Each is a planned 1 km-radius crop; choose a smaller analysis radius near the centre to accommodate resampling and edge margins. These are crop centres, not claims of official landing-site coordinates. The catalogue embeds only the two surface crops, not the large source files, count, slope, uncertainty, or NAC files. Raster and manifest SHA-256 are checked at startup. The original large files remain in repository history as they were on main.

In Terrain Lab, choose either curated dataset, use its displayed crop centre and e.g. a 0.5 km radius, select Real DEM, then Build terrain. Source/citation and crop limits appear in dataset details and provenance. Coverage outside the crop is unknown; the local sampled horizon omits distant terrain and has no certified uncertainty. Curated data are read-only, build-time bundled; runtime acquisitions are separate and may be ephemeral. The earlier runtime branch has not been deployed to production by this change.

Reproduce from the checked-out originals with `go run scripts/curate-local-lola.go -site Site01 -lat -89.5 -lon 222 -radius 1 -output <dir>` and the analogous Site04 command; outputs should be staged with `npm run curate:dataset`. Extraction time metadata may differ. Inspect before publishing; no tool certifies source provenance or scientific validity.

## LROC NAC footprint files

`chandra-data/lroc-nac` contains 180°/360° domain shapefiles, DBFs, archive ZIPs, associated metadata and an image, **not the underlying elevation models**. The [LROC product page](https://data.lroc.im-ldi.com/lroc/view_rdr/SHAPEFILE_NAC_DTMS) describes footprint polygons and error attributes. The supplied README cites Henriksen et al. (2017), “Extracting accurate and precise topography from LROC narrow angle camera stereo observations,” *Icarus* 283, 122–137, https://doi.org/10.1016/j.icarus.2016.05.012. These footprint data are not ingested as terrain or elevation. The repository README reports a 2026-12-15 cutoff; this date and the repository copies' archive identity need independent verification before making freshness claims.

The successful comparison can be repeated: an optional `workflow_dispatch` job runs `scripts/verify-pgda-source.sh` to compare full publisher-hosted surface files against the recorded repository SHA-256 values. Download errors, non-200 responses and mismatches fail the check; it does not establish scientific validity or certify the other layers.

## Safety and remaining work

Matching headers or hashes of local copies alone do not validate accuracy or origin. The `_toterr` layers are RMS estimates, not certified deterministic bounds; the existing companion pipeline remains fail-closed. Regional mission integration, uncertainty propagation, runtime DE441 and removal of battery simulation remain incomplete. See `nasa-lola-companion-evidence.md` and `v2.1-stabilization-report.md` for prior live results and limitations.


## Additional LFS objects from main

Main commit `4daacc1` adds LFS pointers for Site07, Site11, Site20 and Site23 5 m surface, count, slope and RMS layers, and for two DE441 SPK parts. On this branch they were merged as pointers without automatic multi-gigabyte download. A targeted `git lfs pull` for the Site07 surface object failed reaching GitHub LFS object storage (EOF); therefore those additional raster bytes and kernels were not read or validated here. Their LFS SHA-256 OIDs describe expected object identity, not a successful comparison. The existing embedded Site01 and Site04 crops are unchanged.

An opt-in Go check, `TestRepositoryLOLAPairedRMS`, compares the full raster
geotransforms, numeric GeoTIFF keys (including pixel registration), dimensions and scale, records any differences in descriptive keys, then samples a fixed 9 × 9
lattice of paired height/RMS pixels. It rejects missing files, pointer text,
registration mismatches and negative or non-finite valid RMS samples. On the
repository Site01 and Site04 files, both pairs had 3,200 × 3,200 pixels, 5 m
spacing, matching georeferencing and 81/81 valid paired sample locations. This
checks neither every pixel nor scientific uncertainty propagation; RMS does not
become a deterministic bound. The four new sites can be checked through the
opt-in LFS LOLA paired audit in a network-enabled Actions runner; no kernel is
fetched by that job.

The first network-enabled audit, [Actions run 47836684767](https://github.com/Hemansh2633B/Clps-lunar-mission/actions/runs/47836684767), downloaded the eight requested LFS files. Site07 and Site11 each passed the original strict GeoTIFF-key comparison with 81/81 valid pairs. Site20 and Site23 had matching transforms and numeric keys but differing descriptive citation strings (`unnamed` / `unknown` and meridian naming); the original all-keys-identical check rejected them before sampling. The check now records text differences separately while still requiring exact agreement in all numeric keys, including raster registration. A rerun is needed for their paired samples. These are registration checks, not independent validation of either datum or error semantics.

The [rerun 47837508055](https://github.com/Hemansh2633B/Clps-lunar-mission/actions/runs/47837508055) successfully downloaded and inspected all four added surface/RMS pairs. All had matching numeric georeferencing and 81/81 valid sampled pairs. Site07, Site11 and Site20 are 3,200 × 3,200; Site23 is 4,200 × 4,200. Site20 and Site23 retain the descriptive-key differences noted above. The result validates the sampled software/registration path, not every pixel, datum correctness, uncertainty propagation or regional mission visibility. The separate regional 20 m NASA live read still failed with HTTP 403 on its DEM block; JPL passed.

The crop generator accepts all six site IDs; for the four LFS sites, run `git lfs pull` in an environment able to access the objects, then e.g. `go run scripts/curate-local-lola.go -site Site07 -center -radius 0.5 -output <dir>`. The centre is the raster centre, **not** an official landing coordinate. Review the resulting raster and metadata before using `npm run curate:dataset`; the generator does not authenticate bytes against the publisher or certify them. The opt-in audit also creates small centre crops as temporary, review-only workflow artifacts; these are not yet embedded in the app.

The review-only crop artifact was generated successfully in [Actions run 47838368495](https://github.com/Hemansh2633B/Clps-lunar-mission/actions/runs/47838368495) (`lola-site-centre-review-crops`, seven-day retention). GitHub's artifact-storage endpoint is also unreachable from this sandbox, so those four crops have **not** been added to the embedded catalogue or tested locally. The workflow confirms production of review artifacts, not deployment or mission validity.
