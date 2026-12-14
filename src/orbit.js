/** Two-body orbital propagation. Distances are km, time is s, inputs are deg. */
export const MU_EARTH = 398600.4418;
export const R_EARTH = 6378.137;
export const OMEGA_EARTH = 7.2921159e-5;

const TAU = 2 * Math.PI;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function positiveModulo(value, period) {
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder === 0 ? 0 : remainder;
}

/** Match the original NumPy solver, including its array-wide convergence check. */
export function keplerEFromM(meanAnomalies, eccentricity, tolerance = 1e-10, iterations = 30) {
  const normalized = Array.from(meanAnomalies, (value) => positiveModulo(value, TAU));
  if (eccentricity < 1e-12) return normalized;
  const anomalies = normalized.map((value) => eccentricity < 0.8 ? value : Math.PI);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let maximumChange = 0;
    for (let index = 0; index < anomalies.length; index += 1) {
      const anomaly = anomalies[index];
      const residual = anomaly - eccentricity * Math.sin(anomaly) - normalized[index];
      const derivative = 1 - eccentricity * Math.cos(anomaly);
      const change = -residual / derivative;
      anomalies[index] = anomaly + change;
      maximumChange = Math.max(maximumChange, Math.abs(change));
    }
    if (maximumChange < tolerance) break;
  }
  return anomalies;
}

function multiplyMatrices(left, right) {
  return left.map((row) => right[0].map((_, column) => {
    let value = 0;
    for (let index = 0; index < 3; index += 1) value += row[index] * right[index][column];
    return value;
  }));
}

function perifocalToEci(inclination, raan, argumentOfPerigee) {
  const cO = Math.cos(raan);
  const sO = Math.sin(raan);
  const ci = Math.cos(inclination);
  const si = Math.sin(inclination);
  const co = Math.cos(argumentOfPerigee);
  const so = Math.sin(argumentOfPerigee);
  const raanRotation = [[cO, -sO, 0], [sO, cO, 0], [0, 0, 1]];
  const inclinationRotation = [[1, 0, 0], [0, ci, -si], [0, si, ci]];
  const perigeeRotation = [[co, -so, 0], [so, co, 0], [0, 0, 1]];
  return multiplyMatrices(multiplyMatrices(raanRotation, inclinationRotation), perigeeRotation);
}

/**
 * Preserve the Python app's endpoint-inclusive linspace. dt determines the
 * sample count; the actual spacing may differ if the interval is indivisible.
 */
export function makeTimes(hours, dt) {
  const end = Math.trunc(hours * 3600);
  const count = Math.max(2, Math.floor(end / dt) + 1);
  const step = end / (count - 1);
  return Array.from({ length: count }, (_, index) => index === count - 1 ? end : index * step);
}

/**
 * @param {{a:number,e:number,i:number,raan:number,argp:number,M0:number,hours:number,dt:number}} elements
 * @returns {{times:number[],eci:number[][],ecef:number[][],lat:number[],lon:number[],alt:number[]}}
 */
export function propagateOrbit(elements) {
  for (const key of ["a", "e", "i", "raan", "argp", "M0", "hours", "dt"]) {
    if (!Number.isFinite(elements[key])) throw new TypeError(`${key} must be a finite number`);
  }
  const { a, e, i, raan, argp, M0, hours, dt } = elements;
  if (a <= 0) throw new RangeError("a must be positive");
  if (e < 0 || e >= 1) throw new RangeError("e must satisfy 0 <= e < 1");
  if (hours <= 0 || dt <= 0 || !Number.isInteger(dt)) {
    throw new RangeError("hours must be positive and dt must be a positive integer");
  }

  const times = makeTimes(hours, dt);
  const meanMotion = Math.sqrt(MU_EARTH / a ** 3);
  const anomalies = keplerEFromM(times.map((time) => M0 * DEG2RAD + meanMotion * time), e);
  const rotation = perifocalToEci(i * DEG2RAD, raan * DEG2RAD, argp * DEG2RAD);
  const eccentricityFactor = Math.sqrt(1 - e ** 2);
  const eci = [];
  const ecef = [];
  const lat = [];
  const lon = [];
  const alt = [];

  for (let index = 0; index < times.length; index += 1) {
    const perifocalX = a * (Math.cos(anomalies[index]) - e);
    const perifocalY = a * eccentricityFactor * Math.sin(anomalies[index]);
    const position = rotation.map((row) => row[0] * perifocalX + row[1] * perifocalY);
    eci.push(position);

    // theta0 = 0, matching the educational Python model (no date-based GMST).
    const theta = OMEGA_EARTH * times[index];
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const [x, y, z] = [
      c * position[0] + s * position[1],
      -s * position[0] + c * position[1],
      position[2],
    ];
    ecef.push([x, y, z]);
    lat.push(Math.atan2(z, Math.sqrt(x ** 2 + y ** 2)) * RAD2DEG);
    const longitude = Math.atan2(y, x) * RAD2DEG;
    lon.push(positiveModulo(longitude + 180, 360) - 180);
    alt.push(Math.sqrt(x ** 2 + y ** 2 + z ** 2) - R_EARTH);
  }

  return { times, eci, ecef, lat, lon, alt };
}
