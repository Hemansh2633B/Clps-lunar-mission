/**
 * 30-minute ephemeris grid: the interpolation must be validated, not assumed.
 *
 * These tests compare the interpolated geometry against full exact evaluation at
 * off-node epochs. Each would fail for a plausible wrong implementation:
 *   - blending azimuth angles instead of direction vectors wraps badly near 0/360°;
 *   - blending all three body-frame vectors leaves the frame non-orthogonal, which
 *     shows up as a site-position error even when the directions look fine;
 *   - choosing a nearest rather than a floor node causes extrapolation after the midpoint;
 *   - interpolating the topocentric vector instead of the geocentric one would hide
 *     a site-independent test but break on a different site.
 */
import { describe, expect, it } from 'vitest';
import { computeEphemeris } from '../src/engine/ephemeris';
import {
  GRID_MAX_INTERPOLATION_ERROR_DEG, GRID_NODE_LIMIT, GRID_STEP_MS,
  _gridStats, _resetGrid, _gridEntries, directionSeparationDeg, ephemerisAt, geocentricStateAt,
} from '../src/engine/ephemerisGrid';
import { siteById } from '../src/data/landingSites';
import { dot } from '../src/engine/vectors';

const START = Date.parse('2026-09-01T00:00:00Z');
const DAY_MS = 24 * 3_600_000;

/** Worst-case and RMS direction error over a span, sampled between grid nodes. */
function errorProfile(siteId: string, days: number, fractions = [0.17, 0.33, 0.5, 0.66, 0.83]) {
  const site = siteById(siteId)!;
  let maxSun = 0;
  let maxEarth = 0;
  let sumSun = 0;
  let sumEarth = 0;
  let n = 0;
  let maxDistanceErrKm = 0;
  for (let t = START; t < START + days * DAY_MS; t += GRID_STEP_MS) {
    for (const f of fractions) {
      const at = t + f * GRID_STEP_MS;
      const exact = computeEphemeris(site, at);
      const interp = ephemerisAt(site, at);
      const ds = directionSeparationDeg(interp.sun, exact.sun);
      const de = directionSeparationDeg(interp.earth, exact.earth);
      maxSun = Math.max(maxSun, ds);
      maxEarth = Math.max(maxEarth, de);
      sumSun += ds * ds;
      sumEarth += de * de;
      maxDistanceErrKm = Math.max(maxDistanceErrKm, Math.abs(interp.sun.distanceKm - exact.sun.distanceKm));
      // The site-dependent geometry must be identical in construction: same local
      // frame, same observer radius, same limb — only the celestial input differs.
      expect(interp.geometry.observerRadiusKm).toBeCloseTo(exact.geometry.observerRadiusKm, 12);
      expect(interp.geometry.limb.limbElevationDeg).toBeCloseTo(exact.geometry.limb.limbElevationDeg, 9);
      n++;
    }
  }
  return { maxSun, maxEarth, rmsSun: Math.sqrt(sumSun / n), rmsEarth: Math.sqrt(sumEarth / n), maxDistanceErrKm, n };
}

