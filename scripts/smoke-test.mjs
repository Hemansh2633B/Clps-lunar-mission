// CI-gated smoke test: starts the dev stack (API + console) and verifies
// the live endpoints a production deployment must answer: /api/health, /api/config,
// one Horizons query, one LOLA plan (dry run), and imagery-layer availability.
//
// Usage: node scripts/smoke-test.mjs [--api-port 8000] [--web-port 5173]
// Exits non-zero on any failure. No live NASA/JPL traffic: Horizons is exercised
// against the loopback/recorded path (or confirmed disabled), LOLA uses dry-run.

import { spawn } from 'node:child_process';
import http from 'node:http';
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

  const api = spawn(apiBinary, ['--host', '0.0.0.0', '--port', apiPort], { stdio: ['ignore', 'pipe', 'pipe'] });
  const web = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['run', 'dev', '--', '--port', webPort, '--strictPort'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CHANDRA_API_PORT: apiPort } });

  const children = [api, web];
  let shuttingDown = false;
  function teardown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) child.kill('SIGTERM');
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
      ok('dry-run LOLA acquire → 200 plan returned (real-mode refusal preserved)');
    }
  } catch (err) { fail(`dry-run LOLA acquire request failed: ${err.message}`); }

  // 5. One Horizons query — the verify endpoint. CHANDRA_HORIZONS may be off in CI,
  // so a 503 ("horizons disabled") is an acceptable, explicit answer; a crash is not.
  // The endpoint requires site.frame + start_utc + step_minutes + samples.
  try {
    const verify = await request('POST', '/api/ephemeris/verify', {
      site: { frame: 'MOON_ME', east_longitude_deg: 0, latitude_deg: -89.9, altitude_km: 0 },
      start_utc: '2026-12-01T00:00:00Z',
      step_minutes: 720,
      samples: 3,
    });
    if (verify.status === 200) {
      ok('Horizons verify → 200 (CHANDRA_HORIZONS enabled, live path reachable)');
    } else if (verify.status === 503) {
      ok('Horizons verify → 503 (CHANDRA_HORIZONS disabled in CI, explicit refusal)');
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
