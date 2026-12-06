import { useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, ChevronRight } from 'lucide-react';
import type { MissionSummary } from '../types/mission';
import { formatUTC } from '../engine/constants';
import type { ScheduleTrack } from '../engine/windowSchedule';
import { SCHEDULE_TRACK_LABEL, durationLabel, scheduleModel } from '../engine/windowSchedule';

interface Props {
  summary: MissionSummary | null;
  /** Effective sampling, so the reader can see the temporal resolution behind the schedule. */
  sampling?: { effectiveStepMinutes: number; sampleCount: number } | null;
  /** True when terrain-visibility claims are gated; the schedule still describes the computed track. */
  visibilityBlocked?: boolean;
}

type Track = ScheduleTrack;
const TRACK_LABEL = SCHEDULE_TRACK_LABEL;

/**
 * Landing-window schedule: the actual start/end/duration list behind the visibility
 * percentages. Windows come from the same refined transition events as the
 * percentages, so the table and the summary cannot disagree — a test asserts that.
 *
 * Times are UTC and labelled as such; nothing here is a local timezone.
 */
export function MissionWindowSchedule({ summary, sampling, visibilityBlocked }: Props) {
  const [track, setTrack] = useState<Track>('combined');
  const [open, setOpen] = useState(true);

  const model = useMemo(() => scheduleModel(summary, track), [summary, track]);
  const { windows } = model;

  if (!summary) {
    return (
      <div className="mono" style={{ fontSize: 9.5, color: 'var(--muted)', padding: '4px 12px 6px' }}>
        WINDOW SCHEDULE · no completed analysis
      </div>
    );
  }

  const { longestMs: longest, totalMs: total, pct, capped } = model;

  return (
    <div
      className="window-schedule"
      style={{ borderTop: '1px dashed var(--border)', padding: '6px 12px 8px', background: 'var(--paper-2)' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          className="btn sm ghost"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="mission-window-schedule-table"
          style={{ padding: '1px 6px' }}
        >
          {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          <CalendarClock size={11} /> Landing-window schedule
        </button>
        <div role="group" aria-label="Window track" style={{ display: 'flex', gap: 4 }}>
          {(['combined', 'sun', 'earth'] as Track[]).map((t) => (
            <button
              key={t}
              className={`btn sm ${track === t ? 'active' : 'ghost'}`}
              aria-pressed={track === t}
              onClick={() => setTrack(t)}
              style={{ padding: '1px 6px', fontSize: 9.5 }}
            >
              {t === 'combined' ? 'Joint' : t === 'sun' ? 'Sun' : 'Earth'}
            </button>
          ))}
        </div>
        <span className="mono" style={{ fontSize: 9.5, color: 'var(--muted)' }}>
          {windows.length} window{windows.length === 1 ? '' : 's'} · {durationLabel(total)} total
          {' · '}{pct.toFixed(1)}% of the window · longest {durationLabel(longest)} · UTC
        </span>
      </div>

      {open && (
        <div id="mission-window-schedule-table" style={{ marginTop: 5, maxHeight: 168, overflow: 'auto' }}>
          {windows.length === 0 ? (
            <p className="mono" style={{ fontSize: 9.5, color: 'var(--muted)', margin: 0 }}>
              No {TRACK_LABEL[track].toLowerCase()} interval in this analysis window.
            </p>
          ) : (
            <table
              className="mono window-schedule-table"
              aria-label={`${TRACK_LABEL[track]} windows, UTC`}
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: 9.5 }}
            >
              <caption style={{ textAlign: 'left', fontSize: 9, color: 'var(--muted)', paddingBottom: 3 }}>
                {TRACK_LABEL[track]} · start and end are refined transition times, not sample timestamps
                {sampling ? ` · sampled at ${sampling.effectiveStepMinutes.toFixed(2)} min` : ''}
              </caption>
              <thead>
                <tr>
                  <th scope="col" style={{ textAlign: 'left', padding: '2px 6px 2px 0', color: 'var(--muted)' }}>#</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '2px 6px 2px 0', color: 'var(--muted)' }}>Start (UTC)</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '2px 6px 2px 0', color: 'var(--muted)' }}>End (UTC)</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '2px 0', color: 'var(--muted)' }}>Duration</th>
                </tr>
              </thead>
              <tbody>
                {windows.map((w, i) => (
                  <tr key={`${w.startMs}-${w.endMs}`} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={{ padding: '2px 6px 2px 0', color: 'var(--muted)' }}>{i + 1}</td>
                    <td style={{ padding: '2px 6px 2px 0' }}>{formatUTC(w.startMs)}</td>
                    <td style={{ padding: '2px 6px 2px 0' }}>{formatUTC(w.endMs)}</td>
                    <td style={{ padding: '2px 0', textAlign: 'right' }}>{durationLabel(w.endMs - w.startMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {capped && (
            <p className="mono" style={{ fontSize: 9, color: 'var(--solar)', margin: '3px 0 0' }}>
              List truncated at the 200-window export cap; the totals above are computed from every window.
            </p>
          )}
          {visibilityBlocked && (
            <p className="mono" style={{ fontSize: 9, color: 'var(--solar)', margin: '3px 0 0' }}>
              Terrain-visibility claims are gated for this analysis; this schedule describes the computed
              geometric track and must not be used operationally.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
