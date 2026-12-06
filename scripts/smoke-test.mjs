// CI-gated smoke test: starts the dev stack (API + console) and verifies
// the live endpoints a production deployment must answer: /api/health, /api/config,
// one Horizons query, one LOLA plan (dry run), and imagery-layer availability.
//
// Usage: node scripts/smoke-test.mjs [--api-port 8000] [--web-port 5173]
// Exits non-zero on any failure. No live NASA/JPL traffic: Horizons is exercised
// against a recorded loopback response; LOLA dry-run uses a synthetic loopback raster.

import { spawn } from 'node:child_process';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { buildCommand } from './go-bin.mjs';

const argv = process.argv.slice(2);
const take = (flag, fallback) => {
  const i = argv.indexOf(flag);
  if (i === -1) return fallback;
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`);
  argv.splice(i, 2);
  return value;
};
const apiPort = take('--api-port', '8000');
const webPort = take('--web-port', '5173');

const failures = [];
const ok = (msg) => console.log(`  ✓ ${msg}`);
const fail = (msg) => { console.error(`  ✗ ${msg}`); failures.push(msg); };

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: 'localhost', port: apiPort, method, path,
      headers: body ? { 'content-type': 'application/json' } : {},
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) { /* non-JSON response */ }
        resolve({ status: res.statusCode, headers: res.headers, json, body: data });
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => { req.destroy(new Error('timeout')); });
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function waitFor(path, maxSeconds = 60) {
  const deadline = Date.now() + maxSeconds * 1000;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const r = await request('GET', path);
      if (r.status === 200) return r.json;
    } catch (err) { lastErr = err; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${path}: ${lastErr?.message ?? lastErr}`);
}

