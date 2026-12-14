/** Seasonal lighting and photographic Earth regression. Start the server first.
 * Optional: PLAYWRIGHT_MODULES, CHROME_PATH, BASE_URL, ARTIFACT_DIR, PNG_MODULES.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
function playwright() {
  try { return require('playwright'); }
  catch (original) {
    const location = process.env.PLAYWRIGHT_MODULES;
    if (!location) throw new Error('Install Playwright or set PLAYWRIGHT_MODULES.', {cause:original});
    try { return require(path.resolve(location)); }
    catch { return require(require.resolve('playwright',{paths:[path.resolve(location)]})); }
  }
}
function pngjs() {
  try { return require('pngjs'); }
  catch (original) {
    const location=process.env.PNG_MODULES || process.env.PLAYWRIGHT_MODULES;
    if(!location)throw new Error('Install pngjs or set PNG_MODULES.',{cause:original});
    return require(require.resolve('pngjs',{paths:[path.resolve(location),path.dirname(path.resolve(location))]}));
  }
}
const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:4173/');
const output = path.resolve(process.env.ARTIFACT_DIR || '.test-artifacts/lighting');
const errors = [], failures = [], external = [], checks = [];
let browser, page, step = 'launch';
const near = (a,b,label,tolerance=1e-8) => assert(Number.isFinite(a) && Math.abs(a-b)<=tolerance,`${label}: ${a} != ${b}`);
async function ready() {
  await page.waitForFunction(() => {
    const alert=document.getElementById('error-message');
    if(alert && !alert.hidden)throw new Error(alert.textContent);
    return document.getElementById('visualization')?.getAttribute('aria-busy')==='false';
  },null,{timeout:45000});
}
async function season(value) {
  if(await page.locator('#season').inputValue()===value)return;
  await page.locator('#season').selectOption(value);await ready();
}
async function time(value) {
  if(Number(await page.locator('#time-index-number').inputValue())===value)return;
  await page.locator('#time-index-number').fill(String(value));
  await page.locator('#time-index-number').press('Enter');await ready();
}
async function elements(changes) {
  await page.evaluate((changes)=>{
    for(const [key,value] of Object.entries(changes)) {
      const input=document.getElementById(key);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.getElementById(Object.keys(changes).at(-1)).dispatchEvent(new Event('change',{bubbles:true}));
  },changes);await ready();
}
async function state() {
  return page.evaluate(()=>{
    const hash=(value)=>{let code=2166136261;for(const char of value){code^=char.charCodeAt(0);code=Math.imul(code,16777619);}return code>>>0;};
    const rgb=(value)=>Array.isArray(value)?value.slice(0,3):String(value).match(/[\d.]+/g).slice(0,3).map(Number);
    const geometry=(trace)=>[.13,.27,.43,.61,.79].map(fraction=>{
      const index=Math.floor(trace.x.length*fraction);return ['x','y','z'].map(axis=>trace[axis][index]);
    });
    const views={};
    for(const view of ['eci','ecef']) {
      const graph=document.getElementById(`plot-${view}`),earth=graph.data[0],scene=graph._fullLayout.scene;
      const pole=(sign)=>{
        let light=0,count=0;
        for(let index=0;index<earth.z.length;index++)if(sign*earth.z[index]>6378.137*.9999){
          light+=rgb(earth.vertexcolor[index]).reduce((sum,value)=>sum+value,0)/3;count++;
        }
        return light/count;
      };
      views[view]={
        type:earth.type,colors:new Set(earth.vertexcolor.map(String)).size,
        colorHash:hash(earth.vertexcolor.join('|')),north:pole(1),south:pole(-1),
        geometry:geometry(earth),grid:geometry(graph.data[1]),
        markerColor:graph.data[3].marker.color,
        sun:['x','y','z'].map(axis=>graph.data[8][axis][0]),
        terminator:hash(JSON.stringify(['x','y','z'].map(axis=>graph.data[7][axis]))),
        styles:graph.data.slice(4,7).map(trace=>({...trace.line})),
        count:graph.data.length,camera:JSON.parse(JSON.stringify(scene.camera)),
        aspectmode:scene.aspectmode,aspectratio:{...scene.aspectratio},
        ranges:['xaxis','yaxis','zaxis'].map(axis=>[...scene[axis].range]),
        square:{width:(scene.domain.x[1]-scene.domain.x[0])*graph._fullLayout._size.w,height:(scene.domain.y[1]-scene.domain.y[0])*graph._fullLayout._size.h},
      };
    }
    const map=document.getElementById('plot-map');
    return {views,map:{images:map.layout.images,markerColor:map.data[7].marker.color,
      nightHash:hash(JSON.stringify([map.data[0].x,map.data[0].y])),fill:map.data[0].fill,
      terminator:hash(JSON.stringify([map.data[5].x,map.data[5].y])),sun:[map.data[6].x[0],map.data[6].y[0]],
      styles:map.data.slice(2,5).map(trace=>({...trace.line}))},
      badge:document.getElementById('satellite-lighting').textContent.replace(/\s/g,'').replace('：',':')};
  });
}
async function verifyMapPhotograph() {
  await page.waitForFunction(()=>{
    const image=document.querySelector('#plot-map image');
    return image && image.getBoundingClientRect().width>50 && image.getBoundingClientRect().height>20;
  });
  const photograph=await page.evaluate(async()=>{
    const graph=document.getElementById('plot-map'),element=graph.querySelector('image');
    const href=element.getAttribute('href') || element.getAttributeNS('http://www.w3.org/1999/xlink','href');
    const image=new Image();image.src=graph.layout.images[0].source;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    const context=canvas.getContext('2d');context.drawImage(image,0,0);
    const sample=(name,longitude,latitude)=>({name,
      x:Math.round(graph._fullLayout.xaxis.l2p(longitude)+graph._fullLayout.xaxis._offset),
      y:Math.round(graph._fullLayout.yaxis.l2p(latitude)+graph._fullLayout.yaxis._offset),
      source:Array.from(context.getImageData(Math.floor((longitude+180)/360*(canvas.width-1)),Math.floor((90-latitude)/180*(canvas.height-1)),1,1).data).slice(0,3)});
    const box=element.getBoundingClientRect();
    const swatch=document.createElement('canvas');swatch.width=swatch.height=1;
    const swatchContext=swatch.getContext('2d');swatchContext.fillStyle=graph._fullLayout.paper_bgcolor;swatchContext.fillRect(0,0,1,1);
    return {href,width:box.width,height:box.height,naturalWidth:image.naturalWidth,naturalHeight:image.naturalHeight,
      background:Array.from(swatchContext.getImageData(0,0,1,1).data).slice(0,3),
      opacity:graph.layout.images[0].opacity,samples:[sample('day-side Sahara',20,22),sample('day-side Amazon',-63,-7)]};
  });
  assert(photograph.href && photograph.href.length>30,'Map SVG image needs a real image source');
  assert(photograph.naturalWidth>=1024 && photograph.naturalHeight>=512,'Bundled photograph failed to decode');
  const {PNG}=pngjs();
  const png=PNG.sync.read(await page.locator('#plot-map').screenshot({path:path.join(output,'map-photograph.png')}));
  for(const sample of photograph.samples) {
    const channels=[[],[],[]];
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++) {
      const offset=((sample.y+dy)*png.width+sample.x+dx)*4;
      for(let channel=0;channel<3;channel++)channels[channel].push(png.data[offset+channel]);
    }
    sample.rendered=channels.map(values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)]);
    sample.expected=sample.source.map((value,index)=>Math.round(photograph.opacity*value+(1-photograph.opacity)*photograph.background[index]));
    const difference=sample.expected.map((value,index)=>Math.abs(value-sample.rendered[index]));
    assert(Math.max(...difference)<45 && difference.reduce((sum,value)=>sum+value,0)<90,`${sample.name} photograph pixels are absent: ${JSON.stringify(sample)}`);
  }
  const [sahara,amazon]=photograph.samples;
  assert(sahara.rendered[0]>sahara.rendered[2]+20,'Sahara must show photographic land color, not the dark plot background');
  assert(amazon.rendered[1]>amazon.rendered[0]+5 && amazon.rendered[1]>amazon.rendered[2]+5,'Amazon must show photographic green land color');
  await fs.writeFile(path.join(output,'map-photograph.json'),JSON.stringify(photograph,null,2));
}
function camera(actual,expected,label) {
  for(const part of ['eye','center','up'])for(const axis of ['x','y','z'])near(actual[part][axis],expected[part][axis],`${label} ${part}.${axis}`);
  assert.equal(actual.projection.type,expected.projection.type,`${label} projection`);
}
function iso(views) {
  for(const [view,value] of Object.entries(views)) {
    assert.equal(value.aspectmode,'manual');
    for(const axis of ['x','y','z'])near(value.aspectratio[axis],1,`${view} ${axis} ratio`);
    near(value.square.width,value.square.height,`${view} square viewport`,1);
    for(const range of value.ranges)near(range[1]-range[0],value.ranges[0][1]-value.ranges[0][0],`${view} common axis span`);
  }
}
function style(lines,label) {
  for(const [index,color] of ['#22c55e','#f59e0b','#7c3aed'].entries()) {
    assert.equal(String(lines[index].color).toLowerCase(),color,`${label} illumination color`);
    assert.equal(lines[index].width,label==='map'?2:4,`${label} orbit width`);
    if(index===0)assert(!lines[index].dash || lines[index].dash==='solid',`${label} sunlight should be solid`);
    else assert(lines[index].dash && lines[index].dash!=='solid',`${label} shadow should be dashed`);
  }
}
async function group(name,work) {
  step=name;await work();checks.push(name);console.log(`[lighting] ${name}`);
}
async function run() {
  await fs.mkdir(output,{recursive:true});
  const {chromium}=playwright();
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  page=await browser.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:1});
  page.setDefaultTimeout(45000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('requestfailed',request=>failures.push({url:request.url(),error:request.failure()?.errorText}));
  page.on('response',response=>{if(response.status()>=400)failures.push({url:response.url(),status:response.status()});});
  page.on('request',request=>{const url=new URL(request.url());if(/^https?:$/.test(url.protocol)&&url.origin!==base.origin)external.push(url.href);});
  await page.goto(base.href,{waitUntil:'networkidle'});await ready();
  let winter,summer;
  await group('photographic Earth, bundled map and SatPass orbit styling',async()=>{
    const options=await page.locator('#season option').evaluateAll(nodes=>nodes.map(node=>node.value));
    assert.deepEqual(options,['winter','equinox','summer']);
    assert.equal(await page.locator('#season').inputValue(),'winter','Initial season must be winter solstice');
    const current=await state();iso(current.views);
    for(const [view,value] of Object.entries(current.views)) {
      assert.equal(value.type,'mesh3d');assert(value.colors>100,`${view} needs photographic colors`);assert.equal(value.count,9);
      style(value.styles,view);
    }
    style(current.map.styles,'map');
    assert(current.map.images.some(image=>image.xref==='x'&&image.yref==='y'&&String(image.source).includes('/assets/earth-day.jpg')),'The map must use the bundled Earth photograph');
    assert.equal(current.map.fill,'toself');
    await verifyMapPhotograph();
    await page.screenshot({path:path.join(output,'default-desktop.png'),fullPage:true});
  });
  await group('season and elapsed time control physical daylight while keeping cameras',async()=>{
    await time(0);await season('winter');winter=await state();
    await page.screenshot({path:path.join(output,'winter-desktop.png'),fullPage:true});
    await season('summer');summer=await state();iso(summer.views);
    assert(summer.views.ecef.north>winter.views.ecef.north*1.2,'Summer must brighten the north polar region');
    assert(winter.views.ecef.south>summer.views.ecef.south*1.2,'Winter must brighten the south polar region');
    assert.notEqual(summer.map.nightHash,winter.map.nightHash);assert.notEqual(summer.map.terminator,winter.map.terminator);
    near(winter.map.sun[1],-23.44,'winter subsolar latitude');near(summer.map.sun[1],23.44,'summer subsolar latitude');
    for(const view of ['eci','ecef'])camera(summer.views[view].camera,winter.views[view].camera,`${view} season camera`);
    await page.screenshot({path:path.join(output,'summer-desktop.png'),fullPage:true});
    await time(180);const later=await state();iso(later.views);
    assert.notDeepEqual(later.views.eci.geometry,summer.views.eci.geometry,'ECI Earth must rotate');
    assert.deepEqual(later.views.ecef.geometry,summer.views.ecef.geometry,'ECEF Earth must stay fixed');
    assert.deepEqual(later.views.ecef.grid,summer.views.ecef.grid,'ECEF graticule must stay fixed');
    assert.notEqual(later.views.ecef.colorHash,summer.views.ecef.colorHash,'ECEF day/night illumination must move');
    assert.notEqual(later.map.nightHash,summer.map.nightHash);assert.notDeepEqual(later.map.sun,summer.map.sun);
    for(let axis=0;axis<3;axis++)near(later.views.eci.sun[axis],summer.views.eci.sun[axis],'ECI Sun direction stays fixed');
    near(later.map.sun[0],-7.2921159e-5*10800*180/Math.PI,'ECEF subsolar longitude');
    for(const view of ['eci','ecef']) {
      camera(later.views[view].camera,summer.views[view].camera,`${view} time camera`);
      assert.deepEqual(later.views[view].ranges,summer.views[view].ranges,`${view} time ranges`);
    }
  });
  await group('satellite illumination, mobile layout and local-only resources',async()=>{
    await season('equinox');await time(0);await elements({e:0,i:0,M0:0});
    const penumbraAngle=180-Math.asin(6378.137/6878)*180/Math.PI;
    for(const [angle,label,color] of [[0,'日照','#22c55e'],[penumbraAngle,'日陰','#f59e0b'],[180,'日陰','#7c3aed']]) {
      if(angle!==0)await elements({M0:angle});
      const current=await state();
      assert(current.badge.includes(`衛星:${label}`),`Satellite badge should show ${label}: ${current.badge}`);
      for(const view of ['eci','ecef'])assert.equal(String(current.views[view].markerColor).toLowerCase(),color);
      assert.equal(String(current.map.markerColor).toLowerCase(),color);
    }
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile layout overflows horizontally');
    await page.screenshot({path:path.join(output,'mobile.png'),fullPage:true});
    assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);assert.deepEqual(external,[]);
  });
  const result={status:'passed',url:base.href,checks,polarBrightness:{winter:{north:winter.views.ecef.north,south:winter.views.ecef.south},summer:{north:summer.views.ecef.north,south:summer.views.ecef.south}}};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
run().catch(async(error)=>{
  console.error(error);await fs.mkdir(output,{recursive:true});
  if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});
  await fs.writeFile(path.join(output,'failure.json'),JSON.stringify({step,error:String(error),errors,failures,external},null,2));process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();});
