/**
 * View-model for the landing-window schedule.
 *
 * Kept as a pure function so the arithmetic behind the schedule table can be tested
 * in the node test environment — the repository has no DOM test harness and does not
 * add one just for this. The component is then a thin renderer over this model.
 */
import type { MissionSummary, VisibilityWindow } from '../types/mission';

export type ScheduleTrack = 'combined' | 'sun' | 'earth';

export const SCHEDULE_TRACK_LABEL: Record<ScheduleTrack, string> = {
  combined: 'Joint — Sun and Earth both clear',
  sun: 'Sunlight',
  earth: 'Earth visibility',
};

/** The export layer caps a track at 200 windows. */
export const WINDOW_EXPORT_CAP = 200;

const HOUR_MS = 3_600_000;

export interface ScheduleModel {
  windows: VisibilityWindow[];
  count: number;
  totalMs: number;
  longestMs: number;
  /** Percentage of the analysis window covered by the track. */
  pct: number;
  /** True when the list hit the export cap, so the array is not the whole story. */
  capped: boolean;
  /** True when `pct` came from the summary rather than the (possibly capped) array. */
  pctFromSummary: boolean;
}

const summaryPct = (summary: MissionSummary, track: ScheduleTrack): number =>
  track === 'combined' ? summary.combinedPct : track === 'sun' ? summary.illuminationPct : summary.dtePct;

export function scheduleModel(summary: MissionSummary | null, track: ScheduleTrack): ScheduleModel {
  const empty: ScheduleModel = { windows: [], count: 0, totalMs: 0, longestMs: 0, pct: 0, capped: false, pctFromSummary: false };
  const all = summary?.windows;
  if (!summary || !all) return empty;

  const windows = track === 'combined' ? all.combined ?? [] : track === 'sun' ? all.sun : all.earth;
  const totalMs = windows.reduce((acc, w) => acc + Math.max(0, w.endMs - w.startMs), 0);
  const longestMs = windows.reduce((best, w) => Math.max(best, w.endMs - w.startMs), 0);
  const capped = windows.length >= WINDOW_EXPORT_CAP;

  // When the list is capped, summing it would understate the coverage. Fall back to the
  // summary percentage, which is computed from every window, and say so in the model.
  const pct = capped
    ? summaryPct(summary, track)
    : summary.durationHours > 0
      ? (totalMs / HOUR_MS / summary.durationHours) * 100
      : 0;

  return { windows, count: windows.length, totalMs, longestMs, pct, capped, pctFromSummary: capped };
}

/** Human duration: minutes under an hour, hours under two days, days beyond. */
export function durationLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 min';
  const h = ms / HOUR_MS;
  if (h < 1) return `${Math.round(ms / 60_000)} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} d`;
}
