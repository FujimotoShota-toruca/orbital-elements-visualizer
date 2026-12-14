import test from 'node:test';
import assert from 'node:assert/strict';
import { OMEGA_EARTH, R_EARTH } from '../src/orbit.js';
import { SEASONS, sunDirectionEci, sunDirectionEcef, solarCosine, daylightIntensity,
  subsolarPoint, nightLatitudeInterval, nightMapPolygons, terminatorSegments, isInEarthShadow,
  classifyIllumination, R_SUN, AU } from '../src/solar.js';
import { ORBIT_STYLES, buildOrbitPaths, illuminationTraces } from '../src/scene-content.js';

const RAD = Math.PI/180;
const close = (actual,expected,tolerance=1e-10) => assert(Math.abs(actual-expected) <= tolerance,`${actual} differs from ${expected}`);
const normal = (longitude,latitude) => [Math.cos(latitude*RAD)*Math.cos(longitude*RAD),Math.cos(latitude*RAD)*Math.sin(longitude*RAD),Math.sin(latitude*RAD)];

test('seasonal solar declinations and ECI/ECEF use consistent geographic signs', () => {
  for (const season of Object.values(SEASONS)) {
    const sun = sunDirectionEci(season.declinationDeg);
    close(Math.hypot(...sun),1);
    close(subsolarPoint(sun).latitude,season.declinationDeg);
    close(subsolarPoint(sun).longitude,0);
  }
  const quarterRotation = Math.PI/(2*OMEGA_EARTH);
  const sun = sunDirectionEcef(0,quarterRotation);
  close(sun[0],0); close(sun[1],-1); close(sun[2],0);
  close(subsolarPoint(sun).longitude,-90);
  assert.deepEqual(sunDirectionEci(0),[1,0,0]);
});

test('equinox has equal day and night while solstices select the correct polar day', () => {
  const equinox = sunDirectionEci(0);
  close(solarCosine(normal(0,0),equinox),1);
  close(solarCosine(normal(180,0),equinox),-1);
  close(solarCosine(normal(90,30),equinox),0);
  assert(solarCosine(normal(0,90),sunDirectionEci(23.44)) > 0);
  assert(solarCosine(normal(0,-90),sunDirectionEci(23.44)) < 0);
  assert(solarCosine(normal(0,90),sunDirectionEci(-23.44)) < 0);
  assert(solarCosine(normal(0,-90),sunDirectionEci(-23.44)) > 0);
  close(daylightIntensity(1),1); close(daylightIntensity(-1),.12); close(daylightIntensity(.5),.56);
});

test('meridian night intervals include polar night and exclude polar day', () => {
  const summer = sunDirectionEci(23.44);
  const noon = nightLatitudeInterval(0,summer), midnight = nightLatitudeInterval(180,summer);
  close(noon[0],-90); close(noon[1],-66.56);
  close(midnight[0],-90); close(midnight[1],66.56);
  const winter = nightLatitudeInterval(0,sunDirectionEci(-23.44));
  close(winter[0],66.56); close(winter[1],90);
  assert.equal(nightLatitudeInterval(0,sunDirectionEci(0)),null);
  assert.deepEqual(nightLatitudeInterval(180,sunDirectionEci(0)),[-90,90]);
});

test('night-map polygons stay on their longitude band and cover the correct half of the equinox map', () => {
  const polygons = nightMapPolygons(sunDirectionEci(0,.371));
  let totalWidth = 0;
  for (const polygon of polygons) {
    assert.equal(polygon.lon.length,5); assert.equal(polygon.lat.length,5);
    assert.equal(polygon.lon[0],polygon.lon.at(-1)); assert.equal(polygon.lat[0],polygon.lat.at(-1));
    assert(polygon.lon.every(value=>value>=-180 && value<=180));
    assert(polygon.lat.every(value=>value>=-85 && value<=85));
    const left = Math.min(...polygon.lon), right = Math.max(...polygon.lon);
    assert(right-left <= 4+1e-9);
    assert(solarCosine(normal((left+right)/2,0),sunDirectionEci(0,.371)) < 0);
    totalWidth += right-left;
  }
  close(totalWidth,180);
  for (const declination of [-23.44,23.44]) {
    const sun = sunDirectionEci(declination,2.9);
    for (const polygon of nightMapPolygons(sun)) {
      for (let index=0;index<polygon.lon.length;index++) {
        assert(solarCosine(normal(polygon.lon[index],polygon.lat[index]),sun) <= 1e-10,'Night polygon vertex lies on the daylight side');
      }
    }
  }
});

test('terminator points lie on the solar horizon without dateline or pole shortcuts', () => {
  for (const declination of [-23.44,0,23.44,90,-90]) for (const phase of [0,.19,2.9]) {
    const sun = sunDirectionEci(declination,phase);
    const segments = terminatorSegments(sun);
    assert(segments.length > 0);
    for (const segment of segments) for (let index=0;index<segment.lon.length;index++) {
      close(solarCosine(normal(segment.lon[index],segment.lat[index]),sun),0,1e-9);
      if(index) assert(Math.abs(segment.lon[index]-segment.lon[index-1]) <= 180+1e-9);
    }
  }
});

