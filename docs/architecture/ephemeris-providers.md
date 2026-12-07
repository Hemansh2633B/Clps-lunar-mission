# Ephemeris provider boundary (work in progress)

`src/engine/ephemerisProvider.ts` exposes the current analytical astronomy-engine
provider with its model, EQJ inertial frame, IAU 2015 lunar frame, UTC millisecond
input and versioned cache identity. The existing 30-minute grid uses this provider.
Old v1 cache snapshots are analytical-only and remain readable; snapshots naming
another provider are rejected. The provider's null coverage means unknown, not
unlimited validated accuracy. Requesting a missing provider, including SPICE/DE441,
throws; no silent analytical fallback occurs.

A future operator-supplied SPICE implementation must record kernel filenames,
content hashes and coverage obtained from the loaded SPKs; a lunar orientation
kernel and frame mapping (ME/PA/IAU), leapseconds/time-scale conversion and
aberration conventions must also be explicit. Do not bundle the multi-gigabyte
DE441 kernel in a serverless frontend. A compact product would need versioned
source checksums, bounded coverage, interpolation validation and a separate cache
namespace. Validate off-grid epochs and multiple sites against independent JPL
Horizons/NAIF references before reporting residuals or changing confidence tiers.
No kernel provider, coverage inspection, DE441 comparison or DE441 accuracy claim
is implemented here. Direct NAIF/JPL access is blocked in this sandbox; the design
references the authoritative NAIF SPK and time required-reading documents:
https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/spk.html and
https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/time.html .


The resident grid now keys nodes by provider cache identity and epoch, with one bounded LRU across providers. Persistent snapshots use separate keys and must match the requested provider identity; identity-less legacy snapshots are accepted only for the existing analytical provider. Malformed state vectors are rejected. A bounded provider is evaluated exactly at a coverage edge when a grid bracket would cross it; out-of-coverage requests fail. Fixture-provider tests cover isolation and edge behavior. No DE441 provider is enabled: a future provider must use a cache identity covering kernel hash, model, frame and time conventions and establish its own independent interpolation-error bound.


## Interpolation correction

The analytical grid now brackets each off-node epoch with the floor node and its
next node, instead of extrapolating from the nearest node for the second half
of each interval. Regression tests check both sides of the midpoint, including
epochs before 1970, alongside the existing 30-day analytical comparison. This
fix does not add DE441, establish its coverage or validate a new provider.


## Repository DE441 LFS pointers

Main commit `4daacc1` adds two DE441 SPK LFS pointers (1,651,119,104 and 1,656,830,976 bytes) and technical comments. The supplied comments describe coverage, but pointers and local checksum files alone do not verify downloaded bytes or supply lunar orientation, time-scale and aberration handling. The current environment could not reach GitHub LFS object storage after the merge; no kernel was read and no kernel-backed provider is claimed. Do not bundle the multi-gigabyte kernels into the frontend or serverless deployment.