async function main() {
  console.log('Starting CHANDRA Terrain Lab API and dev console for smoke test…');
  let apiBinary;
  try { apiBinary = buildCommand('chandra-api'); } catch (err) { fail(`cannot build chandra-api: ${err.message}`); process.exit(1); }

  // Explicitly local fixtures ensure ordinary CI never depends on external services.
  const raster = readFileSync('tests/golden/dem/extract_rough_spstere_20m.tif');
  const recordings = {
    "'10'": readFileSync('backend/horizons/testdata/sun_shackleton-me_2026-12-01_720m_x6.txt'),
    "'399'": readFileSync('backend/horizons/testdata/earth_shackleton-me_2026-12-01_720m_x6.txt'),
  };
  let rangeRequests = 0, horizonsRequests = 0;
  const fixture = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    if (url.pathname === '/api/horizons.api') {
      const expected = { CENTER: "'coord@301'", COORD_TYPE: "'GEODETIC'", SITE_COORD: "'359.450513,-89.900807,-1.2000'", START_TIME: "'2026-12-01 00:00'", STOP_TIME: "'2026-12-03 12:00'", STEP_SIZE: "'720 m'", QUANTITIES: "'4,20,30'", APPARENT: "'AIRLESS'", format: 'text' };
      const body = recordings[url.searchParams.get('COMMAND')];
      if (!body || !Object.entries(expected).every(([k, v]) => url.searchParams.get(k) === v)) { res.writeHead(503).end('No recording for query'); return; }
      horizonsRequests++; res.writeHead(200, { 'content-type': 'text/plain' }).end(body); return;
    }
    if (url.pathname === '/data/LOLA_20mpp/LDEM_80S_20MPP_ADJ.TIF') {
      const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
      if (!match) { res.writeHead(416).end(); return; }
      const start = Number(match[1]), end = Math.min(Number(match[2]), raster.length - 1);
      if (start >= raster.length || end < start) { res.writeHead(416).end(); return; }
      rangeRequests++; res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${raster.length}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ETag: '"synthetic-fixture"' }).end(raster.subarray(start, end + 1)); return;
    }
    res.writeHead(404).end();
  });
  const fixturePort = await new Promise(resolve => fixture.listen(0, '127.0.0.1', () => resolve(fixture.address().port)));
  const api = spawn(apiBinary, ['--host', '0.0.0.0', '--port', apiPort], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CHANDRA_ACQUIRE: 'on', CHANDRA_HORIZONS: 'on', CHANDRA_LOLA_BASE_URL: `http://127.0.0.1:${fixturePort}/data/LOLA_20mpp`, CHANDRA_HORIZONS_BASE_URL: `http://127.0.0.1:${fixturePort}/api/horizons.api` } });
  const web = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['run', 'dev', '--', '--port', webPort, '--strictPort'],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: { ...process.env, CHANDRA_API_PORT: apiPort } });

  let shuttingDown = false;
  function teardown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    api.kill('SIGTERM');
    if (process.platform !== 'win32' && web.pid) { try { process.kill(-web.pid, 'SIGTERM'); } catch { /* already exited */ } }
    else web.kill('SIGTERM');
    fixture.close();
    setTimeout(() => process.exit(code), 500);
  }
  process.on('SIGINT', () => teardown(1));
  process.on('SIGTERM', () => teardown(1));

  api.stdout.on('data', (d) => process.stdout.write(`[api] ${d}`));
  api.stderr.on('data', (d) => process.stderr.write(`[api] ${d}`));
  web.stdout.on('data', (d) => process.stdout.write(`[web] ${d}`));
  web.stderr.on('data', (d) => process.stderr.write(`[web] ${d}`));
  api.on('exit', (code) => { if (!shuttingDown) { fail(`API exited with code ${code}`); teardown(1); } });
  web.on('exit', (code) => { if (!shuttingDown) { fail(`web exited with code ${code}`); teardown(1); } });

  // Wait for the API to answer /api/config (the dev server health signal).
  let config;
  try {
    config = await waitFor('/api/config');
    ok('dev stack is up and answering /api/config');
  } catch (err) {
    fail(`dev stack did not come up: ${err.message}`);
    teardown(1);
    return;
  }

  // 1. /api/health
  try {
    const health = await request('GET', '/api/health');
    if (health.status !== 200) fail(`/api/health returned ${health.status}`);
    else if (health.json.engine !== 'chandra-native-go') fail(`/api/health engine is ${health.json.engine}, expected chandra-native-go`);
    else ok('/api/health → 200 engine=chandra-native-go');
  } catch (err) { fail(`/api/health request failed: ${err.message}`); }

  // 2. /api/config (waitFor already confirmed status 200; config is the JSON body)
  try {
    if (!config || config.deployment !== 'local') fail(`/api/config deployment is ${config?.deployment ?? 'undefined'}, expected local`);
    else ok('/api/config → 200 deployment=local');
  } catch (err) { fail(`/api/config check failed: ${err.message}`); }

  // 3. Imagery-layer availability — /api/sources must list catalogue layers
  try {
    const sources = await request('GET', '/api/sources');
    if (sources.status !== 200) fail(`/api/sources returned ${sources.status}`);
    else if (!sources.json || !Array.isArray(sources.json.sources) || sources.json.sources.length === 0) {
      fail('/api/sources returned no sources');
    } else {
      ok(`/api/sources → ${sources.json.sources.length} imagery/data sources available`);
    }
  } catch (err) { fail(`/api/sources request failed: ${err.message}`); }

  // 4. One LOLA plan — dry-run acquisition against the configured south-polar product
  try {
    const acquire = await request('POST', '/api/terrain/acquire', {
      dry_run: true,
      latitude: -89.5,
      longitude: 45,
      radius_km: 2,
      quality: 'low',
      mode: 'synthetic',
    });
    if (acquire.status !== 200) {
      fail(`dry-run LOLA acquire returned ${acquire.status}`);
    } else if (!acquire.json || acquire.json.dry_run !== true) {
      fail('dry-run LOLA acquire did not return dry_run:true');
    } else {
      if (!rangeRequests) fail('dry-run did not exercise fixture range reads');
      else ok('dry-run LOLA acquire → 200 plan from synthetic fixture range reads');
    }
  } catch (err) { fail(`dry-run LOLA acquire request failed: ${err.message}`); }

  // 5. Both targets from matching recorded responses; never a live-provider test.
  try {
    const verify = await request('POST', '/api/ephemeris/verify', {
      site: { frame: 'MOON_ME', east_longitude_deg: 359.450513, latitude_deg: -89.900807, altitude_km: -1.2 },
      start_utc: '2026-12-01T00:00:00Z',
      step_minutes: 720,
      samples: 6,
    });
    if (verify.status === 200 && horizonsRequests === 2) {
      ok('Horizons verify → 200 from both recorded fixture responses');
    } else {
      fail(`Horizons verify returned unexpected ${verify.status}`);
    }
  } catch (err) { fail(`Horizons verify request failed: ${err.message}`); }

  // Summary
  console.log('');
  if (failures.length > 0) {
    console.error(`SMOKE TEST FAILED — ${failures.length} failure(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    teardown(1);
  } else {
    console.log('SMOKE TEST PASSED — all endpoints answered correctly.');
    teardown(0);
  }
}

main().catch((err) => {
  console.error(`smoke test crashed: ${err.message}`);
  process.exit(1);
});
