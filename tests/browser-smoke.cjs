/**
 * Browser regressions for the orbital explorer. Start the static server first.
 *
 * node tests/browser-smoke.cjs
 * Optional environment: BASE_URL, CHROME_PATH, PLAYWRIGHT_MODULES, ARTIFACT_DIR.
 * BROWSER_FOCUS=time-camera runs rendering, time/camera and initialization checks.
 * Install Playwright locally, or point PLAYWRIGHT_MODULES at its package or the
 * containing node_modules directory. No browser profile or account is used.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

function loadPlaywright() {
  try { return require('playwright'); }
  catch (originalError) {
    const location = process.env.PLAYWRIGHT_MODULES;
    if (!location) {
      throw new Error('Playwright is required. Install it locally or set PLAYWRIGHT_MODULES.', { cause: originalError });
    }
    try { return require(path.resolve(location)); }
    catch { return require(require.resolve('playwright', { paths: [path.resolve(location)] })); }
  }
}

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:4173/');
const artifactDirectory = path.resolve(process.env.ARTIFACT_DIR || '.test-artifacts/browser');
const checks = [];
let step = 'launch';
let browser;
let page;
const pageErrors = [];
const failedRequests = [];
const httpFailures = [];
const externalRequests = [];

function closeEnough(actual, expected, tolerance, message) {
  assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${message}: expected ${expected}, received ${actual}`);
}

function sameCamera(actual, expected, message) {
  for (const part of ['eye', 'center', 'up']) {
    for (const axis of ['x', 'y', 'z']) {
      closeEnough(actual[part][axis], expected[part][axis], 1e-9, `${message} ${part}.${axis}`);
    }
  }
  assert.equal(actual.projection.type, expected.projection.type, `${message} projection`);
}

async function waitIdle() {
  await page.waitForFunction(() => {
    const main = document.getElementById('visualization');
    const alert = document.getElementById('error-message');
    if (alert && !alert.hidden) throw new Error(alert.textContent);
    return main?.getAttribute('aria-busy') === 'false';
  }, null, { timeout: 45000 });
}

async function graphState() {
  return page.evaluate(() => {
    const sampleCoordinates = (trace) => {
      const coordinates = ['x', 'y', 'z'].map((axis) => Array.from(trace[axis]).flat());
      const sampleIndices = [0.19, 0.37, 0.53, 0.71, 0.89].map((fraction) => Math.floor(coordinates[0].length * fraction));
      return sampleIndices.map((sampleIndex) => coordinates.map((axis) => Number(axis[sampleIndex])));
    };
    const views = {};
    for (const view of ['eci', 'ecef']) {
      const graph = document.getElementById(`plot-${view}`);
      const camera = graph._fullLayout.scene.camera;
      views[view] = {
        earth: sampleCoordinates(graph.data[0]),
        geography: sampleCoordinates(graph.data[1]),
        marker: [graph.data[3].x[0], graph.data[3].y[0], graph.data[3].z[0]],
        camera: JSON.parse(JSON.stringify(camera)),
      };
    }
    return views;
  });
}

async function setTime(index, useNumber = false) {
  const input = page.locator(useNumber ? '#time-index-number' : '#time-index');
  await input.fill(String(index));
  if (useNumber) await input.press('Enter');
  await page.waitForFunction((expected) => {
    const slider = document.getElementById('time-index');
    const number = document.getElementById('time-index-number');
    return Number(slider.value) === expected && Number(number.value) === expected;
  }, index);
  await waitIdle();
}

async function check(name, work) {
  step = name;
  await work();
  checks.push(name);
  console.log(`[browser] ${name}`);
}

async function saveResult() {
  const result = { status: 'passed', url: base.href, checks };
  const name = process.env.BROWSER_FOCUS === 'time-camera' ? 'result-time-camera.json' : 'result.json';
  await fs.writeFile(path.join(artifactDirectory, name), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}

async function checkInputBeforeEarthMapLoads() {
  const startup = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  startup.setDefaultTimeout(45000);
  const errors = [];
  startup.on('pageerror', (error) => errors.push(error.message));
  let releaseEarth;
  const earthGate = new Promise((resolve) => { releaseEarth = resolve; });
  await startup.route('**/earth-texture.json', async (route) => {
    await earthGate;
    await route.continue();
  });
  const earthRequested = startup.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/earth-texture.json'));
  try {
    await startup.goto(base.href, { waitUntil: 'domcontentloaded' });
    await earthRequested;
    await startup.locator('#a').fill('8000');
    // Keep the fetch paused past the input debounce to exercise the startup guard.
    await startup.waitForTimeout(200);
    assert.equal(await startup.locator('#error-message').isVisible(), false);
    releaseEarth();
    await startup.waitForFunction(() => document.getElementById('visualization').getAttribute('aria-busy') === 'false'
      && document.getElementById('metric-period').textContent === '118.7');
    assert.equal(await startup.locator('#a').inputValue(), '8000');
    assert.equal(await startup.locator('#range-a').inputValue(), '8000');
    assert.equal(await startup.locator('#error-message').isVisible(), false);
    assert.deepEqual(errors, []);
  } catch (error) {
    await startup.screenshot({ path: path.join(artifactDirectory, 'startup-failure.png'), fullPage: true }).catch(() => {});
    throw error;
  } finally {
    releaseEarth();
    await startup.close();
  }
}

