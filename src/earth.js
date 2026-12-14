import { R_EARTH } from './orbit.js';
import { bundledAsset } from './assets.js';

const DEG2RAD = Math.PI / 180;
const BORDER_RADIUS = R_EARTH * 1.0005;
const BACKGROUND = [48, 54, 65];
const SIMPLE_LAND = [200, 190, 145];
const SIMPLE_OCEAN = [79, 149, 191];
export const EARTH_PHOTO_OPACITY = .78;
export const EARTH_NIGHT_OVERLAY_OPACITY = .58;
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

/** Match the photographic basemap opacity and preserve geography on the night side. */
export function illuminatedRgb(rgb, cosine = null, opacity = EARTH_PHOTO_OPACITY) {
  if (cosine !== null && !Number.isFinite(cosine)) throw new RangeError('Solar cosine must be finite.');
  const intensity = cosine === null || cosine >= 0 ? 1 : 1-EARTH_NIGHT_OVERLAY_OPACITY;
  return rgb.map((channel, index) => Math.round((BACKGROUND[index]*(1-opacity)+channel*opacity)*intensity));
}

function prepareMap(texture, landMask) {
  const { width, height, resolution, rgb } = texture;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 3 || height < 3 || rgb.length !== width*height) {
    throw new Error('地球写真のメッシュデータが不正です。');
  }
  const maskHeight = Math.round(180/landMask.resolution)+1;
  const maskWidth = Math.round(360/landMask.resolution)+1;
  if (landMask.land.length !== maskHeight || landMask.land.some((row) => row.length !== maskWidth || /[^01]/.test(row))) {
    throw new Error('The bundled Earth land/sea mask is invalid.');
  }
  const surface = { x: [], y: [], z: [], i: [], j: [], k: [], rgb };
  const simpleRgb = [];
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const point = geographicToCartesian(-180+column*resolution, -90+row*resolution);
      surface.x.push(point[0]); surface.y.push(point[1]); surface.z.push(point[2]);
      const maskRow = Math.round(row*resolution/landMask.resolution);
      const maskColumn = Math.round(column*resolution/landMask.resolution);
      simpleRgb.push(landMask.land[maskRow][maskColumn] === '1' ? SIMPLE_LAND : SIMPLE_OCEAN);
    }
  }
  for (let row = 0; row < height-1; row++) {
    for (let column = 0; column < width-1; column++) {
      const southwest = row*width+column;
      const southeast = southwest+1;
      const northwest = southwest+width;
      const northeast = northwest+1;
      surface.i.push(southwest,southeast);
      surface.j.push(southeast,northeast);
      surface.k.push(northwest,northwest);
    }
  }
  // The reference photograph has a 15-degree graticule. Draw it separately so
  // it remains precise and subtle without modifying the photographic texture.
  const borders = { x: [], y: [], z: [] };
  const append = (points) => {
    for (const [longitude, latitude] of points) {
      const point = geographicToCartesian(longitude, latitude, 0, BORDER_RADIUS);
      borders.x.push(point[0]); borders.y.push(point[1]); borders.z.push(point[2]);
    }
    borders.x.push(null); borders.y.push(null); borders.z.push(null);
  };
  for (let latitude = -75; latitude <= 75; latitude += 15) {
    append(Array.from({length:181}, (_, index) => [-180+index*2,latitude]));
  }
  for (let longitude = -180; longitude < 180; longitude += 15) {
    append(Array.from({length:91}, (_, index) => [longitude,-90+index*2]));
  }
  // Reuse the RGB strings during time changes; only their day/night selection changes.
  const palette = (colors, opacity) => ({
    day:colors.map((color) => `rgb(${illuminatedRgb(color,null,opacity).join(',')})`),
    night:colors.map((color) => `rgb(${illuminatedRgb(color,-1,opacity).join(',')})`),
  });
  return { surface, borders, palettes:{photo:palette(rgb,EARTH_PHOTO_OPACITY),simple:palette(simpleRgb,1)} };
}

