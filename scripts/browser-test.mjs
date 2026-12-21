import { mkdirSync } from 'node:fs';
import { launchBrowser } from './lib/browser.mjs';

const BASE = process.env.BASE_URL || 'http://localhost:5173/';
const SCALE = Number(process.env.CHANDRA_E2E_TIMEOUT_SCALE) || 1;
const OUT = 'screenshots';
// Screenshots are artifacts, not assertions: on headless SwiftShader the
// compositor can stall a capture even while the app is healthy. Best-effort
// with a bounded timeout keeps the run honest (state assertions still hard-fail).
const shot = (page, name) => page.screenshot({ animations: 'disabled', timeout: 25000, path: `${OUT}/${name}.png` }).catch(() => {});
mkdirSync(OUT, { recursive: true });

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
// CHANDRA_E2E_TIMEOUT_SCALE stretches every wait for software-rendered browsers (no GPU), where
// the first frames after starting playback or opening a 3D view can take a minute to composite.
// It changes patience only, never an assertion; screenshots keep their own short timeouts.
page.setDefaultTimeout(45000 * SCALE);
const consoleErrors = [];
const pageErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT FAILED: ${msg}`); };
const setRange = (locator, value) => locator.evaluate((el, v) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, String(v));
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, value);

const comparePng = (a, b) => page.evaluate(async ([first, second]) => {
  async function decode(base64) {
    const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
    const image = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
    image.close();
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  }
  const left = await decode(first), right = await decode(second);
  let changed = 0, brighter = 0;
  for (let i = 0; i < left.length; i += 4) {
    const d = [right[i] - left[i], right[i + 1] - left[i + 1], right[i + 2] - left[i + 2]];
    if (Math.max(...d.map(Math.abs)) > 10) changed++;
    if ((d[0] + d[1] + d[2]) / 3 > 10) brighter++;
  }
  return { changed, brighter };
}, [a.toString('base64'), b.toString('base64')]);
const terrainState = () => page.evaluate(() => window.__CHANDRA_TERRAIN__);
const buildTerrain = async ({ mode, quality, radius } = {}) => {
  if (mode) await page.getByLabel('Source', { exact: true }).selectOption(mode);
  if (quality) await page.getByLabel('Grid', { exact: true }).selectOption(quality);
  if (radius != null) await page.getByLabel('Radius km', { exact: true }).fill(String(radius));
  const expected = quality === 'low' ? 129 : quality === 'high' ? 513 : 257;
  await page.getByRole('button', { name: /Build terrain/ }).click();
  await page.waitForFunction((n) => window.__CHANDRA_TERRAIN__?.gridSize === n && !document.querySelector('.terrain-loading'), expected, { timeout: 30000 * SCALE });
  await page.waitForTimeout(250);
};

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('.app-header .display');
  assert(await page.locator('.app-header .display').innerText().then((t) => t.includes('CHANDRA')), 'header brand renders');
  assert((await page.title()) === 'CHANDRA — Lunar Mission Planning', 'document title is the canonical product title');
  // First-run onboarding: verify it offers the demo / real-DEM choice, capture it, then
  // dismiss (Skip keeps the default workspace state for the rest of the flow).
  if (await page.locator('text=Welcome to CHANDRA').count()) {
    assert(await page.locator('text=Explore demo mode').count() > 0, 'onboarding offers demo mode');
    assert(await page.locator('text=Analyze real DEM data').count() > 0, 'onboarding offers real DEM mode');
    await shot(page, '00-onboarding');
    await page.locator('button', { hasText: 'Skip for now' }).click();
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(1200);
  await shot(page, '01-workspace');
  assert(await page.locator('.site-item').count() >= 10, 'catalog has 10+ sites');

  // Scenario A (student): the guided six-step workflow opens, shows all six steps, and
  // advancing the first step moves to the UTC-date step. It drives the real workspace.
  await page.getByRole('button', { name: 'Guided workflow' }).click();
  await page.waitForSelector('[aria-label="Guided mission workflow"]');
  const guide = page.locator('[aria-label="Guided mission workflow"]');
  assert(await guide.locator('ol > li').count() === 6, 'guided workflow shows six steps');
  assert(await guide.locator('text=Select a region').count() > 0, 'workflow starts at region selection');
  await guide.getByRole('button', { name: 'Browse regions' }).click();
  await page.waitForTimeout(300);
  assert(await guide.locator('h3', { hasText: 'Set the UTC start date' }).count() > 0, 'workflow advances to the UTC-date step');
  await shot(page, '01b-guided-workflow');
  await guide.getByRole('button', { name: 'Close guided workflow' }).click();
  await page.waitForTimeout(300);
  assert(await page.locator('[aria-label="Guided mission workflow"]').count() === 0, 'guided workflow dismisses');

  // Accessibility: the visual charts expose text alternatives (not visual/color-only),
  // and the time scrubber is a labelled, keyboard-operable slider.
  //
  // The timeline scrubber is a COLLAPSED panel by default (`timelineOpen` starts
  // false in App.tsx), so it must be opened before its chart and slider exist in
  // the DOM. Asserting its absence at load would have tested the default view
  // state, not accessibility — open it explicitly with the labelled toggle and
  // check the toggle reports the new state.
  assert(await page.locator('svg[aria-label*="Local horizon panorama"]').count() > 0, 'panorama chart has a text alternative');
  assert(await page.locator('canvas[aria-label*="Stereographic map"]').count() > 0, 'polar map has a text alternative');
  assert(await page.locator('svg[aria-label*="Mission"]').count() === 0, 'timeline panel starts collapsed');
  const timelineToggle = page.getByRole('button', { name: 'Toggle timeline' });
  assert(await timelineToggle.getAttribute('aria-pressed') === 'false', 'timeline toggle reports collapsed');
  await timelineToggle.click();
  await page.waitForSelector('svg[aria-label*="Mission"]');
  assert(await timelineToggle.getAttribute('aria-pressed') === 'true', 'timeline toggle reports expanded');
  assert(await page.locator('svg[aria-label*="Mission"]').count() > 0, 'timeline chart has a text alternative');
  assert(await page.getByLabel('Mission time scrubber').count() === 1, 'time scrubber is labelled + keyboard-operable');
  await shot(page, '01c-timeline');

  // Challenge scope (South Pole): the catalog shows polar/artemis/custom tabs.
  // Near-side reference sites (Apollo 11, Chang'e 4) are intentionally out of
  // scope and must not be selectable here.
  assert(await page.locator('.site-item', { hasText: 'Apollo 11' }).count() === 0, 'reference sites are out of challenge scope');
  await page.locator('.site-item', { hasText: 'Malapert Massif' }).click();
  await page.waitForTimeout(900);
  assert(await page.locator('.site-rail', { hasText: 'Malapert Massif' }).count() > 0, 'Malapert Massif selected');
  await shot(page, '02-polar');

  await page.keyboard.press('c');
  await page.getByRole('button', { name: /Pin current/ }).click();
  await page.locator('.site-item', { hasText: 'Shackleton Rim' }).click();
  await page.locator('.site-rail').getByRole('button', { name: 'Pin', exact: true }).click();
  await page.waitForTimeout(1500);
  assert(await page.locator('text=Scenario comparison').count() > 0, 'comparison open');
  await shot(page, '04-comparison');
  await page.keyboard.press('c');

  await page.keyboard.press('e');
  assert(await page.locator('text=Educator mode active').count() > 0, 'educator banner');
  await page.keyboard.press('g');
  await page.locator('text=Why is the South Pole so different').click();
  await page.waitForTimeout(900);
  await shot(page, '05-educator');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Synthesize custom site' }).click();
  await page.locator('input[value="Custom polar site"]').fill('Test Ridge Alpha');
  await page.getByRole('button', { name: /Create site/ }).click();
  await page.waitForTimeout(700);
  assert(await page.locator('text=Test Ridge Alpha').count() > 0, 'custom site created');

  // Modal keyboard guard: global shortcuts must not fire while a dialog is open.
  await page.getByRole('button', { name: 'Synthesize custom site' }).click();
  await page.waitForSelector('[role="dialog"]');
  await page.keyboard.press('t');
  await page.waitForTimeout(200);
  assert(await page.locator('.terrain-lab').count() === 0, 'global shortcuts are suppressed while a modal is open');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert(await page.locator('[role="dialog"]').count() === 0, 'Escape closes the modal');

  // Export is intentionally blocked while the mission window is computing (never
  // stale), so wait for the active scenario to resolve before exporting.
  await page.waitForSelector('text=How this score is computed', { timeout: 30000 * SCALE });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.getByRole('button', { name: 'Export' }).click();
      await page.getByRole('button', { name: 'Mission report (.json)' }).click();
    })(),
  ]);
  assert(download.suggestedFilename().endsWith('.json'), 'JSON export downloads');

  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  assert(await page.locator('text=RUNNING').count() > 0, 'playback runs');
  await page.keyboard.press('Space');

  // Terrain Lab: ported prototype capabilities + integrated DEM workflow.
  await page.keyboard.press('t');
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__ && window.__CHANDRA_TERRAIN__.gridSize === 257, null, { timeout: 30000 * SCALE });
  await page.waitForTimeout(800);
  const initialTerrain = await terrainState();
  assert(initialTerrain.mode === 'synthetic', 'terrain lab starts in labeled synthetic mode');
  assert(JSON.stringify(initialTerrain.landingPosition) === JSON.stringify([0, 0, 0]), 'landing vertex is exact origin');
  assert(initialTerrain.triangles > 100000 && initialTerrain.triangles < 135000, 'medium grid triangle budget');
  assert(await page.locator('.terrain-synthetic-banner').isVisible(), 'synthetic warning visible');
  await shot(page, '06-terrain-lab');

  const canvas = page.locator('.terrain-viewport canvas');
  // The canvas sits below the workspace; with the timeline strip open the page can be
  // taller than the viewport, and a raw page-coordinate click then misses the canvas
  // (or hits whatever is actually at that point). Scroll it into view and click by
  // position *relative to the canvas*, which Playwright hit-tests: if something covers
  // the point it fails loudly here instead of surfacing later as "inspection never
  // pinned".
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await canvas.hover({ position: { x: box.width * 0.5, y: box.height * 0.5 } });
  await page.waitForTimeout(300);
  await canvas.click({ position: { x: box.width * 0.5, y: box.height * 0.5 } });
  // The inspector only appears after the click has been raycast against the
  // rebuilt mesh, which on a software-rendered runner can take a full frame or
  // more. A fixed 200 ms sleep raced that render; waiting for the state the
  // assertion is about is both deterministic and stricter. The assertion below
  // is unchanged — it still fails fast if the panel never pins.
  const inspectionPanel = page.locator('.terrain-inspection');
  await inspectionPanel.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const el = document.querySelector('.terrain-inspection');
    return !!el && el.textContent.includes('PINNED');
  }, null, { timeout: 15000 * SCALE }).catch(() => { /* fall through: the assert reports the real state */ });
  assert(await inspectionPanel.innerText().then((t) => t.includes('PINNED')), 'surface inspection pins');

  // OrbitControls drag + reset.
  await canvas.hover({ position: { x: box.width * 0.6, y: box.height * 0.55 } });
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.57, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction((before) => JSON.stringify(window.__CHANDRA_TERRAIN__?.camera) !== before, JSON.stringify(initialTerrain.camera), { timeout: 5000 * SCALE });
  assert(JSON.stringify((await terrainState()).camera) !== JSON.stringify(initialTerrain.camera), 'drag orbits camera');
  await page.getByRole('button', { name: /Reset view/ }).click();
  await page.waitForTimeout(300);

  // Keyboard camera controls do not leak into the global mission-clock shortcuts.
  await canvas.focus();
  const beforeKey = await terrainState();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((before) => JSON.stringify(window.__CHANDRA_TERRAIN__?.camera) !== before, JSON.stringify(beforeKey.camera), { timeout: 5000 * SCALE });
  assert(JSON.stringify((await terrainState()).camera) !== JSON.stringify(beforeKey.camera), 'arrow key orbits focused viewport');
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Top', exact: true }).click();
  await page.waitForFunction(() => { const c = window.__CHANDRA_TERRAIN__?.camera; return c && c[1] > Math.abs(c[0]) * 5; }, null, { timeout: 5000 * SCALE });
  const top = await terrainState();
  assert(top.camera[1] > Math.abs(top.camera[0]) * 5, 'top-down preset');
  await page.getByRole('button', { name: 'Oblique', exact: true }).click();
  await page.waitForTimeout(250);

  const statsBefore = await page.locator('.terrain-stats').innerText();
  await setRange(page.getByLabel('Vertical relief exaggeration'), 4);
  await page.waitForTimeout(200);
  const exaggerated = await terrainState();
  assert(exaggerated.exaggeration === 4, 'exaggeration updates');
  assert(JSON.stringify(exaggerated.landingPosition) === JSON.stringify([0, 0, 0]), 'exaggeration preserves landing origin');
  assert(await page.locator('.terrain-stats').innerText() === statsBefore, 'exaggeration leaves reported elevations unchanged');
  await setRange(page.getByLabel('Vertical relief exaggeration'), 1);

  assert((await terrainState()).shadows === true, 'shadows default on');
  const shadowOn = await canvas.screenshot();
  await page.locator('.terrain-lab-controls input[type="checkbox"]').uncheck();
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__?.shadows === false);
  await page.waitForTimeout(600);
  assert((await terrainState()).shadows === false, 'shadow toggle works');
  const shadowOff = await canvas.screenshot();
  const shadowDiff = await comparePng(shadowOn, shadowOff);
  assert(shadowDiff.changed > 50 && shadowDiff.brighter > 50, `shadow toggle changes and brightens terrain pixels: ${JSON.stringify(shadowDiff)}`);
  await page.locator('.terrain-lab-controls input[type="checkbox"]').check();
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__?.shadows === true);
  await page.waitForTimeout(400);
  await setRange(page.getByLabel(/Azimuth ·/), 283);
  await page.waitForTimeout(500);
  assert((await terrainState()).sun.azimuthDeg === 283, 'manual Sun azimuth works');
  const reversed = await canvas.screenshot();
  const azDiff = await comparePng(shadowOn, reversed);
  assert(azDiff.changed > 300, `Sun azimuth changes rendered shadows: ${JSON.stringify(azDiff)}`);
  await setRange(page.getByLabel(/Elevation ·/), -10);
  assert((await terrainState()).sunDirection[1] < 0, 'negative Sun elevation points below horizon');
  await setRange(page.getByLabel(/Elevation ·/), 90);
  assert(Math.abs((await terrainState()).sunDirection[1] - 1) < 1e-9, 'zenith Sun direction');
  await setRange(page.getByLabel(/Azimuth ·/), 103);
  await setRange(page.getByLabel(/Elevation ·/), 2.5);

  // All prototype grid qualities and radius control.
  await buildTerrain({ quality: 'low', radius: 2 });
  assert((await terrainState()).gridSize === 129, 'low quality grid');
  await buildTerrain({ quality: 'high', radius: 2 });
  const high = await terrainState();
  assert(high.gridSize === 513 && high.triangles < 525000, 'high quality grid triangle budget');
  await buildTerrain({ quality: 'medium', radius: 5 });

  // Horizon ray-marching with configurable bins/eye height, CSV export, and mission import.
  await page.getByLabel('Azimuth bin').selectOption('10');
  await page.getByLabel('Eye height m').fill('5');
  await page.getByRole('button', { name: /Compute 360° horizon/ }).click();
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__?.horizon?.bins === 36, null, { timeout: 30000 * SCALE });
  const hz = await terrainState();
  assert(hz.horizon.coverage === 100, 'complete synthetic disk has full ray coverage after edge inset');
  assert(hz.horizon.importBlocked === null, 'synthetic demo import is allowed but labeled');
  assert(await page.locator('text=Horizon radius').count() > 0, 'edge inset disclosed');
  const [hzDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'CSV', exact: true }).click(),
  ]);
  assert(hzDownload.suggestedFilename().startsWith('chandra-dem-horizon'), 'horizon CSV export');
  await page.getByRole('button', { name: /Use in mission/ }).click();
  await page.waitForTimeout(700);
  assert(await page.locator('.site-item', { hasText: 'Demo -89.50° 45.0°' }).count() > 0, 'DEM/demo horizon creates mission site');
  assert(await page.locator('text=Synthetic demo samples').count() > 0, 'imported synthetic horizon stays labeled');
  await shot(page, '07-dem-horizon-site');

  // Real mode must fail visibly outside a selected crop, never silently
  // replacing missing coverage with synthetic terrain.
  await page.keyboard.press('t');
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__?.gridSize === 257, null, { timeout: 30000 * SCALE });
  await page.getByLabel('Source', { exact: true }).selectOption('real');
  await page.locator('#terrain-dataset').selectOption('curated-pgda-site01-local');
  await page.locator('#terrain-lat').fill('-80');
  await page.locator('#terrain-lon').fill('0');
  await page.getByRole('button', { name: /Build terrain/ }).click();
  await page.locator('.terrain-lab [role="alert"]').waitFor();
  assert((await terrainState()).mode === 'synthetic', 'failed real request retains the explicitly labelled prior demo');
  await page.getByLabel('Source', { exact: true }).selectOption('synthetic');
  await page.locator('#terrain-lat').fill('-89.5');
  await page.locator('#terrain-lon').fill('45');
  await page.getByRole('button', { name: /Build terrain/ }).click();
  await page.waitForFunction(() => window.__CHANDRA_TERRAIN__?.gridSize === 257);

  // Mobile layout: no horizontal overflow, viewport still usable.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => { const c = document.querySelector('.terrain-viewport canvas'); return c && c.getBoundingClientRect().width <= 391; }, null, { timeout: 5000 * SCALE });
  await page.waitForTimeout(400);
  await page.screenshot({ animations: 'disabled', path: `${OUT}/08-terrain-mobile.png`, fullPage: true });
  const overflow = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth, wide: [...document.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 8).map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().right)}`) }));
  assert(overflow.scroll <= overflow.inner, `mobile terrain layout has no horizontal overflow: ${JSON.stringify(overflow)}`);
  assert(await canvas.isVisible(), 'mobile terrain canvas visible');
  const radiusBox = await page.getByLabel('Radius km', { exact: true }).boundingBox();
  assert(radiusBox && radiusBox.x + radiusBox.width <= 391, 'mobile terrain controls remain inside the viewport');
  const canvasBox = await canvas.boundingBox();
  assert(canvasBox && canvasBox.width <= 391, 'mobile WebGL canvas resizes to the viewport');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.keyboard.press('t');

  // ---- Optional Moon 3D context: global Sun/Earth positions for south-polar sites ----
  const planetState = () => page.evaluate(() => window.__CHANDRA_PLANET__);
  await page.keyboard.press('o');
  await page.waitForFunction(() => window.__CHANDRA_PLANET__ && window.__CHANDRA_PLANET__.sites > 0, null, { timeout: 30000 * SCALE });
  await page.waitForTimeout(1400); // let the Moon texture decode
  assert(await page.locator('.planet-viewport canvas').isVisible(), 'planet viewport renders');
  assert((await planetState()).sites >= 10, 'planet shows the site catalog markers');
  assert(await page.locator('.planet-label.site').count() > 0, 'selected-site label present');
  await shot(page, '09-planet');

  // Time-lapse advances the real ephemeris (sub-solar point sweeps).
  const beforeLapse = await planetState();
  await page.getByLabel('Time-lapse speed').selectOption('4'); // 7 days / s
  await page.locator('.timelapse-bar button').first().click();
  await page.waitForFunction(() => window.__CHANDRA_PLANET__?.playing === true, null, { timeout: 5000 * SCALE });
  await page.waitForTimeout(1300);
  const duringLapse = await planetState();
  assert(duringLapse.timeMs > beforeLapse.timeMs, 'time-lapse advances the clock');
  assert(Math.abs(duringLapse.subsolar[1] - beforeLapse.subsolar[1]) > 5 || Math.abs(duringLapse.subsolar[0] - beforeLapse.subsolar[0]) > 1, 'sub-solar point moves during time-lapse');
  await page.locator('.timelapse-bar button').first().click(); // pause
  await page.waitForFunction(() => window.__CHANDRA_PLANET__?.playing === false, null, { timeout: 5000 * SCALE });
  // Camera presets reposition the camera.
  //
  // Scoped to the viewer PANEL, not the canvas: .planet-viewport is the WebGL
  // mount div and does not contain the preset buttons, which live in the
  // panel header (src/components/PlanetViewer.tsx). The scope is still required
  // because the site catalogue renders its own "South pole" tab button, so an
  // unscoped getByRole('button', { name: 'South pole', exact: true }) resolves
  // to two elements and Playwright strict mode rejects the click.
  const camBefore = (await planetState()).camera;
  const planetPanel = page.locator('.planet-view');
  const planetPreset = planetPanel.getByRole('button', { name: 'South pole', exact: true });
  assert(await planetPreset.count() === 1, 'planet viewer exposes exactly one South-pole camera preset');
  await planetPreset.click();
  await page.waitForFunction((before) => JSON.stringify(window.__CHANDRA_PLANET__?.camera) !== before, JSON.stringify(camBefore), { timeout: 5000 * SCALE });
  assert((await planetState()).camera[1] < -2, 'south-pole preset looks up at the pole');

  // Close Space views and confirm the console returns.
  await page.keyboard.press('o');
  await page.waitForTimeout(400);
  assert(await page.locator('.planet-viewport').count() === 0, 'Space views close back to the console');
  assert(await page.locator('.app-header .display').innerText().then((t) => t.includes('CHANDRA')), 'brand survives view switching');

  // ---- Audit features: Artemis catalogue, UTC selector, provenance, score transparency ----
  await page.locator('.site-item', { hasText: 'Shackleton Rim' }).click();
  await page.waitForTimeout(600);

  // The 2024 Regions tab lists exactly the nine NASA Oct-2024 candidate regions.
  await page.getByRole('button', { name: '2024 Regions', exact: true }).click();
  await page.waitForTimeout(300);
  const artemisCount = await page.locator('.site-item').count();
  assert(artemisCount === 9, `2024 Regions tab shows nine regions (got ${artemisCount})`);
  for (const region of ['Cabeus B', 'Haworth', 'Malapert', 'Mouton', 'Nobile', 'de Gerlache', 'Slater']) {
    assert(await page.locator('.site-item', { hasText: region }).count() > 0, `Artemis region present: ${region}`);
  }
  assert(await page.locator('.site-item', { hasText: 'region approx.' }).count() > 0, 'Artemis regions labeled region-approximate, not surveyed');
  await shot(page, '12-artemis-catalogue');
  // Return to the default South-pole tab. The catalogue renders exactly three
  // tabs (polar 'South pole', 'artemis' labelled '2024 Regions', 'custom'), so
  // there is no 'all' button; the old locator could never resolve. The tab is
  // scoped to .site-rail so it cannot collide with the Planet viewer's
  // 'South pole' camera preset. The assertion checks the switch actually
  // restored the polar list rather than trusting the click.
  await page.locator('.site-rail').getByRole('button', { name: 'South pole', exact: true }).click();
  await page.waitForTimeout(300);
  assert(await page.locator('.site-item', { hasText: 'Malapert Massif' }).count() > 0, 'South-pole tab restores the polar candidate list');

  // Persistent provenance indicator reflects the illustrative default site.
  assert(await page.locator('.provenance').count() > 0, 'provenance indicator present');
  assert(await page.locator('text=ILLUSTRATIVE TERRAIN').count() > 0, 'illustrative provenance state shown');

  // UTC mission-start selector exists and drives a recompute (no stale results).
  //
  // The selector is part of the Mission timeline panel, which is COLLAPSED by
  // default (App.tsx `timelineOpen` starts false). It was opened once earlier
  // for the accessibility checks, but leaving the Space views re-renders the
  // console and the panel is closed again, so it must be reopened here.
  if (await page.locator('input[aria-label="Mission start date (UTC)"]').count() === 0) {
    const toggle = page.getByRole('button', { name: 'Toggle timeline' });
    assert(await toggle.getAttribute('aria-pressed') === 'false', 'timeline panel is collapsed after leaving Space views');
    await toggle.click();
  }
  await page.getByLabel('Mission start date (UTC)').waitFor({ state: 'visible' });
  const startDate = page.getByLabel('Mission start date (UTC)');
  const startTime = page.getByLabel('Mission start time (UTC)');
  assert(await startDate.count() === 1, 'UTC mission-start date field present');
  assert(await startTime.count() === 1, 'UTC mission-start time field present');
  await startDate.fill('2027-03-01');
  await startDate.dispatchEvent('change');
  await startTime.fill('00:00');
  await startTime.dispatchEvent('change');
  await page.waitForSelector('text=How this score is computed', { timeout: 30000 * SCALE });
  assert(await startDate.inputValue() === '2027-03-01', 'UTC date field retains the chosen value');
  assert(await startTime.inputValue() === '00:00', 'UTC time field retains the chosen value');
  assert(await page.locator('text=SAMPLING').count() > 0, 'sampling disclosure strip present');

  // Multi-timezone check: the same UTC date+time must mean the same mission instant in
  // a browser running in a different local timezone (Asia/Kolkata, UTC+5:30).
  const tzContext = await browser.newContext({ timezoneId: 'Asia/Kolkata', viewport: { width: 1600, height: 1000 } });
  const tzPage = await tzContext.newPage();
  tzPage.setDefaultTimeout(45000 * SCALE);
  await tzPage.addInitScript(() => localStorage.setItem('chandra-onboarded-v1', '1'));
  await tzPage.goto(BASE, { waitUntil: 'load' });
  await tzPage.waitForSelector('.app-header .display');
  // Same collapsed-timeline rule as the main page: the UTC start fields live in
  // the Mission timeline panel, which starts closed.
  await tzPage.getByRole('button', { name: 'Toggle timeline' }).click();
  await tzPage.getByLabel('Mission start date (UTC)').waitFor({ state: 'visible' });
  await tzPage.getByLabel('Mission start date (UTC)').fill('2027-03-01');
  await tzPage.getByLabel('Mission start time (UTC)').fill('00:00');
  await tzPage.waitForSelector('text=How this score is computed', { timeout: 30000 * SCALE });
  const mainSlip = (await page.locator('text=slip →').innerText()).trim();
  const tzSlip = (await tzPage.locator('text=slip →').innerText()).trim();
  assert(mainSlip === tzSlip && mainSlip.includes('2027-03-01'), `UTC start is timezone-independent (${mainSlip} vs ${tzSlip})`);
  // Do NOT close tzContext mid-run: Sparticuz Chromium runs --single-process, and closing
  // a second context can tear down the shared renderer (killing the main page too).
  // The idle tz page is cleaned up by the final browser.close() in `finally`.

  // Score transparency: expand the heuristic breakdown and check components + confidence.
  await page.locator('text=How this score is computed').click();
  await page.waitForTimeout(300);
  assert(await page.locator('text=Simultaneous Sun + Earth visibility').count() > 0, 'score components shown');
  assert(await page.locator('text=Application-defined heuristic').count() > 0, 'score disclosed as heuristic');
  assert(await page.locator('text=not an RF link budget').count() > 0, 'geometric LOS != RF disclosed');
  await shot(page, '13-provenance-score');

  // ---- Scenario C (technical) + D (invalid data): presets + numeric validation ----
  await page.getByRole('button', { name: 'Mission parameters' }).click();
  await page.waitForSelector('[role="dialog"]');
  const settings = page.locator('[role="dialog"]');
  assert(await settings.locator('text=illustrative configurations').count() > 0, 'presets disclosed as illustrative, not NASA vehicle specs');
  // Selecting a preset applies its configuration (Small robotic lander -> 2 m² array).
  await settings.getByRole('button', { name: /Small robotic lander/ }).click();
  await page.waitForTimeout(200);
  const areaInput = settings.getByLabel('Array area', { exact: false });
  assert(await areaInput.inputValue() === '2', 'preset applies its array area (2 m²)');
  // Scenario D: an out-of-range value shows an actionable error and is NOT applied.
  await areaInput.fill('-5');
  await page.waitForTimeout(150);
  assert(await settings.locator('[role="alert"]').count() > 0, 'invalid numeric input shows an actionable error');
  assert(await settings.locator('text=must be between 0.1 and 200').count() > 0, 'error states the valid range + unit');
  await areaInput.blur();
  await page.waitForTimeout(150);
  assert(await areaInput.inputValue() === '2', 'invalid input reverts to the last valid value on blur (never propagated)');
  // Best-effort capture: screenshots with an open modal can hang under SwiftShader; the
  // assertions above are the actual verification, so never let the capture fail the suite.
  await page.screenshot({ animations: 'disabled', path: `${OUT}/14-parameters-validation.png`, timeout: 8000 }).catch(() => {});
  await settings.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(300);

  const unexpectedConsole = consoleErrors.filter((e) => !e.includes('status of 400')); // real-DEM-without-DEM 400 is an expected, tested safeguard
  assert(pageErrors.length === 0, `page errors: ${pageErrors.join(' | ')}`);
  assert(unexpectedConsole.length === 0, `console errors: ${unexpectedConsole.join(' | ')}`);
  console.log('BROWSER TESTS PASSED · south-pole mission console + Terrain Lab + Moon 3D context · screenshots in', OUT);
} catch (err) {
  await page.screenshot({ animations: 'disabled', path: `${OUT}/99-browser-failure.png`, fullPage: true }).catch(() => {});
  console.error('BROWSER FAILURE STATE', JSON.stringify(await terrainState().catch(() => null)), 'console:', consoleErrors, 'page:', pageErrors);
  throw err;
} finally {
  await browser.close();
}
