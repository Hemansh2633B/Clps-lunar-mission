import { classifyFrame } from '../engine/lunarFrame';

/** Experimental, deterministic envelope primitives. Not wired to the planner.
 * Error bounds here are *hard bounds supplied by a validated source/model*, not
 * standard deviations, ERR-grid values, or azimuth-bin widths. Completeness must
 * include unsampled terrain and discretization, not merely valid sample values.
 */
export type VisibilityClass = 'CONFIDENTLY_VISIBLE' | 'CONFIDENTLY_OBSTRUCTED' | 'UNCERTAIN' | 'INCOMPLETE_COVERAGE' | 'INVALID_SOURCE';
export interface TerrainLayerSource {
  id: string;
  frame: string;
  datumRadiusM: number;
  resolutionM: number;
  synthetic: boolean;
  /** Only set after independent frame, datum and product validation. */
  validated: boolean;
}
export interface RadialSample {
  distanceM: number;
  elevationM: number | null;
  /** Justified absolute error bound, including representation error; null if unknown. */
  errorBoundM: number | null;
}
export interface RadialLayer {
  source: TerrainLayerSource;
  startM: number;
  endM: number;
  /** A coverage assertion covering this whole interval, including between rays/samples. */
  coverageComplete: boolean;
  samples: RadialSample[];
}
export interface Observer {
  frame: string;
  datumRadiusM: number;
  lunarRadiusM: number;
  elevationM: number;
  eyeHeightM: number;
  elevationErrorBoundM: number | null;
}
export interface LayerEnvelope {
  source: TerrainLayerSource;
  startM: number;
  endM: number;
  complete: boolean;
  nominalDeg: number | null;
  lowerDeg: number | null;
  upperDeg: number | null;
}
export interface CombinedEnvelope {
  status: 'VALID' | 'INCOMPLETE_COVERAGE' | 'INVALID_SOURCE';
  layers: LayerEnvelope[];
  nominalDeg: number | null;
  lowerDeg: number | null;
  upperDeg: number | null;
}
const finite = (x: number) => Number.isFinite(x);
const isBound = (x: number | null) => x !== null && finite(x) && x >= 0;

/** Spherical observer tangent elevation at a geodesic arc distance. */
export function sphericalElevationDeg(lunarRadiusM: number, datumRadiusM: number, observerHeightM: number, distanceM: number, heightM: number): number {
  if (![lunarRadiusM, datumRadiusM, observerHeightM, distanceM, heightM].every(finite) || lunarRadiusM <= 0 || datumRadiusM + observerHeightM <= 0 || datumRadiusM + heightM <= 0 || distanceM <= 0 || distanceM >= Math.PI * lunarRadiusM / 2) throw new Error('Invalid spherical horizon geometry');
  const angle = distanceM / lunarRadiusM;
  const radial = datumRadiusM + heightM;
  return Math.atan2(radial * Math.cos(angle) - datumRadiusM - observerHeightM, radial * Math.sin(angle)) * 180 / Math.PI;
}

/** Combine disjoint or overlapping sampled layers. Missing intervals never imply flat terrain.
 * Layer envelopes describe only supplied samples; they do not establish continuous
 * visibility unless the caller has separately justified the complete-coverage assertion.
 * Layers must be restricted to the requested interval: a ridge outside it must
 * never contribute to a lower bound used to classify that interval obstructed.
 */
