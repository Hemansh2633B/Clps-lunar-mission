import { describe, expect, it } from 'vitest';
import { regionalComparison, regionalInspection } from '../src/terrain/regional';
import type { HorizonMask, RegionalHorizon } from '../src/terrain/types';

// Mathematical/serialization fixtures, never measured lunar observations.
const local = { azimuths_deg: [0, 180], azimuth_step_deg: 180, elevations_deg: [1, 2], ray_coverage_percent: [100, 100] } as HorizonMask;
const regional = { azimuth_step_deg: 180, rays: [
  { azimuth_deg: 0, nominal_elevation_deg: 3, max_obstacle_range_m: 30000, valid_samples: 4, total_samples: 4 },
  { azimuth_deg: 180, nominal_elevation_deg: null, max_obstacle_range_m: null, valid_samples: 0, total_samples: 4 },
] } as RegionalHorizon;
describe('regional comparison (sampled only)', () => {
  it('retains independent layers and never fills missing values', () => {
    const rows = regionalComparison(local, regional);
    expect(rows[0]).toMatchObject({ localDeg: 1, regionalDeg: 3, sampledMaxDeg: 3 });
    expect(rows[1].sampledMaxDeg).toBeNull();
    expect(regionalComparison({ ...local, ray_coverage_percent: [99, 100] }, regional)[0].sampledMaxDeg).toBeNull();
  });
  it('exports a deterministic, separate inspection with provenance and explicit limitations', () => {
    const a = regionalInspection(local, regional, 'test-version');
    expect(JSON.stringify(a)).toBe(JSON.stringify(regionalInspection(local, regional, 'test-version')));
    expect(a.classification).toBe('INCOMPLETE_COVERAGE');
    expect(a.disclaimer).toMatch(/not a mission report/i);
    expect(a.local).toBe(local);
    expect(a.regional).toBe(regional);
  });
  it('rejects mismatched azimuth arrays', () => {
    expect(() => regionalComparison(local, { ...regional, azimuth_step_deg: 90 })).toThrow(/sampling differs/);
    expect(() => regionalComparison(local, { ...regional, rays: [{ ...regional.rays[0], azimuth_deg: 1 }, regional.rays[1]] })).toThrow(/alignment differs/);
  });
});
