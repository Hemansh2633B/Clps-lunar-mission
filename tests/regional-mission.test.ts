import { describe, it, expect } from 'vitest';
import { makeCustomSite } from '../src/data/landingSites';
import { simulateMission, DEFAULT_CONFIG, simulationKey, evaluateAt } from '../src/engine/simulation';
import { missionReportJSON, horizonCSV } from '../src/utils/export';
import { parseSession, SESSION_VERSION, type WorkspaceSnapshot } from '../src/tutorial/session';
import { horizonImportBlocked } from '../src/terrain/missionProfile';
import type { HorizonMask, RegionalHorizon } from '../src/terrain/types';

// Mathematical fixtures only, not measured lunar terrain or accuracy validation.
const source = { filename: 'fixture.tif', lunar_reference_frame: 'IAU_MOON', lunar_radius_m: 1737400, elevation_reference_radius_m: 1737400, elevation_reference: 'reference sphere', synthetic: false };
const local: HorizonMask = { latitude: -89.5, longitude: 45, radius_km: 5, horizon_radius_km: 4.9, edge_inset_m: 100, sampling_step_m: 20, grid_size: 257, grid_spacing_m: 39, eye_height_m: 2, azimuth_step_deg: 90, azimuths_deg: [0, 90, 180, 270], elevations_deg: [1, 2, 3, 4], ray_coverage_percent: [100, 100, 100, 100], max_obstacle_range_km: [1, 1, 1, 1], mean_coverage_percent: 100, synthetic: false, source, model: 'fixture', frame_note: 'fixture' };
const regional: RegionalHorizon = { latitude: -89.5, longitude: 45, observer_elevation_m: 100, eye_height_m: 2, start_m: 4900, end_m: 10000, step_m: 500, azimuth_step_deg: 90, source, ground_resolution_m_at_observer: [20, 20], model: 'fixture', coverage_note: 'not complete', rays: [0, 90, 180, 270].map(azimuth_deg => ({ azimuth_deg, nominal_elevation_deg: 5, max_obstacle_range_m: 6000, valid_samples: 12, total_samples: 12 })) };
const input = { name: 'Regional inspection', latitude: -89.5, longitude: 45, elevationM: 100, preset: 'flat' as const, horizon: local, regional };
const start = Date.parse('2026-12-20T08:00:00Z');

describe('regional inspection → mission boundary', () => {
  it('retains independent evidence and blocks all mission outputs even when every sampled point exists', async () => {
    const site = makeCustomSite(input);
    expect(site.terrain.analysisScale).toBe('regional');
    expect(site.terrain.elevations).toEqual(local.elevations_deg);
    expect(site.terrain.regionalInspection).toEqual(regional);
    expect(site.terrain.regionalInspection).not.toBe(regional);
    const sim = simulateMission(site, start, start + 86400000, DEFAULT_CONFIG);
    expect(sim.analysis.status).toBe('INCOMPLETE_COVERAGE');
    expect(sim.samples).toEqual([]);
    expect(sim.summary).toBeNull();
    const report = JSON.parse(await missionReportJSON(site, DEFAULT_CONFIG, sim, evaluateAt(site, start, DEFAULT_CONFIG)));
    expect(report.reproducibility.terrain.regionalInspection.rays).toEqual(regional.rays);
    expect(report.reproducibility.terrain.horizonScale).toBe('REGIONAL SAMPLED INSPECTION');
    expect(report.current).toBeNull();
    await expect(horizonCSV(site, evaluateAt(site, start, DEFAULT_CONFIG), sim, 'test')).rejects.toThrow(/blocked/);
    expect(simulationKey(site, start, start + 86400000, DEFAULT_CONFIG)).not.toBe(simulationKey(makeCustomSite({ ...input, regional: undefined }), start, start + 86400000, DEFAULT_CONFIG));
  });
  it('blocks incomplete, unaligned or wrong-observer data rather than inventing a joined mask', () => {
    expect(() => makeCustomSite({ ...input, regional: { ...regional, observer_elevation_m: 101 } })).toThrow(/observer elevation/);
    expect(() => makeCustomSite({ ...input, latitude: -89.4 })).toThrow(/coordinates/);
    expect(() => makeCustomSite({ ...input, regional: { ...regional, start_m: 5000 } })).toThrow(/overlap/);
    expect(() => makeCustomSite({ ...input, regional: { ...regional, latitude: -88 } })).toThrow(/observer/);
    expect(() => makeCustomSite({ ...input, regional: { ...regional, rays: [{ ...regional.rays[0], max_obstacle_range_m: 11000 }, ...regional.rays.slice(1)] } })).toThrow(/obstacle ranges/);
    expect(() => makeCustomSite({ ...input, regional: { ...regional, rays: [{ ...regional.rays[0], valid_samples: -1 }, ...regional.rays.slice(1)] } })).toThrow(/sample counts/);
    expect(horizonImportBlocked({ ...local, elevations_deg: [1, NaN, 3, 4] })).toMatch(/no valid terrain/i);
  });
  it('round-trips the blocked inspection in briefing sessions and rejects tampering', () => {
    const site = makeCustomSite(input);
    const ws: WorkspaceSnapshot = { selectedId: site.id, baselineMs: start, slipDays: 0, config: { ...DEFAULT_CONFIG }, viewDays: 30, timeMs: start, mode: 'planner', compareMode: false, terrainView: false, spaceView: false, scenarios: [], playing: false, speed: 3600, customSites: [site] };
    const payload = { v: SESSION_VERSION, user: ws, training: ws };
    const restored = parseSession(JSON.stringify(payload));
    expect(restored?.user.customSites[0].terrain.regionalInspection?.rays).toEqual(regional.rays);
    expect(simulateMission(restored!.user.customSites[0], start, start + 86400000, DEFAULT_CONFIG).analysis.status).toBe('INCOMPLETE_COVERAGE');
    const bad = structuredClone(payload);
    bad.user.customSites[0].terrain.analysisScale = 'local';
    expect(parseSession(JSON.stringify(bad))).toBeNull();
  });
  it('keeps unknown regional rays explicitly null and blocks even if a caller tampers with the label', () => {
    const rays = [...regional.rays];
    rays[0] = { ...rays[0], nominal_elevation_deg: null, max_obstacle_range_m: null, valid_samples: 0 };
    const site = makeCustomSite({ ...input, regional: { ...regional, rays } });
    expect(site.terrain.regionalInspection?.rays[0].nominal_elevation_deg).toBeNull();
    site.terrain.analysisScale = 'local';
    expect(simulateMission(site, start, start + 86400000, DEFAULT_CONFIG).analysis.status).toBe('INCOMPLETE_COVERAGE');
  });
});
