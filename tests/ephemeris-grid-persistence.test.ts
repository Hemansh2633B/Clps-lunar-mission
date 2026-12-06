/**
 * Persisted ephemeris grid (criterion 7).
 *
 * The risk this file is about is not speed: it is that a stored node could be
 * *wrong* — stale schema, corrupt vector, off-grid timestamp — and be fed into the
 * interpolator with no visible symptom. Every test below corrupts the store in one
 * specific way and requires that the restore either refuses it or produces exactly
 * the same numbers as a freshly built grid.
 *
 * The node environment has no localStorage, so the module is exercised against a
 * minimal in-memory implementation: the point is the validation logic, not the
 * storage engine.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GRID_STEP_MS, _gridEntries, _gridStats, _resetGrid, ephemerisAt, geocentricStateAt } from '../src/engine/ephemerisGrid';
import { clearPersistedGrid, persistGrid, restoreGrid } from '../src/engine/gridPersistence';
import { siteById } from '../src/data/landingSites';
import { computeEphemeris } from '../src/engine/ephemeris';

const START = Date.parse('2026-09-01T00:00:00Z');

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(k: string) { return this.map.get(k) ?? null; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  removeItem(k: string) { this.map.delete(k); }
  setItem(k: string, v: string) { this.map.set(k, v); }
}

const KEY = 'chandra.ephemeris-grid.v1';

beforeEach(() => {
  (globalThis as { localStorage?: Storage }).localStorage = new MemoryStorage();
  _resetGrid();
});
afterEach(() => {
  delete (globalThis as { localStorage?: Storage }).localStorage;
  _resetGrid();
});

/** Populate the in-memory grid with a few real nodes. */
function warmGrid(nodes = 4) {
  for (let i = 0; i < nodes; i++) geocentricStateAt(START + i * GRID_STEP_MS);
}

/** What the worker ships: its resident nodes, as the main thread would receive them. */
const snapshot = () => _gridEntries();

/** Persist the way the main thread does, from a worker snapshot. */
const persistSnapshot = () => persistGrid(snapshot());