test('cylindrical Earth shadow distinguishes surface night from a sunlit high-altitude satellite', () => {
  const sun = sunDirectionEci(0);
  assert(isInEarthShadow([-R_EARTH-500,0,0],sun));
  assert(!isInEarthShadow([R_EARTH+500,0,0],sun));
  assert(!isInEarthShadow([-R_EARTH-500,R_EARTH+1,0],sun));
  assert(isInEarthShadow([-R_EARTH-500,R_EARTH-1,0],sun));
  assert(!isInEarthShadow([-R_EARTH-500,R_EARTH,0],sun),'A tangent ray does not enter the cylindrical umbra');
  assert(isInEarthShadow([-R_EARTH-500,0,0],[10,0,0]),'Sun direction magnitude does not change eclipse classification');
});

test('finite solar disc distinguishes sunlit, penumbra and umbra at orbital altitudes', () => {
  const sun = [1,0,0];
  assert.equal(classifyIllumination([R_EARTH+500,0,0],sun),'sunlit');
  assert.equal(classifyIllumination([-R_EARTH-500,0,0],sun),'umbra');
  assert.equal(classifyIllumination([0,0,0],sun),'umbra');
  assert.equal(classifyIllumination([R_EARTH,0,0],sun),'umbra');
  for (const distance of [R_EARTH+500,42164]) {
    const limbAngle = Math.asin(R_EARTH/distance);
    const satellite = (angle) => [-distance*Math.cos(angle),distance*Math.sin(angle),0];
    assert.equal(classifyIllumination(satellite(limbAngle-1*RAD),sun),'umbra');
    assert.equal(classifyIllumination(satellite(limbAngle),sun),'penumbra','The solar centre on the geometric Earth limb must be a partial eclipse');
    assert.equal(classifyIllumination(satellite(limbAngle+1*RAD),sun),'sunlit');
    assert.equal(classifyIllumination(satellite(limbAngle),[9,0,0]),'penumbra','Direction magnitude must not change the eclipse');
  }
  assert(!isInEarthShadow([-R_EARTH-500,R_EARTH+1000,0],sun));
  assert.equal(classifyIllumination([-R_EARTH-500,R_EARTH+1000,0],sun),'sunlit','A satellite above the night-side limb can remain sunlit');
  close(Math.asin(R_SUN/AU)/RAD,.26645,.0001);
});

test('illumination paths share transition samples and never join map runs across the dateline', () => {
  const radius = R_EARTH+500, limb = Math.asin(R_EARTH/radius);
  const positions = [[radius,0,0],[-radius,0,0],[-radius*Math.cos(limb),radius*Math.sin(limb),0],[radius,0,0]];
  const orbit = {eci:positions,ecef:positions,lon:[179,-179,-150,0],lat:[0,0,0,0]};
  const paths = buildOrbitPaths(orbit,[1,0,0]);
  assert.deepEqual(paths.states,['sunlit','umbra','penumbra','sunlit']);
  assert.deepEqual(ORBIT_STYLES.umbra,{color:'#7c3aed',dash:'dot'});
  close(paths.eci.sunlit.x[1],positions[1][0]);
  close(paths.eci.umbra.x[0],positions[1][0]);
  close(paths.eci.umbra.x.at(-1),positions[2][0]);
  close(paths.eci.penumbra.x[0],positions[2][0]);
  assert(paths.eci.sunlit.x.includes(null),'Separate sunlit runs must stay separate');
  for (const coordinates of Object.values(paths.map)) {
    for (let index=1;index<coordinates.x.length;index++) {
      if (coordinates.x[index] !== null && coordinates.x[index-1] !== null) {
        assert(Math.abs(coordinates.x[index]-coordinates.x[index-1]) <= 180);
      }
    }
  }
});

test('scene illumination geometry follows the solar plane and covers polar map limits', () => {
  const traces = illuminationTraces([1,0,0]);
  assert.deepEqual(traces.sunMap,{x:[0],y:[0]});
  close(traces.sun3d.x[0],R_EARTH*1.025);
  for (let index=0;index<traces.terminator3d.x.length;index++) {
    if (traces.terminator3d.x[index] === null) continue;
    close(traces.terminator3d.x[index],0,1e-9);
    close(Math.hypot(traces.terminator3d.x[index],traces.terminator3d.y[index],traces.terminator3d.z[index]),R_EARTH*1.001,1e-8);
  }
  assert(traces.nightMap.x.some(Number.isNaN));
  assert(traces.nightMap.y.includes(90) && traces.nightMap.y.includes(-90));
  const summer = illuminationTraces(sunDirectionEci(23.44));
  close(summer.sunMap.y[0],23.44);
});
