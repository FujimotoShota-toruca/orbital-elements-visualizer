import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { geographicToCartesian, loadEarthMap, makeEarthTraces, earthRotationUpdates, illuminatedRgb } from '../src/earth.js';
import { R_EARTH, OMEGA_EARTH } from '../src/orbit.js';
import { sunDirectionEci, sunDirectionEcef } from '../src/solar.js';

const tolerance = 1e-9;
function close(actual, expected) {
  assert(Math.abs(actual-expected) < tolerance, `${actual} differs from ${expected}`);
}
const texture = JSON.parse(await readFile(new URL('../assets/earth-texture.json',import.meta.url),'utf8'));
const vertex = (longitude,latitude) => Math.round((latitude+90)/texture.resolution)*texture.width+Math.round((longitude+180)/texture.resolution);
await loadEarthMap(async (url) => ({ok:true,json:async () => JSON.parse(await readFile(url,'utf8'))}));

test('geographic axes and eastward ECI rotation retain physical distances', () => {
  const greenwich = geographicToCartesian(0,0);
  const east = geographicToCartesian(90,0);
  const north = geographicToCartesian(0,90);
  for (let index = 0; index < 3; index++) {
    close(greenwich[index],[R_EARTH,0,0][index]);
    close(east[index],[0,R_EARTH,0][index]);
    close(north[index],[0,0,R_EARTH][index]);
  }
  const hour = geographicToCartesian(0,0,OMEGA_EARTH*3600);
  close(Math.atan2(hour[1],hour[0]),OMEGA_EARTH*3600);
  close(Math.hypot(...hour),R_EARTH);
});

test('photographic mesh retains world orientation, a closed seam and outward faces', () => {
  assert.equal(texture.resolution,1.5,'Photo detail uses the selected interactive geographic resolution');
  assert.equal(texture.width,241);
  assert.equal(texture.height,121);
  assert.equal(texture.rgb.length,texture.width*texture.height);
  assert(new Set(texture.rgb.map(String)).size > 1000,'The globe uses photographic RGB detail');
  const pacific = texture.rgb[vertex(-140,0)];
  const sahara = texture.rgb[vertex(20,24)];
  assert(pacific[2] > pacific[0],'Pacific sample should be blue ocean');
  assert(sahara[0] > sahara[2],'Sahara sample should retain its warm land color');
  for (let row = 0; row < texture.height; row++) {
    assert.deepEqual(texture.rgb[row*texture.width],texture.rgb[(row+1)*texture.width-1],'Longitude seam must close');
  }
  const [earth,grid] = makeEarthTraces(0);
  assert.equal(earth.type,'mesh3d');
  assert.equal(earth.opacity,1);
  assert.equal(grid.type,'scatter3d');
  assert.equal(grid.opacity,.12);
  assert.equal(earth.x.length,29161,'Retain more geographic detail than the original 16,471 vertices');
  assert(earth.x.length+grid.x.length < 35000,'Keep geometry within the interactive globe budget');
  assert.equal(earth.i.length,(texture.width-1)*(texture.height-1)*2);
  const equator = vertex(0,0);
  close(earth.x[equator],R_EARTH); close(earth.y[equator],0); close(earth.z[equator],0);
  assert.equal(earth.vertexcolor[equator],`rgb(${illuminatedRgb(texture.rgb[equator]).join(',')})`);
  const triangle = (45*(texture.width-1)+90)*2;
  const points = [earth.i[triangle],earth.j[triangle],earth.k[triangle]].map((index) => [earth.x[index],earth.y[index],earth.z[index]]);
  const left = points[1].map((value,index) => value-points[0][index]);
  const right = points[2].map((value,index) => value-points[0][index]);
  const normal = [left[1]*right[2]-left[2]*right[1],left[2]*right[0]-left[0]*right[2],left[0]*right[1]-left[1]*right[0]];
  assert(normal.reduce((sum,value,index) => sum+value*points[0][index],0) > 0,'Mesh faces must point outward');
  assert(!('camera' in earth) && !('camera' in grid));
});

