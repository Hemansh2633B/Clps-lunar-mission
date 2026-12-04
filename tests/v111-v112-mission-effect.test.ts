import { describe, expect, it } from 'vitest';
import { simulateMission, DEFAULT_CONFIG } from '../src/engine/simulation';
import { siteById } from '../src/data/landingSites';
import { DAY_MS } from '../src/engine/constants';

/**
 * Mission-level effect of v1.11<->v1.12 grid differences.
 *
 * Method:
 *   1. Measured horizon-elevation error (degrees) comes from the Go
 *      grid-difference test (v1.11 Python-default GDAL grid vs v1.12
 *      GDAL-exact grid, ray-marched to horizon masks).
 *   2. Per-crossing timing bound: Sun elevation rate <= ~0.6 deg/h
 *      (clearanceRateBound, src/engine/horizonPhysics.ts), so a horizon
 *      error of X degrees shifts a rise/set crossing by at most X/0.6 h.
 *   3. Simulated window/energy shift: perturb a polar site's horizon by the
 *      measured error and re-run simulateMission. RMS is the headline
 *      planning number (errors partially cancel); MAX is shown as a clearly
 *      flagged conservative worst case (every boundary off by the max at
 *      once — per-cell errors do not all align, so this over-states the
 *      realistic effect).
 *
 * All mission-level numbers are a planning-grade software-path estimate,
 * NOT a lunar science claim and NOT flight-certified.
 */

const POLAR_START = Date.parse('2026-09-01T00:00:00Z'); // transition-rich polar window

function perturbedSite(site: ReturnType<typeof siteById>, deltaDeg: number) {
  const terrain = {
    ...site!.terrain,
    elevations: site!.terrain.elevations.map((e) => e + deltaDeg),
  };
  return { ...site!, terrain };
}

function summaryOf(site: ReturnType<typeof siteById>, deltaDeg: number) {
  const s = perturbedSite(site, deltaDeg);
  const res = simulateMission(s, POLAR_START, POLAR_START + 10 * DAY_MS, DEFAULT_CONFIG);
  if (!res.summary) throw new Error('simulation blocked');
  return res.summary as NonNullable<typeof res.summary>;
}

function earthHours(summary: { dtePct: number; durationHours: number }) {
  return (summary.dtePct / 100) * summary.durationHours;
}

// Measured by backend/terrain/grid_diff_quantification_test.go:
const ROUGH = { maxGridM: 7.942, meanRmsGridM: 1.559, maxHorizonDeg: 3.5126, rmsHorizonDeg: 0.7110 };
const SMOOTH = { maxGridM: 0.219, meanRmsGridM: 0.0249, maxHorizonDeg: 0.0048, rmsHorizonDeg: 0.0005 };

// Sun elevation rate upper bound (deg/h) from clearanceRateBound.
const SUN_ELEV_RATE_DEG_PER_H = 0.6;

function shiftReport(siteId: string, base: ReturnType<typeof summaryOf>, deg: number, label: string) {
  const site = siteById(siteId)!;
  const up = summaryOf(site, +deg);
  const down = summaryOf(site, -deg);
  const sunShiftH = Math.max(Math.abs(up.sunlitHours! - base.sunlitHours!), Math.abs(down.sunlitHours! - base.sunlitHours!));
  const earthShiftH = Math.max(Math.abs(earthHours(up) - earthHours(base)), Math.abs(earthHours(down) - earthHours(base)));
  const energyShiftKWh = Math.max(Math.abs(up.selectedEnergyKWh - base.selectedEnergyKWh), Math.abs(down.selectedEnergyKWh - base.selectedEnergyKWh));
  const rateBoundH = deg / SUN_ELEV_RATE_DEG_PER_H;
  console.log(`[${siteId}] ${label} horizon error ${deg.toFixed(4)} deg over 10 d:`);
  console.log(`  baseline sunlit=${base.sunlitHours!.toFixed(3)} h earth=${earthHours(base).toFixed(3)} h energy=${base.selectedEnergyKWh.toFixed(3)} kWh`);
  console.log(`  +${deg.toFixed(4)}: sunlit=${up.sunlitHours!.toFixed(3)} earth=${earthHours(up).toFixed(3)} energy=${up.selectedEnergyKWh.toFixed(3)}`);
  console.log(`  -${deg.toFixed(4)}: sunlit=${down.sunlitHours!.toFixed(3)} earth=${earthHours(down).toFixed(3)} energy=${down.selectedEnergyKWh.toFixed(3)}`);
  console.log(`  SIMULATED SHIFT: sun <= ${sunShiftH.toFixed(3)} h | earth <= ${earthShiftH.toFixed(3)} h | energy <= ${energyShiftKWh.toFixed(3)} kWh`);
  console.log(`  RATE-BOUND per crossing <= ${rateBoundH.toFixed(3)} h (${deg.toFixed(4)} deg / 0.6 deg/h)`);
  return { sunShiftH, earthShiftH, energyShiftKWh, rateBoundH };
}

