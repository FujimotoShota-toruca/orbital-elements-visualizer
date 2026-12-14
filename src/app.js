import { propagateOrbit, R_EARTH, MU_EARTH } from './orbit.js';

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
const orbitColor = '#55d9b0';
const markerColor = '#fb875e';
const panelColor = '#0f172a';
let orbit;
let index = 0;
let initial = true;
let busy = false;
let pending = null;
let debounce;
let failed = false;
const initialized = new Set();

function normalizeInput(field,value) {
  const clamped=Math.min(field.max,Math.max(field.min,value));
  if(clamped===field.max)return field.max;
  return Number((field.min+Math.round((clamped-field.min)/field.step)*field.step).toFixed(6));
}
function syncSlider(field,value) {
  const range=$(`range-${field.key}`);
  range.value=value===field.max ? Math.ceil((field.max-field.min)/field.step) : Math.round((value-field.min)/field.step);
  range.setAttribute('aria-valuetext',`${value} ${field.unit}`);
}

for (const field of definitions) {
  const wrapper = document.createElement('div');
  wrapper.className = 'element-control';
  wrapper.innerHTML = `<div class="control-row"><label for="${field.key}">${field.name}<span class="element-symbol">${field.symbol}</span></label><div class="number-wrap"><input class="number-input" id="${field.key}" type="number" min="${field.min}" max="${field.max}" step="${field.step}" value="${field.value}" aria-label="${field.name} ${field.unit}"><span class="unit">${field.unit}</span></div></div><input id="range-${field.key}" type="range" min="0" max="${Math.ceil((field.max-field.min)/field.step)}" step="1" value="${Math.round((field.value-field.min)/field.step)}" aria-label="${field.name}のスライダー" aria-valuetext="${field.value} ${field.unit}"><div class="range-labels"><span>${field.min.toLocaleString()}</span><span>${field.max.toLocaleString()} ${field.unit}</span></div>`;
  $(field.key === 'hours' || field.key === 'dt' ? 'time-controls' : 'element-controls').append(wrapper);
  const range = $(`range-${field.key}`);
  const number = $(field.key);
  range.addEventListener('input', () => {
    values[field.key] = Number(Math.min(field.max,field.min+Number(range.value)*field.step).toFixed(6));
    number.value = values[field.key];
    syncSlider(field,values[field.key]);
    scheduleCalculation();
  });
  number.addEventListener('change', () => {
    const parsed = number.value === '' ? NaN : Number(number.value);
    if (!Number.isFinite(parsed)) { number.value = values[field.key]; return; }
    values[field.key] = normalizeInput(field,parsed);
    number.value = values[field.key];
    syncSlider(field,values[field.key]);
    scheduleCalculation();
  });
}
$('orbit-controls').addEventListener('submit', (event) => event.preventDefault());

