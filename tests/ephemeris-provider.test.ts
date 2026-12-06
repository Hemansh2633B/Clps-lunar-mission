import { describe, expect, it } from 'vitest';
import { ANALYTICAL_PROVIDER, providerCovers, selectEphemerisProvider } from '../src/engine/ephemerisProvider';
import { computeEphemeris } from '../src/engine/ephemeris';
import { siteById } from '../src/data/landingSites';

describe('ephemeris provider boundary', () => {
  it('routes analytical values through the existing engine without changing them', () => {
    const site = siteById('shackleton-rim')!;
    const time = Date.parse('2026-12-20T08:00:00Z');
    expect(selectEphemerisProvider('analytical').evaluate(site, time)).toEqual(computeEphemeris(site, time));
    expect(ANALYTICAL_PROVIDER.cacheIdentity).toMatch(/astronomy-engine/);
  });
  it('rejects an unavailable kernel rather than silently falling back', () => {
    expect(() => selectEphemerisProvider('spice-de441')).toThrow(/unavailable/);
    expect(providerCovers(ANALYTICAL_PROVIDER, Date.now())).toBeNull();
    expect(providerCovers(ANALYTICAL_PROVIDER, NaN)).toBe(false);
  });
  it('treats explicit provider coverage bounds as inclusive', () => {
    const provider = { ...ANALYTICAL_PROVIDER, coverageUtcMs: [100, 200] as const };
    expect([99, 100, 150, 200, 201].map(t => providerCovers(provider, t))).toEqual([false, true, true, true, false]);
  });
});
