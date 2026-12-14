import { propagateOrbit, R_EARTH, MU_EARTH } from './orbit.js';
import { loadEarthMap } from './earth.js';
import { SEASONS, sunDirectionEci, sunDirectionEcef } from './solar.js';
import { buildOrbitPaths, ORBIT_STYLES } from './scene-content.js';
import { coordinateTraces, mapTraces, mapLayout, timeUpdate3d, timeUpdateMap, LIGHT_LABELS } from './chart-content.js';

const definitions = [
  {key:'a',name:'軌道長半径',symbol:'a',unit:'km',min:6578,max:50000,step:10,value:6878},
  {key:'e',name:'離心率',symbol:'e',unit:'',min:0,max:.9,step:.001,value:.001},
  {key:'i',name:'軌道傾斜角',symbol:'i',unit:'°',min:0,max:180,step:.1,value:51.6},
  {key:'raan',name:'昇交点赤経',symbol:'Ω',unit:'°',min:0,max:360,step:.5,value:0},
  {key:'argp',name:'近地点引数',symbol:'ω',unit:'°',min:0,max:360,step:.5,value:0},
  {key:'M0',name:'初期平均近点離角',symbol:'M₀',unit:'°',min:0,max:360,step:1,value:0},
  {key:'hours',name:'描画時間',symbol:'',unit:'h',min:.2,max:48,step:.2,value:6},
  {key:'dt',name:'時間刻み',symbol:'Δt',unit:'s',min:5,max:600,step:5,value:60},
];
const defaults = Object.fromEntries(definitions.map(({key,value}) => [key,value]));
const values = {...defaults};
const $ = (id) => document.getElementById(id);
const initialized = new Set();
const cameras = new Map();
const cameraListeners = new Set();
const panelColor = '#020617';
let orbit, paths, debounce;
let season = 'equinox';
let index = 0, initial = true, busy = false, pending = null, failed = false, earthReady = false;