describe('v1.11<->v1.12 mission-level grid-difference effect', () => {
  it('bounds sun visibility, Earth visibility and energy shift from horizon error', () => {
    // connecting-ridge: broad, benign terrain (not razor-thin at boundaries).
    const ridge = siteById('connecting-ridge')!;
    const ridgeBase = summaryOf(ridge, 0);
    const ridgeRms = shiftReport('connecting-ridge', ridgeBase, ROUGH.rmsHorizonDeg, 'RMS (typical planning)');
    const ridgeMax = shiftReport('connecting-ridge', ridgeBase, ROUGH.maxHorizonDeg, 'MAX (conservative, flagged)');

    // Shackleton-rim: terrain sits at clearance boundaries (boundary sensitivity).
    const shack = siteById('shackleton-rim')!;
    const shackBase = summaryOf(shack, 0);
    shiftReport('shackleton-rim', shackBase, ROUGH.rmsHorizonDeg, 'RMS (typical planning)');

    // Smooth terrain: negligible.
    const sBase = summaryOf(ridge, 0);
    const sUp = summaryOf(ridge, +SMOOTH.maxHorizonDeg);
    const sDown = summaryOf(ridge, -SMOOTH.maxHorizonDeg);
    const smoothSunShiftH = Math.max(Math.abs(sUp.sunlitHours! - sBase.sunlitHours!), Math.abs(sDown.sunlitHours! - sBase.sunlitHours!));
    const smoothEarthShiftH = Math.max(Math.abs(earthHours(sUp) - earthHours(sBase)), Math.abs(earthHours(sDown) - earthHours(sBase)));
    const smoothEnergyShiftKWh = Math.max(Math.abs(sUp.selectedEnergyKWh - sBase.selectedEnergyKWh), Math.abs(sDown.selectedEnergyKWh - sBase.selectedEnergyKWh));
    console.log(`[connecting-ridge] smooth MAX horizon error ${SMOOTH.maxHorizonDeg.toFixed(4)} deg:`);
    console.log(`  SIMULATED SHIFT: sun <= ${smoothSunShiftH.toFixed(6)} h | earth <= ${smoothEarthShiftH.toFixed(6)} h | energy <= ${smoothEnergyShiftKWh.toFixed(6)} kWh`);
    console.log(`  RATE-BOUND per crossing <= ${(SMOOTH.maxHorizonDeg / SUN_ELEV_RATE_DEG_PER_H).toFixed(6)} h`);

    // Summary / headline planning numbers.
    console.log('HEADLINE PLANNING NUMBERS (rough terrain, 10-day polar window):');
    console.log(`  per-crossing timing shift (RMS 0.7110 deg) <= ${ridgeRms.rateBoundH.toFixed(3)} h`);
    console.log(`  simulated window shift (RMS): sun <= ${ridgeRms.sunShiftH.toFixed(3)} h, earth <= ${ridgeRms.earthShiftH.toFixed(3)} h`);
    console.log(`  simulated energy shift (RMS): <= ${ridgeRms.energyShiftKWh.toFixed(3)} kWh`);
    console.log(`  per-crossing timing shift (MAX 3.5126 deg, conservative) <= ${ridgeMax.rateBoundH.toFixed(3)} h`);
    console.log(`  smooth terrain: sun <= ${smoothSunShiftH.toFixed(6)} h, earth <= ${smoothEarthShiftH.toFixed(6)} h, energy <= ${smoothEnergyShiftKWh.toFixed(6)} kWh`);

    // Monotonicity sanity on the ridge site (higher horizon -> less visibility/energy).
    const up = summaryOf(ridge, +ROUGH.rmsHorizonDeg);
    const down = summaryOf(ridge, -ROUGH.rmsHorizonDeg);
    expect(up.sunlitHours!).toBeLessThanOrEqual(ridgeBase.sunlitHours! + 1e-9);
    expect(down.sunlitHours!).toBeGreaterThanOrEqual(ridgeBase.sunlitHours! - 1e-9);
    expect(up.selectedEnergyKWh).toBeLessThanOrEqual(ridgeBase.selectedEnergyKWh + 1e-9);
    expect(down.selectedEnergyKWh).toBeGreaterThanOrEqual(ridgeBase.selectedEnergyKWh - 1e-9);
  }, 120000);
});