describe('ephemeris grid persistence', () => {
  it('round-trips: a restored grid answers exactly like a rebuilt one', () => {
    warmGrid();
    expect(persistSnapshot().status).toBe('written');
    _resetGrid();
    const outcome = restoreGrid();
    expect(outcome.status).toBe('restored');
    if (outcome.status !== 'restored') throw new Error('restore failed');

    // Off-node epoch → exercises interpolation on both paths.
    const site = siteById('shackleton-rim')!;
    const t = START + 1.37 * GRID_STEP_MS;
    const restored = ephemerisAt(site, t);
    _resetGrid();
    geocentricStateAt(START); // rebuild from scratch
    geocentricStateAt(START + GRID_STEP_MS);
    const rebuilt = ephemerisAt(site, t);
    expect(restored.sun.azimuthDeg).toBeCloseTo(rebuilt.sun.azimuthDeg, 12);
    expect(restored.earth.elevationDeg).toBeCloseTo(rebuilt.earth.elevationDeg, 12);
  });

  it('rejects a different schema instead of using it', () => {
    warmGrid();
    persistSnapshot();
    const raw = JSON.parse(localStorage.getItem(KEY)!);
    raw.schema = 99;
    localStorage.setItem(KEY, JSON.stringify(raw));
    _resetGrid();
    const outcome = restoreGrid();
    expect(outcome.status).toBe('rejected');
    expect(_gridStats().size).toBe(0);
  });

  it('rejects another provider identity while accepting pre-identity analytical snapshots', () => {
    warmGrid(); persistSnapshot();
    const saved = JSON.parse(localStorage.getItem(KEY)!);
    expect(saved.providerIdentity).toMatch(/astronomy-engine/);
    saved.providerIdentity = 'different-kernel-checksum';
    localStorage.setItem(KEY, JSON.stringify(saved));
    expect(restoreGrid().status).toBe('rejected');
    delete saved.providerIdentity;
    localStorage.setItem(KEY, JSON.stringify(saved));
    expect(restoreGrid().status).toBe('restored');
  });

  it('rejects a changed step, so nodes can never be interpolated at the wrong spacing', () => {
    warmGrid();
    persistSnapshot();
    const raw = JSON.parse(localStorage.getItem(KEY)!);
    raw.stepMs = 15 * 60_000;
    localStorage.setItem(KEY, JSON.stringify(raw));
    _resetGrid(); // measure what the STORE seeds, not what was already resident
    const outcome = restoreGrid();
    expect(outcome.status).toBe('rejected');
    expect(_gridStats().size).toBe(0);
  });

  it('drops a malformed node and keeps the sound ones, never seeding a wrong sky', () => {
    warmGrid(4);
    persistSnapshot();
    const raw = JSON.parse(localStorage.getItem(KEY)!);
    // Corrupt exactly one node, in the way a partial write or a bad migration would.
    delete raw.nodes[1][1].sunDirection;
    localStorage.setItem(KEY, JSON.stringify(raw));
    _resetGrid();
    const outcome = restoreGrid();
    // Recovery, not all-or-nothing: a node is independently valid or it is not, and
    // no node depends on another, so the sound nodes are still worth keeping.
    expect(outcome.status).toBe('restored');
    if (outcome.status !== 'restored') throw new Error('restore failed');
    expect(outcome.nodes.length).toBe(3);
    expect(outcome.nodes.some(([t]) => t === raw.nodes[1][0])).toBe(false);
    // The corrupted instant must be rebuilt from scratch, and match the exact answer.
    const site = siteById('shackleton-rim')!;
    const t = raw.nodes[1][0];
    expect(ephemerisAt(site, t).sun.elevationDeg).toBeCloseTo(computeEphemeris(site, t).sun.elevationDeg, 10);
  });

  it('rejects a snapshot in which every node is malformed', () => {
    warmGrid(3);
    persistSnapshot();
    const raw = JSON.parse(localStorage.getItem(KEY)!);
    raw.nodes = raw.nodes.map(([t]: [number, unknown]) => [t, { timeMs: t }]);
    localStorage.setItem(KEY, JSON.stringify(raw));
    _resetGrid();
    expect(restoreGrid().status).toBe('rejected');
    expect(_gridStats().size).toBe(0);
  });

  it('rejects off-grid node timestamps', () => {
    warmGrid();
    persistSnapshot();
    const raw = JSON.parse(localStorage.getItem(KEY)!);
    // Nudge every timestamp off the grid; the structural check must catch it.
    raw.nodes = raw.nodes.map(([t, s]: [number, unknown]) => [t + 1, s]);
    localStorage.setItem(KEY, JSON.stringify(raw));
    _resetGrid(); // measure what the STORE seeds, not what was already resident
    const outcome = restoreGrid();
    expect(outcome.status).toBe('rejected');
    expect(_gridStats().size).toBe(0);
  });

  it('a rejected store never disturbs the live in-memory grid', () => {
    warmGrid();
    persistSnapshot();
    const raw = JSON.parse(localStorage.getItem(KEY)!);
    raw.schema = 99;
    localStorage.setItem(KEY, JSON.stringify(raw));
    const before = _gridStats().size;
    expect(restoreGrid().status).toBe('rejected');
    // Refusing a bad store must not throw away good resident nodes.
    expect(_gridStats().size).toBe(before);
    expect(Number.isFinite(ephemerisAt(siteById('shackleton-rim')!, START).sun.elevationDeg)).toBe(true);
  });

  it('survives corrupt JSON by discarding the store', () => {
    localStorage.setItem(KEY, '{not json');
    expect(restoreGrid().status).toBe('rejected');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('reports unavailability instead of throwing when storage is blocked', () => {
    (globalThis as { localStorage?: Storage }).localStorage = {
      get length() { return 0; }, clear() { }, key() { return null; }, getItem() { return null; },
      removeItem() { }, setItem() { throw new Error('QuotaExceededError'); },
    } as Storage;
    expect(restoreGrid().status).toBe('unavailable');
    expect(persistSnapshot().status).toBe('skipped');
  });

  it('clears on demand', () => {
    warmGrid();
    persistSnapshot();
    expect(localStorage.getItem(KEY)).not.toBeNull();
    clearPersistedGrid();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(restoreGrid().status).toBe('empty');
  });

  it('a restored node is numerically identical to the exact ephemeris at that node', () => {
    warmGrid(2);
    persistSnapshot();
    _resetGrid();
    restoreGrid();
    const site = siteById('shackleton-rim')!;
    const exact = computeEphemeris(site, START);
    const restored = ephemerisAt(site, START);
    expect(restored.sun.elevationDeg).toBeCloseTo(exact.sun.elevationDeg, 10);
    expect(restored.earth.azimuthDeg).toBeCloseTo(exact.earth.azimuthDeg, 10);
  });
});
