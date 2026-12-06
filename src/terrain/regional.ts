import type { HorizonMask, RegionalHorizon } from './types';

/** A sampled-only comparison, never a visibility result. Missing rays remain null. */
export function regionalComparison(local: HorizonMask, regional: RegionalHorizon) {
  if (regional.rays.length !== local.azimuths_deg.length || regional.azimuth_step_deg !== local.azimuth_step_deg) throw new Error('Regional and local azimuth sampling differs.');
  return local.azimuths_deg.map((azimuth, i) => {
    const ray = regional.rays[i];
    if (ray.azimuth_deg !== azimuth) throw new Error('Regional and local azimuth alignment differs.');
    const localValue = local.elevations_deg[i];
    const remote = ray.nominal_elevation_deg;
    const sampled = Number.isFinite(localValue) && remote !== null && Number.isFinite(remote) && localValue > -89.9 && local.ray_coverage_percent[i] === 100 && ray.valid_samples === ray.total_samples && ray.total_samples > 0
      ? Math.max(localValue, remote) : null;
    return { azimuth, localDeg: localValue, regionalDeg: remote, sampledMaxDeg: sampled, validSamples: ray.valid_samples, totalSamples: ray.total_samples };
  });
}

/** Standalone inspection artifact, deliberately not a mission report or fingerprint. */
export function regionalInspection(local: HorizonMask, regional: RegionalHorizon, appVersion: string) {
  const rows = regionalComparison(local, regional);
  return {
    format: 'chandra-regional-sampled-inspection-v1',
    applicationVersion: appVersion,
    classification: 'INCOMPLETE_COVERAGE',
    disclaimer: 'Sampled nominal inspection only; no continuous terrain coverage or uncertainty bound is established. Not a mission report, RF assessment, or flight-certified result.',
    local,
    regional,
    rows,
  } as const;
}
