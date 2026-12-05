import { Compass, Cpu, Radio, Rocket, Route, ShieldAlert, Sparkles, X } from 'lucide-react';
import { useEffect } from 'react';

interface Props {
  onClose: () => void;
}

interface FeatureItem {
  title: string;
  phase: 'NEAR-TERM' | 'MID-TERM' | 'LONG-TERM';
  status: string;
  summary: string;
  details: string[];
  icon: typeof Rocket;
}

const FEATURES: FeatureItem[] = [
  {
    title: 'Rover Traverse & Energy-Aware Pathfinding',
    phase: 'NEAR-TERM',
    status: 'In Design',
    summary: 'Plan multi-kilometer surface traverses between permanently shadowed regions (PSRs) and sunlit ridges.',
    details: [
      'A* / Dijkstra routing over LOLA DEM slope and solar-illumination cost grids',
      'Battery state-of-charge forecasting along waypoints with safe-haven hibernation stops',
      'Exportable traverse waypoints in GeoJSON and CSV formats',
    ],
    icon: Route,
  },
  {
    title: 'RF Link Budget & Lunar Relay Constellation',
    phase: 'NEAR-TERM',
    status: 'Prototyping',
    summary: 'Upgrade geometric line-of-sight to full link-margin analysis with orbital relay satellites.',
    details: [
      'S-band / Ka-band free-space path loss, antenna gain, and terrain diffraction estimates',
      'Multi-orbiter relay scheduling (Lunar Pathfinder / Moonlight) for far-side & crater-floor ops',
      'Pass-window handover timeline integrated into the mission scrubber',
    ],
    icon: Radio,
  },
  {
    title: 'Sub-Meter Hazard & Boulder/Slope Overlay',
    phase: 'MID-TERM',
    status: 'Planned',
    summary: 'Fuse NAC optical imagery with high-resolution DEMs for landing-ellipse hazard scoring.',
    details: [
      'Automated 15° slope exceedance and crater-rim roughness heatmaps',
      'Monte Carlo landing-dispersion ellipse overlay with probability-of-success metrics',
      'Interactive 3D hazard inspection inside the Terrain Lab',
    ],
    icon: ShieldAlert,
  },
  {
    title: 'Thermal & Regolith Dust Environment Model',
    phase: 'MID-TERM',
    status: 'Research',
    summary: 'Predict diurnal surface temperatures and radiator/solar-array degradation over multi-lunation stays.',
    details: [
      '1D/2D regolith thermal inertia model driven by local solar incidence',
      'Eclipse survival heating power budget for lunar night operations',
      'Electrostatic dust lofting risk windows near terminator crossings',
    ],
    icon: Cpu,
  },
  {
    title: 'Multi-Lander & Collaborative Surface Ops',
    phase: 'LONG-TERM',
    status: 'Concept',
    summary: 'Coordinate simultaneous CLPS landers, rovers, and orbital assets in a shared mission workspace.',
    details: [
      'Shared timeline synchronization across multiple landing sites',
      'Cross-asset line-of-sight and local surface-to-surface comms',
      'Live telemetry ingestion and mission-control shareable snapshots',
    ],
    icon: Compass,
  },
];

const PHASE_COLOR: Record<FeatureItem['phase'], string> = {
  'NEAR-TERM': 'var(--nominal)',
  'MID-TERM': 'var(--brass)',
  'LONG-TERM': 'var(--ink-soft)',
};

export function FutureScopeModal({ onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="future-scope-title" onClick={onClose}>
      <div
        className="modal fade-in"
        style={{ width: 'min(780px, 95vw)', maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head" style={{ padding: '12px 16px', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Rocket size={16} style={{ color: 'var(--brass)' }} />
            <div>
              <h2 id="future-scope-title" className="display" style={{ margin: 0, fontSize: 18, lineHeight: 1.1 }}>
                Future Scope &amp; Upcoming Features
              </h2>
              <div className="mono" style={{ fontSize: 10, color: 'var(--ink-soft)', letterSpacing: '.08em', marginTop: 2 }}>
                CHANDRA ROADMAP · CLPS LUNAR MISSION PLANNER
              </div>
            </div>
          </div>
          <button className="btn icon" onClick={onClose} aria-label="Close future scope modal">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              padding: '10px 12px',
              background: 'rgba(181, 137, 56, 0.08)',
              border: '1px solid var(--line)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              fontSize: 12,
              lineHeight: 1.45,
            }}
          >
            <Sparkles size={16} style={{ color: 'var(--brass)', flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Mission Evolution:</strong> CHANDRA currently provides high-precision solar/Earth ephemeris,
              local horizon masking, and power/DTE window analysis. The roadmap below outlines upcoming capabilities
              for surface mobility, RF link engineering, and multi-asset CLPS operations.
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: 12 }}>
            {FEATURES.map((feat) => {
              const Icon = feat.icon;
              return (
                <article
                  key={feat.title}
                  style={{
                    border: '1px solid var(--line)',
                    background: 'var(--paper-2)',
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        letterSpacing: '.1em',
                        color: PHASE_COLOR[feat.phase],
                      }}
                    >
                      {feat.phase}
                    </span>
                    <span className="chip neutral" style={{ fontSize: 10, padding: '2px 6px' }}>
                      {feat.status}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Icon size={15} style={{ color: 'var(--ink)', flexShrink: 0 }} />
                    <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.25 }}>{feat.title}</h3>
                  </div>

                  <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.45 }}>{feat.summary}</p>

                  <ul style={{ margin: '2px 0 0', paddingLeft: 16, fontSize: 11.5, lineHeight: 1.45, color: 'var(--ink)' }}>
                    {feat.details.map((d) => (
                      <li key={d} style={{ marginBottom: 3 }}>
                        {d}
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        </div>

        <div
          style={{
            padding: '10px 16px',
            borderTop: '1px solid var(--line)',
            display: 'flex',
            justifyContent: 'flex-end',
            background: 'var(--paper-2)',
            flexShrink: 0,
          }}
        >
          <button className="btn primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
