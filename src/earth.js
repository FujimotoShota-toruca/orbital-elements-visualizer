import { R_EARTH } from './orbit.js';

const DEG2RAD = Math.PI / 180;
const BORDER_RADIUS = R_EARTH * 1.0005;
let map;
let loading;

/** ECEF geographic axes: longitude 0 is +x; 90 degrees east is +y. */
export function geographicToCartesian(longitude, latitude, rotationRadians = 0, radius = R_EARTH) {
  const longitudeRadians = longitude * DEG2RAD + rotationRadians;
  const latitudeRadians = latitude * DEG2RAD;
  return [radius * Math.cos(latitudeRadians) * Math.cos(longitudeRadians),
    radius * Math.cos(latitudeRadians) * Math.sin(longitudeRadians),
    radius * Math.sin(latitudeRadians)];
}

function decodeArc(topology, index) {
  const reverse = index < 0;
  let x = 0;
  let y = 0;
  const points = topology.arcs[reverse ? ~index : index].map(([dx, dy]) => {
    x += dx;
    y += dy;
    return [x * topology.transform.scale[0] + topology.transform.translate[0],
      y * topology.transform.scale[1] + topology.transform.translate[1]];
  });
  return reverse ? points.reverse() : points;
}

function prepareMap(topology, raster) {
  const x = [];
  const y = [];
  const z = [];
  const colors = raster.land.map((row) => Array.from(row, Number));
  for (let row = 0; row < colors.length; row++) {
    const latitude = -90 + row * raster.resolution;
    const xs = [];
    const ys = [];
    const zs = [];
    for (let column = 0; column < colors[row].length; column++) {
      const coordinate = geographicToCartesian(-180 + column * raster.resolution, latitude);
      xs.push(coordinate[0]);
      ys.push(coordinate[1]);
      zs.push(coordinate[2]);
    }
    x.push(xs);
    y.push(ys);
    z.push(zs);
  }
  const arcs = new Set();
  function collect(value) {
    if (typeof value === 'number') arcs.add(value < 0 ? ~value : value);
    else if (Array.isArray(value)) value.forEach(collect);
  }
  for (const geometry of topology.objects.countries.geometries) collect(geometry.arcs);
  const borders = { x: [], y: [], z: [] };
  for (const arc of arcs) {
    for (const [longitude, latitude] of decodeArc(topology, arc)) {
      const coordinate = geographicToCartesian(longitude, latitude, 0, BORDER_RADIUS);
      borders.x.push(coordinate[0]);
      borders.y.push(coordinate[1]);
      borders.z.push(coordinate[2]);
    }
    borders.x.push(null);
    borders.y.push(null);
    borders.z.push(null);
  }
  return { surface: { x, y, z, colors }, borders };
}

/** Load only same-origin map assets. Repeated calls share the initial load. */
export async function loadEarthMap(fetcher = fetch) {
  if (!loading) {
    loading = Promise.all(['world_110m.json', 'earth-map.json'].map(async (filename) => {
      const response = await fetcher(new URL(`../assets/${filename}`, import.meta.url));
      if (!response.ok) throw new Error(`地球の地図データを読み込めません (${filename})。`);
      return response.json();
    })).then(([topology, raster]) => {
      map = prepareMap(topology, raster);
    }).catch((error) => {
      loading = undefined;
      throw error;
    });
  }
  await loading;
}

function rotatedCoordinates(x, y, rotationRadians) {
  const cosine = Math.cos(rotationRadians);
  const sine = Math.sin(rotationRadians);
  const rotate = (xs, ys) => {
    const rotatedX = [];
    const rotatedY = [];
    for (let index = 0; index < xs.length; index++) {
      if (xs[index] === null) {
        rotatedX.push(null);
        rotatedY.push(null);
      } else {
        rotatedX.push(cosine * xs[index] - sine * ys[index]);
        rotatedY.push(sine * xs[index] + cosine * ys[index]);
      }
    }
    return { x: rotatedX, y: rotatedY };
  };
  if (Array.isArray(x[0])) {
    const rotated = x.map((row, index) => rotate(row, y[index]));
    return { x: rotated.map((row) => row.x), y: rotated.map((row) => row.y) };
  }
  return rotate(x, y);
}

function requireMap() {
  if (!map) throw new Error('Call loadEarthMap() before creating the globe.');
}

/** Two traces: an opaque geographic surface, then coastline/country boundaries. */
export function makeEarthTraces(rotationRadians = 0) {
  requireMap();
  const surface = rotatedCoordinates(map.surface.x, map.surface.y, rotationRadians);
  const borders = rotatedCoordinates(map.borders.x, map.borders.y, rotationRadians);
  return [
    {
      type: 'surface', uid: 'earth-surface', ...surface, z: map.surface.z,
      surfacecolor: map.surface.colors, cmin: 0, cmax: 1,
      colorscale: [[0, '#234660'], [.4999, '#234660'], [.5, '#8a8165'], [1, '#8a8165']],
      opacity: 1, showscale: false, showlegend: false, hoverinfo: 'skip',
      lighting: { ambient: .9, diffuse: .3, specular: 0, roughness: 1 },
    },
    {
      type: 'scatter3d', uid: 'earth-borders', ...borders, z: map.borders.z,
      mode: 'lines', line: { color: '#c1bea5', width: 1 }, opacity: .7,
      showlegend: false, hoverinfo: 'skip', connectgaps: false,
    },
  ];
}

/** Restyle payloads for the surface (trace 0) and boundaries (trace 1). */
export function earthRotationUpdates(rotationRadians) {
  requireMap();
  return [map.surface, map.borders].map(({ x, y }) => {
    const rotated = rotatedCoordinates(x, y, rotationRadians);
    return { x: [rotated.x], y: [rotated.y] };
  });
}
