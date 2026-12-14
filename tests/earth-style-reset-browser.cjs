/** Shared Earth styles, globe detail, and orbit-only reset regression.
 * Start the server, then run node tests/earth-style-reset-browser.cjs.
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
const output = path.resolve(process.env.ARTIFACT_DIR || '.test-artifacts/earth-style-reset');
const defaults = {a:6878,e:.001,i:51.6,raan:0,argp:0,M0:0};
const checks = [], errors = [], failures = [], external = [], requests = [];
let browser, page, step = 'launch';
const near = (actual,expected,label,tolerance=1e-8) => assert(Number.isFinite(actual) && Math.abs(actual-expected)<=tolerance,`${label}: ${actual} != ${expected}`);

async function ready() {
  await page.waitForFunction(() => {
    const alert = document.getElementById('error-message');
    if (alert && !alert.hidden) throw new Error(alert.textContent);
    return document.getElementById('visualization')?.getAttribute('aria-busy') === 'false';
  },null,{timeout:60000});
}
async function checked(id,value) { await page.locator(`#${id}`).setChecked(value); await ready(); }
async function style(value) { await page.locator('#map-style').selectOption(value); await ready(); }
async function time(value) {
  await page.locator('#time-index-number').fill(String(value));
  await page.locator('#time-index-number').press('Enter');
  await ready();
}
async function numbers(changes) {
  await page.evaluate(changes => {
    for (const [key,value] of Object.entries(changes)) {
      const input=document.getElementById(key);
      input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.getElementById(Object.keys(changes).at(-1)).dispatchEvent(new Event('change',{bubbles:true}));
  },changes);
  await ready();
}
async function snapshot() {
  return page.evaluate(() => {
    const hash = values => { let result=2166136261;for(const character of JSON.stringify(values)){result^=character.charCodeAt(0);result=Math.imul(result,16777619);}return result>>>0; };
    const shown = trace => trace.visible !== false && trace.visible !== 'legendonly' && (trace.opacity ?? 1)>0;
    const views = {};
    for (const view of ['eci','ecef']) {
      const graph=document.getElementById(`plot-${view}`),scene=graph._fullLayout.scene,earth=graph.data[0];
      views[view]={
        type:earth.type,vertices:earth.x.length,triangles:earth.i.length,
        background:scene.bgcolor,palette:[...new Set(earth.vertexcolor.map(String))].slice(0,4),
        geometryHash:hash([earth.x,earth.y,earth.z,earth.i,earth.j,earth.k]),
        colors:new Set(earth.vertexcolor.map(String)).size,colorHash:hash(earth.vertexcolor),
        camera:JSON.parse(JSON.stringify(scene.camera)),aspectmode:scene.aspectmode,aspect:{...scene.aspectratio},
        ranges:['xaxis','yaxis','zaxis'].map(axis=>[...scene[axis].range]),
        square:[(scene.domain.x[1]-scene.domain.x[0])*graph._fullLayout._size.w,(scene.domain.y[1]-scene.domain.y[0])*graph._fullLayout._size.h],
        fullOrbit:shown(graph.data[2]),phaseOrbits:graph.data.slice(4,7).map(shown),
        terminator:shown(graph.data[7]),sun:shown(graph.data[8]),
      };
    }
    const map=document.getElementById('plot-map');
    const numberKeys=['a','e','i','raan','argp','M0','hours','dt'];
    const checkboxKeys=['show-illumination','show-shadow','show-sun','show-eci','show-ecef','show-map'];
    return {views,map:{
      source:map.layout.images?.[0]?.source,
      imageHrefs:Array.from(map.querySelectorAll('image'),image=>image.getAttribute('href') || image.getAttribute('xlink:href')),
      ranges:[[...map._fullLayout.xaxis.range],[...map._fullLayout.yaxis.range]],
      night:shown(map.data[0]),fullOrbit:shown(map.data[1]),phaseOrbits:map.data.slice(2,5).map(shown),
      terminator:shown(map.data[5]),sun:shown(map.data[6]),
    },settings:{
      numbers:Object.fromEntries(numberKeys.map(id=>[id,Number(document.getElementById(id).value)])),
      ranges:Object.fromEntries(numberKeys.map(id=>[id,Number(document.getElementById(`range-${id}`).value)])),
      checkboxes:Object.fromEntries(checkboxKeys.map(id=>[id,document.getElementById(id).checked])),
      season:document.getElementById('season').value,mapStyle:document.getElementById('map-style').value,
      index:Number(document.getElementById('time-index').value),indexNumber:Number(document.getElementById('time-index-number').value),
      max:Number(document.getElementById('time-index').max),
    },badge:{text:document.getElementById('satellite-lighting').textContent,
      state:document.getElementById('satellite-lighting').dataset.state,
      color:getComputedStyle(document.getElementById('satellite-lighting')).color}};
  });
}
function rangesEqual(actual,expected,label) {
  for(let axis=0;axis<actual.length;axis++)for(let end=0;end<2;end++)near(actual[axis][end],expected[axis][end],`${label} ${axis}.${end}`);
}
function cameraEqual(actual,expected,label) {
  for(const part of ['eye','center','up'])for(const axis of ['x','y','z'])near(actual[part][axis],expected[part][axis],`${label} ${part}.${axis}`);
  assert.equal(actual.projection.type,expected.projection.type,`${label} projection`);
}
function scenesEqual(actual,expected,label,{geometry=true,ranges=true}={}) {
  for(const view of ['eci','ecef']) {
    const current=actual.views[view],before=expected.views[view];
    cameraEqual(current.camera,before.camera,`${label} ${view} camera`);
    if(geometry)assert.equal(current.geometryHash,before.geometryHash,`${label} ${view} changed globe geometry`);
    if(ranges)rangesEqual(current.ranges,before.ranges,`${label} ${view} ranges`);
    assert.equal(current.aspectmode,'manual');
    for(const axis of ['x','y','z'])near(current.aspect[axis],1,`${label} ${view} isotropic ${axis}`);
    near(current.square[0],current.square[1],`${label} ${view} square viewport`,1);
  }
}
function flags(current,{illumination,shadow,sun}) {
  for(const [view,graph] of Object.entries({...current.views,map:current.map})) {
    assert.equal(graph.fullOrbit,!illumination,`${view} uniform orbit`);
    assert.equal(graph.phaseOrbits.some(Boolean),illumination,`${view} phase coloring`);
    assert.equal(graph.terminator,shadow,`${view} night terminator`);
    assert.equal(graph.sun,sun,`${view} Sun marker`);
  }
  assert.equal(current.map.night,shadow,'map night mask');
}
async function mapImage(expected,name) {
  await page.waitForFunction(expected => {
    const graph=document.getElementById('plot-map'),image=graph.querySelector('image');
    if(!image || !String(graph.layout.images?.[0]?.source).includes(expected))return false;
    const bounds=image.getBoundingClientRect();return bounds.width>50 && bounds.height>20;
  },expected);
  const metadata=await page.evaluate(async()=>{
    const graph=document.getElementById('plot-map'),image=new Image();
    image.src=graph.layout.images[0].source;await image.decode();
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
  if(expected.endsWith('.jpg'))assert(metadata.width>=4096 && metadata.height>=2048,'Photographic map still uses the 2K asset');
  assert.notDeepEqual(metadata.land.rgb,metadata.ocean.rgb,'Map lost its land/ocean distinction');
  if(expected.endsWith('.svg'))for(const sample of [metadata.land,metadata.ocean])assert(sample.rgb.reduce((sum,channel)=>sum+channel,0)/3>100,'Simple map remains too dark');
  const {PNG}=dependency('pngjs','PNG_MODULES');
  const png=PNG.sync.read(await page.locator('#plot-map').screenshot({path:path.join(output,`${name}-map.png`)}));
  for(const sample of [metadata.land,metadata.ocean]) {
    const channels=[[],[],[]];
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++) {
      const offset=((sample.y+dy)*png.width+sample.x+dx)*4;
      for(let channel=0;channel<3;channel++)channels[channel].push(png.data[offset+channel]);
    }
    sample.rendered=channels.map(channel=>channel.sort((a,b)=>a-b)[4]);
    const blended=sample.rgb.map((channel,index)=>Math.round(metadata.opacity*channel+(1-metadata.opacity)*metadata.background[index]));
    const difference=blended.map((channel,index)=>Math.abs(channel-sample.rendered[index]));
    assert(Math.max(...difference)<55 && difference.reduce((sum,value)=>sum+value,0)<105,`Map image absent in rendered pixels: ${JSON.stringify(sample)}`);
  }
  await fs.writeFile(path.join(output,`${name}-map.json`),JSON.stringify(metadata,null,2));
}
async function group(name,work) { step=name;await work();checks.push(name);console.log(`[earth-style-reset] ${name}`); }
async function releaseAssets() {
  const entry=await page.locator('script[type="module"][src]').getAttribute('src');
  const version=new URL(entry,base).searchParams.get('v');
  assert(version,'Application entry point needs a release version');
  for(const suffix of ['/src/app.js','/src/assets.js','/src/orbit.js','/src/earth.js','/src/solar.js','/src/scene-content.js','/src/chart-content.js',
    '/styles.css','/assets/earth-day.jpg','/assets/earth-simple.svg','/assets/earth-texture.json','/assets/earth-map.json']) {
    const fetched=requests.map(url=>new URL(url)).filter(url=>url.pathname.endsWith(suffix));
    assert(fetched.length,`Missing request for ${suffix}`);
    for(const url of fetched)assert.equal(url.searchParams.get('v'),version,`${suffix} used a stale or unversioned URL`);
  }
  await fs.writeFile(path.join(output,'release-assets.json'),JSON.stringify({version,requests},null,2));
}

async function run() {
  await fs.mkdir(output,{recursive:true});
  const {chromium}=dependency('playwright','PLAYWRIGHT_MODULES');
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  page=await browser.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:1});
  page.setDefaultTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('requestfailed',request=>failures.push({url:request.url(),error:request.failure()?.errorText}));
  page.on('response',response=>{if(response.status()>=400)failures.push({url:response.url(),status:response.status()});});
  page.on('request',request=>{const url=new URL(request.url());if(/^https?:$/.test(url.protocol)){requests.push(url.href);if(url.origin!==base.origin)external.push(url.href);}});
  await page.goto(base.href,{waitUntil:'networkidle'});await ready();
  assert.equal(await page.locator('#season').inputValue(),'winter','Initial season must be winter solstice');
  const cameras={eci:{eye:{x:1.8,y:-1.2,z:.8},center:{x:0,y:0,z:0},up:{x:0,y:0,z:1}},ecef:{eye:{x:-1.3,y:1.7,z:.9},center:{x:0,y:0,z:0},up:{x:0,y:0,z:1}}};
  await page.evaluate(async cameras=>{for(const [view,camera]of Object.entries(cameras))await Plotly.relayout(document.getElementById(`plot-${view}`),{'scene.camera':camera});},cameras);

  await group('photo and simple styles share detailed 3D geometry and the map selection',async()=>{
    await checked('show-shadow',false);await time(0);
    const photo=await snapshot();
    for(const view of ['eci','ecef']) {
      assert.equal(photo.views[view].type,'mesh3d');
      assert.equal(photo.views[view].background,'#303641',`${view} needs the contrasting charcoal background`);
      assert(photo.views[view].vertices>16471,`${view} photograph still uses the coarse 2-degree globe`);
      assert(photo.views[view].colors>1000,`${view} photograph lacks texture detail`);
    }
    await mapImage('/assets/earth-day.jpg','photo');
    await page.locator('#plot-eci').screenshot({path:path.join(output,'photo-eci.png')});
    await style('simple');
    const simple=await snapshot();scenesEqual(simple,photo,'simple');
    assert.equal(simple.settings.mapStyle,'simple');
    for(const view of ['eci','ecef']) {
      assert(simple.views[view].colors>=2 && simple.views[view].colors<=4,`${view} simple globe does not use the land/ocean palette`);
      assert.notEqual(simple.views[view].colorHash,photo.views[view].colorHash,`${view} remained photographic`);
      for(const color of simple.views[view].palette) {
        const rgb=color.match(/[\d.]+/g).map(Number);
        assert(rgb.reduce((sum,channel)=>sum+channel,0)/3>100,`${view} simple land/ocean remains too dark`);
      }
    }
    await mapImage('/assets/earth-simple.svg','simple');
    await releaseAssets();
    await page.locator('#plot-eci').screenshot({path:path.join(output,'simple-eci.png')});
    await time(120);
    const later=await snapshot();scenesEqual(later,simple,'simple after time',{geometry:false});
    assert.notEqual(later.views.eci.geometryHash,simple.views.eci.geometryHash,'ECI globe did not rotate with time');
    assert.equal(later.views.ecef.geometryHash,simple.views.ecef.geometryHash,'ECEF globe rotated with time');
    for(const view of ['eci','ecef'])assert.equal(later.views[view].colorHash,simple.views[view].colorHash,`${view} changed style during time update`);
    flags(later,{illumination:true,shadow:false,sun:true});
    await checked('show-shadow',true);
    const shaded=await snapshot();
    for(const view of ['eci','ecef']) {
      assert(shaded.views[view].colors>=3 && shaded.views[view].colors<=4,`${view} simple night shading palette`);
      assert.notEqual(shaded.views[view].colorHash,later.views[view].colorHash,`${view} simple globe lacks night shading`);
    }
    await style('photo');
    const restored=await snapshot();scenesEqual(restored,shaded,'restored photo');
    for(const view of ['eci','ecef'])assert(restored.views[view].colors>1000,`${view} photograph was not restored`);
    assert(String(restored.map.source).includes('/assets/earth-day.jpg'));
    flags(restored,{illumination:true,shadow:true,sun:true});
    await fs.writeFile(path.join(output,'styles.json'),JSON.stringify({photo,simple,later,shaded,restored},null,2));
  });

  await group('satellite status has only sunlit and shadow labels while retaining physical phases',async()=>{
    await page.locator('#season').selectOption('equinox');await ready();
    await time(0);await numbers({e:0,i:0,raan:0,argp:0,M0:0});
    const penumbraAngle=180-Math.asin(6378.137/6878)*180/Math.PI;
    const statuses=[];
    for(const [angle,state,label] of [[0,'sunlit','日照'],[penumbraAngle,'penumbra','日陰'],[180,'umbra','日陰']]) {
      if(angle!==0)await numbers({M0:angle});
      const current=await snapshot();
      assert.equal(current.badge.state,state,`Physical illumination state at M0=${angle}`);
      assert.equal(current.badge.text,`衛星：${label}`,'Status label must use only sunlight/shadow');
      statuses.push(current.badge);
    }
    assert.equal(statuses[1].color,statuses[2].color,'Both shadow phases should share one status color');
    await fs.writeFile(path.join(output,'binary-status.json'),JSON.stringify(statuses,null,2));
  });

  await group('reset restores only the six orbital elements and preserves the selected views',async()=>{
    await numbers({a:15000,e:.2,i:70,raan:33,argp:44,M0:55,hours:8,dt:120});
    await page.locator('#season').selectOption('summer');await ready();
    await checked('show-illumination',false);await checked('show-shadow',false);await checked('show-sun',false);
    await style('simple');await time(73);
    await page.evaluate(async()=>{await Plotly.relayout(document.getElementById('plot-map'),{'xaxis.range':[-100,100],'yaxis.range':[-50,50]});});
    await checked('show-ecef',false);
    const before=await snapshot();
    for(const [key,value] of Object.entries(defaults))assert.notEqual(before.settings.numbers[key],value,`${key} was not changed before reset`);
    await page.locator('#reset').click();await ready();
    const after=await snapshot();
    for(const [key,value] of Object.entries(defaults)) {
      near(after.settings.numbers[key],value,`${key} number reset`);
      near(after.settings.ranges[key],value,`${key} slider reset`);
    }
    const retained=state=>({...state,numbers:Object.fromEntries(['hours','dt'].map(key=>[key,state.numbers[key]])),ranges:Object.fromEntries(['hours','dt'].map(key=>[key,state.ranges[key]]))});
    assert.deepEqual(retained(after.settings),retained(before.settings),'Reset changed display, season, duration, interval, or time');
    scenesEqual(after,before,'orbit-only reset',{geometry:false,ranges:false});
    rangesEqual(after.map.ranges,before.map.ranges,'Reset changed map zoom');
    assert.equal(await page.locator('#panel-ecef').isHidden(),true,'Reset re-enabled ECEF');
    assert.equal(await page.locator('#panel-eci').isVisible(),true);assert.equal(await page.locator('#panel-map').isVisible(),true);
    assert.equal(await page.locator('#sunlit-ratio').count(),0,'Canceled sunlight-ratio feature returned');
    assert(!/日照率/.test(await page.locator('body').innerText()),'Canceled sunlight-ratio label returned');
    flags(after,{illumination:false,shadow:false,sun:false});
    await page.screenshot({path:path.join(output,'reset-desktop.png'),fullPage:true});
    await fs.writeFile(path.join(output,'reset.json'),JSON.stringify({before,after},null,2));
  });

  await group('detailed Earth remains local and the mobile layout does not overflow',async()=>{
    await style('photo');
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await ready();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile page overflows horizontally');
    await page.screenshot({path:path.join(output,'mobile.png'),fullPage:true});
    assert.deepEqual(errors,[],'Browser JavaScript errors');assert.deepEqual(failures,[],'Failed resources');assert.deepEqual(external,[],'External runtime resources');
  });
  const result={status:'passed',url:base.href,checks};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
run().catch(async error=>{
  console.error(error);await fs.mkdir(output,{recursive:true});
  if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});
  const state=page?await snapshot().catch(()=>null):null;
  await fs.writeFile(path.join(output,'failure.json'),JSON.stringify({step,error:String(error),errors,failures,external,state},null,2));process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();});
