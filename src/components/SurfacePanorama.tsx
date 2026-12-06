import { useMemo, useState } from 'react';
import { Mountain, Sun, Earth, Satellite, MoveHorizontal } from 'lucide-react';
import type { AppMode, EvaluatedSample, LandingSite } from '../types/mission';
import { surfaceModel } from '../engine/surfacePanorama';
import { wrap360 } from '../engine/constants';

/**
 * Observer's-eye panorama: the ridge as it would look from `eyeHeightM` above the
 * surface at the selected site, with the Sun, Earth and (if configured) relay placed
 * where the engine says they are. The silhouette and the clearance test come from
 * `surfaceModel`, which samples the same `TerrainProfile` the visibility engine uses,
 * so this view cannot contradict the tables.
 */
interface Props {
  site: LandingSite;
  current: EvaluatedSample;
  mode: AppMode;
  /** When true, terrain-visibility claims are gated (frame/epoch); geometry still drawn. */
  visibilityBlocked?: boolean;
}

const W = 1000;
const H = 340;
const ML = 44;
const MR = 14;
const MT = 30;
const MB = 30;
const PW = W - ML - MR;
const PH = H - MT - MB;

const BODY_STYLE = {
  sun: { color: '#c4842a', label: 'SUN' },
  earth: { color: '#0e7490', label: 'EARTH' },
  relay: { color: '#8056a5', label: 'RELAY' },
} as const;

