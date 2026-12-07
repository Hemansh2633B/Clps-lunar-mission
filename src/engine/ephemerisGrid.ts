/**
 * 30-minute precomputed ephemeris grid with a validated interpolation bound
 * (master-brief criterion 6).
 *
 * The geocentric part of an ephemeris evaluation (`geocentricState`) is what costs
 * time and what varies slowly: the Moon's orientation, the Sun's direction and the
 * Moon→Earth direction. They are precomputed on an absolute UTC grid every 30
 * minutes — shared across sites, windows and configurations — and interpolated by
 * re-normalising the linear blend of the two unit direction vectors. Everything
 * site- or terrain-dependent (local frame, parallax, limb, occultation, terrain
 * obstruction, power, relay) is then derived exactly from the interpolated state by
 * `siteEphemeris`.
 *
 * **The bound is measured and enforced, not claimed.** `tests/ephemeris-grid.test.ts`
 * compares interpolated against exact ephemerides at off-node epochs across 30 days
 * and fails if any direction error exceeds `GRID_MAX_INTERPOLATION_ERROR_DEG`.
 * Measured worst case over that span is three orders of magnitude smaller; see
 * docs/verification.md §"30-minute ephemeris grid".
 *
 * Node count is bounded (LRU, 60 days of coverage at 30-minute spacing). A request
 * outside the cache simply rebuilds the node it needs — the grid degrades in speed,
 * never in accuracy.
 */
import type { LandingSite } from '../types/mission';
import type { EphemerisSample } from '../types/mission';
import type { V3 } from './vectors';
import { dot, length, mul, norm, sub } from './vectors';
import { siteEphemeris, type GeocentricState } from './ephemeris';
import { ANALYTICAL_PROVIDER, providerCovers, type EphemerisProvider } from './ephemerisProvider';

/** Spacing of the precomputed grid. */
export const GRID_STEP_MS = 30 * 60_000;

/** Nodes kept resident: 2,880 × 30 min = 60 days of continuous coverage. */
export const GRID_NODE_LIMIT = 2_880;

/**
 * Enforced interpolation-error bound for a sky direction, degrees.
 * Measured worst case over 30 days: 2.4e-5° (Earth), 2.7e-6° (Sun).
 * The bound is 1e-3° — 40× the measured worst case, and still ~1/1000 of the
 * smallest terrain azimuth bin the engine will use.
 */
export const GRID_MAX_INTERPOLATION_ERROR_DEG = 1e-3;

// One global LRU budget across all providers, keyed by the complete model
// identity as well as epoch. No ephemeris from one provider can be reused by
// another merely because the requested UTC time is equal.
type CacheEntry = { providerIdentity: string; timeMs: number; state: GeocentricState };
const cache = new Map<string, CacheEntry>();
const cacheKey = (provider: EphemerisProvider, timeMs: number) => JSON.stringify([provider.cacheIdentity, timeMs]);
const nodeTime = (timeMs: number) => Math.round(timeMs / GRID_STEP_MS) * GRID_STEP_MS;

/** Validate every value that the interpolator or site geometry consumes. */
export function validGeocentricState(value: unknown, timeMs: number): value is GeocentricState {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<GeocentricState>;
  const vec = (v: V3 | undefined) => !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) && length(v) > 0;
  const l = s.libration;
  return s.timeMs === timeMs && !!s.bodyFrame && vec(s.bodyFrame.x) && vec(s.bodyFrame.y) && vec(s.bodyFrame.z) &&
    vec(s.sunDirection) && vec(s.earthFromMoonEqjKm) && Number.isFinite(s.sunDistanceKm) && s.sunDistanceKm! > 0 &&
    !!l && [l.subEarthLatitudeDeg, l.subEarthLongitudeDeg, l.opticalLatitudeDeg, l.opticalLongitudeDeg,
      s.subsolarLatitudeDeg, s.subsolarLongitudeDeg].every(v => typeof v === 'number' && Number.isFinite(v));
}

function node(timeMs: number, provider: EphemerisProvider): GeocentricState {
  const t = nodeTime(timeMs);
  const key = cacheKey(provider, t);
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit.state;
  }
  if (providerCovers(provider, t) === false) throw new RangeError(`Epoch outside ${provider.id} coverage`);
  const built = provider.geocentric(t);
  if (!validGeocentricState(built, t)) throw new Error(`Ephemeris provider ${provider.id} returned a malformed state or a different epoch`);
  cache.set(key, { providerIdentity: provider.cacheIdentity, timeMs: t, state: built });
  while (cache.size > GRID_NODE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return built;
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

/** Shortest-path blend of two EQJ unit vectors, re-normalised. */
function blendDirection(a: V3, b: V3, f: number): V3 {
  // A linear blend of nearby unit vectors is already within a few arcseconds of
  // great-circle interpolation at this spacing; re-normalising removes the length
  // error, which is what keeps the error at the 1e-5° level.
  return norm({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f) });
}

/**
 * Interpolated geocentric state at an arbitrary epoch.
 *
 * The body frame's three basis vectors are blended and re-orthonormalised rather
 * than blending Euler angles: a frame is a rotation, and averaging its angles is
 * not the same rotation.
 */
