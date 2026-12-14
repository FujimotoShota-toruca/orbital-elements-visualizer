import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MU_EARTH, R_EARTH, OMEGA_EARTH, keplerEFromM, makeTimes, propagateOrbit,
} from "../src/orbit.js";

const defaults = { a: 6878, e: 0.001, i: 51.6, raan: 0, argp: 0, M0: 0, hours: 6, dt: 60 };
const close = (actual, expected, tolerance, label = "value") => {
  assert.ok(Number.isFinite(actual), `${label} is finite`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, received ${actual}, tolerance ${tolerance}`);
};
const norm = (position) => Math.sqrt(position.reduce((sum, value) => sum + value ** 2, 0));
const angleDifference = (left, right) => ((left - right + 540) % 360) - 180;

test("equatorial circular orbit matches analytic positions, period and altitude", () => {
  const a = 7000;
  const period = 2 * Math.PI * Math.sqrt(a ** 3 / MU_EARTH);
  const orbit = propagateOrbit({ ...defaults, a, e: 0, i: 0, hours: 4, dt: 45 });
  const n = 2 * Math.PI / period;
  orbit.times.forEach((time, index) => {
    close(orbit.eci[index][0], a * Math.cos(n * time), 1e-8, "circular x");
    close(orbit.eci[index][1], a * Math.sin(n * time), 1e-8, "circular y");
    close(orbit.eci[index][2], 0, 1e-10, "equatorial z");
    close(orbit.alt[index], a - R_EARTH, 1e-8, "constant circular altitude");
    close(norm(orbit.ecef[index]), a, 1e-8, "Earth rotation preserves radius");
  });
  const anomalies = keplerEFromM([0, n * period, n * period / 4], 0);
  close(Math.cos(anomalies[1]), 1, 1e-14, "one-period return");
  close(Math.sin(anomalies[2]), 1, 1e-14, "quarter-period y");
});

test("ECI to ECEF rotates longitude westward by the Earth rotation angle", () => {
  const orbit = propagateOrbit({ ...defaults, a: 7000, e: 0, i: 0, hours: 3, dt: 60 });
  orbit.times.forEach((time, index) => {
    const inertialLongitude = Math.atan2(orbit.eci[index][1], orbit.eci[index][0]) * 180 / Math.PI;
    const expected = inertialLongitude - OMEGA_EARTH * time * 180 / Math.PI;
    close(angleDifference(orbit.lon[index], expected), 0, 1e-10, "westward rotation");
    close(orbit.lat[index], 0, 1e-10, "equatorial latitude");
  });
});

test("elliptic orbit starts at the expected perigee and reaches the analytic apogee", () => {
  const a = 10000;
  const e = 0.5;
  const period = 2 * Math.PI * Math.sqrt(a ** 3 / MU_EARTH);
  const atPerigee = propagateOrbit({ ...defaults, a, e, i: 0, hours: 0.2, dt: 60 });
  const atApogee = propagateOrbit({ ...defaults, a, e, i: 0, M0: 180, hours: 0.2, dt: 60 });
  close(norm(atPerigee.eci[0]), a * (1 - e), 1e-8, "perigee radius");
  close(norm(atApogee.eci[0]), a * (1 + e), 1e-8, "apogee radius");
  const anomaly = keplerEFromM([Math.sqrt(MU_EARTH / a ** 3) * period / 2], e)[0];
  close(anomaly, Math.PI, 1e-13, "half-period at apogee");
});

test("time sampling preserves the original endpoint-inclusive NumPy behavior", () => {
  const times = makeTimes(0.2, 55);
  assert.equal(times.length, 14);
  assert.equal(times[0], 0);
  assert.equal(times.at(-1), 720);
  close(times[1], 720 / 13, 1e-13);
  assert.deepEqual(makeTimes(0.2, 600), [0, 720]);
  assert.equal(makeTimes(48, 5).length, 34561);
});

test("Newton solver satisfies the Kepler equation across the supported eccentricities", () => {
  const meanAnomalies = [-2 * Math.PI, -0.1, 0, 0.00001, 0.3, Math.PI, 2 * Math.PI - 0.00001];
  for (const e of [0, 0.001, 0.799, 0.8, 0.9]) {
    keplerEFromM(meanAnomalies, e).forEach((eccentricAnomaly, index) => {
      const normalized = ((meanAnomalies[index] % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      close(eccentricAnomaly - e * Math.sin(eccentricAnomaly), normalized, 1e-12, `Kepler e=${e}`);
    });
  }
});

test("invalid non-elliptic inputs fail explicitly", () => {
  for (const change of [{ a: 0 }, { e: 1 }, { e: -0.1 }, { dt: 0 }, { hours: 0 }]) {
    assert.throws(() => propagateOrbit({ ...defaults, ...change }), RangeError);
  }
  assert.throws(() => propagateOrbit({ ...defaults, i: Number.NaN }), TypeError);
});

const reference = JSON.parse(await readFile(new URL("../fixtures/python-reference.json", import.meta.url), "utf8"));
for (const fixture of reference.cases) {
  test(`original Python parity: ${fixture.name}`, () => {
    const actual = propagateOrbit(fixture.elements);
    assert.equal(actual.times.length, fixture.count);
    for (const [field, expected] of Object.entries(fixture.expected)) {
      fixture.indices.forEach((index, sample) => {
        const label = `${fixture.name}/${field}[${index}]`;
        if (field === "eci" || field === "ecef") {
          expected[sample].forEach((value, component) => close(actual[field][index][component], value, 1e-7, label));
        } else if (field === "lon") {
          close(angleDifference(actual.lon[index], expected[sample]), 0, 1e-9, label);
        } else {
          close(actual[field][index], expected[sample], field === "lat" ? 1e-9 : field === "times" ? 1e-10 : 1e-7, label);
        }
      });
    }
  });
}
