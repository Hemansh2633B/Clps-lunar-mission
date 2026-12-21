import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANALYTICAL_PROVIDER, type EphemerisProvider } from '../src/engine/ephemerisProvider';
import { GRID_STEP_MS, _gridEntries, _resetGrid, _seedGrid, geocentricStateAt } from '../src/engine/ephemerisGrid';
import { persistGrid, restoreGrid, clearPersistedGrid } from '../src/engine/gridPersistence';

// These mock identities exercise isolation, not DE441 or scientific validation.
const T = Date.parse('2026-12-20T08:00:00Z');
function provider(id: string, offset: number, coverage: readonly [number, number] | null = null): EphemerisProvider {
  return { ...ANALYTICAL_PROVIDER, id, cacheIdentity: `fixture:${id}`, coverageUtcMs: coverage,
    geocentric: (timeMs) => ({ ...ANALYTICAL_PROVIDER.geocentric(timeMs), sunDistanceKm: ANALYTICAL_PROVIDER.geocentric(timeMs).sunDistanceKm + offset }) };
}
class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() { return this.data.size; } clear() { this.data.clear(); } getItem(k: string) { return this.data.get(k) ?? null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; } removeItem(k: string) { this.data.delete(k); } setItem(k: string, v: string) { this.data.set(k, v); }
}
beforeEach(() => { _resetGrid(); (globalThis as { localStorage?: Storage }).localStorage = new MemoryStorage(); });
afterEach(() => { _resetGrid(); delete (globalThis as { localStorage?: Storage }).localStorage; });

describe('provider-scoped ephemeris caches (fixture providers only)', () => {
  it('keeps exact and interpolated nodes separate across providers', () => {
    const a = provider('a', 1000), b = provider('b', 2000);
    const t = T + GRID_STEP_MS / 3;
    expect(geocentricStateAt(t, b).sunDistanceKm - geocentricStateAt(t, a).sunDistanceKm).toBeCloseTo(1000, 5);
    expect(_gridEntries(a)).toHaveLength(2);
    expect(_gridEntries(b)).toHaveLength(2);
    expect(_gridEntries()).toHaveLength(0);
    expect(_seedGrid(_gridEntries(a), a)).toBe(2);
  });
  it('does not sample beyond provider coverage or extrapolate across boundaries', () => {
    const p = provider('bounded', 1000, [T + 100, T + GRID_STEP_MS - 100]);
    const atEdge = geocentricStateAt(T + 100, p);
    expect(atEdge.timeMs).toBe(T + 100);
    expect(_gridEntries(p)).toHaveLength(0);
    expect(() => geocentricStateAt(T + 99, p)).toThrow(/coverage/);
    expect(() => geocentricStateAt(T + GRID_STEP_MS - 99, p)).toThrow(/coverage/);
  });
  it('rejects malformed nodes, non-object snapshots, and out-of-coverage seeds', () => {
    const p = provider('bounded', 0, [T, T + GRID_STEP_MS]);
    const valid = geocentricStateAt(T, p);
    const missingVector = { ...valid, bodyFrame: { ...valid.bodyFrame, y: undefined } };
    expect(_seedGrid([[T, missingVector as unknown as typeof valid]], p)).toBe(0);
    expect(_seedGrid([[T - GRID_STEP_MS, { ...valid, timeMs: T - GRID_STEP_MS }]], p)).toBe(0);
    const key = `chandra.ephemeris-grid.v1.${encodeURIComponent(p.cacheIdentity)}`;
    localStorage.setItem(key, 'null');
    expect(restoreGrid(T, p).status).toBe('rejected');
    localStorage.setItem(key, JSON.stringify({ schema: 1, stepMs: GRID_STEP_MS, providerIdentity: p.cacheIdentity, nodes: [null], writtenAt: T }));
    expect(restoreGrid(T, p).status).toBe('rejected');
    localStorage.setItem(key, JSON.stringify({ schema: 1, stepMs: GRID_STEP_MS, providerIdentity: p.cacheIdentity, nodes: [[T, missingVector]], writtenAt: T }));
    expect(restoreGrid(T, p).status).toBe('rejected');
    const broken = { ...p, geocentric: (timeMs: number) => ({ ...valid, timeMs, earthFromMoonEqjKm: { x: 0, y: 0, z: 0 } }) };
    _resetGrid();
    expect(() => geocentricStateAt(T, broken)).toThrow(/malformed/);
  });
  it('isolates persisted snapshots and rejects identity-less or mismatched non-analytical data', () => {
    const a = provider('a', 1000), b = provider('b', 2000);
    geocentricStateAt(T, a); geocentricStateAt(T, b); geocentricStateAt(T);
    expect(persistGrid(_gridEntries(a), T, a).status).toBe('written');
    expect(persistGrid(_gridEntries(b), T, b).status).toBe('written');
    expect(persistGrid(_gridEntries(), T).status).toBe('written');
    const aa = restoreGrid(T, a), bb = restoreGrid(T, b);
    expect(aa.status).toBe('restored'); expect(bb.status).toBe('restored');
    if (aa.status === 'restored' && bb.status === 'restored') expect(bb.nodes[0][1].sunDistanceKm - aa.nodes[0][1].sunDistanceKm).toBeCloseTo(1000, 6);
    const key = `chandra.ephemeris-grid.v1.${encodeURIComponent(a.cacheIdentity)}`;
    const snapshot = JSON.parse(localStorage.getItem(key)!);
    delete snapshot.providerIdentity; localStorage.setItem(key, JSON.stringify(snapshot));
    expect(restoreGrid(T, a).status).toBe('rejected');
    snapshot.providerIdentity = b.cacheIdentity; localStorage.setItem(key, JSON.stringify(snapshot));
    expect(restoreGrid(T, a).status).toBe('rejected');
    clearPersistedGrid(a);
    expect(restoreGrid(T, b).status).toBe('restored');
    expect(restoreGrid(T).status).toBe('restored');
  });
});
