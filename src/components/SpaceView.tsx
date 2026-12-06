import { useState } from 'react';
import { Globe2 } from 'lucide-react';
import type { AppMode, EvaluatedSample, LandingSite } from '../types/mission';
import { PlanetViewer } from './PlanetViewer';
import { SkyDome } from './SkyDome';

interface Props {
  sites: LandingSite[];
  selectedId: string;
  onSelect: (id: string) => void;
  timeMs: number;
  onTime: (ms: number) => void;
  mode: AppMode;
  /** Engine sample at the current epoch for the selected site — the sky dome's only source. */
  current: EvaluatedSample;
  /** When true, visibility claims are gated; the dome still draws geometry. */
  visibilityBlocked?: boolean;
}

/** Optional global Moon context; the main planner's local horizon remains the decision view. */
export function SpaceView({ sites, selectedId, onSelect, timeMs, onTime, mode, current, visibilityBlocked }: Props) {
  const southPoleSites = sites.filter((site) => site.category === 'polar');
  const [tab, setTab] = useState<'globe' | 'dome'>('globe');
  const site = sites.find((s) => s.id === selectedId) ?? sites[0];
  return (
    <div className="space-view">
      <div className="space-tabs" role="group" aria-label="Moon context">
        <button className={`btn sm ${tab === 'globe' ? 'active' : 'ghost'}`} aria-pressed={tab === 'globe'} onClick={() => setTab('globe')}><Globe2 size={12} /> Moon 3D</button>
        <button className={`btn sm ${tab === 'dome' ? 'active' : 'ghost'}`} aria-pressed={tab === 'dome'} onClick={() => setTab('dome')}><Globe2 size={12} /> Sky dome</button>
        <span className="space-tabs-hint"><Globe2 size={12} /> GLOBAL SUN / EARTH CONTEXT · LOCAL HORIZON IN PLANNER</span>
      </div>
      {tab === 'globe'
        ? <PlanetViewer sites={southPoleSites} selectedId={selectedId} onSelect={onSelect} timeMs={timeMs} onTime={onTime} mode={mode} />
        : site ? <SkyDome site={site} current={current} mode={mode} visibilityBlocked={visibilityBlocked} /> : null}
    </div>
  );
}
