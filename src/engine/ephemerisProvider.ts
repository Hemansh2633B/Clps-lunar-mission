import { geocentricState, siteEphemeris, type GeocentricState } from './ephemeris';
import type { EphemerisSample, LandingSite } from '../types/mission';

/** An explicit provider contract; coverage is null when no bounded kernel coverage applies. */
export interface EphemerisProvider {
  readonly id: string;
  readonly cacheIdentity: string;
  readonly model: string;
  readonly inertialFrame: string;
  readonly lunarFrame: string;
  readonly inputTimeScale: string;
  readonly coverageUtcMs: readonly [number, number] | null;
  geocentric(timeMs: number): GeocentricState;
  evaluate(site: Pick<LandingSite, 'latitude' | 'longitude' | 'elevationM'>, timeMs: number): EphemerisSample;
}

/** Current analytical engine only. No DE441 kernel is loaded by this provider. */
export const ANALYTICAL_PROVIDER: EphemerisProvider = Object.freeze({
  id: 'analytical',
  cacheIdentity: 'astronomy-engine-2.1.19-iau2015-geocentric-v1',
  model: 'astronomy-engine analytical',
  inertialFrame: 'EQJ',
  lunarFrame: 'IAU 2015 Moon',
  inputTimeScale: 'UTC milliseconds',
  coverageUtcMs: null,
  geocentric: geocentricState,
  evaluate: (site: Pick<LandingSite, 'latitude' | 'longitude' | 'elevationM'>, timeMs: number) => siteEphemeris(site, geocentricState(timeMs)),
});

/** Never silently use the analytical model for a requested unavailable provider. */
export function selectEphemerisProvider(id: string): EphemerisProvider {
  if (id === ANALYTICAL_PROVIDER.id) return ANALYTICAL_PROVIDER;
  throw new Error(`Ephemeris provider "${id}" is unavailable; DE441/SPICE runtime integration is not installed.`);
}

/** Null means coverage is not supplied, not infinite or independently verified. */
export function providerCovers(provider: EphemerisProvider, timeMs: number): boolean | null {
  if (!Number.isFinite(timeMs)) return false;
  const coverage = provider.coverageUtcMs;
  return coverage ? timeMs >= coverage[0] && timeMs <= coverage[1] : null;
}
