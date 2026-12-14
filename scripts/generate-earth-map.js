// Derive the globe's land/sea raster from the same Natural Earth topology as the map.
// Run with: node scripts/generate-earth-map.js
import { readFile, writeFile } from 'node:fs/promises';

const source = new URL('../assets/world_110m.json', import.meta.url);
const target = new URL('../assets/earth-map.json', import.meta.url);
const topology = JSON.parse(await readFile(source, 'utf8'));
const resolution = 2;

function decodeArc(index) {
  const reverse = index < 0;
  const points = topology.arcs[reverse ? ~index : index];
  let x = 0;
  let y = 0;
  const decoded = points.map(([dx, dy]) => {
    x += dx;
    y += dy;
    return [x * topology.transform.scale[0] + topology.transform.translate[0],
      y * topology.transform.scale[1] + topology.transform.translate[1]];
  });
  return reverse ? decoded.reverse() : decoded;
}

function decodeRing(arcs) {
  const points = arcs.flatMap((arc, index) => {
    const points = decodeArc(arc);
    return index ? points.slice(1) : points;
  });
  // Spherical polygons may cross the dateline or encircle a pole. Unwrap their
  // longitudes before planar scan conversion; cap polar rings at that pole.
  for (let index = 1; index < points.length; index++) {
    while (points[index][0] - points[index - 1][0] > 180) points[index][0] -= 360;
    while (points[index][0] - points[index - 1][0] < -180) points[index][0] += 360;
  }
  if (points.length && Math.abs(points.at(-1)[0] - points[0][0]) > 300) {
    const pole = points.every((point) => point[1] < 0) ? -90 : 90;
    points.push([points.at(-1)[0], pole], [points[0][0], pole], [...points[0]]);
  }
  return points;
}

function polygons(geometry) {
  if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(polygons);
  if (geometry.type === 'Polygon') return [geometry.arcs.map(decodeRing)];
  if (geometry.type === 'MultiPolygon') return geometry.arcs.map((rings) => rings.map(decodeRing));
  return [];
}

const land = polygons(topology.objects.land);
const lakes = polygons(topology.objects.lakes);

function paintRow(row, latitude, areas, fill) {
  for (const rings of areas) {
    const intersections = [];
    for (const ring of rings) {
      for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
        const [x1, y1] = ring[previous];
        const [x2, y2] = ring[index];
        if ((y1 > latitude) !== (y2 > latitude)) {
          intersections.push(x1 + (latitude - y1) * (x2 - x1) / (y2 - y1));
        }
      }
    }
    intersections.sort((a, b) => a - b);
    for (const offset of [-360, 0, 360]) {
      for (let index = 0; index + 1 < intersections.length; index += 2) {
        const left = Math.max(0, Math.ceil((intersections[index] + offset + 180) / resolution));
        const right = Math.min(row.length - 1, Math.floor((intersections[index + 1] + offset + 180) / resolution));
        for (let column = left; column <= right; column++) row[column] = fill;
      }
    }
  }
}

const rows = [];
for (let latitude = -90; latitude <= 90; latitude += resolution) {
  const row = new Array(360 / resolution + 1).fill(0);
  const sampleLatitude = Math.min(89.99999, Math.max(-89.99999, latitude));
  paintRow(row, sampleLatitude, land, 1);
  paintRow(row, sampleLatitude, lakes, 0);
  // Both ends of the longitude grid are the same meridian.
  row[row.length - 1] = row[0];
  rows.push(row.join(''));
}

await writeFile(target, JSON.stringify({ resolution, land: rows }) + '\n');
console.log(`Generated ${rows.length} × ${rows[0].length} land/sea samples from world_110m.json.`);
