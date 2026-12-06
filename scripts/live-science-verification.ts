/** Opt-in live JPL check. Run against the real Go API on a network-enabled host.
 * Results are genuine service responses or explicit errors, never fixtures.
 * This checks sky geometry only, not terrain or RF connectivity.
 */
import { siteById } from '../src/data/landingSites';
import { buildVerifyRequest, compareWithHorizons, type HorizonsVerifyResponse } from '../src/verification/horizons';

const base = process.env.CHANDRA_LIVE_API ?? 'http://127.0.0.1:8003';
const ids = ['shackleton-rim', 'haworth-rim', 'malapert-massif', 'connecting-ridge'];
const epochs = ['2026-12-01T00:00:00Z', '2027-07-15T00:00:00Z'];
let failed = 0;
for (const id of ids) for (const epoch of epochs) {
  const site = siteById(id);
  if (!site) throw new Error(`Missing catalogue site ${id}`);
  const request = buildVerifyRequest(site, Date.parse(epoch), 720, 2);
  const entry: Record<string, unknown> = { site: { id, latitude: site.latitude, longitude: site.longitude, elevationM: site.elevationM }, request, checkedUtc: new Date().toISOString() };
  try {
    const response = await fetch(`${base}/api/ephemeris/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(60000) });
    const raw = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${raw}`);
    const result = JSON.parse(raw) as HorizonsVerifyResponse;
    const comparisons = (['sun', 'earth'] as const).map(target => {
      const table = result.targets[target];
      if (!table) throw new Error(`Missing Horizons ${target} table`);
      return { target, provenance: table, comparison: compareWithHorizons(site, target, table) };
    });
    const accepted = comparisons.every(({ comparison }) => comparison.verdict === 'agree');
    if (!accepted) failed++;
    entry.status = accepted ? 'AGREE' : 'OUTSIDE_TOLERANCE'; entry.service = result.service; entry.conventions = result.conventions; entry.comparisons = comparisons;
    // Keep each summary below the GitHub annotation size limit; the full response remains in the job log.
    console.log('SUMMARY ' + JSON.stringify({ site: id, epoch, checkedUtc: entry.checkedUtc, status: entry.status,
      comparisons: comparisons.map(({ target, provenance, comparison }) => ({ target, source: provenance.ephemeris_source,
        frame: provenance.center_frame, sha256: provenance.response_sha256, retrievedUtc: provenance.retrieved_utc,
        verdict: comparison.verdict, samples: comparison.rows.length, maxSeparationDeg: comparison.maxSeparationDeg,
        maxAbsElevationDeg: comparison.maxAbsElevationDeg, maxAbsRangeKm: comparison.maxAbsRangeKm })) }));
  } catch (error) { failed++; entry.status = 'BLOCKED_OR_FAILED'; entry.error = error instanceof Error ? error.message : String(error); console.log('SUMMARY ' + JSON.stringify({ site: id, epoch, status: entry.status, error: entry.error })); }
  console.log(JSON.stringify(entry));
}
if (failed) { console.error(`${failed} live Horizons comparisons blocked or outside tolerance.`); process.exitCode = 1; }
