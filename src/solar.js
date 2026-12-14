import { OMEGA_EARTH, R_EARTH } from './orbit.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EPSILON = 1e-12;
export const R_SUN = 695700; // km, mean solar radius for the teaching eclipse model.
export const AU = 149597870.7; // km, fixed Earth-Sun distance in this model.

/** Seasonal teaching presets, independent of any calendar date or time scale. */
export const SEASONS = Object.freeze({
  winter: Object.freeze({ label: '冬至', declinationDeg: -23.44 }),
  equinox: Object.freeze({ label: '春分・秋分', declinationDeg: 0 }),
  summer: Object.freeze({ label: '夏至', declinationDeg: 23.44 }),
});

function unit(vector) {
  if (!vector || vector.length !== 3 || !Array.from(vector).every(Number.isFinite)) {
    throw new TypeError('A finite three-dimensional vector is required.');
  }
  const length = Math.hypot(...vector);
  if (length === 0) throw new RangeError('The direction vector must not be zero.');
  return Array.from(vector, (value) => value / length);
}
function dot(left, right) { return left[0]*right[0] + left[1]*right[1] + left[2]*right[2]; }
function cross(left, right) {
  return [left[1]*right[2] - left[2]*right[1], left[2]*right[0] - left[0]*right[2], left[0]*right[1] - left[1]*right[0]];
}
function longitude(value) { return ((value + 180) % 360 + 360) % 360 - 180; }

/** Sun direction in ECI; phase 0 places the subsolar meridian at longitude 0 at t=0. */
export function sunDirectionEci(declinationDegrees, phaseRadians = 0) {
  if (!Number.isFinite(declinationDegrees) || Math.abs(declinationDegrees) > 90 || !Number.isFinite(phaseRadians)) {
    throw new RangeError('Solar declination must be within -90..90 degrees and phase must be finite.');
  }
  const declination = declinationDegrees * DEG2RAD;
  return [Math.cos(declination)*Math.cos(phaseRadians), Math.cos(declination)*Math.sin(phaseRadians), Math.sin(declination)];
}

/** Apply exactly the same westward ECI -> ECEF rotation as the orbit propagator. */
export function sunDirectionEcef(declinationDegrees, timeSeconds, phaseRadians = 0) {
  if (!Number.isFinite(timeSeconds)) throw new TypeError('Time must be finite.');
  return sunDirectionEci(declinationDegrees, phaseRadians - OMEGA_EARTH*timeSeconds);
}

/** Cosine of the solar zenith angle. Positive is the illuminated surface hemisphere. */
export function solarCosine(normal, sunDirection) {
  return Math.max(-1, Math.min(1, dot(unit(normal), unit(sunDirection))));
}

/** Lambertian display brightness, with a visible night-side map and no finite-distance lamp. */
export function daylightIntensity(cosine, nightLevel = .12) {
  if (!Number.isFinite(cosine) || !Number.isFinite(nightLevel) || nightLevel < 0 || nightLevel > 1) {
    throw new RangeError('Brightness inputs must be finite and nightLevel must be within 0..1.');
  }
  return nightLevel + (1-nightLevel)*Math.max(0, Math.min(1, cosine));
}

export function subsolarPoint(sunDirection) {
  const [x,y,z] = unit(sunDirection);
  return { longitude: longitude(Math.atan2(y,x)*RAD2DEG), latitude: Math.atan2(z,Math.hypot(x,y))*RAD2DEG };
}

/** Surface night interval on one meridian; null means that entire meridian is lit. */
export function nightLatitudeInterval(longitudeDegrees, sunDirection) {
  if (!Number.isFinite(longitudeDegrees)) throw new TypeError('Longitude must be finite.');
  const sun = unit(sunDirection);
  const meridian = longitudeDegrees*DEG2RAD;
  const equatorial = sun[0]*Math.cos(meridian) + sun[1]*Math.sin(meridian);
  if (Math.abs(sun[2]) < EPSILON) return equatorial < -EPSILON ? [-90,90] : null;
  const boundary = Math.atan(-equatorial/sun[2])*RAD2DEG;
  return sun[2] > 0 ? [-90,boundary] : [boundary,90];
}

/**
 * Small clockwise night polygons that never cross the longitude seam or a pole.
 * They can be separate filled map traces, or concatenated with null separators.
 * latitudeLimit clips the display only; the solar geometry itself uses the sphere.
 */
