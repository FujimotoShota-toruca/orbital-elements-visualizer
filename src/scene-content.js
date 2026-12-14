import { R_EARTH } from './orbit.js';
import { classifyIllumination, terminatorSegments, nightMapPolygons, subsolarPoint } from './solar.js';

export const ORBIT_STYLES = Object.freeze({
  sunlit: Object.freeze({ color:'#22c55e', dash:'solid' }),
  penumbra: Object.freeze({ color:'#f59e0b', dash:'dash' }),
  umbra: Object.freeze({ color:'#7c3aed', dash:'dot' }),
});
const PHASES = Object.keys(ORBIT_STYLES);
const RAD = Math.PI/180;

function phasePaths(threeDimensional = true) {
  return Object.fromEntries(PHASES.map((phase) => [phase,threeDimensional ? {x:[],y:[],z:[]} : {x:[],y:[]}]));
}
function appendRun(target, indices, coordinates, geographic = false) {
  if (target.x.length) {
    target.x.push(null); target.y.push(null);
    if (target.z) target.z.push(null);
  }
  let previousLongitude;
  for (const index of indices) {
    const position = coordinates(index);
    if (geographic && previousLongitude !== undefined && Math.abs(position[0]-previousLongitude) > 180) {
      target.x.push(null); target.y.push(null);
    }
    target.x.push(position[0]); target.y.push(position[1]);
    if (target.z) target.z.push(position[2]);
    previousLongitude = position[0];
  }
}

/**
 * Separate continuous sampled orbit runs by illumination without joining them
 * across eclipses or the map seam. A transition sample is shared by both runs;
 * eclipse boundaries therefore have the precision of the propagated time grid.
 */
export function buildOrbitPaths(orbit, sunEci) {
  const count = orbit.eci.length;
  if (orbit.ecef.length !== count || orbit.lon.length !== count || orbit.lat.length !== count) {
    throw new RangeError('All orbit coordinate arrays must have the same length.');
  }
  const states = orbit.eci.map((position) => classifyIllumination(position,sunEci));
  const result = {states,eci:phasePaths(),ecef:phasePaths(),map:phasePaths(false)};
  if (!count) return result;
  const save = (phase,indices) => {
    appendRun(result.eci[phase],indices,(index) => orbit.eci[index]);
    appendRun(result.ecef[phase],indices,(index) => orbit.ecef[index]);
    appendRun(result.map[phase],indices,(index) => [orbit.lon[index],orbit.lat[index]],true);
  };
  let phase = states[0], indices = [0];
  for (let index=1;index<count;index++) {
    indices.push(index);
    if (states[index] !== phase) {
      save(phase,indices);
      phase = states[index]; indices = [index];
    }
  }
  save(phase,indices);
  return result;
}

function appendSeparated(target, x, y, z, separator = null) {
  if (target.x.length) {
    target.x.push(separator); target.y.push(separator);
    if (target.z) target.z.push(separator);
  }
  target.x.push(...x); target.y.push(...y);
  if (target.z) target.z.push(...z);
}

/** Pass an ECEF Sun for the map fields, or an ECI Sun for inertial 3D fields. */
export function illuminationTraces(sunScene) {
  const subsolar = subsolarPoint(sunScene); // Also validates and normalizes the direction.
  const magnitude = Math.hypot(...sunScene);
  const sun = Array.from(sunScene,(value) => value/magnitude);
  const terminator3d = {x:[],y:[],z:[]}, terminatorMap = {x:[],y:[]}, nightMap = {x:[],y:[]};
  const radius = R_EARTH*1.001;
  for (const segment of terminatorSegments(sun)) {
    const x=[],y=[],z=[];
    for (let index=0;index<segment.lon.length;index++) {
      const longitude = segment.lon[index]*RAD, latitude = segment.lat[index]*RAD;
      x.push(radius*Math.cos(latitude)*Math.cos(longitude));
      y.push(radius*Math.cos(latitude)*Math.sin(longitude));
      z.push(radius*Math.sin(latitude));
    }
    appendSeparated(terminator3d,x,y,z);
    appendSeparated(terminatorMap,segment.lon,segment.lat);
  }
  for (const polygon of nightMapPolygons(sun,{longitudeStep:4,latitudeLimit:90})) {
    appendSeparated(nightMap,polygon.lon,polygon.lat,undefined,NaN);
  }
  return {
    terminator3d,
    sun3d:{x:[R_EARTH*1.025*sun[0]],y:[R_EARTH*1.025*sun[1]],z:[R_EARTH*1.025*sun[2]]},
    terminatorMap,
    sunMap:{x:[subsolar.longitude],y:[subsolar.latitude]},
    nightMap,
  };
}