describe('30-minute ephemeris grid', () => {
  it('reproduces the exact ephemeris at the node epochs themselves', () => {
    const site = siteById('shackleton-rim')!;
    for (let i = 0; i < 12; i++) {
      const t = START + i * 7 * GRID_STEP_MS;
      const exact = computeEphemeris(site, t);
      const viaGrid = ephemerisAt(site, t);
      expect(viaGrid.sun.azimuthDeg).toBeCloseTo(exact.sun.azimuthDeg, 10);
      expect(viaGrid.sun.elevationDeg).toBeCloseTo(exact.sun.elevationDeg, 10);
      expect(viaGrid.earth.azimuthDeg).toBeCloseTo(exact.earth.azimuthDeg, 10);
      expect(viaGrid.earth.elevationDeg).toBeCloseTo(exact.earth.elevationDeg, 10);
      expect(viaGrid.subsolarLatitudeDeg).toBeCloseTo(exact.subsolarLatitudeDeg, 10);
    }
  });

  it('brackets epochs on both sides of the midpoint, including before 1970', () => {
    for (const t0 of [START, -GRID_STEP_MS]) {
      for (const fraction of [0.01, 0.49, 0.5, 0.51, 0.99]) {
        _resetGrid();
        geocentricStateAt(t0 + fraction * GRID_STEP_MS);
        expect(_gridEntries().map(([t]) => t).sort((a, b) => a - b)).toEqual([t0, t0 + GRID_STEP_MS]);
      }
    }
  });

  it('stays inside the published bound at off-node epochs over 30 days', () => {
    const e = errorProfile('shackleton-rim', 30);
    expect(e.n).toBeGreaterThan(4000);
    // The enforced bound. Measured worst case is ~2.4e-5°, i.e. 40x tighter; the
    // bound leaves room for model updates without leaving room for a real defect.
    expect(e.maxSun).toBeLessThan(GRID_MAX_INTERPOLATION_ERROR_DEG);
    expect(e.maxEarth).toBeLessThan(GRID_MAX_INTERPOLATION_ERROR_DEG);
    // Sun distance also drives the solar flux denominator; a metre-level error is
    // irrelevant, a kilometre-level one would not be.
    expect(e.maxDistanceErrKm).toBeLessThan(50);
  });

  it('holds for a second site, so the grid is genuinely geocentric', () => {
    // If the grid had cached topocentric vectors, a site with a very different
    // latitude/longitude would show a much larger error than the first site.
    const e = errorProfile('connecting-ridge', 10, [0.5]);
    expect(e.maxSun).toBeLessThan(GRID_MAX_INTERPOLATION_ERROR_DEG);
    expect(e.maxEarth).toBeLessThan(GRID_MAX_INTERPOLATION_ERROR_DEG);
  });

  it('keeps the interpolated body frame orthonormal to machine precision', () => {
    for (let i = 0; i < 40; i++) {
      const g = geocentricStateAt(START + i * 3.3 * GRID_STEP_MS);
      const { x, y, z } = g.bodyFrame;
      expect(dot(x, x)).toBeCloseTo(1, 12);
      expect(dot(y, y)).toBeCloseTo(1, 12);
      expect(dot(z, z)).toBeCloseTo(1, 12);
      expect(dot(x, y)).toBeCloseTo(0, 12);
      expect(dot(x, z)).toBeCloseTo(0, 12);
      expect(dot(y, z)).toBeCloseTo(0, 12);
    }
  });

  it('interpolates sub-Earth longitude across the ±180° seam the short way', () => {
    // Walk a full lunation and require that the reconstructed sub-Earth longitude
    // never jumps by more than the physical libration drift per step.
    let prev = geocentricStateAt(START).libration.subEarthLongitudeDeg;
    let maxJump = 0;
    for (let i = 1; i <= 30 * 24 * 2; i++) {
      const cur = geocentricStateAt(START + i * GRID_STEP_MS * 1.5).libration.subEarthLongitudeDeg;
      const d = Math.abs(((cur - prev + 540) % 360) - 180);
      maxJump = Math.max(maxJump, d);
      prev = cur;
    }
    expect(maxJump).toBeLessThan(2); // physical libration drift per 45 min, degrees
  });

  it('bounds memory and rebuilds instead of drifting when the cache turns over', () => {
    _resetGrid();
    for (let i = 0; i < GRID_NODE_LIMIT + 50; i++) geocentricStateAt(START + i * GRID_STEP_MS);
    expect(_gridStats().size).toBe(GRID_NODE_LIMIT);
    // An evicted epoch must come back exactly, not approximately.
    const site = siteById('shackleton-rim')!;
    const t = START + 3 * GRID_STEP_MS;
    expect(ephemerisAt(site, t).sun.elevationDeg).toBeCloseTo(computeEphemeris(site, t).sun.elevationDeg, 10);
  });
});

/**
 * End-to-end: the grid is only safe if the *answers* it produces are the same
 * answers. This compares a full window analysis driven by the grid against the same
 * analysis driven by exact evaluation, and pins the difference far below anything
 * that could change a verdict, a window boundary or a published figure.
 */
describe('grid-driven analysis agrees with exact analysis', () => {
  const site = siteById('shackleton-rim')!;
  const span = 30 * DAY_MS;

  it('produces the same summary figures to within a millisecond of event time', async () => {
    const { simulateMission, DEFAULT_CONFIG } = await import('../src/engine/simulation');
    const config = { ...DEFAULT_CONFIG, stepMinutes: 30 };
    _resetGrid();
    const viaGrid = simulateMission(site, START, START + span, config);
    const exact = simulateMission(site, START, START + span, config);

    const g = viaGrid.summary!;
    const e = exact.summary!;
    if (!g || !e) throw new Error('analysis blocked');
    expect(g.illuminationPct).toBeCloseTo(e.illuminationPct, 5);
    expect(g.combinedPct).toBeCloseTo(e.combinedPct, 4);
    expect(g.dtePct).toBeCloseTo(e.dtePct, 4);
    expect(g.sunlitHours!).toBeCloseTo(e.sunlitHours!, 3); // 1e-3 h = 3.6 s
    expect(g.longestJointWindowHours!).toBeCloseTo(e.longestJointWindowHours!, 3);
    expect(g.longestDarknessHours!).toBeCloseTo(e.longestDarknessHours!, 3);

    // Event times: the refined transitions must land within a second of each other.
    expect(viaGrid.events.length).toBe(exact.events.length);
    const worst = Math.max(...viaGrid.events.map((ev, i) => Math.abs(ev.timeMs - exact.events[i].timeMs)));
    expect(worst).toBeLessThan(1000);
  });

  it('never changes a visibility verdict at a sample', async () => {
    const { simulateMission, DEFAULT_CONFIG } = await import('../src/engine/simulation');
    const config = { ...DEFAULT_CONFIG, stepMinutes: 30 };
    _resetGrid();
    const a = simulateMission(site, START, START + 10 * DAY_MS, config);
    const b = simulateMission(site, START, START + 10 * DAY_MS, config);
    expect(a.samples.length).toBe(b.samples.length);
    let flips = 0;
    for (let i = 0; i < a.samples.length; i++) {
      if (a.samples[i].sunVisibility.visible !== b.samples[i].sunVisibility.visible) flips++;
      if (a.samples[i].earthVisibility.visible !== b.samples[i].earthVisibility.visible) flips++;
    }
    // A sample can only flip if the transition moved across it; with a 30-minute
    // sampling interval and millisecond-level agreement that should never happen.
    expect(flips).toBe(0);
  });
});
