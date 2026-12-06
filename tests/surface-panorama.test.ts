/**
 * Surface panorama: the rendered silhouette and the visibility verdict must come from
 * the same terrain profile, or the picture can silently disagree with the tables.
 *
 * Each test would fail for a plausible wrong implementation:
 *   - sampling the profile with a different azimuth convention than the engine would
 *     put the Sun on the wrong side of a ridge;
 *   - comparing elevation to 0° instead of to the ridge would mark a body visible
 *     while it sits behind terrain;
 *   - drawing only the skyline whenever the analysis is gated would still *look*
 *     authoritative unless the model records the gate.
 */
import { describe, expect, it } from 'vitest';
import { simulateMission, DEFAULT_CONFIG } from '../src/engine/simulation';
import { siteById } from '../src/data/landingSites';
import { surfaceModel, agreeingVisible, disagreements } from '../src/engine/surfacePanorama';
import { terrainElevationAt } from '../src/engine/horizonPhysics';

const START = Date.parse('2026-09-01T00:00:00Z');
const DAY_MS = 24 * 3_600_000;

const rig = (id: string) => {
  const site = siteById(id)!;
  const sim = simulateMission(site, START, START + 10 * DAY_MS, { ...DEFAULT_CONFIG, stepMinutes: 60 });
  return { site, current: sim.samples[0] };
};

describe('surface panorama model', () => {
  it('samples the same profile the engine uses, azimuth by azimuth', () => {
    const { site, current } = rig('shackleton-rim');
    const model = surfaceModel(site.terrain, current, { stepDeg: 5 });
    for (const p of model.skyline) {
      expect(p.elevationDeg).toBeCloseTo(terrainElevationAt(site.terrain, p.azimuthDeg), 10);
    }
    expect(model.skyline.length).toBe(73); // 0..360 inclusive at 5°
    // The ring is closed: the last point repeats due north so there is no seam.
    expect(model.skyline.at(-1)!.elevationDeg).toBeCloseTo(model.skyline[0].elevationDeg, 10);
  });

  it('reports the highest ridge and its azimuth from the profile itself', () => {
    const { site, current } = rig('shackleton-rim');
    const model = surfaceModel(site.terrain, current);
    const brute = site.terrain.elevations.slice(0, 360);
    expect(model.highestRidgeDeg).toBeCloseTo(Math.max(...brute), 10);
    expect(model.highestRidgeAzimuthDeg).toBeGreaterThanOrEqual(0);
    expect(model.highestRidgeAzimuthDeg).toBeLessThan(360);
  });

  it('compares each body to its own ridge, not to the horizon at 0°', () => {
    const { site, current } = rig('shackleton-rim');
    const model = surfaceModel(site.terrain, current);
    const sun = model.bodies.find((b) => b.kind === 'sun')!;
    expect(sun.clearanceDeg).toBeCloseTo(
      current.sun.elevationDeg - terrainElevationAt(site.terrain, current.sun.azimuthDeg), 10,
    );
    expect(sun.engineVisible).toBe(current.sunVisibility.visible);
    // geometry verdict is derived, never copied over the engine's
    expect(sun.clearsRidge).toBe(sun.clearanceDeg >= 0);
  });

  it('keeps a body below the ridge below it, even when its elevation is positive', () => {
    const { site, current } = rig('shackleton-rim');
    const model = surfaceModel(site.terrain, current);
    for (const b of model.bodies) {
      if (b.reason === 'terrain') {
        expect(b.clearsRidge).toBe(false);
        expect(b.clearanceDeg).toBeLessThanOrEqual(0);
      }
    }
    // Sun and Earth agree with the engine at every instant sampled, within the margin rule.
    expect(disagreements(model).every((b) => b.kind === 'relay')).toBe(true);
    expect(agreeingVisible(model).length).toBe(model.bodies.filter((b) => b.clearsRidge && b.engineVisible).length);
  });

  it('marks the panorama gated rather than dropping the silhouette', () => {
    const { site, current } = rig('shackleton-rim');
    const open = surfaceModel(site.terrain, current);
    const gated = surfaceModel(site.terrain, current, { visibilityBlocked: true });
    expect(gated.skyline.length).toBe(open.skyline.length);
    expect(gated.provenance).toMatch(/gated/i);
    expect(open.provenance).not.toMatch(/gated/i);
  });

  it('carries the profile provenance instead of asserting a DEM that is not there', () => {
    const { site, current } = rig('shackleton-rim');
    const model = surfaceModel(site.terrain, current);
    expect(model.fromDem).toBe(site.terrain.kind === 'dem');
    expect(model.eyeHeightM).toBe(site.terrain.eyeHeightM);
    expect(model.provenance).toContain(site.terrain.label);
    expect(model.provenance).toMatch(/illustrative mask|real DEM horizon profile/);
  });

  it('tracks the Sun across a full lunar day without inventing clearance', () => {
    const site = siteById('shackleton-rim')!;
    const sim = simulateMission(site, START, START + 30 * DAY_MS, { ...DEFAULT_CONFIG, stepMinutes: 240 });
    let sawClear = false;
    let sawBlocked = false;
    for (const current of sim.samples) {
      const m = surfaceModel(site.terrain, current, { stepDeg: 10 });
      const sun = m.bodies[0];
      expect(Number.isFinite(sun.clearanceDeg)).toBe(true);
      if (sun.clearsRidge) sawClear = true; else sawBlocked = true;
    }
    // A 30-day window at this site crosses both states; a model that always said
    // "visible" or always "blocked" would fail here.
    expect(sawClear && sawBlocked).toBe(true);
  });
});
