import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { geographicToCartesian, loadEarthMap, makeEarthTraces, earthRotationUpdates } from '../src/earth.js';
import { R_EARTH, OMEGA_EARTH } from '../src/orbit.js';

const tolerance = 1e-9;
function close(actual, expected) {
  assert(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
}

test('geographic coordinates use east-positive longitude and the north-pole z axis', () => {
  const greenwich = geographicToCartesian(0, 0);
  const east = geographicToCartesian(90, 0);
  const north = geographicToCartesian(0, 90);
  for (let index = 0; index < 3; index++) {
    close(greenwich[index], [R_EARTH, 0, 0][index]);
    close(east[index], [0, R_EARTH, 0][index]);
    close(north[index], [0, 0, R_EARTH][index]);
  }
});

test('an Earth-fixed point rotates eastward in ECI and stays fixed in ECEF', () => {
  const hour = 3600;
  const fixed = geographicToCartesian(0, 0);
  const inertial = geographicToCartesian(0, 0, OMEGA_EARTH * hour);
  close(Math.atan2(inertial[1], inertial[0]), OMEGA_EARTH * hour);
  assert(inertial[1] > 0);
  close(Math.hypot(...inertial), R_EARTH);
  assert.deepEqual(geographicToCartesian(0, 0, 0), fixed);
});

test('bundled map retains known continents and oceans and produces two camera-free traces', async () => {
  const assets = new URL('../assets/', import.meta.url);
  const raster = JSON.parse(await readFile(new URL('earth-map.json', assets), 'utf8'));
  const isLand = (longitude, latitude) => raster.land[Math.round((latitude + 90) / raster.resolution)][Math.round((longitude + 180) / raster.resolution)] === '1';
  assert(isLand(20, 0), 'central Africa should be land');
  assert(isLand(100, 40), 'central Asia should be land');
  assert(isLand(-100, 40), 'North America should be land');
  assert(isLand(136, -26), 'Australia should be land');
  assert(isLand(0, -90), 'South Pole should be Antarctic land');
  assert(!isLand(-140, 0), 'central Pacific should be ocean');
  assert(!isLand(-30, 0), 'equatorial Atlantic should be ocean');
  assert(!isLand(70, -30), 'Indian Ocean should be ocean');
  assert(!isLand(0, 90), 'North Pole should be ocean');
  for (const row of raster.land) assert.equal(row[0], row.at(-1), 'map seam should close');

  await loadEarthMap(async (url) => ({ ok: true, json: async () => JSON.parse(await readFile(url, 'utf8')) }));
  const traces = makeEarthTraces(0);
  assert.equal(traces.length, 2);
  assert.equal(traces[0].opacity, 1);
  assert.equal(traces[0].type, 'surface');
  assert.equal(traces[1].type, 'scatter3d');
  assert(new Set(traces[0].surfacecolor.flat()).size === 2);
  assert(traces[0].x.flat().length + traces[1].x.length < 30000, 'keep the globe geometry compact');
  assert(!('camera' in traces[0]) && !('camera' in traces[1]));

  const angle = Math.PI / 2;
  const updates = earthRotationUpdates(angle);
  const row = Math.round(90 / raster.resolution);
  const column = Math.round(180 / raster.resolution);
  close(updates[0].x[0][row][column], 0);
  close(updates[0].y[0][row][column], R_EARTH);
  const fixed = earthRotationUpdates(0);
  close(fixed[0].x[0][row][column], R_EARTH);
  close(fixed[0].y[0][row][column], 0);
  assert(!('z' in updates[0]), 'rotation does not rebuild the unchanged z grid');
});
