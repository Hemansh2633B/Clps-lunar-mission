/**
 * Verify the TypeScript twins (synthetic terrain + horizon ray-marcher) agree with
 * the native Go backend on identical requests. Replaces the former
 * TypeScript/Python parity check; the Go engine itself is held to the Python
 * golden outputs by `npm run test:go`.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { syntheticTerrain } from '../src/terrain/synthetic';
import { horizonFromGrid } from '../src/terrain/horizon';
// @ts-expect-error plain ESM helper without type declarations
import { buildCommand } from './go-bin.mjs';

let binary;
try {
  binary = buildCommand('chandra-horizon');
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

for (const [lat, lon, radius, quality, azStep, eye] of [
  [-89.5, 45, 5, 'medium', 2, 2],
  [-89.9, 0, 2, 'low', 5, 0],
  [-90, 45, 1, 'low', 15, 10],
] as const) {
  const data = syntheticTerrain(lat, lon, radius, quality);
  const ts = horizonFromGrid(data, azStep, eye);
  const native = JSON.parse(execFileSync(binary, [], {
    input: JSON.stringify({ latitude: lat, longitude: lon, radius_km: radius, quality, mode: 'synthetic', az_step_deg: azStep, eye_height_m: eye }),
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  }));
  const go = native.horizon;
  // Synthetic grids must match cell-for-cell (3-dp outputs; one rounding step of slack).
  assert.equal(data.grid.elevations_m.length, native.terrain.grid.elevations_m.length);
  for (let i = 0; i < data.grid.elevations_m.length; i++) {
    const a = data.grid.elevations_m[i];
    const b = native.terrain.grid.elevations_m[i];
    assert.equal(a === null, b === null, `grid cell ${i} mask`);
    if (a !== null) assert(Math.abs(a - b) <= 0.0010000001, `grid cell ${i}: TS ${a} vs Go ${b}`);
  }
  assert.equal(native.terrain.synthetic, true);
  assert.equal(ts.azimuths_deg.length, go.azimuths_deg.length);
  assert.equal(ts.mean_coverage_percent, go.mean_coverage_percent);
  assert.equal(ts.horizon_radius_km, go.horizon_radius_km);
  assert.equal(ts.edge_inset_m, go.edge_inset_m);
  for (let i = 0; i < ts.elevations_deg.length; i++) {
    assert(Math.abs(ts.elevations_deg[i] - go.elevations_deg[i]) < 1e-3, `az ${ts.azimuths_deg[i]}: TS ${ts.elevations_deg[i]} vs Go ${go.elevations_deg[i]}`);
    assert(Math.abs(ts.max_obstacle_range_km[i] - go.max_obstacle_range_km[i]) < 1e-3);
  }
}
console.log('Horizon parity passed: TypeScript and native Go agree on synthetic grids, ray-marched masks, coverage, edge inset and obstacle ranges.');

// Independent TS/Go implementations of geodesic regional point geometry.
// Inputs are mathematical fixtures; neither implementation is a lunar observation.
const regionalBinary = buildCommand('chandra-regional-parity');
const regionalCases = [
  { Latitude: -90, Longitude: 45, Azimuth: 90, Distance: 30000, Radius: 1737400, Datum: 1737400, Observer: 2, Height: 1000 },
  { Latitude: -89.7, Longitude: -179, Azimuth: 37, Distance: 100000, Radius: 1737400, Datum: 1737400, Observer: -100, Height: -30 },
  { Latitude: -85, Longitude: 95, Azimuth: 270, Distance: 5000, Radius: 1737400, Datum: 1737400, Observer: 100, Height: 100 },
];
const regionalGo = JSON.parse(execFileSync(regionalBinary, [], { input: JSON.stringify(regionalCases), encoding: 'utf8' })) as { latitude: number; longitude: number; elevation: number }[];
const { destinationAlongRay, sphericalElevationDeg } = await import('../src/terrain/multiscale');
regionalCases.forEach((v, i) => {
  const dest = destinationAlongRay({ latitudeDeg: v.Latitude, longitudeDeg: v.Longitude, lunarRadiusM: v.Radius }, v.Azimuth, v.Distance);
  const angle = sphericalElevationDeg(v.Radius, v.Datum, v.Observer, v.Distance, v.Height);
  assert(Math.abs(dest.latitudeDeg - regionalGo[i].latitude) < 1e-10);
  assert(Math.abs(((dest.longitudeDeg - regionalGo[i].longitude + 540) % 360) - 180) < 1e-10);
  assert(Math.abs(angle - regionalGo[i].elevation) < 1e-10);
});
console.log('Regional geometry parity passed: spherical destinations and tangent elevations, including polar and off-pole fixtures.');
