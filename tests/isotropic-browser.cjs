/** Isotropic 3D regression. Start the server, then run node tests/isotropic-browser.cjs.
 * Optional: PLAYWRIGHT_MODULES, CHROME_PATH, BASE_URL, ARTIFACT_DIR, PNG_MODULES.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

function dependency(name, variable) {
  try { return require(name); }
  catch (original) {
    const location = process.env[variable] || process.env.PLAYWRIGHT_MODULES;
    if (!location) throw new Error(`Install ${name} or set ${variable}.`, { cause: original });
    if (name === 'playwright') {
      try { return require(path.resolve(location)); } catch {}
    }
    return require(require.resolve(name, { paths: [path.resolve(location), path.dirname(path.resolve(location))] }));
  }
}
const base = process.env.BASE_URL || 'http://127.0.0.1:4173/';
const output = path.resolve(process.env.ARTIFACT_DIR || '.test-artifacts/isotropic');
const results = [];
const errors = [];
let browser, page;
let step = 'launch';
function near(actual, expected, message, tolerance = 1e-8) {
  assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${message}: ${actual} != ${expected}`);
}
async function ready() {
  await page.waitForFunction(() => {
    const error = document.getElementById('error-message');
    if (!error.hidden) throw new Error(error.textContent);
    return document.getElementById('visualization').getAttribute('aria-busy') === 'false';
  }, null, { timeout: 45000 });
}
async function scenes() {
  return page.evaluate(() => Object.fromEntries(['eci','ecef'].map((view) => {
    const graph = document.getElementById(`plot-${view}`);
    const scene = graph._fullLayout.scene;
    let outside = 0, maximum = 6378.137 * 1.001;
    for (const trace of graph.data) for (const axis of ['x','y','z']) {
      const [low,high] = scene[`${axis}axis`].range;
      for (const coordinate of Array.from(trace[axis]).flat()) {
        if (coordinate === null || !Number.isFinite(coordinate)) continue;
        if (coordinate < low || coordinate > high) outside++;
        maximum = Math.max(maximum, Math.abs(coordinate));
      }
    }
    return [view,{ mode:scene.aspectmode, ratio:{...scene.aspectratio},
      ranges:['xaxis','yaxis','zaxis'].map(axis=>[...scene[axis].range]),
      square:{width:(scene.domain.x[1]-scene.domain.x[0])*graph._fullLayout._size.w,
        height:(scene.domain.y[1]-scene.domain.y[0])*graph._fullLayout._size.h,
        left:graph._fullLayout._size.l+scene.domain.x[0]*graph._fullLayout._size.w,
        top:graph._fullLayout._size.t+(1-scene.domain.y[1])*graph._fullLayout._size.h},
      camera:JSON.parse(JSON.stringify(scene.camera)),outside,maximum }];
  })));
}
function isotropic(state) {
  for (const [view,scene] of Object.entries(state)) {
    assert.equal(scene.mode,'manual',`${view} aspect must be explicit`);
    for (const axis of ['x','y','z']) near(scene.ratio[axis],1,`${view} ${axis} ratio`);
    near(scene.square.width,scene.square.height,`${view} square viewport`,1);
    for (const range of scene.ranges) {
      near(range[0],-range[1],`${view} Earth-centred range`);
      near(range[1]-range[0],scene.ranges[0][1]-scene.ranges[0][0],`${view} equal unit scale`);
      assert(range[1]>scene.maximum,`${view} full Earth and orbit must fit with a margin`);
    }
    assert.equal(scene.outside,0,`${view} clipped data points`);
  }
  near(state.eci.ranges[0][1],state.ecef.ranges[0][1],'same ECI/ECEF scale');
}
function sameCamera(actual,expected,label) {
  for (const component of ['eye','center','up']) for (const axis of ['x','y','z']) near(actual[component][axis],expected[component][axis],`${label} ${component}.${axis}`);
  assert.equal(actual.projection.type,expected.projection.type,`${label} projection`);
}
async function setElements(fields) {
  await page.evaluate((changes) => {
    for (const [name,value] of Object.entries(changes)) {
      const input=document.getElementById(name); input.value=value;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.getElementById(Object.keys(changes).at(-1)).dispatchEvent(new Event('change',{bubbles:true}));
  },fields);
  await ready();
}
async function pixelCircle(width,height) {
  await page.evaluate(async ({width,height}) => {
    const graph=document.getElementById('plot-eci');
    graph.style.setProperty('width',`${width}px`,'important');
    graph.style.setProperty('height',`${height}px`,'important');
    await Plotly.Plots.resize(graph);
  },{width,height});
  await page.waitForFunction(()=>{
    const graph=document.getElementById('plot-eci'),scene=graph._fullLayout.scene,size=graph._fullLayout._size;
    return Math.abs((scene.domain.x[1]-scene.domain.x[0])*size.w-(scene.domain.y[1]-scene.domain.y[0])*size.h)<1;
  });
  await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const filename=path.join(output,`globe-${width}x${height}.png`);
  const bytes=await page.locator('#plot-eci').screenshot({path:filename});
  const { PNG }=dependency('pngjs','PNG_MODULES');
  const png=PNG.sync.read(bytes);
  let left=png.width,right=-1,top=png.height,bottom=-1;
  for(let y=0;y<png.height;y++)for(let x=0;x<png.width;x++) {
    const at=(y*png.width+x)*4, r=png.data[at],g=png.data[at+1],b=png.data[at+2];
    const ocean=g>40 && b>r+20 && g>r+15;
    const land=r>80 && g>70 && r>b+10;
    if(ocean || land){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
  }
  const globeWidth=right-left+1,globeHeight=bottom-top+1;
  assert(globeWidth>20 && globeHeight>20,`No measurable globe in ${width}x${height}`);
  assert(left>1 && top>1 && right<png.width-2 && bottom<png.height-2,'Globe must not be clipped');
  assert(Math.abs(globeWidth-globeHeight)<=Math.max(2,.035*Math.max(globeWidth,globeHeight)),`Distorted globe in ${width}x${height}: ${globeWidth}x${globeHeight}`);
  const state=await scenes();isotropic(state);
  results.push({check:`non-square ${width}x${height}`,globeWidth,globeHeight,ratio:globeWidth/globeHeight});
  console.log(`[isotropic] ${width}x${height}: globe ${globeWidth}x${globeHeight}`);
  return {globeWidth,globeHeight};
}

async function orbitFitsViewport() {
  await page.evaluate(async()=>{await Plotly.restyle(document.getElementById('plot-eci'),{opacity:1,visible:true,'line.color':'#22c55e','line.width':2},[2]);});
  const bytes=await page.locator('#plot-eci').screenshot({path:path.join(output,'orbit-300x900.png')});
  const {PNG}=dependency('pngjs','PNG_MODULES'),png=PNG.sync.read(bytes);
  let left=png.width,right=-1,top=png.height,bottom=-1,count=0;
  for(let y=0;y<png.height;y++)for(let x=0;x<png.width;x++) {
    const at=(y*png.width+x)*4,r=png.data[at],g=png.data[at+1],b=png.data[at+2];
    if(g>100 && g>r+50 && g>b+30){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);count++;}
  }
  const scene=(await scenes()).eci.square;
  assert(count>30,'No visible orbit to assess');
  assert(left>scene.left+2 && right<scene.left+scene.width-2 && top>scene.top+2 && bottom<scene.top+scene.height-2,
    `Orbit touches or crosses the scene boundary: ${JSON.stringify({left,right,top,bottom,scene})}`);
  const projection=await page.evaluate(()=>{
    const graph=document.getElementById('plot-eci'),scene=graph._fullLayout.scene._scene;
    const camera=scene.glplot.cameraParams,trace=graph.data[2];
    const multiply=(matrix,vector)=>Array.from({length:4},(_,row)=>vector.reduce((sum,value,column)=>sum+matrix[4*column+row]*value,0));
    let clipped=0,minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    for(let index=0;index<trace.x.length;index++) {
      let vector=[trace.x[index]*scene.dataScale[0],trace.y[index]*scene.dataScale[1],trace.z[index]*scene.dataScale[2],1];
      for(const matrix of [camera.model,camera.view,camera.projection])vector=multiply(matrix,vector);
      const x=vector[0]/vector[3],y=vector[1]/vector[3];
      if(vector[3]<=0 || Math.abs(x)>1+1e-6 || Math.abs(y)>1+1e-6)clipped++;
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    }
    return {points:trace.x.length,clipped,minX,maxX,minY,maxY};
  });
  assert.equal(projection.clipped,0,'Orbit vertices leave the actual camera frustum');
  results.push({check:'orbit remains inside the tall square viewport',orbitPixels:{left,right,top,bottom},scene,projection});
  console.log('[isotropic] orbit remains inside the tall square viewport');
}

async function run() {
  await fs.mkdir(output,{recursive:true});
  const {chromium}=dependency('playwright','PLAYWRIGHT_MODULES');
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  page=await browser.newPage({viewport:{width:1200,height:900},deviceScaleFactor:1});
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base,{waitUntil:'networkidle'});await ready();
  step='elongated orbit fits isotropically';
  await setElements({a:20000,e:.8,i:0,hours:24});
  const before=await scenes();isotropic(before);
  results.push({check:step,range:before.eci.ranges[0]});console.log(`[isotropic] ${step}`);
  step='time keeps scale and camera';
  await page.locator('#time-index-number').fill('60');await page.locator('#time-index-number').press('Enter');await ready();
  const after=await scenes();isotropic(after);
  for(const view of ['eci','ecef']){assert.deepEqual(after[view].ranges,before[view].ranges);sameCamera(after[view].camera,before[view].camera,view);}
  results.push({check:step});console.log(`[isotropic] ${step}`);

  step='non-square globe pixels';
  // Finish the time field's blur update before replacing the photographic colors.
  await page.locator('#time-index-number').evaluate(input=>input.blur());await ready();
  // Keep the elongated orbit in the data bounds while making its marks transparent.
  await page.addStyleTag({content:`.topbar,.sidebar,.main-content>:not(#charts),#panel-ecef,#panel-map,.chart-heading,.chart-description,.modebar{display:none!important}.workspace,.main-content,#charts,#panel-eci{display:block!important;overflow:visible!important}.main-content{position:fixed!important;inset:0!important;padding:0!important}#panel-eci{border:0!important}#plot-eci{position:fixed!important;left:0!important;top:0!important}`});
  await page.evaluate(async()=>{
    const graph=document.getElementById('plot-eci');
    await Plotly.restyle(graph,{opacity:0},graph.data.map((_,index)=>index).slice(1));
    // Test the sphere silhouette independently of photographic colors or night shading.
    await Plotly.restyle(graph,{vertexcolor:[Array.from({length:graph.data[0].x.length},()=> 'rgb(35,70,96)')]},[0]);
    await Plotly.relayout(graph,{'scene.camera':{eye:{x:0,y:0,z:2.5},center:{x:0,y:0,z:0},up:{x:0,y:1,z:0},projection:{type:'perspective'}},'scene.xaxis.visible':false,'scene.yaxis.visible':false,'scene.zaxis.visible':false});
  });
  const camera=(await scenes()).eci.camera;
  const wide=await pixelCircle(900,300);sameCamera((await scenes()).eci.camera,camera,'wide resize');
  const tall=await pixelCircle(300,900);sameCamera((await scenes()).eci.camera,camera,'tall resize');
  assert(Math.abs(wide.globeWidth-tall.globeWidth)<=Math.max(2,wide.globeWidth*.06),'Viewport height changed the short-side-based scale');
  await orbitFitsViewport();
  assert.deepEqual(errors,[]);
  const result={status:'passed',url:base,checks:results};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}
run().catch(async(error)=>{
  console.error(error);await fs.mkdir(output,{recursive:true});
  if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  await fs.writeFile(path.join(output,'failure.json'),JSON.stringify({step,error:String(error),errors},null,2));process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();});
