/**
 * Persistence for the 30-minute ephemeris grid (master-brief criterion 7).
 *
 * **Where this runs, and why.** The analysis — and therefore the grid — lives in the
 * simulation Web Worker, but a Worker has no `localStorage` (by specification: workers
 * get IndexedDB and the Cache API, not synchronous storage). So persistence is split:
 * the worker ships its resident nodes to the main thread, the main thread writes them,
 * and it seeds a fresh worker from them on the next load. This module is the main-thread
 * half, and it takes nodes as an argument rather than reading a cache it does not own.
 *
 * **Why storing this is safe at all.** A node is a pure function of absolute UTC time —
 * no site, config or window input. A stored node is therefore either the right node for
 * that instant or it is not used. That is what makes persistence safe here where caching
 * a whole result would not be.
 *
 * **What is enforced.** Schema and step are versioned, and one node is validated
 * structurally before any snapshot is trusted, so a corrupt or stale store is rejected
 * and rebuilt rather than fed to the interpolator. Storage failure (private mode, quota)
 * degrades to "rebuild the node", never to a wrong answer, and reports why.
 */
import type { GeocentricState } from './ephemeris';
import { GRID_NODE_LIMIT, GRID_STEP_MS, validGeocentricState } from './ephemerisGrid';
import { ANALYTICAL_PROVIDER, providerCovers, type EphemerisProvider } from './ephemerisProvider';

const KEY = 'chandra.ephemeris-grid.v1';
const SCHEMA = 1;
const providerKey = (provider: EphemerisProvider) => provider.cacheIdentity === ANALYTICAL_PROVIDER.cacheIdentity ? KEY : `${KEY}.${encodeURIComponent(provider.cacheIdentity)}`;

/**
 * Nodes written per snapshot. 960 × 30 min = 20 days of coverage, about 100 kB of
 * JSON — enough to cover the default 30-day window's hot path after one session,
 * small enough not to crowd out the rest of the site's storage.
 */
export const PERSIST_NODE_LIMIT = 960;

export interface StoredGrid {
  schema: number;
  /** Absent on older v1 snapshots, which were analytical-only. */
  providerIdentity?: string;
  stepMs: number;
  nodes: [number, GeocentricState][];
  writtenAt: number;
}

export type PersistOutcome = { status: 'written'; nodes: number } | { status: 'skipped'; nodes: 0; reason: string };
export type RestoreOutcome =
  | { status: 'unavailable'; reason: string }
  | { status: 'empty' }
  | { status: 'rejected'; reason: string }
  | { status: 'restored'; nodes: [number, GeocentricState][]; ageMs: number };

function storage(): Storage | null {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = '__chandra_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null; // private mode, disabled storage, or a hostile embedder
  }
}

/** Keep only structurally valid, on-grid nodes; newest kept first. */
export function validNodes(nodes: [number, GeocentricState][]): [number, GeocentricState][] {
  const seen = new Set<number>();
  const out: [number, GeocentricState][] = [];
  for (const entry of nodes) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [t, state] = entry;
    if (!Number.isFinite(t) || t % GRID_STEP_MS !== 0 || seen.has(t)) continue;
    if (!validGeocentricState(state, t)) continue;
    seen.add(t);
    out.push([t, state]);
    if (out.length >= PERSIST_NODE_LIMIT) break;
  }
  return out;
}

export function persistGrid(nodes: [number, GeocentricState][], nowMs = Date.now(), provider: EphemerisProvider = ANALYTICAL_PROVIDER): PersistOutcome {
  const s = storage();
  if (!s) return { status: 'skipped', nodes: 0, reason: 'localStorage is unavailable in this browser' };
  const kept = validNodes(nodes).filter(([t]) => providerCovers(provider, t) !== false);
  if (kept.length === 0) return { status: 'skipped', nodes: 0, reason: 'no valid grid nodes to store' };
  const payload: StoredGrid = { schema: SCHEMA, providerIdentity: provider.cacheIdentity, stepMs: GRID_STEP_MS, nodes: kept, writtenAt: nowMs };
  try {
    s.setItem(providerKey(provider), JSON.stringify(payload));
    return { status: 'written', nodes: kept.length };
  } catch (err) {
    // Quota exceeded is the expected failure: drop the store rather than half-write.
    try { s.removeItem(providerKey(provider)); } catch { /* nothing further to do */ }
    return { status: 'skipped', nodes: 0, reason: err instanceof Error ? err.message : 'storage rejected the write' };
  }
}

export function restoreGrid(nowMs = Date.now(), provider: EphemerisProvider = ANALYTICAL_PROVIDER): RestoreOutcome {
  const s = storage();
  if (!s) return { status: 'unavailable', reason: 'localStorage is unavailable in this browser' };
  let raw: string | null;
  try { raw = s.getItem(providerKey(provider)); } catch { return { status: 'unavailable', reason: 'localStorage read failed' }; }
  if (!raw) return { status: 'empty' };

  let parsed: StoredGrid;
  try { parsed = JSON.parse(raw) as StoredGrid; } catch {
    try { s.removeItem(providerKey(provider)); } catch { /* ignore */ }
    return { status: 'rejected', reason: 'stored grid is not valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object') return { status: 'rejected', reason: 'stored grid is not an object' };
  if (parsed.schema !== SCHEMA) return { status: 'rejected', reason: `stored grid schema ${parsed.schema} ≠ ${SCHEMA}` };
  if ((parsed.providerIdentity === undefined && provider.cacheIdentity !== ANALYTICAL_PROVIDER.cacheIdentity) || (parsed.providerIdentity !== undefined && parsed.providerIdentity !== provider.cacheIdentity)) return { status: 'rejected', reason: 'stored grid ephemeris provider identity differs' };
  if (parsed.stepMs !== GRID_STEP_MS) return { status: 'rejected', reason: `stored grid step ${parsed.stepMs} ≠ ${GRID_STEP_MS}` };
  if (!Array.isArray(parsed.nodes) || parsed.nodes.length === 0) return { status: 'rejected', reason: 'stored grid has no nodes' };

  const kept = validNodes(parsed.nodes.slice(0, GRID_NODE_LIMIT)).filter(([t]) => providerCovers(provider, t) !== false);
  if (kept.length === 0) return { status: 'rejected', reason: 'stored grid nodes are malformed' };
  const ageMs = Number.isFinite(parsed.writtenAt) ? Math.max(0, nowMs - parsed.writtenAt) : 0;
  return { status: 'restored', nodes: kept, ageMs };
}

export function clearPersistedGrid(provider: EphemerisProvider = ANALYTICAL_PROVIDER): void {
  const s = storage();
  try { s?.removeItem(providerKey(provider)); } catch { /* ignore */ }
}
