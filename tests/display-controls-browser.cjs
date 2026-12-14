/** Independent lighting controls and interchangeable map backgrounds.
 * Start the server, then run node tests/display-controls-browser.cjs.
 * Optional: PLAYWRIGHT_MODULES, PNG_MODULES, CHROME_PATH, BASE_URL, ARTIFACT_DIR.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

function dependency(name, variable) {
  try { return require(name); }
  catch (original) {
    const location = process.env[variable] || process.env.PLAYWRIGHT_MODULES;
    if (!location) throw new Error(`Install ${name} or set ${variable}.`, {cause:original});
    if (name === 'playwright') { try { return require(path.resolve(location)); } catch {} }
    return require(require.resolve(name,{paths:[path.resolve(location),path.dirname(path.resolve(location))]}));
  }
}
const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:4173/');
const output = path.resolve(process.env.ARTIFACT_DIR || '.test-artifacts/display-controls');
const checks = [], errors = [], failures = [], external = [];
let browser, page, step = 'launch';
const close = (actual,expected,label,tolerance=1e-8) => assert(Number.isFinite(actual) && Math.abs(actual-expected)<=tolerance,`${label}: ${actual} != ${expected}`);

async function ready() {
  await page.waitForFunction(() => {
    const alert = document.getElementById('error-message');
    if (alert && !alert.hidden) throw new Error(alert.textContent);
    return document.getElementById('visualization')?.getAttribute('aria-busy') === 'false';
  },null,{timeout:45000});
}
async function checked(id,value) { await page.locator(`#${id}`).setChecked(value); await ready(); }
async function time(value) {
  await page.locator('#time-index-number').fill(String(value));
  await page.locator('#time-index-number').press('Enter');
  await ready();
}
async function snapshot() {
  return page.evaluate(() => {
    const shown = trace => trace.visible !== false && trace.visible !== 'legendonly' && (trace.opacity ?? 1)>0;
    const hash = values => { let result=2166136261;for(const character of JSON.stringify(values)){result^=character.charCodeAt(0);result=Math.imul(result,16777619);}return result>>>0; };
    const views = {};
    for (const view of ['eci','ecef']) {
      const graph=document.getElementById(`plot-${view}`), scene=graph._fullLayout.scene;
      views[view]={
        full:{shown:shown(graph.data[2]),line:{...graph.data[2].line},count:graph.data[2].x.filter(Number.isFinite).length},
        phases:graph.data.slice(4,7).map(trace=>({shown:shown(trace),line:{...trace.line}})),
        terminator:shown(graph.data[7]),sun:shown(graph.data[8]),
        colorHash:hash(graph.data[0].vertexcolor),camera:JSON.parse(JSON.stringify(scene.camera)),
        aspect:{...scene.aspectratio},ranges:['xaxis','yaxis','zaxis'].map(axis=>[...scene[axis].range]),
        square:[(scene.domain.x[1]-scene.domain.x[0])*graph._fullLayout._size.w,(scene.domain.y[1]-scene.domain.y[0])*graph._fullLayout._size.h],
      };
    }
    const map=document.getElementById('plot-map');
    let seamErrors=0,previous;
    for(const longitude of map.data[1].x) {
      if(longitude === null || !Number.isFinite(longitude)){previous=undefined;continue;}
      if(previous !== undefined && Math.abs(longitude-previous)>180)seamErrors++;
      previous=longitude;
    }
    return {views,map:{
      source:map.layout.images?.[0]?.source,imageCount:map.querySelectorAll('image').length,
      full:{shown:shown(map.data[1]),line:{...map.data[1].line}},seamErrors,
      phases:map.data.slice(2,5).map(trace=>({shown:shown(trace),line:{...trace.line}})),
      night:shown(map.data[0]),terminator:shown(map.data[5]),sun:shown(map.data[6]),
      nightHash:hash([map.data[0].x,map.data[0].y]),
      ranges:[[...map._fullLayout.xaxis.range],[...map._fullLayout.yaxis.range]],
      zorders:map.data.map(trace=>trace.zorder ?? 0),
    },samples:Number(document.getElementById('time-index').max)+1};
  });
}
function geometry(actual,expected,label) {
  for(const view of ['eci','ecef']) {
    const current=actual.views[view],before=expected.views[view];
    for(const part of ['eye','center','up'])for(const axis of ['x','y','z'])close(current.camera[part][axis],before.camera[part][axis],`${label} ${view} camera ${part}.${axis}`);
    assert.equal(current.camera.projection.type,before.camera.projection.type);
    rangesEqual(current.ranges,before.ranges,`${label} ${view} ranges`);
    for(const axis of ['x','y','z'])close(current.aspect[axis],1,`${label} ${view} isotropic ${axis}`);
    close(current.square[0],current.square[1],`${label} ${view} square viewport`,1);
  }
}
function rangesEqual(actual,expected,label) {
  for(let axis=0;axis<actual.length;axis++)for(let end=0;end<2;end++)close(actual[axis][end],expected[axis][end],`${label} ${axis}.${end}`);
}
function flags(current,{illumination,shadow,sun}) {
  for(const view of ['eci','ecef']) {
    const graph=current.views[view];
    assert.equal(graph.full.shown,!illumination,`${view} uniform orbit`);
    if(illumination)assert(graph.phases.some(phase=>phase.shown),`${view} phase paths hidden`);
    else {
      assert(graph.phases.every(phase=>!phase.shown),`${view} phase paths reappeared`);
      assert.equal(graph.full.count,current.samples,`${view} uniform orbit lost samples`);
      assert.equal(String(graph.full.line.color).toLowerCase(),'#22c55e');
      assert.equal(graph.full.line.width,4,`${view} uniform orbit width`);
    }
    assert.equal(graph.terminator,shadow,`${view} terminator toggle`);
    assert.equal(graph.sun,sun,`${view} Sun toggle`);
  }
  assert.equal(current.map.full.shown,!illumination,'map uniform orbit');
  if(illumination)assert(current.map.phases.some(phase=>phase.shown));
  else {assert(current.map.phases.every(phase=>!phase.shown));assert.equal(current.map.full.line.width,2,'uniform map orbit width');assert.equal(current.map.seamErrors,0,'uniform map path joins across the dateline');}
  assert.equal(current.map.night,shadow,'map night toggle');
  assert.equal(current.map.terminator,shadow,'map terminator toggle');
  assert.equal(current.map.sun,sun,'map Sun toggle');
}
async function mapImage(expected,name) {
  await page.waitForFunction(expected => {
    const graph=document.getElementById('plot-map'),image=graph.querySelector('image');
    if(!image || !String(graph.layout.images?.[0]?.source).includes(expected))return false;
    const rectangle=image.getBoundingClientRect();return rectangle.width>50 && rectangle.height>20;
  },expected);
  const metadata=await page.evaluate(async()=>{
    const graph=document.getElementById('plot-map');
    const image=new Image();image.src=graph.layout.images[0].source;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    const context=canvas.getContext('2d');context.drawImage(image,0,0);
    const sample=(longitude,latitude)=>({
      x:Math.round(graph._fullLayout.xaxis.l2p(longitude)+graph._fullLayout.xaxis._offset),
      y:Math.round(graph._fullLayout.yaxis.l2p(latitude)+graph._fullLayout.yaxis._offset),
      rgb:Array.from(context.getImageData(Math.floor((longitude+180)/360*(canvas.width-1)),Math.floor((90-latitude)/180*(canvas.height-1)),1,1).data).slice(0,3),
    });
    const swatch=document.createElement('canvas');swatch.width=swatch.height=1;
    const swatchContext=swatch.getContext('2d');swatchContext.fillStyle=graph._fullLayout.paper_bgcolor;swatchContext.fillRect(0,0,1,1);
    return {source:graph.layout.images[0].source,width:image.naturalWidth,height:image.naturalHeight,
      background:Array.from(swatchContext.getImageData(0,0,1,1).data).slice(0,3),
      opacity:graph.layout.images[0].opacity ?? 1,land:sample(20,22),ocean:sample(-30,0)};
  });
  assert(metadata.width>=360 && metadata.height>=180,'Map background failed to decode');
  assert.notDeepEqual(metadata.land.rgb,metadata.ocean.rgb,'Map has no visible land/ocean distinction');
  const {PNG}=dependency('pngjs','PNG_MODULES');
  const png=PNG.sync.read(await page.locator('#plot-map').screenshot({path:path.join(output,`${name}.png`)}));
  for(const sample of [metadata.land,metadata.ocean]) {
    const values=[[],[],[]];
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++) {
      const offset=((sample.y+dy)*png.width+sample.x+dx)*4;
      for(let channel=0;channel<3;channel++)values[channel].push(png.data[offset+channel]);
    }
    sample.rendered=values.map(channel=>channel.sort((a,b)=>a-b)[4]);
    const expected=sample.rgb.map((channel,index)=>Math.round(metadata.opacity*channel+(1-metadata.opacity)*metadata.background[index]));
    const difference=expected.map((channel,index)=>Math.abs(channel-sample.rendered[index]));
    assert(Math.max(...difference)<55 && difference.reduce((sum,value)=>sum+value,0)<105,`Map pixels absent: ${JSON.stringify(sample)}`);
  }
  await fs.writeFile(path.join(output,`${name}.json`),JSON.stringify(metadata,null,2));
}
async function group(name,work) { step=name;await work();checks.push(name);console.log(`[display-controls] ${name}`); }

async function run() {
  await fs.mkdir(output,{recursive:true});
  const {chromium}=dependency('playwright','PLAYWRIGHT_MODULES');
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  page=await browser.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:1});
  page.setDefaultTimeout(45000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('requestfailed',request=>failures.push({url:request.url(),error:request.failure()?.errorText}));
  page.on('response',response=>{if(response.status()>=400)failures.push({url:response.url(),status:response.status()});});
  page.on('request',request=>{const url=new URL(request.url());if(/^https?:$/.test(url.protocol)&&url.origin!==base.origin)external.push(url.href);});
  await page.goto(base.href,{waitUntil:'networkidle'});await ready();
  const cameras={eci:{eye:{x:1.8,y:-1.2,z:.8},center:{x:0,y:0,z:0},up:{x:0,y:0,z:1}},ecef:{eye:{x:-1.3,y:1.7,z:.9},center:{x:0,y:0,z:0},up:{x:0,y:0,z:1}}};
  await page.evaluate(async cameras=>{for(const [view,camera]of Object.entries(cameras))await Plotly.relayout(document.getElementById(`plot-${view}`),{'scene.camera':camera});},cameras);
  await time(0);
  const initial=await snapshot();
  await group('default controls retain the thicker 3D orbit and complete visual layers',async()=>{
    for(const id of ['show-illumination','show-shadow','show-sun'])assert(await page.locator(`#${id}`).isChecked());
    flags(initial,{illumination:true,shadow:true,sun:true});
    for(const view of ['eci','ecef'])for(const phase of initial.views[view].phases)assert.equal(phase.line.width,4,`${view} restored orbit width`);
    for(const phase of initial.map.phases)assert.equal(phase.line.width,2,'map orbit width');
  });
  await group('lighting controls stay independent through time changes',async()=>{
    await checked('show-illumination',false);
    let current=await snapshot();flags(current,{illumination:false,shadow:true,sun:true});geometry(current,initial,'color off');
    await checked('show-shadow',false);
    current=await snapshot();flags(current,{illumination:false,shadow:false,sun:true});
    for(const view of ['eci','ecef'])assert.notEqual(current.views[view].colorHash,initial.views[view].colorHash,`${view} night shading did not turn off`);
    const unshaded=current;
    await checked('show-sun',false);
    current=await snapshot();flags(current,{illumination:false,shadow:false,sun:false});
    await time(120);
    current=await snapshot();flags(current,{illumination:false,shadow:false,sun:false});geometry(current,initial,'all off after time');
    for(const view of ['eci','ecef'])assert.equal(current.views[view].colorHash,unshaded.views[view].colorHash,`${view} time re-enabled shading`);
    assert.equal(await page.locator('.chart-panel:visible').count(),3);
    await checked('show-illumination',true);flags(await snapshot(),{illumination:true,shadow:false,sun:false});
    await checked('show-shadow',true);flags(await snapshot(),{illumination:true,shadow:true,sun:false});
    await checked('show-sun',true);flags(await snapshot(),{illumination:true,shadow:true,sun:true});
  });
  await group('photo and simple maps render real backgrounds without resetting the view',async()=>{
    await time(0);
    await page.evaluate(async()=>{
      await Plotly.relayout(document.getElementById('plot-map'),{'xaxis.range':[-120,80],'yaxis.range':[-50,50]});
    });
    const before=await snapshot();
    await page.locator('#map-style').selectOption('simple');await ready();
    await mapImage('/assets/earth-simple.svg','simple-map');
    const simple=await snapshot();flags(simple,{illumination:true,shadow:true,sun:true});geometry(simple,initial,'simple map');
    rangesEqual(simple.map.ranges,before.map.ranges,'Map-style switch changed the geographic bounds');
    assert.equal(simple.map.nightHash,before.map.nightHash,'Map-style switch changed the night geometry');
    assert(simple.map.zorders.every(value=>value===0),'Extra z-order can remove map images');
    await page.locator('#map-style').selectOption('photo');await ready();
    await mapImage('/assets/earth-day.jpg','photo-map');
    const photo=await snapshot();geometry(photo,initial,'photo map');
    rangesEqual(photo.map.ranges,before.map.ranges,'Photo map changed the geographic bounds');
    await page.screenshot({path:path.join(output,'desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile page overflows horizontally');
    await page.screenshot({path:path.join(output,'mobile.png'),fullPage:true});
    assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);assert.deepEqual(external,[]);
  });
  const result={status:'passed',url:base.href,checks};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
run().catch(async error=>{
  console.error(error);await fs.mkdir(output,{recursive:true});
  if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});
  await fs.writeFile(path.join(output,'failure.json'),JSON.stringify({step,error:String(error),errors,failures,external},null,2));process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();});
