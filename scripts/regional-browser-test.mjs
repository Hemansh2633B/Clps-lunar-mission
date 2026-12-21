// Run against the full stack configured with a synthetic mathematical GeoTIFF.
// This is a software fixture, not measured lunar terrain or a live NASA test.
import { readFile } from 'node:fs/promises';
import { launchBrowser } from './lib/browser.mjs';
const base = process.env.BASE_URL || 'http://localhost:5174/';
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(() => localStorage.setItem('chandra-onboarded-v1', '1'));
page.setDefaultTimeout(90000);
const assert = (v, m) => { if (!v) throw new Error(m); };
try {
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.keyboard.press('t');
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__?.mode === 'real' && window.__CHANDRA_TERRAIN__?.gridSize > 0, null, { timeout: 90000 });
  assert((await page.locator('body').innerText()).includes('mathematical-fixture.tif'), 'expected synthetic mathematical test fixture');
  await page.getByLabel('Azimuth bin').selectOption('10');
  await page.getByRole('button', { name: 'Compute 360° horizon' }).click();
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__?.horizon?.bins === 36, null, { timeout: 90000 });
  assert((await page.evaluate(() => window.__CHANDRA_TERRAIN__.horizon.importBlocked)) === null, 'fixture local horizon must be complete');
  const response = page.waitForResponse(r => r.url().includes('/api/terrain/regional-horizon') && r.request().method() === 'POST', { timeout: 90000 });
  await page.getByRole('button', { name: 'Sample regional horizon' }).click();
  const result = await response;
  assert(result.ok(), `regional API failed: ${result.status()} ${await result.text()}`);
  const panel = page.getByLabel('Regional terrain horizon');
  await panel.getByText(/Native resolution near observer/).waitFor();
  await panel.getByText('Inspect sampled local / regional values').click();
  assert(await panel.locator('tbody tr').count() === 36, 'regional table should preserve all azimuths');
  assert(/not a complete visibility assessment/i.test(await panel.innerText()), 'coverage limitation must be disclosed');
  assert((await panel.innerText()).includes('Vertical uncertainty: unavailable'), 'uncertainty must not be fabricated');
  const jsonDownload = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Regional JSON' }).click();
  const json = JSON.parse(await readFile(await (await jsonDownload).path(), 'utf8'));
  assert(json.format === 'chandra-regional-sampled-inspection-v1' && json.classification === 'INCOMPLETE_COVERAGE', 'JSON inspection disclosure');
  assert(json.regional.source.filename.includes('mathematical-fixture'), 'JSON regional provenance');
  const csvDownload = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Regional CSV' }).click();
  const csv = await readFile(await (await csvDownload).path(), 'utf8');
  assert(csv.includes('INCOMPLETE_COVERAGE') && csv.includes('regional_source'), 'CSV provenance and coverage disclosure');
  await page.getByLabel('Outer radius km').fill('200');
  await page.getByLabel('Ray step m').fill('1000');
  const incompleteResponse = page.waitForResponse(r => r.url().includes('/api/terrain/regional-horizon') && r.request().method() === 'POST', { timeout: 90000 });
  await page.getByRole('button', { name: 'Sample regional horizon' }).click();
  const incomplete = await (await incompleteResponse).json();
  assert(incomplete.rays.some(r => r.valid_samples < r.total_samples), 'out-of-footprint samples must remain missing');
  await panel.getByText(/Native resolution near observer/).waitFor();
  await panel.getByText('Inspect sampled local / regional values').click();
  assert((await panel.locator('tbody').innerText()).includes('—'), 'incomplete sampled maximum must be unavailable');
  const invalid = await page.request.post(new URL('/api/terrain/regional-horizon', base).toString(), { data: {
    latitude: -90, longitude: 45, observer_elevation_m: 0, eye_height_m: 2, observer_frame: 'UNKNOWN',
    datum_radius_m: 1737400, observer_lunar_radius_m: 1737400, start_m: 5000, end_m: 10000, step_m: 500, azimuth_step_deg: 10,
  } });
  assert(invalid.status() === 400, 'unknown source frame must be blocked');
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile page must not overflow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await panel.getByRole('button', { name: 'Attach regional inspection to mission' }).click();
  await page.getByText('Incomplete coverage — analysis blocked').first().waitFor();
  assert(/Regional sampled terrain does not establish continuous coverage/.test(await page.locator('body').innerText()), 'regional mission scenario must stay blocked');
  assert(/regional inspection/i.test(await page.locator('body').innerText()), 'attached inspection is disclosed');
  console.log('REGIONAL BROWSER TEST PASSED — synthetic mathematical GeoTIFF, local + regional sampled inspection, blocked mission handoff, desktop/mobile.');
} finally { await browser.close(); }
