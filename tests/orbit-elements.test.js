import assert from 'node:assert/strict';
import test from 'node:test';
import { MU_EARTH, propagateOrbit } from '../src/orbit.js';

const RAD = Math.PI / 180;
const TAU = 2 * Math.PI;
const base = {a:16000,e:.35,i:63,raan:37,argp:48,M0:27,hours:6,dt:60};
const dot = (a,b) => a.reduce((sum,value,index) => sum+value*b[index],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = vector => Math.hypot(...vector);
function close(actual,expected,label,tolerance=2e-8) {
  assert(Number.isFinite(actual) && Math.abs(actual-expected)<=tolerance,
    `${label}: ${actual} != ${expected} (tolerance ${tolerance})`);
}
function closeVector(actual,expected,label) {
  actual.forEach((value,index) => close(value,expected[index],`${label}[${index}]`));
}

// Construct an orbital frame geometrically from its ascending node and normal.
// This does not reuse the production Euler matrices or its Newton solver.
function frame(elements) {
  const {i,raan,argp}=elements;
  const ascendingNode=[Math.cos(raan*RAD),Math.sin(raan*RAD),0];
  const normal=[Math.sin(i*RAD)*Math.sin(raan*RAD),-Math.sin(i*RAD)*Math.cos(raan*RAD),Math.cos(i*RAD)];
  const transverse=cross(normal,ascendingNode);
  const perigee=ascendingNode.map((value,index)=>value*Math.cos(argp*RAD)+transverse[index]*Math.sin(argp*RAD));
  return {normal,perigee,quadrature:cross(normal,perigee)};
}
function referencePosition(elements,time) {
  const {a,e,M0}=elements;
  const mean=((M0*RAD+Math.sqrt(MU_EARTH/a**3)*time)%TAU+TAU)%TAU;
  let low=0,high=TAU;
  // E-e*sin(E) is monotonic for every supported elliptic orbit.
  for(let iteration=0;iteration<70;iteration++) {
    const middle=(low+high)/2;
    if(middle-e*Math.sin(middle)<mean)low=middle;else high=middle;
  }
  const eccentric=(low+high)/2;
  const trueAnomaly=2*Math.atan2(Math.sqrt(1+e)*Math.sin(eccentric/2),Math.sqrt(1-e)*Math.cos(eccentric/2));
  const radius=a*(1-e*e)/(1+e*Math.cos(trueAnomaly));
  const {perigee,quadrature}=frame(elements);
  return perigee.map((value,index)=>radius*(value*Math.cos(trueAnomaly)+quadrature[index]*Math.sin(trueAnomaly)));
}

test('all six elements agree with a geometric frame and an independent bracketed Kepler solution',t=>{
  const changes=[{}, {a:6578}, {a:50000}, {e:0}, {e:.799}, {e:.8}, {e:.9},
    {i:0}, {i:90}, {i:180}, {raan:0}, {raan:360}, {argp:0}, {argp:360},
    {M0:0}, {M0:90}, {M0:180}, {M0:270}, {M0:360}];
  let maximumError=0,comparisons=0;
  for(const change of changes) {
    const elements={...base,...change},orbit=propagateOrbit(elements);
    for(const index of [0,1,7,90,180,360]) {
      const reference=referencePosition(elements,orbit.times[index]);
      maximumError=Math.max(maximumError,norm(orbit.eci[index].map((value,axis)=>value-reference[axis])));
      comparisons++;
      closeVector(orbit.eci[index],reference,`${JSON.stringify(change)} t=${orbit.times[index]}`);
    }
  }
  t.diagnostic(`${comparisons} independent reference positions: maximum 3D error ${maximumError.toExponential(3)} km`);
});

test('a changes the physical size and Keplerian period, while e sets perigee and apogee distances',()=>{
  const at = changes => propagateOrbit({...base,...changes}).eci[0];
  const first=at({a:10000}),second=at({a:20000});
  closeVector(second,first.map(value=>2*value),'doubling a doubles initial position');
  const circularPhase = a => {
    const position=propagateOrbit({...base,a,e:0,i:0,raan:0,argp:0,M0:0}).eci[1];
    return Math.atan2(position[1],position[0]);
  };
  close(circularPhase(10000)/circularPhase(20000),Math.sqrt(8),'observed circular phase rates follow a^(-3/2)',1e-13);
  for(const e of [0,.001,.4,.9]) {
    const perigee=at({e,M0:0}),apogee=at({e,M0:180});
    close(norm(perigee),base.a*(1-e),`perigee e=${e}`);
    close(norm(apogee),base.a*(1+e),`apogee e=${e}`);
    close(norm(apogee)-norm(perigee),2*base.a*e,`focus displacement e=${e}`);
  }
});

test('i inclines the plane about the ascending node and positive RAAN rotates it eastward',()=>{
  for(const i of [0,30,90,120,180]) {
    const elements={...base,i,argp:0,M0:0};
    const node=propagateOrbit(elements).eci[0];
    closeVector(node,[base.a*(1-base.e)*Math.cos(base.raan*RAD),base.a*(1-base.e)*Math.sin(base.raan*RAD),0],`node is fixed for i=${i}`);
    const orbit=propagateOrbit({...elements,argp:base.argp,M0:base.M0});
    for(const position of orbit.eci)close(dot(frame(elements).normal,position),0,`plane normal i=${i}`);
  }
  const before=propagateOrbit(base),delta=41*RAD;
  const after=propagateOrbit({...base,raan:base.raan+41});
  before.eci.forEach((position,index)=>closeVector(after.eci[index],
    [Math.cos(delta)*position[0]-Math.sin(delta)*position[1],Math.sin(delta)*position[0]+Math.cos(delta)*position[1],position[2]],
    'RAAN rotates the complete orbit about inertial +z'));
});

test('argument of perigee rotates the eccentric ellipse within the same orbital plane',()=>{
  const {normal,perigee}=frame(base);
  const orbit=propagateOrbit(base),delta=73*RAD;
  const changed=propagateOrbit({...base,argp:base.argp+73});
  orbit.eci.forEach((position,index)=>{
    const transverse=cross(normal,position);
    const expected=position.map((value,axis)=>Math.cos(delta)*value+Math.sin(delta)*transverse[axis]);
    closeVector(changed.eci[index],expected,'in-plane perigee rotation');
    close(dot(normal,changed.eci[index]),0,'plane unchanged');
    close(norm(position),norm(changed.eci[index]),'radial history unchanged');
  });
  const start=propagateOrbit({...base,M0:0}).eci[0];
  closeVector(start,perigee.map(value=>base.a*(1-base.e)*value),'M0=0 locates perigee');
});

test('M0 is mean anomaly at t=0, not true anomaly on an eccentric ellipse',()=>{
  const elements={...base,e:.5,i:0,raan:0,argp:0};
  for(const M0 of [0,30,90,180,270,360]) {
    const [x,y]=propagateOrbit({...elements,M0}).eci[0];
    const eccentric=Math.atan2(y/(elements.a*Math.sqrt(1-elements.e**2)),x/elements.a+elements.e);
    const recoveredMean=((eccentric-elements.e*Math.sin(eccentric))%TAU+TAU)%TAU;
    const expected=(M0*RAD)%TAU;
    const difference=Math.atan2(Math.sin(recoveredMean-expected),Math.cos(recoveredMean-expected));
    close(difference,0,`mean anomaly recovered for M0=${M0}`,1e-13);
  }
  const position=propagateOrbit({...elements,M0:90}).eci[0];
  const trueDegrees=Math.atan2(position[1],position[0])/RAD;
  close(trueDegrees,140.1776126294262,'M0=90 degrees, e=.5 means true anomaly about 140.18 degrees',1e-9);
  assert(Math.abs(trueDegrees-90)>50,'An eccentric orbit must not interpret M0 as a geometric polar angle');
});

test('M0 shifts the satellite forward/backward in time on the same conic and wraps at 360 degrees',()=>{
  const original=propagateOrbit(base),samples=7;
  const deltaMean=Math.sqrt(MU_EARTH/base.a**3)*base.dt*samples/RAD;
  const advanced=propagateOrbit({...base,M0:base.M0+deltaMean});
  const delayed=propagateOrbit({...base,M0:base.M0-deltaMean});
  for(let index=0;index<original.times.length-samples;index++) {
    closeVector(advanced.eci[index],original.eci[index+samples],'positive M0 advances orbital phase');
    closeVector(delayed.eci[index+samples],original.eci[index],'negative M0 delays orbital phase');
  }
  const wrapped=propagateOrbit({...base,M0:base.M0+360});
  const {normal,perigee}=frame(base);
  for(let index=0;index<original.times.length;index++) {
    closeVector(wrapped.eci[index],original.eci[index],'M0 periodicity');
    const position=advanced.eci[index],radius=norm(position);
    close(dot(normal,position),0,'M0 preserves the orbital plane');
    close(radius,base.a*(1-base.e**2)/(1+base.e*dot(position,perigee)/radius),'M0 preserves the eccentric conic');
  }
});