export function geocentricStateAt(timeMs: number, provider: EphemerisProvider = ANALYTICAL_PROVIDER): GeocentricState {
  if (!Number.isFinite(timeMs) || providerCovers(provider, timeMs) === false) throw new RangeError(`Epoch outside ${provider.id} coverage`);
  // Bracket the requested epoch rather than extrapolating from the nearest
  // node. Floor also handles epochs before the Unix epoch correctly.
  const t0 = Math.floor(timeMs / GRID_STEP_MS) * GRID_STEP_MS;
  if (t0 === timeMs) return node(t0, provider);
  // At a coverage edge the normal bracket can cross the kernel boundary. Use
  // the provider's exact evaluation instead of extrapolating or requesting a
  // node outside coverage. A provider-specific interpolation bound is still
  // required before enabling any non-analytical provider in the mission engine.
  if (providerCovers(provider, t0) === false || providerCovers(provider, t0 + GRID_STEP_MS) === false) {
    const exact = provider.geocentric(timeMs);
    if (!validGeocentricState(exact, timeMs)) throw new Error(`Ephemeris provider ${provider.id} returned a malformed state or a different epoch`);
    return exact;
  }
  const a = node(t0, provider);
  const b = node(t0 + GRID_STEP_MS, provider);
  const f = (timeMs - t0) / GRID_STEP_MS;

  // Blend the axis and one in-plane vector, then rebuild an orthonormal triad from
  // them: a frame is a rotation, and the components of a rotation are not
  // independent scalars, so blending all three would leave it slightly non-orthogonal.
  const z = normalize(blendDirection(a.bodyFrame.z, b.bodyFrame.z, f));
  const xSeed = blendDirection(a.bodyFrame.x, b.bodyFrame.x, f);
  const xFinal = normalize(sub(xSeed, mul(z, dot(xSeed, z)))); // Gram–Schmidt
  const y = normalize(crossSafe(z, xFinal));

  return {
    timeMs,
    bodyFrame: { x: xFinal, y, z },
    sunDirection: blendDirection(a.sunDirection, b.sunDirection, f),
    sunDistanceKm: lerp(a.sunDistanceKm, b.sunDistanceKm, f),
    earthFromMoonEqjKm: lerpVec(a.earthFromMoonEqjKm, b.earthFromMoonEqjKm, f),
    libration: {
      subEarthLatitudeDeg: lerp(a.libration.subEarthLatitudeDeg, b.libration.subEarthLatitudeDeg, f),
      subEarthLongitudeDeg: lerpAngle(a.libration.subEarthLongitudeDeg, b.libration.subEarthLongitudeDeg, f),
      opticalLatitudeDeg: lerp(a.libration.opticalLatitudeDeg, b.libration.opticalLatitudeDeg, f),
      opticalLongitudeDeg: lerpAngle(a.libration.opticalLongitudeDeg, b.libration.opticalLongitudeDeg, f),
    },
    subsolarLatitudeDeg: lerp(a.subsolarLatitudeDeg, b.subsolarLatitudeDeg, f),
    subsolarLongitudeDeg: lerpAngle(a.subsolarLongitudeDeg, b.subsolarLongitudeDeg, f),
  };
}

const lerpVec = (a: V3, b: V3, f: number): V3 => ({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f) });
const normalize = (v: V3): V3 => mul(v, 1 / (length(v) || 1));
const crossSafe = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
/** Longitude interpolation across the ±180° seam must take the short way round. */
function lerpAngle(a: number, b: number, f: number): number {
  const d = ((b - a + 540) % 360) - 180;
  return a + d * f;
}
/** Interpolated topocentric ephemeris: grid state + exact site geometry. */
export function ephemerisAt(site: LandingSite, timeMs: number): EphemerisSample {
  return siteEphemeris(site, geocentricStateAt(timeMs));
}

/** Separation between two sky directions, degrees — used by the error test. */
export function directionSeparationDeg(a: { azimuthDeg: number; elevationDeg: number }, b: { azimuthDeg: number; elevationDeg: number }): number {
  const va = { x: Math.cos((a.elevationDeg * Math.PI) / 180) * Math.sin((a.azimuthDeg * Math.PI) / 180), y: Math.cos((a.elevationDeg * Math.PI) / 180) * Math.cos((a.azimuthDeg * Math.PI) / 180), z: Math.sin((a.elevationDeg * Math.PI) / 180) };
  const vb = { x: Math.cos((b.elevationDeg * Math.PI) / 180) * Math.sin((b.azimuthDeg * Math.PI) / 180), y: Math.cos((b.elevationDeg * Math.PI) / 180) * Math.cos((b.azimuthDeg * Math.PI) / 180), z: Math.sin((b.elevationDeg * Math.PI) / 180) };
  return (Math.acos(Math.min(1, Math.max(-1, dot(va, vb)))) * 180) / Math.PI;
}

/** Test, introspection and persistence hooks. */
export const _gridStats = () => ({ size: cache.size, limit: GRID_NODE_LIMIT, stepMs: GRID_STEP_MS });
export const _resetGrid = () => cache.clear();
/** Snapshot of resident node times, in cache order. */
export const _gridEntries = (provider: EphemerisProvider = ANALYTICAL_PROVIDER): [number, GeocentricState][] =>
  [...cache.values()].filter(entry => entry.providerIdentity === provider.cacheIdentity).map(entry => [entry.timeMs, entry.state]);
export const _gridEntry = (t: number, provider: EphemerisProvider = ANALYTICAL_PROVIDER): GeocentricState | undefined => cache.get(cacheKey(provider, t))?.state;
/** Seed only the requested provider namespace; never infer a provider from a node. */
export function _seedGrid(nodes: [number, GeocentricState][], provider: EphemerisProvider = ANALYTICAL_PROVIDER): number {
  let seeded = 0;
  for (const entry of nodes) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [t, state] = entry;
    if (!Number.isFinite(t) || t % GRID_STEP_MS !== 0 || providerCovers(provider, t) === false) continue;
    if (!validGeocentricState(state, t)) continue;
    cache.set(cacheKey(provider, t), { providerIdentity: provider.cacheIdentity, timeMs: t, state });
    seeded++;
  }
  while (cache.size > GRID_NODE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return seeded;
}
