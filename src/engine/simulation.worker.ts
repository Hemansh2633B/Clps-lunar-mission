import type { LandingSite, MissionConfig, SimulationResult } from '../types/mission';
import type { GeocentricState } from './ephemeris';
import { simulateMission } from './simulation';
import { _gridEntries, _seedGrid } from './ephemerisGrid';

export interface SimulationRequest {
  id: number;
  site: LandingSite;
  startMs: number;
  endMs: number;
  config: MissionConfig;
}

/** Main thread → worker: seed the grid from the persisted snapshot (sent once, at boot). */
export interface SeedGridMessage {
  seedGrid: [number, GeocentricState][];
}

export interface SimulationProgressMessage {
  progress: number; // request id
  phase: 'sampling' | 'transitions' | 'energy' | 'summary';
  fraction: number;
}

export interface SimulationResponse {
  id: number;
  ok: boolean;
  result?: SimulationResult;
  error?: string;
}

/**
 * Worker → main thread: the resident grid, offered for persistence.
 *
 * A Worker has no `localStorage`, so the main thread owns the store; the worker ships
 * nodes and the main thread writes them. Sent AFTER the analysis result so a slow or
 * full store can never delay the analysis the user is waiting for.
 */
export interface GridSnapshotMessage {
  gridSnapshot: [number, GeocentricState][];
}

export type WorkerInbound = SimulationRequest | SeedGridMessage;
export type WorkerOutbound = SimulationResponse | SimulationProgressMessage | GridSnapshotMessage;

/** Nodes shipped per snapshot; bounded because it crosses a structured-clone boundary. */
const SNAPSHOT_LIMIT = 960;

self.onmessage = (event: MessageEvent<WorkerInbound>) => {
  const data = event.data;
  const post = (msg: WorkerOutbound) => (self as unknown as Worker).postMessage(msg);

  if ('seedGrid' in data) {
    // A corrupt or rejected snapshot never reaches here: the main thread validates it
    // before sending, and _seedGrid re-checks each node's structure and grid alignment.
    try { _seedGrid(data.seedGrid); } catch { /* seeding is best-effort */ }
    return;
  }

  const { id, site, startMs, endMs, config } = data;
  try {
    // Progress messages reach the main thread in real time even though this loop is
    // synchronous: postMessage queues to the main thread, whose event loop is free.
    const result = simulateMission(site, startMs, endMs, config, (p) => post({ progress: id, phase: p.phase, fraction: p.fraction }));
    post({ id, ok: true, result });
    try {
      const entries = _gridEntries();
      post({ gridSnapshot: entries.slice(Math.max(0, entries.length - SNAPSHOT_LIMIT)) });
    } catch { /* no snapshot this time; the analysis already succeeded */ }
  } catch (err) {
    post({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
