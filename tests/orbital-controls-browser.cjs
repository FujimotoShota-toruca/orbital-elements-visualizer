/** Verify the real controls against an independent Kepler/basis reference.
 * Start the server, then run node tests/orbital-controls-browser.cjs.
 * Optional: PLAYWRIGHT_MODULES, CHROME_PATH, BASE_URL, ARTIFACT_DIR.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
let chromium;
try { ({chromium} = require('playwright')); }
catch(error) {
  if(!process.env.PLAYWRIGHT_MODULES)throw error;
  ({chromium} = require(path.resolve(process.env.PLAYWRIGHT_MODULES)));
}
const base = process.env.BASE_URL || 'http://127.0.0.1:4173/';
const output = path.resolve(process.env.ARTIFACT_DIR || '.test-artifacts/orbital-controls');
const keys = ['a','e','i','raan','argp','M0','hours','dt'];
const increments = {a:10,e:.001,i:.1,raan:.5,argp:.5,M0:1,hours:.2,dt:5};
const MU = 398600.4418, RE = 6378.137, OMEGA = 7.2921159e-5, RAD = Math.PI/180;
const checks = [], records = [], errors = [];
let browser, page, step='launch', maxPositionErrorKm=0, maxAngularErrorDeg=0;

function close(actual,expected,label,tolerance=2e-7) {
  assert(Number.isFinite(actual) && Math.abs(actual-expected)<=tolerance,
    `${label}: actual ${actual}, expected ${expected}, tolerance ${tolerance}`);
}
function angleError(left,right) { return ((left-right+540)%360)-180; }

// Bisection, not the app's Newton solver. Closed-form P/Q vectors avoid its
// matrix multiplication code and test the signs/order of all three rotations.
function reference(elements,time) {
  const mean=((elements.M0*RAD+Math.sqrt(MU/elements.a**3)*time)%(2*Math.PI)+2*Math.PI)%(2*Math.PI);
  let lo=0,hi=2*Math.PI;
  for(let iteration=0;iteration<80;iteration++) {
    const middle=(lo+hi)/2;
    if(middle-elements.e*Math.sin(middle)<mean)lo=middle;else hi=middle;
  }
  const E=(lo+hi)/2, r=elements.a*(1-elements.e*Math.cos(E));
  const nu=2*Math.atan2(Math.sqrt(1+elements.e)*Math.sin(E/2),Math.sqrt(1-elements.e)*Math.cos(E/2));
  const node=elements.raan*RAD,inc=elements.i*RAD,u=elements.argp*RAD+nu;
  const eci=[r*(Math.cos(node)*Math.cos(u)-Math.sin(node)*Math.sin(u)*Math.cos(inc)),
    r*(Math.sin(node)*Math.cos(u)+Math.cos(node)*Math.sin(u)*Math.cos(inc)),
    r*Math.sin(u)*Math.sin(inc)];
  const c=Math.cos(OMEGA*time),s=Math.sin(OMEGA*time);
  const ecef=[c*eci[0]+s*eci[1],-s*eci[0]+c*eci[1],eci[2]];
  return {eci,ecef,lon:Math.atan2(ecef[1],ecef[0])/RAD,
    lat:Math.asin(ecef[2]/r)/RAD,alt:r-RE,nu:nu/RAD};
}
async function ready() {
  await page.waitForFunction(()=>{
    const error=document.getElementById('error-message');
    if(error && !error.hidden)throw new Error(error.textContent);
    return document.getElementById('visualization')?.getAttribute('aria-busy')==='false';
  },null,{timeout:60000});
}
async function number(key,value) {
  await page.locator(`#${key}`).fill(String(value));
  await page.locator(`#${key}`).press('Enter');await ready();
}
async function numbers(values) {
  await page.evaluate(values=>{
    for(const [id,value]of Object.entries(values)) {
      const input=document.getElementById(id);input.value=value;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.getElementById(Object.keys(values).at(-1)).dispatchEvent(new Event('change',{bubbles:true}));
  },values);await ready();
}
async function view(id,checked) {await page.locator(`#show-${id}`).setChecked(checked);await ready();}
async function snapshot() {
  return page.evaluate(keys=>{
    const values=Object.fromEntries(keys.map(key=>[key,Number(document.getElementById(key).value)]));
    const map=document.getElementById('plot-map'),index=Number(document.getElementById('time-index').value);
    const track=map.data[1].x.map((x,index)=>[x,map.data[1].y[index]]).filter(point=>point[0]!==null);
    const count=track.length,samples=[...new Set([0,1,Math.floor(count/3),Math.floor(count/2),count-1])].filter(index=>index<count);
    const views={};
    for(const id of ['eci','ecef']) {
      if(!document.getElementById(`show-${id}`).checked)continue;
      const graph=document.getElementById(`plot-${id}`),data=graph.data;
      views[id]={count:data[2].x.length,marker:[data[3].x[0],data[3].y[0],data[3].z[0]],
        samples:samples.map(index=>({index,position:[data[2].x[index],data[2].y[index],data[2].z[index]]})),
        noWebgl:graph.querySelectorAll('.no-webgl').length};
    }
    return {values,ranges:Object.fromEntries(keys.map(key=>[key,Number(document.getElementById(`range-${key}`).value)])),
      index,indexNumber:Number(document.getElementById('time-index-number').value),indexMax:Number(document.getElementById('time-index').max),
      count,marker:[map.data[7].x[0],map.data[7].y[0]],samples:samples.map(index=>({index,position:track[index]})),views,
      period:Number(document.getElementById('metric-period').textContent),timeReadout:document.getElementById('time-readout').textContent};
  },keys);
}
function verify(current,label) {
  const values=current.values,end=Math.trunc(values.hours*3600),count=Math.max(2,Math.floor(end/values.dt)+1);
  assert.equal(current.count,count,`${label} orbit sample count`);assert.equal(current.indexMax,count-1);
  assert.equal(current.index,current.indexNumber,`${label} time controls disagree`);
  for(const key of keys)close(current.ranges[key],values[key],`${label} range ${key}`,1e-10);
  const time=end*current.index/(count-1),expected=reference(values,time);
  for(const [view,actual]of Object.entries(current.views)) {
    assert.equal(actual.count,count);assert.equal(actual.noWebgl,0,`${label} WebGL fallback in ${view}`);
    for(let axis=0;axis<3;axis++) {
      const error=Math.abs(actual.marker[axis]-expected[view][axis]);maxPositionErrorKm=Math.max(maxPositionErrorKm,error);
      close(actual.marker[axis],expected[view][axis],`${label} ${view} selected marker ${axis}`);
    }
    for(const sample of actual.samples) {
      const position=reference(values,end*sample.index/(count-1))[view];
      position.forEach((value,axis)=>{maxPositionErrorKm=Math.max(maxPositionErrorKm,Math.abs(sample.position[axis]-value));close(sample.position[axis],value,`${label} ${view} path ${sample.index}.${axis}`);});
    }
  }
  const checkMap=(actual,expected,label)=>{
    const longitudeError=angleError(actual[0],expected.lon),latitudeError=actual[1]-expected.lat;
    maxAngularErrorDeg=Math.max(maxAngularErrorDeg,Math.abs(longitudeError),Math.abs(latitudeError));
    close(longitudeError,0,`${label} longitude`,2e-9);close(latitudeError,0,`${label} latitude`,2e-9);
  };
  checkMap(current.marker,expected,`${label} map selected marker`);
  for(const sample of current.samples)checkMap(sample.position,reference(values,end*sample.index/(count-1)),`${label} map path ${sample.index}`);
  close(current.period,2*Math.PI*Math.sqrt(values.a**3/MU)/60,`${label} period`,.051);
  return {label,values,index:current.index,time,expectedMarker:expected,views:Object.keys(current.views)};
}
async function group(name,work){step=name;await work();checks.push(name);console.log(`[orbital-controls] ${name}`);}

async function run() {
  await fs.mkdir(output,{recursive:true});
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  page=await browser.newPage({viewport:{width:1600,height:1000}});page.setDefaultTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base,{waitUntil:'networkidle'});await ready();
  await group('initial M0=0 is evaluated at the selected 5400-second time, not at the epoch',async()=>{
    const initial=await snapshot();assert.equal(initial.values.M0,0);assert.equal(initial.index,90);
    const record=verify(initial,'initial defaults');close(record.time,5400,'default selected time');records.push(record);
    assert(Math.abs(record.expectedMarker.nu)>1,'The selected marker is not the initial perigee at t=0');
  });
  await group('all eight real range controls update the matching input and orbit; numerical inputs synchronize back',async()=>{
    await view('eci',false);await view('ecef',false);
    await number('time-index-number',0);
    await numbers({a:12000,e:.25,i:43,raan:27,argp:38,M0:21,hours:.2,dt:60});
    for(const key of keys) {
      const before=await snapshot(),slider=page.locator(`#range-${key}`);
      await slider.press('ArrowRight');await ready();const after=await snapshot();
      close(after.values[key],before.values[key]+increments[key],`${key} ArrowRight`,1e-9);
      for(const other of keys.filter(other=>other!==key))close(after.values[other],before.values[other],`${key} unexpectedly changed ${other}`,1e-9);
      records.push(verify(after,`${key} range ArrowRight`));
      await slider.press('ArrowLeft');await ready();const restored=await snapshot();
      close(restored.values[key],before.values[key],`${key} ArrowLeft`,1e-9);verify(restored,`${key} range ArrowLeft`);
    }
    for(const key of keys.slice(0,6)) {
      const before=await snapshot(),slider=page.locator(`#range-${key}`);
      await page.evaluate(key=>{
        window.orbitControlPointerRaw=null;
        document.getElementById(`range-${key}`).addEventListener('input',event=>{
          window.orbitControlPointerRaw=Number(event.target.value);
        },{capture:true,once:true});
      },key);
      await slider.scrollIntoViewIfNeeded();const box=await slider.boundingBox();
      await page.mouse.click(box.x+box.width*.35,box.y+box.height/2);await ready();
      const actual=await snapshot(),raw=await page.evaluate(()=>window.orbitControlPointerRaw);
      assert(Number.isFinite(raw),`${key} pointer did not emit a real input event`);
      assert.notEqual(actual.values[key],before.values[key],`${key} pointer did not move the control`);
      for(const other of keys.filter(other=>other!==key))close(actual.values[other],before.values[other],`${key} pointer unexpectedly changed ${other}`,1e-9);
      records.push({...verify(actual,`${key} pointer click`),rawPointerValue:raw});
    }
    const numerical={a:12345.6,e:.12345,i:34.567,raan:210.12,argp:71.234,M0:89.123,hours:.23,dt:55};
    for(const [key,value]of Object.entries(numerical)) {
      await number(key,value);const actual=await snapshot();close(actual.values[key],value,`${key} numerical input`,1e-9);
      records.push(verify(actual,`${key} numerical input`));
    }
  });
  await group('M0 moves orbital phase correctly at t=0 and nonzero time in both 3D frames and the map',async()=>{
    await numbers({a:12000,e:.4,i:0,raan:0,argp:0,M0:0,hours:.2,dt:60});
    await view('eci',true);await view('ecef',true);await number('time-index-number',0);
    const anomalies=[];
    for(const M0 of [0,90,180,360]) {
      await number('M0',M0);const actual=await snapshot(),record=verify(actual,`M0=${M0} at t=0`);records.push(record);
      const trueAnomaly=Math.atan2(actual.views.eci.marker[1],actual.views.eci.marker[0])/RAD;
      anomalies.push({M0,trueAnomaly,position:actual.views.eci.marker});
      if(M0===0 || M0===180)close(Math.hypot(...actual.views.eci.marker),12000*(M0===0?.6:1.4),`M0=${M0} peri/apogee radius`);
      if(M0===90)assert(Math.abs(trueAnomaly-90)>30,'An eccentric orbit must not treat mean anomaly as true anomaly');
    }
    anomalies[0].position.forEach((value,axis)=>close(anomalies[3].position[axis],value,'M0=360 closes to M0=0'));
    await number('M0',90);await number('time-index-number',3);records.push(verify(await snapshot(),'M0=90 at t=180'));
    await page.locator('#time-index').press('ArrowRight');await ready();
    const later=await snapshot();assert(later.index>3,'Time slider did not advance');records.push(verify(later,'selected time range ArrowRight'));
    await page.screenshot({path:path.join(output,'m0-eccentric.png'),fullPage:true});
    await fs.writeFile(path.join(output,'m0-cases.json'),JSON.stringify(anomalies,null,2));
  });
  assert.deepEqual(errors,[],'Browser JavaScript errors');
  const result={status:'passed',url:base,checks,maxPositionErrorKm,maxAngularErrorDeg,records};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({status:result.status,checks,maxPositionErrorKm,maxAngularErrorDeg,records:records.length}));
}
run().catch(async error=>{
  console.error(error);await fs.mkdir(output,{recursive:true});
  if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});
  await fs.writeFile(path.join(output,'failure.json'),JSON.stringify({step,error:String(error),errors,state:page?await snapshot().catch(()=>null):null},null,2));process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();});
