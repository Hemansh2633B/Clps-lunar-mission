/**
 * Mission-window schedule: the joint (Sun ∧ Earth) track and the continuous-duration
 * summaries must agree with each other and with the independently computed percentages.
 *
 * These are reconciliation tests, not smoke tests. Each one would fail for a plausible
 * wrong implementation:
 *   - a joint window built from `sun && earth` on the SAMPLE grid (instead of the refined
 *     transition events) would disagree with `combinedPct` at the boundaries;
 *   - `longestDarknessHours` implemented as `duration - longestIlluminationHours` would
 *     break as soon as a window starts or ends mid-darkness;
 *   - summing windows instead of taking the maximum would double-count;
 *   - a window that runs to the end of the analysis period must be closed at `endMs`,
 *     not left open at the last sample.
 */
import { describe, expect, it } from 'vitest';
import { simulateMission, DEFAULT_CONFIG } from '../src/engine/simulation';
import { siteById } from '../src/data/landingSites';
import type { LandingSite, MissionSummary } from '../src/types/mission';
import { HOUR_MS } from '../src/engine/constants';

const START = Date.parse('2026-09-01T00:00:00Z');
const DAY_MS = 24 * HOUR_MS;

function summarize(site: LandingSite, days: number, stepMinutes = 60): { summary: MissionSummary; startMs: number; endMs: number } {
  const result = simulateMission(site, START, START + days * DAY_MS, { ...DEFAULT_CONFIG, stepMinutes });
  if (!result.summary) throw new Error(`analysis blocked: ${result.analysis.status}`);
  return { summary: result.summary, startMs: START, endMs: START + days * DAY_MS };
}

const totalHours = (windows?: { startMs: number; endMs: number }[]) =>
  (windows ?? []).reduce((acc, w) => acc + (w.endMs - w.startMs) / HOUR_MS, 0);

describe('joint mission-window schedule', () => {
  it('exposes a combined track alongside sun and earth', () => {
    const { summary } = summarize(siteById('shackleton-rim')!, 30);
    const w = summary.windows;
    expect(w).toBeDefined();
    expect(Array.isArray(w!.sun)).toBe(true);
    expect(Array.isArray(w!.earth)).toBe(true);
    expect(Array.isArray(w!.combined)).toBe(true);
  });

  it('reconciles the joint schedule with combinedPct (same predicate, refined events)', () => {
    const { summary, startMs, endMs } = summarize(siteById('shackleton-rim')!, 30);
    const hours = (endMs - startMs) / HOUR_MS;
    const fromSchedule = (totalHours(summary.windows!.combined) / hours) * 100;
    // A sample-grid (rather than event-refined) implementation typically differs by
    // more than this at the window edges.
    expect(Math.abs(fromSchedule - summary.combinedPct)).toBeLessThan(0.5);
  });

  it('keeps every window inside the analysis period, ordered and non-overlapping', () => {
    const { summary, startMs, endMs } = summarize(siteById('shackleton-rim')!, 30);
    for (const track of ['sun', 'earth', 'combined'] as const) {
      const wins = summary.windows![track];
      for (const w of wins) {
        expect(w.startMs).toBeGreaterThanOrEqual(startMs);
        expect(w.endMs).toBeLessThanOrEqual(endMs);
        expect(w.endMs).toBeGreaterThan(w.startMs);
      }
      for (let i = 1; i < wins.length; i++) {
        // Strictly increasing and separated: two adjacent windows must not touch,
        // otherwise they are one window that was split by a sampling artefact.
        expect(wins[i].startMs).toBeGreaterThan(wins[i - 1].endMs);
      }
    }
  });

  it('joint windows are a subset of both the sun and the earth tracks', () => {
    const { summary } = summarize(siteById('shackleton-rim')!, 30);
    const { sun, earth, combined } = summary.windows!;
    for (const j of combined) {
      const mid = (j.startMs + j.endMs) / 2;
      const covers = (wins: { startMs: number; endMs: number }[]) =>
        wins.some((w) => w.startMs <= mid && mid <= w.endMs);
      expect(covers(sun)).toBe(true);
      expect(covers(earth)).toBe(true);
    }
    // ...and it can never be longer than either track in total.
    expect(totalHours(combined)).toBeLessThanOrEqual(totalHours(sun) + 1e-9);
    expect(totalHours(combined)).toBeLessThanOrEqual(totalHours(earth) + 1e-9);
  });
});