async function run() {
  await fs.mkdir(artifactDirectory, { recursive: true });
  const { chromium } = loadPlaywright();
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(45000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));
  page.on('response', (response) => {
    if (response.status() >= 400) httpFailures.push({ url: response.url(), status: response.status() });
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== base.origin) externalRequests.push(url.href);
  });
  await page.goto(base.href, { waitUntil: 'networkidle' });
  await waitIdle();

  await check('three views render with a geographic globe', async () => {
    assert.equal(await page.locator('.chart-panel:visible').count(), 3);
    assert.equal(await page.locator('#plot-eci .gl-container').count(), 1);
    assert.equal(await page.locator('#plot-ecef .gl-container').count(), 1);
    assert.equal(await page.locator('#plot-map .scatterlayer').count(), 1);
    const globes = await page.evaluate(() => ['eci', 'ecef'].map((view) => {
      const graph = document.getElementById(`plot-${view}`);
      const earth = graph.data[0];
      const mapValues = Array.from(earth.surfacecolor || earth.vertexcolor || []).flat();
      return { colors: new Set(mapValues.map(String)).size, opacity: earth.opacity ?? 1, traces: graph.data.length };
    }));
    for (const globe of globes) {
      assert(globe.colors >= 2, 'Earth must show land and ocean');
      assert.equal(globe.opacity, 1, 'The geographic Earth must be opaque');
      assert.equal(globe.traces, 9, 'Earth, graticule, orbit, satellite, eclipse paths and solar geometry must exist');
    }
    assert.equal(await page.getByText('同じ軌道を、3つの視点で。', { exact: true }).count(), 0);
    assert.equal(await page.getByText('表示中', { exact: true }).count(), 0);
    await page.screenshot({ path: path.join(artifactDirectory, 'desktop.png'), fullPage: true });
  });

  const cameras = {
    eci: { eye: { x: 1.95, y: -1.25, z: .73 }, center: { x: .03, y: -.02, z: 0 }, up: { x: 0, y: 0, z: 1 }, projection: { type: 'perspective' } },
    ecef: { eye: { x: -1.43, y: 1.76, z: .91 }, center: { x: -.02, y: .03, z: 0 }, up: { x: 0, y: 0, z: 1 }, projection: { type: 'perspective' } },
  };
  await page.evaluate(async (views) => {
    for (const [view, camera] of Object.entries(views)) await Plotly.relayout(document.getElementById(`plot-${view}`), { 'scene.camera': camera });
  }, cameras);
  await setTime(0, true);
  const zero = await graphState();

  await check('time rotates ECI geography and leaves ECEF geography stationary', async () => {
    await setTime(60, true);
    const hour = await graphState();
    const rotation = 7.2921159e-5 * 3600;
    for (const kind of ['earth', 'geography']) {
      assert.notDeepEqual(hour.eci[kind], zero.eci[kind], `ECI ${kind} did not rotate`);
      assert.deepEqual(hour.ecef[kind], zero.ecef[kind], `ECEF ${kind} moved`);
      for (let point = 0; point < zero.eci[kind].length; point += 1) {
        const [x, y, z] = zero.eci[kind][point];
        // Coastline separators can be null/NaN, while finite samples obey Rz(+theta).
        if (![x, y, z, ...hour.eci[kind][point]].every(Number.isFinite)) continue;
        closeEnough(hour.eci[kind][point][0], x * Math.cos(rotation) - y * Math.sin(rotation), 1e-7, `${kind} ECI x`);
        closeEnough(hour.eci[kind][point][1], x * Math.sin(rotation) + y * Math.cos(rotation), 1e-7, `${kind} ECI y`);
        closeEnough(hour.eci[kind][point][2], z, 1e-7, `${kind} ECI z`);
      }
    }
    for (const view of ['eci', 'ecef']) {
      assert.notDeepEqual(hour[view].marker, zero[view].marker, `${view} satellite marker did not move`);
      sameCamera(hour[view].camera, cameras[view], `${view} time change camera`);
    }
    assert.equal(await page.locator('#metric-time').innerText(), '01:00:00');
  });
  await check('input during the initial Earth-map fetch is applied without an error', checkInputBeforeEarthMapLoads);
  if (process.env.BROWSER_FOCUS === 'time-camera') {
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
    assert.deepEqual(httpFailures, []);
    assert.deepEqual(externalRequests, []);
    await saveResult();
    return;
  }

  await check('numeric element input drives the slider and preserves both cameras', async () => {
    await page.locator('#a').fill('8000');
    // input is reflected before blur or Enter; the field must keep the typed value.
    await page.waitForFunction(() => document.getElementById('range-a').value === '8000');
    assert.equal(await page.locator('#a').inputValue(), '8000');
    await page.locator('#a').press('Enter');
    await page.waitForFunction(() => document.getElementById('metric-period').textContent === '118.7');
    await waitIdle();
    const after = await graphState();
    for (const view of ['eci', 'ecef']) sameCamera(after[view].camera, cameras[view], `${view} element change camera`);
    await page.locator('#dt').fill('60.5');
    await page.locator('#dt').press('Tab');
    await page.waitForFunction(() => document.getElementById('dt').value === '61' && document.getElementById('range-dt').value === '61');
    await waitIdle();
    assert.equal(await page.locator('#range-dt').getAttribute('aria-valuetext'), '61 s');
    await page.locator('#dt').fill('60');
    await page.locator('#dt').press('Enter');
    await page.waitForFunction(() => document.getElementById('dt').value === '60' && document.getElementById('range-dt').value === '60');
    await waitIdle();
  });

  await check('view toggles preserve cameras and all-off has an empty state', async () => {
    for (const view of ['eci', 'ecef']) {
      await page.locator(`#show-${view}`).uncheck();
      await waitIdle();
      await page.locator(`#show-${view}`).check();
      await waitIdle();
      const after = await graphState();
      sameCamera(after[view].camera, cameras[view], `${view} show/hide camera`);
    }
    for (const view of ['eci', 'ecef', 'map']) await page.locator(`#show-${view}`).uncheck();
    await page.locator('#empty-state').waitFor({ state: 'visible' });
    await waitIdle();
    assert.equal(await page.locator('.chart-panel:visible').count(), 0);
    for (const view of ['eci', 'ecef', 'map']) await page.locator(`#show-${view}`).check();
    await waitIdle();
    assert.equal(await page.locator('.chart-panel:visible').count(), 3);
  });

  await check('time slider and numeric index stay synchronized at their bounds', async () => {
    await setTime(12);
    assert.equal(await page.locator('#time-index-number').inputValue(), '12');
    await page.locator('#time-index-number').fill('999999');
    await page.locator('#time-index-number').press('Enter');
    await page.waitForFunction(() => {
      const number = document.getElementById('time-index-number');
      const slider = document.getElementById('time-index');
      return number.value === slider.max && slider.value === slider.max;
    });
    await waitIdle();
    assert.equal(await page.locator('#metric-time').innerText(), '06:00:00');
    await setTime(0, true);
    assert.equal(await page.locator('#metric-time').innerText(), '00:00:00');
  });

  await check('desktop settings and visualization scroll independently', async () => {
    await page.setViewportSize({ width: 1100, height: 720 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const dimensions = await page.evaluate(() => {
      const findPort = (root, name) => {
        const candidates = [root, ...root.querySelectorAll('*')];
        const port = candidates.find((candidate) => /auto|scroll/.test(getComputedStyle(candidate).overflowY) && candidate.scrollHeight > candidate.clientHeight + 5);
        if (!port) throw new Error(`No overflowing ${name} scrollport`);
        port.dataset.testScrollport = name;
        port.scrollTop = 0;
        const rectangle = port.getBoundingClientRect();
        return { left: rectangle.left, top: rectangle.top, width: rectangle.width, height: rectangle.height };
      };
      return { sidebar: findPort(document.querySelector('.sidebar'), 'sidebar'), main: findPort(document.querySelector('.main-content'), 'main') };
    });
    await page.mouse.move(dimensions.sidebar.left + dimensions.sidebar.width - 12, dimensions.sidebar.top + 100);
    await page.mouse.wheel(0, 450);
    await page.waitForFunction(() => document.querySelector('[data-test-scrollport="sidebar"]').scrollTop > 100);
    const sidebarAfter = await page.locator('[data-test-scrollport="sidebar"]').evaluate((node) => node.scrollTop);
    assert.equal(await page.locator('[data-test-scrollport="main"]').evaluate((node) => node.scrollTop), 0);
    await page.mouse.move(dimensions.main.left + dimensions.main.width - 16, dimensions.main.top + 70);
    await page.mouse.wheel(0, 450);
    await page.waitForFunction(() => document.querySelector('[data-test-scrollport="main"]').scrollTop > 100);
    closeEnough(await page.locator('[data-test-scrollport="sidebar"]').evaluate((node) => node.scrollTop), sidebarAfter, 1, 'main scroll moved the sidebar');
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    await page.locator('[data-test-scrollport="sidebar"]').evaluate((node) => { node.scrollTop = node.scrollHeight; });
    const mainBeforeEdge = await page.locator('[data-test-scrollport="main"]').evaluate((node) => node.scrollTop);
    await page.mouse.move(dimensions.sidebar.left + dimensions.sidebar.width - 12, dimensions.sidebar.top + 100);
    await page.mouse.wheel(0, 450);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    closeEnough(await page.locator('[data-test-scrollport="main"]').evaluate((node) => node.scrollTop), mainBeforeEdge, 1, 'sidebar edge chained into the main view');
  });

  await check('mobile layout has no horizontal overflow', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(() => {
      document.querySelector('.sidebar').scrollTop = 0;
      document.querySelector('.main-content').scrollTop = 0;
    });
    const layout = await page.evaluate(() => ({ pageWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth }));
    assert(layout.pageWidth <= layout.viewportWidth, `Mobile overflow: ${layout.pageWidth} > ${layout.viewportWidth}`);
    await page.screenshot({ path: path.join(artifactDirectory, 'mobile.png'), fullPage: true });
  });

  await check('no external asset requests or browser errors', async () => {
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
    assert.deepEqual(httpFailures, []);
    assert.deepEqual(externalRequests, []);
  });
  await saveResult();
}

run().catch(async (error) => {
  console.error(`Browser regression failed at: ${step}`);
  console.error(error);
  try {
    await fs.mkdir(artifactDirectory, { recursive: true });
    if (page) {
      await page.screenshot({ path: path.join(artifactDirectory, 'failure.png'), fullPage: true });
      await fs.writeFile(path.join(artifactDirectory, 'failure.html'), await page.content());
    }
    await fs.writeFile(path.join(artifactDirectory, 'failure.json'), JSON.stringify({ step, message: error.message, stack: error.stack, checks, pageErrors, failedRequests, httpFailures, externalRequests }, null, 2));
  } catch (artifactError) { console.error('Could not save failure artifacts:', artifactError.message); }
  process.exitCode = 1;
}).finally(async () => { if (browser) await browser.close(); });
