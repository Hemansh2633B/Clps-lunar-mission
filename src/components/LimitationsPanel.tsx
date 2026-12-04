import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import type { Limitation } from '../utils/export';
import { computeLimitations } from '../utils/export';
import type { LandingSite, SimulationResult } from '../types/mission';

const SEVERITY_COLOR: Record<'info' | 'warn' | 'blocked', string> = {
  info: '#0e7490',
  warn: '#c4842a',
  blocked: '#c23b32',
};

/** Render the severity icon for a given severity level. */
function SeverityIcon({ severity }: { severity: 'info' | 'warn' | 'blocked' }) {
  switch (severity) {
    case 'blocked': return <ShieldAlert size={11} style={{ flexShrink: 0 }} />;
    case 'warn': return <AlertTriangle size={11} style={{ flexShrink: 0 }} />;
    default: return <Info size={11} style={{ flexShrink: 0 }} />;
  }
}

/**
 * Dedicated limitations surface. Every analysis result carries an explicit,
 * machine-readable limitation statement; this panel renders them with severity
 * and plain-language "what this means for decisions" guidance.
 *
 * Color is never the only signal — an icon + explicit text always accompany
 * each limitation. When there are no limitations, this renders null.
 */
export function LimitationsPanel({ site, sim, compact }: { site: LandingSite; sim?: SimulationResult | null; compact?: boolean }) {
  const items = computeLimitations(site, sim ?? null);
  if (items.length === 0) return null;
  const mostSevere = items.some((i) => i.severity === 'blocked') ? 'blocked'
    : items.some((i) => i.severity === 'warn') ? 'warn' : 'info';

  if (compact) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 10.5, color: SEVERITY_COLOR[mostSevere], letterSpacing: 0.3 }}>
          <SeverityIcon severity={mostSevere} /> LIMITATIONS
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {items.map((it) => (
            <span key={it.code} className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 9, fontWeight: 700, color: SEVERITY_COLOR[it.severity], border: `1px solid ${SEVERITY_COLOR[it.severity]}`, borderRadius: 2, padding: '1px 6px' }} aria-label={it.detail}>
              {it.code}
            </span>
          ))}
        </div>
        <p style={{ margin: 0, fontSize: 10, color: 'var(--muted)', lineHeight: 1.4 }}>
          {items.length} limitation(s) apply. Expand the panel below for detail.
        </p>
      </div>
    );
  }

  return (
    <div style={{ border: `1px solid ${SEVERITY_COLOR[mostSevere]}`, background: mostSevere === 'blocked' ? '#f8e3df' : mostSevere === 'warn' ? '#fdf0d5' : '#e7f1f5', borderRadius: 0, display: 'flex', flexDirection: 'column', gap: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '7px 10px', fontWeight: 700, fontSize: 11, color: SEVERITY_COLOR[mostSevere], letterSpacing: 0.3, borderBottom: `1px solid ${SEVERITY_COLOR[mostSevere]}` }}>
        <SeverityIcon severity={mostSevere} /> LIMITATIONS — {items.length} item(s)
      </div>
      <div style={{ padding: '8px 10px' }}>
        {items.map((it) => (
          <div key={it.code} style={{ marginBottom: 10, paddingBottom: 8, borderBottom: '1px dashed rgba(28,36,48,.12)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, marginBottom: 4 }}>
              <SeverityIcon severity={it.severity} />
              <div style={{ flex: 1 }}>
                <span className="mono" style={{ fontSize: 9.5, fontWeight: 700, color: SEVERITY_COLOR[it.severity], letterSpacing: 0.2 }}>{it.code}</span>
                <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 600, color: 'var(--ink)' }}>{it.label}</span>
              </div>
            </div>
            <p style={{ margin: '2px 0 4px', fontSize: 10, color: 'var(--ink-soft)', lineHeight: 1.5 }}>{it.detail}</p>
            <p style={{ margin: 0, fontSize: 9.5, color: 'var(--muted)', lineHeight: 1.5 }}>
              <strong style={{ color: SEVERITY_COLOR[it.severity] }}>What this means for decisions:</strong> {it.meansForDecisions}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