export function combineRadialLayers(observer: Observer, layers: RadialLayer[], requiredStartM: number, requiredEndM: number): CombinedEnvelope {
  const invalid = (): CombinedEnvelope => ({ status: 'INVALID_SOURCE', layers: [], nominalDeg: null, lowerDeg: null, upperDeg: null });
  if (!finite(requiredStartM) || !finite(requiredEndM) || requiredStartM <= 0 || requiredEndM <= requiredStartM || !finite(observer.lunarRadiusM) || observer.lunarRadiusM <= 0 || requiredEndM >= Math.PI * observer.lunarRadiusM / 2 || !finite(observer.datumRadiusM) || observer.datumRadiusM <= 0 || !finite(observer.elevationM) || !finite(observer.eyeHeightM) || observer.eyeHeightM < 0 || !observer.frame.trim() || (observer.elevationErrorBoundM !== null && !isBound(observer.elevationErrorBoundM))) return invalid();
  const out: LayerEnvelope[] = [];
  for (const layer of layers) {
    const src = layer.source;
    if (!src.validated || (!src.synthetic && !classifyFrame(src.frame).recognized) || !src.id.trim() || src.frame !== observer.frame || src.datumRadiusM !== observer.datumRadiusM || !finite(src.resolutionM) || src.resolutionM <= 0 || !finite(layer.startM) || !finite(layer.endM) || layer.startM < requiredStartM || layer.endM > requiredEndM || layer.endM <= layer.startM || layer.endM >= Math.PI * observer.lunarRadiusM / 2 || !layer.samples.length) return invalid();
    let nominal: number | null = null, lower: number | null = null, upper: number | null = null;
    let complete = layer.coverageComplete;
    let bounded = isBound(observer.elevationErrorBoundM);
    let prev = 0;
    for (const s of layer.samples) {
      if (!finite(s.distanceM) || s.distanceM < layer.startM || s.distanceM > layer.endM || s.distanceM <= prev || (s.errorBoundM !== null && !isBound(s.errorBoundM))) return invalid();
      prev = s.distanceM;
      if (s.elevationM === null) { complete = false; bounded = false; continue; }
      if (!finite(s.elevationM)) return invalid();
      try {
        const obs = observer.elevationM + observer.eyeHeightM;
        const e = sphericalElevationDeg(observer.lunarRadiusM, observer.datumRadiusM, obs, s.distanceM, s.elevationM);
        nominal = nominal === null ? e : Math.max(nominal, e);
        if (isBound(s.errorBoundM) && isBound(observer.elevationErrorBoundM)) {
          const lo = sphericalElevationDeg(observer.lunarRadiusM, observer.datumRadiusM, obs + observer.elevationErrorBoundM!, s.distanceM, s.elevationM - s.errorBoundM!);
          const hi = sphericalElevationDeg(observer.lunarRadiusM, observer.datumRadiusM, obs - observer.elevationErrorBoundM!, s.distanceM, s.elevationM + s.errorBoundM!);
          lower = lower === null ? lo : Math.max(lower, lo);
          upper = upper === null ? hi : Math.max(upper, hi);
        } else bounded = false;
      } catch { return invalid(); }
    }
    if (nominal === null) complete = false;
    out.push({ source: src, startM: layer.startM, endM: layer.endM, complete, nominalDeg: nominal, lowerDeg: bounded ? lower : null, upperDeg: bounded ? upper : null });
  }
  const sorted = [...out].filter(l => l.complete).sort((a, b) => a.startM - b.startM);
  let covered = requiredStartM;
  for (const layer of sorted) {
    if (layer.startM > covered) break;
    covered = Math.max(covered, layer.endM);
  }
  const max = (values: (number | null)[]) => values.length && values.every(v => v !== null) ? Math.max(...values as number[]) : null;
  const relevant = out.filter(l => l.endM >= requiredStartM && l.startM <= requiredEndM);
  const complete = covered >= requiredEndM && relevant.every(l => l.complete);
  return { status: complete ? 'VALID' : 'INCOMPLETE_COVERAGE', layers: out, nominalDeg: max(relevant.map(l => l.nominalDeg)), lowerDeg: complete ? max(relevant.map(l => l.lowerDeg)) : null, upperDeg: complete ? max(relevant.map(l => l.upperDeg)) : null };
}

/** Classification relative to a supplied body-limb threshold and hard bounds.
 * All angles use the same local frame and visible means the specified reference
 * point/limb clears both terrain and body thresholds; RF connectivity is not implied.
 */
