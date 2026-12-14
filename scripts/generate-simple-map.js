// Derive a self-contained, equirectangular basemap from the bundled Natural Earth topology.
// Run: node scripts/generate-simple-map.js
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

function decodeArc(topology, index) {
  const reverse = index < 0;
  let longitude = 0, latitude = 0;
  const points = topology.arcs[reverse ? ~index : index].map(([dx,dy]) => {
    longitude += dx; latitude += dy;
    return [longitude*topology.transform.scale[0]+topology.transform.translate[0],
      latitude*topology.transform.scale[1]+topology.transform.translate[1]];
  });
  return reverse ? points.reverse() : points;
}

function unwrap(points) {
  for (let index=1;index<points.length;index++) {
    while (points[index][0]-points[index-1][0] > 180) points[index][0] -= 360;
    while (points[index][0]-points[index-1][0] < -180) points[index][0] += 360;
  }
  return points;
}

function decodeRing(topology, arcs) {
  const points = unwrap(arcs.flatMap((arc,index) => {
    const decoded = decodeArc(topology,arc);
    return index ? decoded.slice(1) : decoded;
  }));
  // A polar spherical ring winds through one complete turn in longitude. Its
  // planar equirectangular representation closes at the pole, not over the sea.
  if (points.length && Math.abs(points.at(-1)[0]-points[0][0]) > 300) {
    const pole = points.every(point=>point[1]<0) ? -90 : 90;
    points.push([points.at(-1)[0],pole],[points[0][0],pole],[...points[0]]);
  }
  return points;
}

function polygons(topology, geometry) {
  if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(item=>polygons(topology,item));
  if (geometry.type === 'Polygon') return [geometry.arcs.map(arcs=>decodeRing(topology,arcs))];
  if (geometry.type === 'MultiPolygon') return geometry.arcs.map(rings=>rings.map(arcs=>decodeRing(topology,arcs)));
  return [];
}

const rounded = number => String(Math.round(number*1000)/1000);
function path(points, shift, closed) {
  return points.map(([longitude,latitude],index)=>`${index?'L':'M'}${rounded(longitude+shift+180)},${rounded(90-latitude)}`).join('')+(closed?'Z':'');
}
function visibleShifts(rings) {
  const longitudes = rings.flatMap(ring=>ring.map(point=>point[0]));
  const minimum = Math.min(...longitudes), maximum = Math.max(...longitudes);
  return [-720,-360,0,360,720].filter(shift=>maximum+shift>-180 && minimum+shift<180);
}

export function generateSimpleMap(topology) {
  const areaPaths = (areas,category,fill) => areas.flatMap(rings=>visibleShifts(rings).map(shift=>
    `<path class="${category}" fill="${fill}" fill-rule="evenodd" d="${rings.map(ring=>path(ring,shift,true)).join('')}"/>`)).join('\n');
  // Natural Earth's ocean collection also contains a separate inland sea
  // (the Caspian). The global ocean is already the background rectangle.
  const inlandSeas = polygons(topology,topology.objects.ocean).filter(rings=>{
    const longitudes=rings[0].map(point=>point[0]), latitudes=rings[0].map(point=>point[1]);
    return Math.max(...longitudes)-Math.min(...longitudes)<350 && Math.max(...latitudes)-Math.min(...latitudes)<170;
  });
  const usedArcs = new Set();
  const collect = value => {
    if (typeof value === 'number') usedArcs.add(value<0 ? ~value : value);
    else if (Array.isArray(value)) value.forEach(collect);
  };
  for (const country of topology.objects.countries.geometries) collect(country.arcs);
  const borders = [...usedArcs].flatMap(index=>{
    const points = unwrap(decodeArc(topology,index));
    return visibleShifts([points]).map(shift=>path(points,shift,false));
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 180" width="720" height="360" role="img" aria-label="海と陸地を色分けした正距円筒世界地図">
<title>簡易世界地図</title>
<desc>Bundled Natural Earth 110 m topology, equirectangular projection. Longitude -180 to 180; latitude 90 to -90.</desc>
<defs><clipPath id="world-clip"><rect width="360" height="180"/></clipPath></defs>
<rect width="360" height="180" fill="#233f59"/>
<g clip-path="url(#world-clip)">
${areaPaths(polygons(topology,topology.objects.land),'land','#8a8165')}
${areaPaths([...polygons(topology,topology.objects.lakes),...inlandSeas],'lake','#233f59')}
<path class="borders" d="${borders}" fill="none" stroke="#526174" stroke-width="0.22" stroke-linejoin="round" stroke-linecap="round"/>
</g>
</svg>\n`;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const source = new URL('../assets/world_110m.json',import.meta.url);
  const target = new URL('../assets/earth-simple.svg',import.meta.url);
  const svg = generateSimpleMap(JSON.parse(await readFile(source,'utf8')));
  await writeFile(target,svg);
  console.log(`Generated earth-simple.svg (${Buffer.byteLength(svg)} bytes).`);
}