/** Load only same-origin, bundled geographic data. No image/canvas runtime is needed. */
export async function loadEarthMap(fetcher = fetch) {
  if (!loading) {
    loading = Promise.all(['earth-texture.json','earth-map.json'].map(async (filename) => {
      const response = await fetcher(bundledAsset(filename));
      if (!response.ok) throw new Error(`地球の地図データを読み込めません (${filename})。`);
      return response.json();
    })).then(([texture,landMask]) => { map = prepareMap(texture,landMask); })
      .catch((error) => { loading = undefined; throw error; });
  }
  await loading;
}

function requireMap() {
  if (!map) throw new Error('Call loadEarthMap() before creating the globe.');
}
function rotatedCoordinates(x, y, rotationRadians) {
  if (rotationRadians === 0) return { x, y };
  const cosine = Math.cos(rotationRadians), sine = Math.sin(rotationRadians);
  const rotated = { x: [], y: [] };
  for (let index = 0; index < x.length; index++) {
    rotated.x.push(x[index] === null ? null : cosine*x[index]-sine*y[index]);
    rotated.y.push(y[index] === null ? null : sine*x[index]+cosine*y[index]);
  }
  return rotated;
}
function colorsFor(surface, sunDirectionScene, mapStyle) {
  const palette = map.palettes[mapStyle];
  if (!palette) throw new RangeError(`Unknown Earth map style: ${mapStyle}`);
  if (sunDirectionScene === null) return palette.day;
  let sun = null;
  if (sunDirectionScene !== null) {
    if (sunDirectionScene.length !== 3 || !Array.from(sunDirectionScene).every(Number.isFinite)) {
      throw new Error('太陽方向は有限の3次元ベクトルで指定してください。');
    }
    const norm = Math.hypot(...sunDirectionScene);
    if (!Number.isFinite(norm) || norm === 0) throw new Error('太陽方向は有限の非零ベクトルで指定してください。');
    sun = sunDirectionScene.map((component) => component/norm);
  }
  return palette.day.map((color, index) => {
    const cosine = (surface.x[index]*sun[0]+surface.y[index]*sun[1]+map.surface.z[index]*sun[2])/R_EARTH;
    return cosine >= 0 ? color : palette.night[index];
  });
}

/** Two stable slots for either basemap: Earth surface, then a faint 15-degree graticule. */
export function makeEarthTraces(rotationRadians = 0, sunDirectionScene = null, mapStyle = 'photo') {
  requireMap();
  const surface = rotatedCoordinates(map.surface.x, map.surface.y, rotationRadians);
  const borders = rotatedCoordinates(map.borders.x, map.borders.y, rotationRadians);
  return [
    {
      type:'mesh3d', uid:'earth-surface', ...surface, z:map.surface.z,
      i:map.surface.i, j:map.surface.j, k:map.surface.k,
      vertexcolor:colorsFor(surface,sunDirectionScene,mapStyle),
      opacity:1, showscale:false, showlegend:false, hoverinfo:'skip', flatshading:false,
      lighting:{ambient:1,diffuse:0,specular:0,fresnel:0,roughness:1},
    },
    {
      type:'scatter3d', uid:'earth-grid', ...borders, z:map.borders.z,
      mode:'lines', line:{color:'#94a3b8',width:1}, opacity:.12,
      showlegend:false, hoverinfo:'skip', connectgaps:false,
    },
  ];
}

/** Restyle payloads for geographic geometry and physical day/night vertex colors. */
export function earthRotationUpdates(rotationRadians, sunDirectionScene = null, mapStyle = 'photo') {
  requireMap();
  const surface = rotatedCoordinates(map.surface.x,map.surface.y,rotationRadians);
  const borders = rotatedCoordinates(map.borders.x,map.borders.y,rotationRadians);
  return [
    {x:[surface.x],y:[surface.y],vertexcolor:[colorsFor(surface,sunDirectionScene,mapStyle)]},
    {x:[borders.x],y:[borders.y]},
  ];
}