export function SurfacePanorama({ site, current, mode, visibilityBlocked }: Props) {
  const [yawDeg, setYawDeg] = useState(() => current.sun.azimuthDeg);
  const [fovDeg, setFovDeg] = useState(140);

  const model = useMemo(
    () => surfaceModel(site.terrain, current, { stepDeg: 1, visibilityBlocked }),
    [site, current, visibilityBlocked],
  );

  // Vertical extent: the ridge plus whichever body sits highest, with headroom so the
  // Sun does not touch the frame edge. The floor is the deep limb so below-horizon
  // bodies are visibly below the ridge instead of being clipped away.
  const { elMin, elMax } = useMemo(() => {
    const top = Math.max(6, model.highestRidgeDeg + 5, ...model.bodies.map((b) => b.elevationDeg + 4));
    const bottom = Math.min(-4, ...model.bodies.map((b) => b.elevationDeg - 3));
    return { elMin: Math.max(-90, bottom), elMax: Math.min(90, top) };
  }, [model]);

  const azStart = wrap360(yawDeg - fovDeg / 2);
  const xOf = (az: number) => {
    const d = wrap360(az - azStart);
    return d <= fovDeg ? ML + (d / fovDeg) * PW : null;
  };
  const yOf = (el: number) => MT + (1 - (el - elMin) / (elMax - elMin)) * PH;

  const visibleSkyline = useMemo(
    () => model.skyline.map((p) => ({ x: ML + (wrap360(p.azimuthDeg - azStart) / fovDeg) * PW, y: yOf(p.elevationDeg) })),
    [model, azStart, fovDeg, elMin, elMax],
  );

  const ridgePath = useMemo(() => {
    const inFrame = visibleSkyline.filter((p) => p.x >= ML && p.x <= ML + PW);
    if (inFrame.length < 2) return '';
    return `M${inFrame[0].x.toFixed(1)},${MT + PH} ` + inFrame.map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') + ` L${inFrame[inFrame.length - 1].x.toFixed(1)},${MT + PH} Z`;
  }, [visibleSkyline]);

  const ticks: number[] = [];
  const step = elMax - elMin > 30 ? 10 : elMax - elMin > 12 ? 5 : 2;
  for (let e = Math.ceil(elMin / step) * step; e <= elMax; e += step) ticks.push(e);

  const azTicks: number[] = [];
  const azStep = fovDeg > 200 ? 45 : fovDeg > 90 ? 20 : 10;
  for (let a = Math.ceil(azStart / azStep) * azStep; a <= azStart + fovDeg; a += azStep) azTicks.push(wrap360(a));

  const compass = (az: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(wrap360(az) / 45) % 8];

  return (
    <section className="panel" style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="panel-header">
        <span className="panel-title"><Mountain size={13} /> Surface panorama · observer height {model.eyeHeightM} m</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span className="chip" title="Highest ridge in the ring"><Mountain size={11} /> ridge {model.highestRidgeDeg.toFixed(2)}° @ {model.highestRidgeAzimuthDeg.toFixed(0)}°</span>
          {model.bodies.filter((b) => b.kind !== 'relay').map((b) => {
            const style = BODY_STYLE[b.kind];
            const ok = b.clearsRidge && b.engineVisible && !visibilityBlocked;
            return (
              <span key={b.kind} className={`chip ${visibilityBlocked ? 'blocked' : ok ? (b.kind === 'sun' ? 'solar' : 'earth') : 'blocked'}`} title={visibilityBlocked ? 'Claims gated for this analysis' : `clearance ${b.clearanceDeg.toFixed(2)}° · engine: ${b.reason}`}>
                {b.kind === 'sun' ? <Sun size={11} /> : <Earth size={11} />} {style.label} {b.elevationDeg.toFixed(2)}°{ok ? '' : ' · obscured'}
              </span>
            );
          })}
        </div>
      </div>

      <div style={{ padding: '6px 12px', display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', fontSize: 11, color: 'var(--muted)' }}>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <MoveHorizontal size={12} /> Look
          <input
            type="range" min={0} max={360} step={1} value={Math.round(yawDeg)} aria-label="Panorama yaw, degrees from north"
            onChange={(e) => setYawDeg(Number(e.target.value))} style={{ width: 180 }}
          />
          <span className="mono">{wrap360(yawDeg).toFixed(0)}° {compass(yawDeg)}</span>
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          Field
          <input
            type="range" min={40} max={360} step={20} value={fovDeg} aria-label="Field of view, degrees"
            onChange={(e) => setFovDeg(Number(e.target.value))} style={{ width: 110 }}
          />
          <span className="mono">{fovDeg}°</span>
        </label>
        <button className="btn sm ghost" onClick={() => { setYawDeg(current.sun.azimuthDeg); setFovDeg(140); }}>Centre on Sun</button>
        <button className="btn sm ghost" onClick={() => { setYawDeg(current.earth.azimuthDeg); setFovDeg(140); }}>Centre on Earth</button>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`} role="img" style={{ width: '100%', display: 'block' }}
        aria-label={
          `Surface panorama looking ${compass(yawDeg)} (${wrap360(yawDeg).toFixed(0)} degrees), ${fovDeg} degree field. ` +
          `Ridge peaks at ${model.highestRidgeDeg.toFixed(1)} degrees in azimuth ${model.highestRidgeAzimuthDeg.toFixed(0)}. ` +
          model.bodies.map((b) => `${BODY_STYLE[b.kind].label} at ${b.elevationDeg.toFixed(1)} degrees, ${b.clearsRidge ? 'above' : 'below'} the ridge (${b.clearanceDeg.toFixed(1)} degrees clearance)${visibilityBlocked ? ', visibility claims gated' : b.engineVisible ? ', engine reports visible' : `, engine reports ${b.reason}`}. `).join('')
        }
      >
        <defs>
          <linearGradient id="surfSky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0b1220" />
            <stop offset="70%" stopColor="#1b2536" />
            <stop offset="100%" stopColor="#2a3446" />
          </linearGradient>
          <linearGradient id="surfGround" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8a7f70" />
            <stop offset="100%" stopColor="#3a352e" />
          </linearGradient>
          <radialGradient id="surfSunGlow"><stop offset="0%" stopColor="#ffd489" stopOpacity="0.8" /><stop offset="100%" stopColor="#ffd489" stopOpacity="0" /></radialGradient>
          <radialGradient id="surfEarthGlow"><stop offset="0%" stopColor="#7fd7ee" stopOpacity="0.6" /><stop offset="100%" stopColor="#7fd7ee" stopOpacity="0" /></radialGradient>
        </defs>

        <rect x={ML} y={MT} width={PW} height={PH} fill="url(#surfSky)" />

        {ticks.map((e) => (
          <g key={e}>
            <line x1={ML} x2={ML + PW} y1={yOf(e)} y2={yOf(e)} stroke={e === 0 ? '#6d7b90' : '#2c3a4d'} strokeDasharray={e === 0 ? '4 3' : '2 6'} strokeWidth={1} />
            <text x={ML - 8} y={yOf(e) + 3} textAnchor="end" fontSize={10} fill="#7d8b9e" fontFamily="IBM Plex Mono, monospace">{e}°</text>
          </g>
        ))}
        {azTicks.map((a, i) => {
          const x = ML + (wrap360(a - azStart) / fovDeg) * PW;
          // Name the cardinal only where the azimuth really is one; "N 340°" would be wrong.
          const named = a % 45 === 0 ? compass(a) : null;
          return (
            <g key={`${a}-${i}`}>
              <line x1={x} x2={x} y1={MT} y2={MT + 6} stroke="#3d4a5d" />
              <text x={x} y={H - 10} textAnchor="middle" fontSize={9} fill="#7d8b9e" fontFamily="IBM Plex Mono, monospace">{named ? `${named} ${a}°` : `${a}°`}</text>
            </g>
          );
        })}

        {/* The silhouette: real profile sampled by the same function the engine uses. */}
        <path d={ridgePath} fill="url(#surfGround)" stroke="#150f0a" strokeWidth={1.2} />

        {model.bodies.map((b) => {
          const x = xOf(b.azimuthDeg);
          if (x == null) return null;
          const style = BODY_STYLE[b.kind];
          const y = yOf(b.elevationDeg);
          const clear = b.clearsRidge && b.engineVisible;
          const dim = visibilityBlocked;
          const r = b.kind === 'sun' ? 9 : 6;
          const labX = x > W - 150 ? x - r - 6 : x + r + 6;
          return (
            <g key={b.kind}>
              {b.kind === 'sun' && <circle cx={x} cy={y} r={26} fill="url(#surfSunGlow)" opacity={clear ? 1 : 0.35} />}
              {b.kind === 'earth' && <circle cx={x} cy={y} r={16} fill="url(#surfEarthGlow)" opacity={clear ? 1 : 0.3} />}
              {b.kind === 'relay' ? (
                <path d={`M${x - 5},${y - 5} L${x + 5},${y + 5} M${x + 5},${y - 5} L${x - 5},${y + 5}`} stroke={clear ? style.color : '#c23b32'} strokeWidth={2} />
              ) : (
                <circle
                  cx={x} cy={y} r={r}
                  fill={dim ? '#4b5566' : clear ? style.color : '#20242c'}
                  stroke={dim ? '#7d8b9e' : clear ? style.color : '#c23b32'}
                  strokeWidth={1.6} strokeDasharray={dim || clear ? undefined : '3 2'}
                />
              )}
              <text x={labX} y={y + 3} textAnchor={labX < x ? 'end' : 'start'} fontSize={10} fill={dim ? '#7d8b9e' : clear ? style.color : '#c23b32'} fontFamily="IBM Plex Mono, monospace">
                {style.label} {b.elevationDeg.toFixed(2)}°{dim ? ' · GATED' : clear ? '' : ` · ${b.reason.toUpperCase()}`}
              </text>
            </g>
          );
        })}

        {model.bodies.some((b) => !b.clearsRidge) && (
          <text x={ML + 6} y={MT + 14} fontSize={9} fill="#c23b32" fontFamily="IBM Plex Mono, monospace">
            BELOW RIDGE = the obstruction here is terrain, not the horizon at 0°
          </text>
        )}
      </svg>

      <div style={{ display: 'flex', gap: 16, padding: '6px 12px', borderTop: '1px solid var(--border)', fontSize: 10, color: 'var(--dim)', flexWrap: 'wrap' }}>
        <span><span style={{ color: '#c4842a' }}>●</span> Sun</span>
        <span><span style={{ color: '#0e7490' }}>●</span> Earth</span>
        <span><Satellite size={10} /> Relay (geometry only)</span>
        <span style={{ marginLeft: 'auto' }} className="mono">{model.provenance}</span>
      </div>

      {mode === 'educator' && (
        <div style={{ padding: '8px 12px', borderTop: '1px solid var(--border)', fontSize: 11, color: 'var(--muted)', lineHeight: 1.5 }}>
          <strong style={{ color: 'var(--text)' }}>An observer standing here sees the ridge, not the horizon line.</strong>{' '}
          A body has to clear the highest ground in its own azimuth, so the useful number is the clearance — its elevation minus the ridge at that bearing — which is what the chips above report.
        </div>
      )}
    </section>
  );
}
