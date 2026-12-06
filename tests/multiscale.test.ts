import { describe, it, expect } from 'vitest';
import { combineRadialLayers, sphericalElevationDeg, classifyClearance, destinationAlongRay, sampleRegionalRay, type Observer, type RadialLayer } from '../src/terrain/multiscale';

// Synthetic mathematical verification fixtures, not lunar measurements.
const R = 1737400;
const obs: Observer = { frame: 'MOON_ME DE421', datumRadiusM: R, lunarRadiusM: R, elevationM: 0, eyeHeightM: 0, elevationErrorBoundM: 1 };
const layer = (start: number, end: number, samples: RadialLayer['samples'], overrides: Partial<RadialLayer> = {}): RadialLayer => ({ source: { id: 'synthetic-math', frame: obs.frame, datumRadiusM: R, resolutionM: 10, synthetic: true, validated: true }, startM: start, endM: end, coverageComplete: true, samples, ...overrides });
const s = (distanceM: number, elevationM: number | null, errorBoundM: number | null = 2) => ({ distanceM, elevationM, errorBoundM });

describe('spherical multiscale envelope primitives (mathematical fixtures)', () => {
  it('matches flat sphere analytic dip and a ridge', () => {
    expect(sphericalElevationDeg(R, R, 0, 10000, 0)).toBeCloseTo(-10000 / (2 * R) * 180 / Math.PI, 10);
    const theta = 50000 / R;
    const expected = Math.atan2((R + 1000) * Math.cos(theta) - R, (R + 1000) * Math.sin(theta)) * 180 / Math.PI;
    expect(sphericalElevationDeg(R, R, 0, 50000, 1000)).toBeCloseTo(expected, 12);
  });
  it('preserves both layers and finds a distant ridge beyond local coverage', () => {
    const local = layer(100, 20000, [s(100, 0), s(10000, 10), s(20000, 0)]);
    const regional = layer(20000, 80000, [s(20000, 0), s(50000, 2000), s(80000, 0)]);
    const result = combineRadialLayers(obs, [local, regional], 100, 80000);
    expect(result.status).toBe('VALID');
    expect(result.layers).toHaveLength(2);
    expect(result.nominalDeg).toBe(result.layers[1].nominalDeg);
    expect(result.lowerDeg!).toBeLessThan(result.nominalDeg!);
    expect(result.upperDeg!).toBeGreaterThan(result.nominalDeg!);
    expect(classifyClearance(result, result.upperDeg! + 1, 0, -90, 0)).toBe('CONFIDENTLY_VISIBLE');
    expect(classifyClearance(result, result.lowerDeg! - 1, 0, -90, 0)).toBe('CONFIDENTLY_OBSTRUCTED');
    expect(classifyClearance(result, result.nominalDeg!, 0, -90, 0)).toBe('UNCERTAIN');
  });
  it('does not infer bounds or fill missing coverage', () => {
    const unknown = combineRadialLayers(obs, [layer(100, 1000, [s(100, 0, null)])], 100, 1000);
    expect(classifyClearance(unknown, 50, 0, 0, 0)).toBe('UNCERTAIN');
    const gap = combineRadialLayers(obs, [layer(100, 500, [s(100, 0)]), layer(501, 1000, [s(501, 0)])], 100, 1000);
    expect(gap.status).toBe('INCOMPLETE_COVERAGE');
    expect(classifyClearance(gap, 50, 0, 0, 0)).toBe('INCOMPLETE_COVERAGE');
    const nodata = combineRadialLayers(obs, [layer(100, 1000, [s(100, 0), s(500, null)])], 100, 1000);
    expect(nodata.status).toBe('INCOMPLETE_COVERAGE');
  });
  it('rejects invalid frame, datum, source and radial ordering', () => {
    const l = layer(100, 1000, [s(100, 0), s(500, 0)]);
    expect(combineRadialLayers({ ...obs, frame: 'unknown' }, [l], 100, 1000).status).toBe('INVALID_SOURCE');
    expect(combineRadialLayers({ ...obs, frame: 'unknown' }, [{ ...l, source: { ...l.source, synthetic: false, frame: 'unknown' } }], 100, 1000).status).toBe('INVALID_SOURCE');
    expect(combineRadialLayers({ ...obs, datumRadiusM: R + 1 }, [l], 100, 1000).status).toBe('INVALID_SOURCE');
    expect(combineRadialLayers(obs, [{ ...l, source: { ...l.source, validated: false } }], 100, 1000).status).toBe('INVALID_SOURCE');
    expect(combineRadialLayers(obs, [{ ...l, samples: [s(500, 0), s(100, 0)] }], 100, 1000).status).toBe('INVALID_SOURCE');
  });
  it('rejects layers extending beyond the requested interval rather than classifying an outside ridge', () => {
    const extended = layer(100, 2000, [s(100, 0), s(1000, 0), s(2000, 1000)]);
    const result = combineRadialLayers(obs, [extended], 100, 1000);
    expect(result.status).toBe('INVALID_SOURCE');
    expect(classifyClearance(result, 1, 0, -90, 0)).toBe('INVALID_SOURCE');
  });
  it('traverses geodesic rays near the pole without inventing coverage', () => {
    const pole = { latitudeDeg: -90, longitudeDeg: 45, lunarRadiusM: R };
    const p = destinationAlongRay(pole, 0, 1000);
    expect(p.latitudeDeg).toBeCloseTo(-90 + 1000 / R * 180 / Math.PI, 9);
    expect(p.longitudeDeg).toBeCloseTo(45, 8);
    const east = destinationAlongRay(pole, 90, 1000);
    expect(east.longitudeDeg).toBeCloseTo(135, 8);
    const source = layer(100, 1000, [s(100, 0)]).source;
    const ray = sampleRegionalRay(pole, 90, 100, 1000, 250, source, (_lat, _lon) => ({ elevationM: 0, errorBoundM: null }));
    expect(ray.samples.map(p => p.distanceM)).toEqual([100, 350, 600, 850, 1000]);
    expect(combineRadialLayers(obs, [ray], 100, 1000).status).toBe('INCOMPLETE_COVERAGE');
    expect(() => sampleRegionalRay(pole, 0, 1, 100000, 1, source, () => ({ elevationM: 0, errorBoundM: 0 }))).toThrow(/oversized/);
  });

});