test('simple land/sea style shares the photographic geometry and geographic orientation', () => {
  const [photo,photoGrid] = makeEarthTraces(0,null,'photo');
  const [simple,simpleGrid] = makeEarthTraces(0,null,'simple');
  for (const attribute of ['x','y','z','i','j','k']) {
    assert.deepEqual(simple[attribute],photo[attribute],`${attribute} must not change when choosing a basemap`);
  }
  assert.deepEqual(simpleGrid,photoGrid,'The graticule keeps its stable trace slot');
  assert.equal(new Set(simple.vertexcolor).size,2,'The simple basemap uses just land and sea colors');
  assert.equal(simple.vertexcolor[vertex(-140,0)],'rgb(79,149,191)','Pacific is simple blue ocean');
  assert.equal(simple.vertexcolor[vertex(20,24)],'rgb(200,190,145)','Sahara is simple warm land');
  for (let row = 0; row < texture.height; row++) {
    assert.equal(simple.vertexcolor[row*texture.width],simple.vertexcolor[(row+1)*texture.width-1],'Simple longitude seam closes');
  }
  const update = earthRotationUpdates(Math.PI/2,null,'simple')[0];
  const rotated = makeEarthTraces(Math.PI/2,null,'simple')[0];
  assert.deepEqual(update.vertexcolor[0],rotated.vertexcolor,'Time updates retain the selected basemap');
  close(update.x[0][vertex(0,0)],0);
  close(update.y[0][vertex(0,0)],R_EARTH);
});

test('ECI and ECEF illuminate the same geographic vertices in every seasonal direction', () => {
  for (const style of ['photo','simple']) for (const declination of [-23.44,0,23.44]) {
    const time = 5400;
    const inertial = makeEarthTraces(OMEGA_EARTH*time,sunDirectionEci(declination),style)[0];
    const fixed = makeEarthTraces(0,sunDirectionEcef(declination,time),style)[0];
    assert.deepEqual(inertial.vertexcolor,fixed.vertexcolor,'Lighting must agree for corresponding Earth-fixed locations');
  }
  const equator = vertex(0,0);
  const updates = earthRotationUpdates(Math.PI/2,[0,1,0]);
  close(updates[0].x[0][equator],0); close(updates[0].y[0][equator],R_EARTH);
  const fixed = earthRotationUpdates(0,[1,0,0]);
  close(fixed[0].x[0][equator],R_EARTH); close(fixed[0].y[0][equator],0);
  assert.equal(updates[0].vertexcolor[0].length,texture.rgb.length);
  assert(!('z' in updates[0]),'Earth rotation must not rebuild the invariant z coordinates');
  const simpleShadow = makeEarthTraces(0,[1,0,0],'simple')[0];
  assert.equal(new Set(simpleShadow.vertexcolor).size,4,'The same night shadow applies to simple land and sea');
});

test('night remains readable and seasonal illumination switches the polar day', () => {
  const color = [120,150,190];
  const noon = illuminatedRgb(color,1);
  const night = illuminatedRgb(color,-1);
  const horizon = illuminatedRgb(color,0);
  assert(noon.every((value,index) => value > night[index]));
  assert(night.every((value) => value > 0),'Night-side geography remains visible');
  assert.deepEqual(horizon,noon,'The terminator belongs to the day-side boundary');
  assert.deepEqual(illuminatedRgb(color,.1),noon,'The entire day side keeps the photographic color');
  assert.deepEqual(illuminatedRgb(color,-.1),night,'The entire night side uses one translucent-shadow level');
  const north = vertex(0,90), south = vertex(0,-90);
  const winter = makeEarthTraces(0,sunDirectionEci(-23.44))[0];
  const summer = makeEarthTraces(0,sunDirectionEci(23.44))[0];
  const brightness = (value) => value.match(/\d+/g).map(Number).reduce((sum,channel) => sum+channel,0);
  assert(brightness(summer.vertexcolor[north]) > brightness(winter.vertexcolor[north]));
  assert(brightness(winter.vertexcolor[south]) > brightness(summer.vertexcolor[south]));
});
