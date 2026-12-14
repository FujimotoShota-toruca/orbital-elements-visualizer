import { propagateOrbit, R_EARTH, MU_EARTH, OMEGA_EARTH } from './orbit.js';
import { loadEarthMap, makeEarthTraces, earthRotationUpdates } from './earth.js';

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
const orbitColor = '#55d9b0';
const markerColor = '#fb875e';
const panelColor = '#0f172a';
let orbit, debounce;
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
}
function calculate() {
  if (!earthReady || failed) return;
  if (!window.Plotly) { showError(new Error('描画ライブラリを読み込めません。ネットワーク接続を確認してください。')); return; }
  try { orbit = propagateOrbit(values); }
  catch (error) { showError(error); return; }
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
  topojsonURL:new URL('../assets/',import.meta.url).href,
  modeBarButtonsToRemove:['sendDataToCloud','select2d','lasso2d'],
  toImageButtonOptions:{format:'png',filename:'orbital-elements',scale:2},
};
const baseLayout = {
  paper_bgcolor:panelColor,plot_bgcolor:panelColor,
  font:{family:'"Segoe UI", "Yu Gothic UI", sans-serif',size:10,color:'#94a3b8'},
  margin:{l:5,r:5,t:5,b:15},showlegend:false,uirevision:'orbit-visualizer',
};
function coordinateTraces(coordinates,view) {
  const x = coordinates.map((r) => r[0]), y = coordinates.map((r) => r[1]), z = coordinates.map((r) => r[2]);
  const selected = coordinates[index];
  const theta = view === 'eci' ? OMEGA_EARTH*orbit.times[index] : 0;
  return [...makeEarthTraces(theta),
    {type:'scatter3d',uid:`${view}-orbit`,x,y,z,mode:'lines',name:'軌道',line:{width:4,color:orbitColor},hovertemplate:'x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>軌道</extra>'},
    {type:'scatter3d',uid:`${view}-satellite`,x:[selected[0]],y:[selected[1]],z:[selected[2]],mode:'markers',name:'衛星',marker:{size:5,color:markerColor},hovertemplate:'x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>選択時刻の衛星</extra>'},
  ];
}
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
async function renderCharts() {
  const views = visibleViews();
  $('charts').dataset.count = views.length;
  $('empty-state').hidden = views.length > 0;
  for (const view of ['eci','ecef','map']) $(`panel-${view}`).hidden = !views.includes(view);
  const extent = isotropicViewExtent();
  for (const view of views) {
    const container = $(`plot-${view}`);
    if (view === 'map') {
      await Plotly.react(container,[
        {type:'scattergeo',lat:orbit.lat,lon:orbit.lon,mode:'lines',name:'地上軌跡',line:{color:orbitColor,width:2},hovertemplate:'緯度 %{lat:.2f}°<br>経度 %{lon:.2f}°<extra>地上軌跡</extra>'},
        {type:'scattergeo',lat:[orbit.lat[index]],lon:[orbit.lon[index]],mode:'markers',name:'衛星',marker:{size:8,color:markerColor},hovertemplate:'緯度 %{lat:.2f}°<br>経度 %{lon:.2f}°<extra>選択時刻の衛星</extra>'},
      ],{...baseLayout,margin:{l:8,r:8,t:8,b:15},geo:{projection:{type:'mercator'},resolution:110,bgcolor:panelColor,showcountries:true,countrycolor:'#526174',showcoastlines:true,coastlinecolor:'#657286',showland:true,landcolor:'#766956',showocean:true,oceancolor:'#233f59',showlakes:true,lakecolor:'#233f59',showframe:false,lataxis:{showgrid:true,gridcolor:'#496176',range:[-80,80]},lonaxis:{showgrid:true,gridcolor:'#496176'},uirevision:'ground-track'}},config);
    } else {
      const layout = threeDimensionalLayout(view);
      for (const axis of ['xaxis','yaxis','zaxis']) layout.scene[axis].range = [-extent,extent];
      await Plotly.react(container,coordinateTraces(orbit[view],view),layout,config);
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
  for (const view of visibleViews()) {
    if (!initialized.has(view)) { pending = 'orbit'; continue; }
    const container = $(`plot-${view}`);
    if (view === 'map') await Plotly.restyle(container,{lat:[[selectedOrbit.lat[selectedIndex]]],lon:[[selectedOrbit.lon[selectedIndex]]]},[1]);
    else {
      const r = selectedOrbit[view][selectedIndex];
      if (view === 'eci') {
        const updates = earthRotationUpdates(OMEGA_EARTH*selectedOrbit.times[selectedIndex]);
        await Plotly.restyle(container,{
          x:[updates[0].x[0],updates[1].x[0],[r[0]]],
          y:[updates[0].y[0],updates[1].y[0],[r[1]]],
          z:[container.data[0].z,container.data[1].z,[r[2]]],
        },[0,1,3]);
      } else await Plotly.restyle(container,{x:[[r[0]]],y:[[r[1]]],z:[[r[2]]]},[3]);
    }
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
$('reset').addEventListener('click',() => {
  clearTimeout(debounce); debounce = undefined;
  Object.assign(values,defaults);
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