export function nightMapPolygons(sunDirection, { longitudeStep = 4, latitudeLimit = 85 } = {}) {
  const sun = unit(sunDirection);
  if (!Number.isFinite(longitudeStep) || longitudeStep <= 0 || longitudeStep > 180 ||
      !Number.isFinite(latitudeLimit) || latitudeLimit <= 0 || latitudeLimit > 90) {
    throw new RangeError('Use a positive longitude step <=180 degrees and latitudeLimit within (0,90].');
  }
  const longitudes = [-180,180];
  for (let value = -180+longitudeStep; value < 180-EPSILON; value += longitudeStep) longitudes.push(value);
  // The equinox boundary is vertical. Insert it exactly instead of approximating by strip midpoints.
  if (Math.abs(sun[2]) < EPSILON) {
    const solarLongitude = subsolarPoint(sun).longitude;
    longitudes.push(longitude(solarLongitude-90), longitude(solarLongitude+90));
  }
  longitudes.sort((left,right) => left-right);
  const boundaries = longitudes.filter((value,index) => index === 0 || value-longitudes[index-1] > EPSILON);
  const polygons = [];
  const clamp = (value) => Math.max(-latitudeLimit,Math.min(latitudeLimit,value));
  for (let index = 0; index < boundaries.length-1; index++) {
    const left = boundaries[index], right = boundaries[index+1];
    const middle = nightLatitudeInterval((left+right)/2,sun);
    if (!middle) continue;
    if (Math.abs(sun[2]) < EPSILON) {
      polygons.push({lon:[left,left,right,right,left],lat:[-latitudeLimit,latitudeLimit,latitudeLimit,-latitudeLimit,-latitudeLimit]});
      continue;
    }
    const leftInterval = nightLatitudeInterval(left,sun), rightInterval = nightLatitudeInterval(right,sun);
    const lowLeft = clamp(leftInterval[0]), lowRight = clamp(rightInterval[0]);
    const highLeft = clamp(leftInterval[1]), highRight = clamp(rightInterval[1]);
    if (highLeft-lowLeft < EPSILON && highRight-lowRight < EPSILON) continue;
    polygons.push({lon:[left,left,right,right,left],lat:[lowLeft,highLeft,highRight,lowRight,lowLeft]});
  }
  return polygons;
}

/** Great-circle day/night boundary, split at the dateline and geographic poles. */
export function terminatorSegments(sunDirection, samples = 360) {
  const sun = unit(sunDirection);
  if (!Number.isInteger(samples) || samples < 12) throw new RangeError('Use at least 12 terminator samples.');
  const reference = Math.abs(sun[2]) < .9 ? [0,0,1] : [1,0,0];
  const first = unit(cross(sun,reference));
  const second = cross(sun,first);
  const segments = [];
  let segment = {lon:[],lat:[]}, previous, pendingPole;
  const finish = () => { if (segment.lon.length > 1) segments.push(segment); segment = {lon:[],lat:[]}; };
  const push = (lon,lat) => { segment.lon.push(lon); segment.lat.push(lat); };
  for (let index = 0; index <= samples; index++) {
    const angle = index*2*Math.PI/samples;
    const vector = first.map((value,axis) => value*Math.cos(angle)+second[axis]*Math.sin(angle));
    const latitude = Math.atan2(vector[2],Math.hypot(vector[0],vector[1]))*RAD2DEG;
    if (Math.hypot(vector[0],vector[1]) < EPSILON) {
      if (previous) push(previous.longitude,latitude);
      finish(); pendingPole = latitude; previous = undefined; continue;
    }
    const lon = longitude(Math.atan2(vector[1],vector[0])*RAD2DEG);
    if (pendingPole !== undefined) { push(lon,pendingPole); pendingPole = undefined; }
    if (previous && Math.abs(lon-previous.longitude) > 180) {
      // Intersect the chord with y=0: it remains exactly in the terminator plane.
      const fraction = -previous.vector[1]/(vector[1]-previous.vector[1]);
      const crossing = vector.map((value,axis) => previous.vector[axis]+fraction*(value-previous.vector[axis]));
      const crossingLatitude = Math.atan2(crossing[2],Math.hypot(crossing[0],crossing[1]))*RAD2DEG;
      const edge = previous.longitude > 0 ? 180 : -180;
      push(edge,crossingLatitude); finish(); push(-edge,crossingLatitude);
    }
    push(lon,latitude); previous = {longitude:lon,vector};
  }
  finish();
  return segments;
}

/** Parallel-ray, spherical-Earth cylindrical umbra; no finite-Sun penumbra model. */
export function isInEarthShadow(positionEci, sunDirection, radius = R_EARTH) {
  if (!positionEci || positionEci.length !== 3 || !Array.from(positionEci).every(Number.isFinite) || !Number.isFinite(radius) || radius <= 0) {
    throw new RangeError('A finite position and positive Earth radius are required.');
  }
  const sun = unit(sunDirection);
  if (dot(positionEci,sun) >= 0) return false;
  const perpendicular = cross(positionEci,sun);
  return dot(perpendicular,perpendicular) < radius*radius;
}

/**
 * Apparent-disc eclipse class at the satellite, using a finite Sun one AU away.
 * Points on or inside Earth are labelled umbra because the original orbit inputs
 * can intersect the globe. Atmospheric refraction and solar-distance variation
 * are outside this seasonal teaching model.
 */
export function classifyIllumination(positionEci, sunDirection) {
  if (!positionEci || positionEci.length !== 3 || !Array.from(positionEci).every(Number.isFinite)) {
    throw new TypeError('A finite three-dimensional satellite position is required.');
  }
  const sun = unit(sunDirection);
  const earthDistance = Math.hypot(...positionEci);
  if (earthDistance <= R_EARTH) return 'umbra';
  const toSun = sun.map((component,index) => AU*component-positionEci[index]);
  const sunDistance = Math.hypot(...toSun);
  if (sunDistance <= R_SUN) throw new RangeError('The eclipse model requires a position outside the Sun.');
  const earthAngularRadius = Math.asin(R_EARTH/earthDistance);
  const sunAngularRadius = Math.asin(R_SUN/sunDistance);
  const cosineSeparation = -dot(positionEci,toSun)/(earthDistance*sunDistance);
  const separation = Math.acos(Math.max(-1,Math.min(1,cosineSeparation)));
  if (separation+sunAngularRadius <= earthAngularRadius) return 'umbra';
  if (separation < earthAngularRadius+sunAngularRadius) return 'penumbra';
  return 'sunlit';
}