function timeLabel(seconds) {
  const rounded = Math.round(seconds);
  return [Math.floor(rounded/3600),Math.floor(rounded/60)%60,rounded%60].map((part) => String(part).padStart(2,'0')).join(':');
}
function setStatus(message,working=false) {
  $('calculation-status').textContent = message;
  $('calculation-status').dataset.busy = String(working);
}
function showError(error) {
  failed = true;
  $('error-message').hidden = false;
  $('error-message').textContent = `図を表示できませんでした。ページを再読み込みしてください。 ${error.message || error}`;
  setStatus('表示エラー');
  console.error(error);
}
function queueRender(mode) {
  if (pending !== 'orbit') pending = mode;
  void renderQueue();
}
async function renderQueue() {
  if (busy || !orbit || failed) return;
  busy = true;
  try {
    while (pending) {
      const mode = pending;
      pending = null;
      setStatus(mode === 'orbit' ? '軌道を描画中' : '位置を更新中',true);
      if (mode === 'marker') await updateMarkers();
      else await renderCharts();
    }
    setStatus('表示中');
  } catch (error) { showError(error); }
  finally { busy = false; }
}
function updateReadout() {
  $('metric-time').textContent = timeLabel(orbit.times[index]);
  $('metric-altitude').textContent = Math.round(orbit.alt[index]).toLocaleString('ja-JP');
  $('metric-period').textContent = (2*Math.PI*Math.sqrt(values.a**3/MU_EARTH)/60).toFixed(1);
  $('time-readout').textContent = `t = ${Math.round(orbit.times[index]).toLocaleString('ja-JP')} s · k = ${index} / ${orbit.times.length-1}`;
  $('time-end').textContent = timeLabel(orbit.times.at(-1));
  $('time-index').setAttribute('aria-valuetext',`${timeLabel(orbit.times[index])}、高度 ${Math.round(orbit.alt[index])} km`);
}
function calculate() {
  if (!window.Plotly) { showError(new Error('描画ライブラリを読み込めません。ネットワーク接続を確認してください。')); return; }
  try { orbit = propagateOrbit(values); }
  catch(error) {showError(error);return;}
  if (initial) { index = Math.floor(orbit.times.length/4); initial = false; }
  index = Math.min(index,orbit.times.length-1);
  $('time-index').max = orbit.times.length-1;
  $('time-index').value = index;
  updateReadout();
  queueRender('orbit');
}
function scheduleCalculation() {
  clearTimeout(debounce);
  setStatus('計算を更新中',true);
  debounce = setTimeout(calculate,110);
}
const sphere = (() => {
  const x=[],y=[],z=[];
  for(let row=0;row<24;row++) {
    const latitude=-Math.PI/2+row*Math.PI/23;
    const xs=[],ys=[],zs=[];
    for(let col=0;col<48;col++) {
      const longitude=col*2*Math.PI/47;
      xs.push(R_EARTH*Math.cos(latitude)*Math.cos(longitude));
      ys.push(R_EARTH*Math.cos(latitude)*Math.sin(longitude));
      zs.push(R_EARTH*Math.sin(latitude));
    }
    x.push(xs);y.push(ys);z.push(zs);
  }
  return {type:'surface',x,y,z,opacity:.65,showscale:false,hoverinfo:'skip',colorscale:[[0,'#14324d'],[.5,'#245d81'],[1,'#478aab']],lighting:{ambient:.7,diffuse:.6},showlegend:false};
})();
const config = {
  responsive:true,displaylogo:false,scrollZoom:true,
  topojsonURL:new URL('../assets/',import.meta.url).href,
  modeBarButtonsToRemove:['sendDataToCloud','select2d','lasso2d'],
  toImageButtonOptions:{format:'png',filename:'orbital-elements',scale:2},
};
const baseLayout = {
  paper_bgcolor:panelColor,plot_bgcolor:panelColor,
  font:{family:'"Segoe UI", "Yu Gothic UI", sans-serif',size:10,color:'#94a3b8'},
  margin:{l:5,r:5,t:5,b:15},showlegend:false,
  uirevision:'orbit-visualizer',
};
function coordinateTraces(coordinates) {
  const x=coordinates.map((r)=>r[0]),y=coordinates.map((r)=>r[1]),z=coordinates.map((r)=>r[2]);
  const selected=coordinates[index];
  return [sphere,
    {type:'scatter3d',x,y,z,mode:'lines',name:'軌道',line:{width:4,color:orbitColor},hovertemplate:'x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>軌道</extra>'},
    {type:'scatter3d',x:[selected[0]],y:[selected[1]],z:[selected[2]],mode:'markers',name:'衛星',marker:{size:5,color:markerColor},hovertemplate:'x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>選択時刻の衛星</extra>'},
  ];
}
function threeDimensionalLayout() {
  const axis=(title)=>({title:{text:title,font:{size:10}},gridcolor:'#26344a',zerolinecolor:'#3c5169',showbackground:false,tickfont:{size:9},nticks:4});
  return {...baseLayout,scene:{aspectmode:'data',bgcolor:panelColor,xaxis:axis('x [km]'),yaxis:axis('y [km]'),zaxis:axis('z [km]'),camera:{eye:{x:1.5,y:1.5,z:1}}}};
}
function visibleViews() { return ['eci','ecef','map'].filter((view)=>$(`show-${view}`).checked); }
async function renderCharts() {
  const views=visibleViews();
  $('charts').dataset.count=views.length;
  $('empty-state').hidden=views.length>0;
  for(const view of ['eci','ecef','map']) $(`panel-${view}`).hidden=!views.includes(view);
  // The shared scale keeps both 3D views comparable, including marker-only updates.
  const extent=values.a*(1+values.e)*1.06;
  for(const view of views) {
    const container=$(`plot-${view}`);
    if(view==='map') {
      await Plotly.react(container,[
        {type:'scattergeo',lat:orbit.lat,lon:orbit.lon,mode:'lines',name:'地上軌跡',line:{color:orbitColor,width:2},hovertemplate:'緯度 %{lat:.2f}°<br>経度 %{lon:.2f}°<extra>地上軌跡</extra>'},
        {type:'scattergeo',lat:[orbit.lat[index]],lon:[orbit.lon[index]],mode:'markers',name:'衛星',marker:{size:8,color:markerColor},hovertemplate:'緯度 %{lat:.2f}°<br>経度 %{lon:.2f}°<extra>選択時刻の衛星</extra>'},
      ],{...baseLayout,margin:{l:8,r:8,t:8,b:15},geo:{projection:{type:'mercator'},resolution:110,bgcolor:panelColor,showcountries:true,countrycolor:'#526174',showcoastlines:true,coastlinecolor:'#657286',showland:true,landcolor:'#766956',showocean:true,oceancolor:'#233f59',showlakes:true,lakecolor:'#233f59',showframe:false,lataxis:{showgrid:true,gridcolor:'#496176',range:[-80,80]},lonaxis:{showgrid:true,gridcolor:'#496176'},uirevision:'ground-track'}},config);
    } else {
      const layout=threeDimensionalLayout();
      for(const axis of ['xaxis','yaxis','zaxis']) layout.scene[axis].range=[-extent,extent];
      await Plotly.react(container,coordinateTraces(orbit[view]),layout,config);
    }
    initialized.add(view);
  }
}
async function updateMarkers() {
  for(const view of visibleViews()) {
    if(!initialized.has(view)) { pending='orbit';continue; }
    if(view==='map') await Plotly.restyle($('plot-map'),{lat:[[orbit.lat[index]]],lon:[[orbit.lon[index]]]},[1]);
    else {
      const r=orbit[view][index];
      await Plotly.restyle($(`plot-${view}`),{x:[[r[0]]],y:[[r[1]]],z:[[r[2]]]},[2]);
    }
  }
}
$('time-index').addEventListener('input',()=>{
  if(!orbit)return;
  index=Number($('time-index').value);
  updateReadout();queueRender('marker');
});
for(const view of ['eci','ecef','map']) $(`show-${view}`).addEventListener('change',()=>queueRender('orbit'));
$('reset').addEventListener('click',()=>{
  clearTimeout(debounce);
  Object.assign(values,defaults);
  for(const field of definitions) {$(field.key).value=field.value;syncSlider(field,field.value);}
  for(const view of ['eci','ecef','map'])$(`show-${view}`).checked=true;
  initial=true;calculate();
});
window.addEventListener('load',calculate,{once:true});