export function classifyClearance(envelope: CombinedEnvelope, bodyElevationDeg: number, bodyErrorBoundDeg: number | null, bodyLimbDeg: number, bodyLimbErrorBoundDeg: number | null): VisibilityClass {
  if (envelope.status === 'INVALID_SOURCE' || !finite(bodyElevationDeg) || !finite(bodyLimbDeg) || (bodyErrorBoundDeg !== null && !isBound(bodyErrorBoundDeg)) || (bodyLimbErrorBoundDeg !== null && !isBound(bodyLimbErrorBoundDeg))) return 'INVALID_SOURCE';
  if (envelope.status !== 'VALID') return 'INCOMPLETE_COVERAGE';
  if (envelope.lowerDeg === null || envelope.upperDeg === null || !isBound(bodyErrorBoundDeg) || !isBound(bodyLimbErrorBoundDeg)) return 'UNCERTAIN';
  const lowerThreshold = Math.max(envelope.lowerDeg, bodyLimbDeg - bodyLimbErrorBoundDeg!);
  const upperThreshold = Math.max(envelope.upperDeg, bodyLimbDeg + bodyLimbErrorBoundDeg!);
  if (bodyElevationDeg - bodyErrorBoundDeg! > upperThreshold) return 'CONFIDENTLY_VISIBLE';
  if (bodyElevationDeg + bodyErrorBoundDeg! < lowerThreshold) return 'CONFIDENTLY_OBSTRUCTED';
  return 'UNCERTAIN';
}

export interface GeoSite { latitudeDeg: number; longitudeDeg: number; lunarRadiusM: number }
/** Great-circle destination using the observer's local north/east basis.
 * At an exact pole, longitude selects the meridian defining north and east.
 */
export function destinationAlongRay(site: GeoSite, azimuthDeg: number, distanceM: number): { latitudeDeg: number; longitudeDeg: number } {
  if (![site.latitudeDeg, site.longitudeDeg, site.lunarRadiusM, azimuthDeg, distanceM].every(finite) || Math.abs(site.latitudeDeg) > 90 || site.lunarRadiusM <= 0 || distanceM < 0 || distanceM >= Math.PI * site.lunarRadiusM / 2) throw new Error('Invalid geodesic ray');
  const rad = Math.PI / 180;
  const phi = site.latitudeDeg * rad, lon = site.longitudeDeg * rad, az = azimuthDeg * rad;
  const theta = distanceM / site.lunarRadiusM;
  const east = Math.sin(az), north = Math.cos(az);
  const x = Math.cos(phi) * Math.cos(lon) * Math.cos(theta) + (-east * Math.sin(lon) - north * Math.sin(phi) * Math.cos(lon)) * Math.sin(theta);
  const y = Math.cos(phi) * Math.sin(lon) * Math.cos(theta) + (east * Math.cos(lon) - north * Math.sin(phi) * Math.sin(lon)) * Math.sin(theta);
  const z = Math.sin(phi) * Math.cos(theta) + north * Math.cos(phi) * Math.sin(theta);
  return { latitudeDeg: Math.atan2(z, Math.hypot(x, y)) / rad, longitudeDeg: ((Math.atan2(y, x) / rad + 540) % 360) - 180 };
}

/** Bounded great-circle sampling adapter. A valid sample is not evidence that
 * intervening terrain is resolved, so coverageComplete is always false here.
 * Raster readers must establish coverage, source registration and an error
 * model separately before any result can be used for classification.
 */
export function sampleRegionalRay(site: GeoSite, azimuthDeg: number, startM: number, endM: number, stepM: number, source: TerrainLayerSource, sample: (latitudeDeg: number, longitudeDeg: number) => { elevationM: number | null; errorBoundM: number | null }): RadialLayer {
  if (![startM, endM, stepM].every(finite) || startM <= 0 || endM <= startM || stepM <= 0 || Math.ceil((endM - startM) / stepM) + 1 > 50000) throw new Error('Invalid or oversized regional ray');
  // Validate endpoints before invoking an operator-supplied raster sampler.
  destinationAlongRay(site, azimuthDeg, startM);
  destinationAlongRay(site, azimuthDeg, endM);
  const count = Math.ceil((endM - startM) / stepM);
  const samples: RadialSample[] = [];
  for (let i = 0; i <= count; i++) {
    const distanceM = i === count ? endM : startM + i * stepM;
    const point = destinationAlongRay(site, azimuthDeg, distanceM);
    samples.push({ distanceM, ...sample(point.latitudeDeg, point.longitudeDeg) });
  }
  return { source, startM, endM, coverageComplete: false, samples };
}