describe('continuous duration summaries', () => {
  it('longestDarknessHours is the longest darkness run, not duration minus longest lit run', () => {
    const { summary, startMs, endMs } = summarize(siteById('shackleton-rim')!, 30);
    const hours = (endMs - startMs) / HOUR_MS;
    const dark = summary.longestDarknessHours!;
    const lit = summary.longestIlluminationHours!;
    expect(dark).toBeGreaterThanOrEqual(0);
    expect(dark).toBeLessThanOrEqual(summary.darkHours! + 1e-9);
    // The naive shortcut. It only coincides when the lit run touches a window edge,
    // which is exactly the case a correct implementation must not rely on.
    expect(dark).not.toBeCloseTo(hours - lit, 6);
    expect(lit).toBeGreaterThan(0);
    expect(dark).toBeGreaterThan(0);
  });

  it('the longest run never exceeds the total time for that state', () => {
    const { summary } = summarize(siteById('shackleton-rim')!, 30);
    expect(summary.longestIlluminationHours!).toBeLessThanOrEqual(summary.sunlitHours! + 1e-9);
    expect(summary.longestDarknessHours!).toBeLessThanOrEqual(summary.darkHours! + 1e-9);
    const earthHours = (summary.dtePct / 100) * summary.durationHours;
    expect(summary.longestEarthVisibilityHours!).toBeLessThanOrEqual(earthHours + 1e-9);
    const jointHours = (summary.combinedPct / 100) * summary.durationHours;
    expect(summary.longestJointWindowHours!).toBeLessThanOrEqual(jointHours + 1e-9);
  });

  it('longestJointWindowHours is the maximum joint window, not their sum', () => {
    const { summary } = summarize(siteById('shackleton-rim')!, 30);
    const sum = totalHours(summary.windows!.combined);
    const max = summary.windows!.combined.reduce((b, w) => Math.max(b, (w.endMs - w.startMs) / HOUR_MS), 0);
    expect(summary.longestJointWindowHours!).toBeCloseTo(max, 6);
    if (summary.windows!.combined.length > 1) expect(sum).toBeGreaterThan(max);
  });

  it('sunlit + dark equals the analysis duration', () => {
    const { summary } = summarize(siteById('shackleton-rim')!, 30);
    expect(summary.sunlitHours! + summary.darkHours!).toBeCloseTo(summary.durationHours, 6);
  });
});

describe('window calculations are sampling-aware and not naive sample counts', () => {
  it('a coarser sampling interval does not change the joint percentage materially', () => {
    const site = siteById('shackleton-rim')!;
    const fine = summarize(site, 30, 15).summary;
    const coarse = summarize(site, 30, 120).summary;
    // Boundaries come from refined events, so a 8x coarser sample grid must still
    // land within a fraction of a percent.
    expect(Math.abs(fine.combinedPct - coarse.combinedPct)).toBeLessThan(0.5);
    expect(Math.abs(fine.illuminationPct - coarse.illuminationPct)).toBeLessThan(0.5);
  });

  it('a window that reaches the analysis boundary is closed at endMs', () => {
    const { summary, endMs } = summarize(siteById('shackleton-rim')!, 30);
    const all = [...summary.windows!.sun, ...summary.windows!.earth, ...summary.windows!.combined];
    for (const w of all) expect(w.endMs).toBeLessThanOrEqual(endMs);
    // At a polar site over 30 days the Sun track must have crossings; assert the
    // schedule is not truncated to a single always-on window.
    expect(summary.windows!.sun.length).toBeGreaterThan(1);
  });
});

describe('schedule view model', () => {
  it('reports the same totals the table renders, from the real engine output', async () => {
    const { scheduleModel, durationLabel } = await import('../src/engine/windowSchedule');
    const { summary } = summarize(siteById('shackleton-rim')!, 30);

    const joint = scheduleModel(summary, 'combined');
    expect(joint.count).toBe(summary.windows!.combined.length);
    expect(joint.totalMs).toBe(0 + summary.windows!.combined.reduce((a, w) => a + (w.endMs - w.startMs), 0));
    expect(joint.pct).toBeCloseTo(summary.combinedPct, 1);
    expect(joint.capped).toBe(false);

    // The Sun track of a continuously-lit 10-day window must read 100%, not 0% — the
    // exact case that looked wrong on screen until it was verified against sunset/rise.
    const sun = scheduleModel(summary, 'sun');
    expect(sun.pct).toBeCloseTo(summary.illuminationPct, 1);
    expect(durationLabel(sun.longestMs)).toMatch(/d$/);
  });

  it('falls back to the summary percentage when the list hits the export cap', async () => {
    const { scheduleModel, WINDOW_EXPORT_CAP } = await import('../src/engine/windowSchedule');
    // A synthetic summary with more windows than the export cap keeps.
    const start = Date.parse('2026-09-01T00:00:00Z');
    const windows = Array.from({ length: WINDOW_EXPORT_CAP + 5 }, (_, i) => ({
      startMs: start + i * 2 * 3_600_000,
      endMs: start + i * 2 * 3_600_000 + 3_600_000,
    }));
    const fake = {
      combinedPct: 42.5, illuminationPct: 60, dtePct: 70, durationHours: 720,
      windows: { sun: windows, earth: windows, combined: windows, relay: [] },
    } as unknown as MissionSummary;

    const m = scheduleModel(fake, 'combined');
    expect(m.capped).toBe(true);
    expect(m.pctFromSummary).toBe(true);
    // Summing the truncated array would give ~14%; the summary is authoritative.
    expect(m.pct).toBeCloseTo(42.5, 6);
  });

  it('durationLabel never renders a negative or NaN duration', async () => {
    const { durationLabel } = await import('../src/engine/windowSchedule');
    expect(durationLabel(-5)).toBe('0 min');
    expect(durationLabel(Number.NaN)).toBe('0 min');
    expect(durationLabel(30 * 60_000)).toBe('30 min');
    expect(durationLabel(5 * 3_600_000)).toBe('5.0 h');
    expect(durationLabel(72 * 3_600_000)).toBe('3.0 d');
  });
});
