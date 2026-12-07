import type { HorizonMask, RegionalHorizon } from './types';
import { classifyFrame } from '../engine/lunarFrame';

/** A sampled-only comparison, never a visibility result. Missing rays remain null. */
export function regionalComparison(local: HorizonMask, regional: RegionalHorizon) {
  const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-6;
  const longitudeDelta = ((regional.longitude - local.longitude + 540) % 360 + 360) % 360 - 180;
  if (!close(local.latitude, regional.latitude) || !close(longitudeDelta, 0) || !close(local.eye_height_m, regional.eye_height_m)) {
    throw new Error('Regional and local observer coordinates or eye height differ.');
  }
  const l = local.source, r = regional.source;
  const lf = classifyFrame(l?.lunar_reference_frame), rf = classifyFrame(r?.lunar_reference_frame);
  if (!l || !r || local.synthetic || l.synthetic || r.synthetic || !lf.recognized || !rf.recognized || lf.transform !== rf.transform ||
      !close(l.lunar_radius_m, r.lunar_radius_m) || !close(l.elevation_reference_radius_m, r.elevation_reference_radius_m)) {
    throw new Error('Regional and local source frame or datum is incompatible.');
  }
  if (!Number.isFinite(local.azimuth_step_deg) || local.azimuth_step_deg <= 0 || 360 % local.azimuth_step_deg !== 0 ||
      regional.rays.length !== 360 / local.azimuth_step_deg || regional.rays.length !== local.azimuths_deg.length ||
      local.elevations_deg.length !== local.azimuths_deg.length || local.ray_coverage_percent.length !== local.azimuths_deg.length ||
      regional.azimuth_step_deg !== local.azimuth_step_deg) throw new Error('Regional and local azimuth sampling differs.');
  return local.azimuths_deg.map((azimuth, i) => {
    const ray = regional.rays[i];
    if (azimuth !== i * local.azimuth_step_deg || ray.azimuth_deg !== azimuth) throw new Error('Regional and local azimuth alignment differs.');
    if (!Number.isInteger(ray.valid_samples) || !Number.isInteger(ray.total_samples) || ray.valid_samples < 0 || ray.total_samples <= 0 || ray.valid_samples > ray.total_samples ||
        (ray.nominal_elevation_deg !== null && (!Number.isFinite(ray.nominal_elevation_deg) || ray.nominal_elevation_deg < -90 || ray.nominal_elevation_deg > 90)) ||
        (ray.valid_samples === 0) !== (ray.nominal_elevation_deg === null)) throw new Error('Regional ray sample counts or elevation are invalid.');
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
