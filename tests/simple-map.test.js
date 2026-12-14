import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { generateSimpleMap } from '../scripts/generate-simple-map.js';

const svg = await readFile(new URL('../assets/earth-simple.svg',import.meta.url),'utf8');
function areas(category) {
  return [...svg.matchAll(new RegExp(`<path class="${category}"[^>]* d="([^"]+)"`,'g'))].map(match=>
    match[1].split('Z').filter(Boolean).map(ring=>[...ring.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(point=>[Number(point[1]),Number(point[2])])));
}
function containsPolygon(rings, x, y) {
  let inside = false;
  for (const points of rings) for (let index=0,previous=points.length-1;index<points.length;previous=index++) {
    const [x1,y1] = points[previous], [x2,y2] = points[index];
    if ((y1>y)!==(y2>y) && x < x1+(y-y1)*(x2-x1)/(y2-y1)) inside = !inside;
  }
  return inside;
}
const land = areas('land'), lakes = areas('lake');
function isLand(longitude,latitude) {
  const x=longitude+180,y=90-latitude;
  return land.some(area=>containsPolygon(area,x,y)) && !lakes.some(area=>containsPolygon(area,x,y));
}

test('simple basemap is deterministic and self-contained',async()=>{
  const topology=JSON.parse(await readFile(new URL('../assets/world_110m.json',import.meta.url),'utf8'));
  assert.equal(svg,generateSimpleMap(topology));
  assert.match(svg,/viewBox="0 0 360 180"/);
  assert.match(svg,/fill="#233f59"/);
  assert.match(svg,/fill="#8a8165"/);
  assert(!/<script|<image|<foreignObject|(?:href|src)=|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(svg));
  assert(!/NaN|Infinity/.test(svg));
});

test('rendered land paths retain continents, lakes, oceans and the Antarctic cap',()=>{
  for (const [name,longitude,latitude] of [['Africa',20,0],['Asia',100,40],['North America',-100,40],['Australia',134,-25],['Antarctica',0,-85]]) {
    assert(isLand(longitude,latitude),`${name} should be land`);
  }
  for (const [name,longitude,latitude] of [['Pacific',-140,0],['Atlantic',-30,0],['Indian Ocean',70,-30],['North Pole',0,89],['Caspian Sea',51,42]]) {
    assert(!isLand(longitude,latitude),`${name} should be water`);
  }
  assert.equal(isLand(-179,-85),true);
  assert.equal(isLand(179,-85),true);
  assert.equal(isLand(-179,80),isLand(179,80));
});

test('country boundaries do not jump across the world at the dateline',()=>{
  const boundary=svg.match(/<path class="borders" d="([^"]+)"/)[1];
  for (const run of boundary.split('M').filter(Boolean)) {
    const points=[...('M'+run).matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(point=>[Number(point[1]),Number(point[2])]);
    for (let index=1;index<points.length;index++) assert(Math.abs(points[index][0]-points[index-1][0])<=180.001,'world-spanning border segment');
  }
});
