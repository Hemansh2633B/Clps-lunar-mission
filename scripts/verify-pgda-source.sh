#!/usr/bin/env bash
# Run only as an explicit live check, never in ordinary offline CI.
# The fixed URLs are listed by NASA PGDA product 78. Output contains only
# checksums and HTTP status, never the downloaded source raster.
set -uo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failed=0
for site in Site01 Site04; do
  name="${site}_final_adj_5mpp_surf.tif"
  local_file="chandra-data/lola-5m/$site/$name"
  url="https://pgda.gsfc.nasa.gov/data/LOLA_5mpp/$site/$name"
  case "$site" in
    Site01) expected=3ba7b97cb00a2bcf21189c3aeb535f65afc21207154ab9f0d43c5bdc1f7e747e ;;
    Site04) expected=38ff70dbdf2f066c2cfa94a646c3a59d653ce7f6b4528b15fc1b43ee397ce758 ;;
  esac
  if ! local_hash=$(sha256sum "$local_file" | cut -d' ' -f1); then
    echo "::error title=PGDA source comparison::$site repository copy could not be read"
    failed=1; continue
  fi
  if [[ "$local_hash" != "$expected" ]]; then
    echo "::error title=PGDA source comparison::$site repository hash mismatch: $local_hash; expected $expected"
    failed=1; continue
  fi
  # No redirects: only a complete HTTP 200 response directly from the pinned
  # HTTPS publisher endpoint qualifies. Cap both time and downloaded size.
  code=$(curl --silent --show-error --proto '=https' --max-time 180 --max-filesize 60000000 --output "$work/$name" --write-out '%{http_code}' "$url")
  status=$?
  if [[ $status -ne 0 || "$code" != 200 ]]; then
    echo "::error title=PGDA source comparison::$site download failed: curl=$status HTTP=$code; no byte comparison"
    failed=1; continue
  fi
  remote_hash=$(sha256sum "$work/$name" | cut -d' ' -f1)
  if [[ "$remote_hash" != "$expected" ]]; then
    echo "::error title=PGDA source comparison::$site publisher SHA-256 $remote_hash differs from repository SHA-256 $expected"
    failed=1; continue
  fi
  echo "::notice title=PGDA source comparison::$site publisher HTTP 200 SHA-256 $remote_hash matches repository bytes"
done
exit "$failed"