function normalizeInput(field,value) {
  const clamped = Math.min(field.max,Math.max(field.min,value));
  return field.key === 'dt' ? Math.round(clamped) : clamped;
}
function syncSlider(field,value) {
  const range = $(`range-${field.key}`);
  range.value = value;
  range.setAttribute('aria-valuetext',`${value} ${field.unit}`);
}
function setField(field,value,{commit=false}={}) {
  const next = normalizeInput(field,value);
  const changed = values[field.key] !== next;
  values[field.key] = next;
  syncSlider(field,next);
  if (commit) $(field.key).value = next;
  if (commit && (changed || debounce)) {
    clearTimeout(debounce); debounce = undefined; calculate();
  } else if (changed) scheduleCalculation();
}
for (const field of definitions) {
  const wrapper = document.createElement('div');
  wrapper.className = 'element-control';
  const numberStep = field.key === 'a' || field.key === 'dt' ? 1 : field.step;
  wrapper.innerHTML = `<div class="control-row"><label for="${field.key}">${field.name}<span class="element-symbol">${field.symbol}</span></label><div class="number-wrap"><input class="number-input" id="${field.key}" type="number" min="${field.min}" max="${field.max}" step="${numberStep}" value="${field.value}" aria-label="${field.name} ${field.unit}"><span class="unit">${field.unit}</span></div></div><input id="range-${field.key}" type="range" min="${field.min}" max="${field.max}" step="any" value="${field.value}" aria-label="${field.name}のスライダー" aria-valuetext="${field.value} ${field.unit}"><div class="range-labels"><span>${field.min.toLocaleString()}</span><span>${field.max.toLocaleString()} ${field.unit}</span></div>`;
  $(field.key === 'hours' || field.key === 'dt' ? 'time-controls' : 'element-controls').append(wrapper);
  const range = $(`range-${field.key}`), number = $(field.key);
  range.addEventListener('input',() => {
    const raw = Number(range.value);
    const snapped = raw === field.max ? raw : Number((field.min + Math.round((raw-field.min)/field.step)*field.step).toFixed(8));
    setField(field,snapped); number.value = values[field.key];
  });
  range.addEventListener('keydown',(event) => {
    const direction = {ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1,PageUp:10,PageDown:-10}[event.key];
    if (direction === undefined && !['Home','End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? field.min : event.key === 'End' ? field.max : Number((values[field.key]+direction*field.step).toFixed(8));
    setField(field,next); number.value = values[field.key];
  });
  number.addEventListener('input',() => {
    if (number.value === '') return;
    const parsed = Number(number.value);
    if (Number.isFinite(parsed) && parsed >= field.min && parsed <= field.max) setField(field,parsed);
  });
  const commit = () => {
    const parsed = number.value === '' ? NaN : Number(number.value);
    if (!Number.isFinite(parsed)) { number.value = values[field.key]; return; }
    setField(field,parsed,{commit:true});
  };
  number.addEventListener('change',commit);
  number.addEventListener('blur',commit);
  number.addEventListener('keydown',(event) => {
    if (event.key === 'Enter') { event.preventDefault(); commit(); }
  });
}
$('orbit-controls').addEventListener('submit',(event) => event.preventDefault());

function timeLabel(seconds) {
  const rounded = Math.round(seconds);
  return [Math.floor(rounded/3600),Math.floor(rounded/60)%60,rounded%60].map((part) => String(part).padStart(2,'0')).join(':');
}
function setRendering(working) { $('visualization').setAttribute('aria-busy',String(working)); }
function showError(error) {
  failed = true;
  $('error-message').hidden = false;
  $('error-message').textContent = `図を表示できませんでした。ページを再読み込みしてください。 ${error.message || error}`;
  setRendering(false); console.error(error);
}
function queueRender(mode) {
  if (pending !== 'orbit') pending = mode;
  setRendering(true); void renderQueue();
}
async function renderQueue() {
  if (busy || !orbit || failed) return;
  busy = true;
  try {
    while (pending) {
      const mode = pending; pending = null;
      if (mode === 'marker') await updateTime(); else await renderCharts();
    }
  } catch (error) { showError(error); }
  finally { busy = false; setRendering(Boolean(debounce)); }
}
function updateReadout() {
  $('metric-time').textContent = timeLabel(orbit.times[index]);
  $('metric-altitude').textContent = Math.round(orbit.alt[index]).toLocaleString('ja-JP');
  $('metric-period').textContent = (2*Math.PI*Math.sqrt(values.a**3/MU_EARTH)/60).toFixed(1);
  $('time-readout').textContent = `t = ${Math.round(orbit.times[index]).toLocaleString('ja-JP')} s`;
  $('time-end').textContent = timeLabel(orbit.times.at(-1));
  $('time-index').setAttribute('aria-valuetext',`${timeLabel(orbit.times[index])}、高度 ${Math.round(orbit.alt[index])} km`);
  $('time-index').value = index;
  if (document.activeElement !== $('time-index-number')) $('time-index-number').value = index;
  const state=paths.states[index];
  $('satellite-lighting').textContent=`衛星：${LIGHT_LABELS[state]}`;
  $('satellite-lighting').style.color=ORBIT_STYLES[state].color;
  $('satellite-lighting').dataset.state=state;
}
function sunFor(view,time=orbit.times[index],selectedSeason=season) {
  const declination=SEASONS[selectedSeason].declinationDeg;
  return view==='eci'?sunDirectionEci(declination):sunDirectionEcef(declination,time);
}
function calculate() {
  if (!earthReady || failed) return;
  if (!window.Plotly) { showError(new Error('描画ライブラリを読み込めません。ネットワーク接続を確認してください。')); return; }
  try { orbit = propagateOrbit(values); }
  catch (error) { showError(error); return; }
  paths=buildOrbitPaths(orbit,sunFor('eci',0));
  if (initial) { index = Math.floor(orbit.times.length/4); initial = false; }
  index = Math.min(index,orbit.times.length-1);
  $('time-index').max = orbit.times.length-1;
  $('time-index-number').max = orbit.times.length-1;
  if (Number($('time-index-number').value) > index) $('time-index-number').value = index;
  updateReadout(); queueRender('orbit');
}
function scheduleCalculation() {
  clearTimeout(debounce); setRendering(true);
  debounce = setTimeout(() => { debounce = undefined; calculate(); },160);
}

const config = {
  responsive:true,displaylogo:false,scrollZoom:true,
  modeBarButtonsToRemove:['sendDataToCloud','select2d','lasso2d'],
  toImageButtonOptions:{format:'png',filename:'orbital-elements',scale:2},
};
const baseLayout = {
  paper_bgcolor:panelColor,plot_bgcolor:panelColor,
  font:{family:'"Segoe UI", "Yu Gothic UI", sans-serif',size:10,color:'#94a3b8'},
  margin:{l:5,r:5,t:5,b:15},showlegend:false,uirevision:'orbit-visualizer',
};
function captureCamera(view) {
  const camera = $(`plot-${view}`).layout?.scene?.camera;
  if (camera) cameras.set(view,structuredClone(camera));
}
function isotropicViewExtent() {
  // Include the globe and both complete plotted paths in one origin-centered cube.
  // The same limit on all axes keeps a kilometre equally long in every direction.
  let extent = R_EARTH*1.001;
  for (const view of ['eci','ecef']) {
    for (const position of orbit[view]) {
      for (const component of position) extent = Math.max(extent,Math.abs(component));
    }
  }
  return extent*1.06;
}
function squareSceneDomain(container) {
  const width = Math.max(1,container.clientWidth-baseLayout.margin.l-baseLayout.margin.r);
  const height = Math.max(1,container.clientHeight-baseLayout.margin.t-baseLayout.margin.b);
  const xSpan = Math.min(1,height/width);
  const ySpan = Math.min(1,width/height);
  // Use the short side for both dimensions, leaving the camera and its zoom alone.
  return {x:[(1-xSpan)/2,(1+xSpan)/2],y:[(1-ySpan)/2,(1+ySpan)/2]};
}
function threeDimensionalLayout(view) {
  const axis = (title) => ({title:{text:title,font:{size:10}},gridcolor:'#26344a',zerolinecolor:'#3c5169',showbackground:false,tickfont:{size:9},nticks:4,autorange:false});
  captureCamera(view);
  const camera = structuredClone(cameras.get(view) || {eye:{x:1.5,y:1.5,z:1},center:{x:0,y:0,z:0},up:{x:0,y:0,z:1}});
  return {...baseLayout,scene:{aspectmode:'manual',aspectratio:{x:1,y:1,z:1},domain:squareSceneDomain($(`plot-${view}`)),bgcolor:panelColor,xaxis:axis('x [km]'),yaxis:axis('y [km]'),zaxis:axis('z [km]'),camera,uirevision:`${view}-camera`}};
}
function visibleViews() { return ['eci','ecef','map'].filter((view) => $(`show-${view}`).checked); }
function displayOptions() {
  return {illumination:$('show-illumination').checked,shadow:$('show-shadow').checked,
    sun:$('show-sun').checked,mapStyle:$('map-style').value};
}
function updateDisplayLabels(options) {
  $('legend-uniform').hidden=options.illumination;
  for(const name of ['sunlit','penumbra','umbra'])$(`legend-${name}`).hidden=!options.illumination;
  $('legend-terminator').hidden=!options.shadow;
  $('map-description').textContent=`${options.mapStyle==='simple'?'海と陸を分けた簡易地図':'地球写真'}の正距円筒図${options.shadow?'。暗い部分は地表の夜':''}`;
}
async function renderCharts() {
  const views = visibleViews();
  const options=displayOptions();
  updateDisplayLabels(options);
  $('charts').dataset.count = views.length;
  $('empty-state').hidden = views.length > 0;
  for (const view of ['eci','ecef','map']) $(`panel-${view}`).hidden = !views.includes(view);
  const extent = isotropicViewExtent();
  for (const view of views) {
    const container = $(`plot-${view}`);
    if (view === 'map') {
      const layout=mapLayout(baseLayout,options);
      if(initialized.has('map')) {
        for(const axis of ['xaxis','yaxis']) {
          const range=container.layout?.[axis]?.range;
          if(range)layout[axis].range=[...range];
        }
      }
      await Plotly.react(container,mapTraces(orbit,paths,index,sunFor('map'),options),layout,config);
    } else {
      const layout = threeDimensionalLayout(view);
      for (const axis of ['xaxis','yaxis','zaxis']) layout.scene[axis].range = [-extent,extent];
      await Plotly.react(container,coordinateTraces(orbit,paths,view,index,sunFor(view),options),layout,config);
      if (!cameraListeners.has(view)) {
        container.on('plotly_relayout',() => captureCamera(view));
        cameraListeners.add(view);
      }
    }
    initialized.add(view);
  }
}
async function updateTime() {
  // Geography rotates in ECI only. Cameras and the ECEF globe stay fixed.
  const selectedIndex = index;
  const selectedOrbit = orbit;
  const selectedPaths = paths;
  const selectedSeason = season;
  const options=displayOptions();
  for (const view of visibleViews()) {
    if (!initialized.has(view)) { pending = 'orbit'; continue; }
    const container = $(`plot-${view}`);
    const sun=sunFor(view,selectedOrbit.times[selectedIndex],selectedSeason);
    const update=view==='map'?timeUpdateMap(selectedOrbit,selectedIndex,sun,options):timeUpdate3d(container,selectedOrbit,selectedPaths,view,selectedIndex,sun,options);
    await Plotly.restyle(container,update.data,update.indices);
    const markerState=options.illumination?selectedPaths.states[selectedIndex]:'sunlit';
    if(view==='map')await Plotly.restyle(container,{'marker.color':ORBIT_STYLES[markerState].color,'marker.line.color':markerState==='sunlit'?'#fde047':'#a5b4fc'},[7]);
  }
}
function selectTime(value,{commit=false}={}) {
  if (!orbit || !Number.isFinite(value)) return;
  index = Math.min(orbit.times.length-1,Math.max(0,Math.round(value)));
  updateReadout();
  if (commit) $('time-index-number').value = index;
  queueRender('marker');
}
$('time-index').addEventListener('input',() => selectTime(Number($('time-index').value)));
$('time-index-number').addEventListener('input',() => {
  const input = $('time-index-number');
  if (input.value !== '' && Number(input.value) >= 0 && Number(input.value) <= Number(input.max)) selectTime(Number(input.value));
});
const commitTime = () => selectTime($('time-index-number').value === '' ? index : Number($('time-index-number').value),{commit:true});
$('time-index-number').addEventListener('change',commitTime);
$('time-index-number').addEventListener('blur',commitTime);
$('time-index-number').addEventListener('keydown',(event) => {
  if (event.key === 'Enter') { event.preventDefault(); commitTime(); }
});
for (const view of ['eci','ecef','map']) $(`show-${view}`).addEventListener('change',() => queueRender('orbit'));
for(const control of ['show-illumination','show-shadow','show-sun','map-style']) {
  $(control).addEventListener('change',()=>queueRender('orbit'));
}
$('season').addEventListener('change',()=>{
  season=$('season').value;
  if(!orbit || !earthReady)return;
  paths=buildOrbitPaths(orbit,sunFor('eci',0));
  updateReadout();queueRender('orbit');
});
$('reset').addEventListener('click',() => {
  clearTimeout(debounce); debounce = undefined;
  Object.assign(values,defaults);
  season='equinox';$('season').value=season;
  for(const control of ['show-illumination','show-shadow','show-sun'])$(control).checked=true;
  $('map-style').value='photo';
  for (const field of definitions) { $(field.key).value = field.value; syncSlider(field,field.value); }
  for (const view of ['eci','ecef','map']) $(`show-${view}`).checked = true;
  initial = true; calculate(); $('time-index-number').value = index;
});

let resizeFrame;
async function resizePlot(view) {
  const container = $(`plot-${view}`);
  await Plotly.Plots.resize(container);
  if (view === 'map' || $(`panel-${view}`).hidden) return;
  const domain = squareSceneDomain(container);
  const previous = container.layout.scene.domain;
  if (['x','y'].some((axis) => domain[axis].some((value,index) => Math.abs(value-previous[axis][index]) > 1e-8))) {
    await Plotly.relayout(container,{'scene.domain':domain});
  }
}
const resizeObserver = new ResizeObserver(() => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    for (const view of visibleViews()) {
      const container = $(`plot-${view}`);
      if (initialized.has(view) && container.clientWidth > 0) {
        void resizePlot(view).catch((error) => {
          if (!$(`panel-${view}`).hidden) showError(error);
        });
      }
    }
  });
});
for (const view of ['eci','ecef','map']) resizeObserver.observe($(`plot-${view}`));
setRendering(true);
window.addEventListener('load',async () => {
  try { await loadEarthMap(); earthReady = true; calculate(); }
  catch (error) { showError(error); }
},{once:true});
