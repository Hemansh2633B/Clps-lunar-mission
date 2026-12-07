import type { TerrainProfile } from '../types/mission';
import type { HorizonMask, RegionalHorizon } from './types';
import { regionalComparison } from './regional';
import { classifyFrame, convertSite, rotateMaskAzimuths, frameResidualDeg } from '../engine/lunarFrame';

/**
 * Convert a ray-marched DEM horizon into a mission terrain profile WITHOUT
 * re-synthesizing it. The measured/sample elevations are preserved verbatim;
 * no illustrative ripple, base offset, or elevation clamp is applied.
 *
 * Frame compatibility is resolved here, at the boundary between the DEM source
 * frame and the IAU 2015 ephemeris frame. Recognized frames (MOON_ME / MOON_PA /
 * IAU) are rotated into the ephemeris frame with SPICE-verified constants and the
 * residual is disclosed. An unrecognized frame is marked FRAME UNVERIFIED and is
 * blocked from quantitative mission visibility by horizonImportBlocked (it remains
 * viewable in Terrain Lab). Frames are never combined silently.
 */
export function terrainProfileFromHorizon(mask: HorizonMask): TerrainProfile {
  if (mask.azimuths_deg.length !== mask.elevations_deg.length || mask.elevations_deg.length === 0) {
    throw new Error('Horizon mask has inconsistent azimuth/elevation arrays.');
  }
  if (360 % mask.azimuth_step_deg !== 0 || mask.elevations_deg.length !== 360 / mask.azimuth_step_deg) {
    throw new Error('Horizon mask azimuth step does not match its sample count.');
  }
  const cls = classifyFrame(mask.source.lunar_reference_frame);
  let elevations = [...mask.elevations_deg];
  let azimuthOffsetDeg = 0;
  let frameVerified: boolean;
  let frameNote: string;
  let frameTransform: TerrainProfile['frameTransform'] = null;
  let frameResidual = 0;

  if (mask.synthetic) {
    // Procedural demo: no real reference frame applies. Allowed as a labeled demo,
    // never upgraded to a measured/scientific result downstream.
    frameVerified = true;
    frameNote = 'Synthetic demo horizon — procedural, no real lunar reference frame. Not for scientific use.';
  } else if (cls.recognized && cls.transform) {
    const conv = convertSite(mask.latitude, mask.longitude, cls.transform);
    azimuthOffsetDeg = conv.azimuthOffsetDeg;
    elevations = rotateMaskAzimuths(elevations, mask.azimuth_step_deg, azimuthOffsetDeg);
    frameVerified = true;
    frameTransform = cls.transform;
    frameResidual = frameResidualDeg(cls.transform);
    frameNote = cls.note;
  } else {
    frameVerified = false;
    frameNote = cls.note;
  }

  const kindLabel = mask.synthetic ? 'Synthetic demo horizon' : 'DEM-derived horizon';
  const provenance = describeSourceProvenance(mask);

  // Legacy certification was based on assumed companion metadata, not a
  // validated error model or pixel registration. Do not carry it into reports.
  const verticalUncertaintyM = undefined;

  let accuracyNote: string;
  if (mask.synthetic) {
    accuracyNote = `Azimuth sampling half-width is shown; vertical accuracy is not provided by the DEM metadata and is not certified. Synthetic demo terrain — procedural, no real lunar datum. Local analysis only: the horizon is ray-marched within the ${mask.radius_km} km crop (obstructions beyond ${mask.horizon_radius_km.toFixed(2)} km are not captured) — this is NOT a regional distant-horizon model. Azimuth-bin resolution is not vertical accuracy.`;
  } else {
    accuracyNote = `Azimuth sampling half-width is shown; vertical accuracy is not certified; legacy LDEM_*_ERR companion validation did not establish registration or error semantics. Local analysis only: the horizon is ray-marched within the ${mask.radius_km} km crop (obstructions beyond ${mask.horizon_radius_km.toFixed(2)} km are not captured) — this is NOT a regional distant-horizon model. Azimuth-bin resolution is not vertical accuracy.`;
  }

  return {
    label: `${kindLabel} · ${mask.source.filename}`,
    kind: 'dem',
    resolutionDeg: mask.azimuth_step_deg,
    elevations,
    features: [],
    uncertaintyDeg: mask.azimuth_step_deg / 2,
    eyeHeightM: mask.eye_height_m,
    sourceFrame: mask.source.lunar_reference_frame,
    sourceFile: mask.source.filename,
    synthetic: mask.synthetic,
    coveragePercent: mask.mean_coverage_percent,
    radiusKm: mask.radius_km,
    horizonRadiusKm: mask.horizon_radius_km,
    gridSize: mask.grid_size,
    samplingDeg: mask.azimuth_step_deg,
    accuracyNote,
    frameVerified,
    frameTransform,
    frameNote,
    frameResidualDeg: frameResidual,
    azimuthOffsetDeg,
    analysisScale: 'local',
    effectiveResolutionM: mask.grid_spacing_m,
    verticalUncertaintyM,
    ...(provenance ? { sourceProvenance: provenance } : {}),
  };
}

/** Attach sampled regional evidence to a mission site without treating the
 * sampled maxima as a complete horizon. The engine blocks conclusions until a
 * validated coverage and uncertainty model exists. Values remain in source frame. */
export function terrainProfileWithRegionalInspection(mask: HorizonMask, regional: RegionalHorizon, observerElevationM: number): TerrainProfile {
  const block = horizonImportBlocked(mask);
  if (block || mask.synthetic) throw new Error(block ?? 'Regional inspection requires a real local DEM.');
  if (!Number.isFinite(observerElevationM) || !Number.isFinite(regional.observer_elevation_m) ||
      Math.abs(observerElevationM - regional.observer_elevation_m) > 1e-6) {
    throw new Error('Regional observer elevation differs from the local terrain observer.');
  }
  if (!Number.isFinite(mask.horizon_radius_km) || mask.horizon_radius_km <= 0 ||
      !Number.isFinite(regional.start_m) || !Number.isFinite(regional.end_m) || !Number.isFinite(regional.step_m) ||
      regional.start_m <= 0 || regional.start_m > mask.horizon_radius_km * 1000 + 1e-6 ||
      regional.end_m <= mask.horizon_radius_km * 1000 || regional.end_m > 200000 || regional.step_m < 50 || regional.step_m > 10000) {
    throw new Error('Regional range must overlap the local horizon and extend beyond it.');
  }
  regionalComparison(mask, regional);
  const expectedCount = Math.ceil((regional.end_m - regional.start_m) / regional.step_m) + 1;
  if (expectedCount * regional.rays.length > 100000 || regional.rays.some(ray =>
      ray.total_samples !== expectedCount || (ray.valid_samples === 0
        ? ray.max_obstacle_range_m !== null
        : ray.max_obstacle_range_m === null || !Number.isFinite(ray.max_obstacle_range_m) || ray.max_obstacle_range_m < regional.start_m || ray.max_obstacle_range_m > regional.end_m))) {
    throw new Error('Regional sample counts or obstacle ranges do not match the requested interval.');
  }
  const profile = terrainProfileFromHorizon(mask);
  return {
    ...profile,
    label: `${profile.label} · regional sampled inspection`,
    analysisScale: 'regional',
    regionalRadiusKm: regional.end_m / 1000,
    regionalInspection: structuredClone(regional),
    accuracyNote: `${profile.accuracyNote} Regional samples are attached for inspection only; gaps between rays/samples and vertical uncertainty are unvalidated. Mission visibility is blocked.`,
  };
}

/**
 * Gate quantitative mission use of an imported horizon. Synthetic demos are
 * allowed (clearly labeled everywhere). A real DEM with an unrecognized frame is
 * FRAME UNVERIFIED: viewable in Terrain Lab, but blocked from mission visibility.
 * Incomplete ray coverage or NoData rays also block import (never invent elevations).
 */
export function horizonImportBlocked(mask: HorizonMask): string | null {
  if (mask.synthetic) return null; // allowed, but clearly labeled as a demo everywhere downstream
  const cls = classifyFrame(mask.source.lunar_reference_frame);
  if (!cls.recognized) {
    return `FRAME UNVERIFIED — ${cls.note} This horizon can be viewed in Terrain Lab but cannot be used for quantitative mission visibility until its reference frame is confirmed compatible with the IAU 2015 ephemeris frame.`;
  }
  if (mask.mean_coverage_percent !== 100 ||
      mask.ray_coverage_percent.length !== mask.elevations_deg.length ||
      mask.ray_coverage_percent.some((coverage) => !Number.isFinite(coverage) || coverage !== 100)) {
    return 'Real DEM horizon has incomplete ray coverage. Download a wider crop or choose a covered location before using it in the mission planner.';
  }
  if (mask.elevations_deg.some((h) => !Number.isFinite(h) || h <= -89.9 || h > 90)) {
    return 'One or more rays found no valid terrain sample. The mask cannot be used as a complete mission horizon.';
  }
  return null;
}

/**
 * One-line, human-readable account of where a horizon's DEM came from, built
 * only from fields the backend actually reported (dataset id, acquisition
 * provenance, resampling). Returns undefined when nothing was reported — the
 * absence of provenance is never papered over with a guess.
 */
export function describeSourceProvenance(mask: HorizonMask): string | undefined {
  if (mask.synthetic) return undefined;
  const parts: string[] = [];
  const src = mask.source;
  if (src.dataset_id) parts.push(`dataset ${src.dataset_id}`);
  const prov = src.provenance ?? {};
  const text = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 300 ? v : null);
  const sub = (typeof prov.subset_provenance === 'object' && prov.subset_provenance !== null ? prov.subset_provenance : {}) as Record<string, unknown>;
  const productId = text(prov.product_id) ?? text(sub.product_id);
  const sourceUrl = text(prov.source_url) ?? text(sub.source_url);
  const version = text(prov.product_version) ?? text(sub.product_version);
  const checksum = text(prov.source_checksum) ?? text(sub.subset_sha256) ?? text(sub.sha256);
  const retrieved = text(sub.retrieved_utc) ?? text(sub.downloaded_utc) ?? text(sub.created_utc);
  if (productId) parts.push(`product ${productId}`);
  if (version) parts.push(`version ${version}`);
  if (sourceUrl) parts.push(`source ${sourceUrl}`);
  if (retrieved) parts.push(`retrieved ${retrieved}`);
  if (checksum) parts.push(`checksum ${checksum}`);
  const citation = text(sub.citation);
  if (citation) parts.push(`citation ${citation}`);
  const authentication = text(sub.source_authentication);
  if (authentication) parts.push(authentication);
  if (mask.processing) parts.push(`resampled by ${mask.processing.engine} (${mask.processing.resampling}, ${mask.processing.transform})`);
  return parts.length > 0 ? parts.join(' · ').slice(0, 900) : undefined;
}
