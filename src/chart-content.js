import { makeEarthTraces, earthRotationUpdates } from './earth.js';
import { OMEGA_EARTH } from './orbit.js';
import { ORBIT_STYLES, illuminationTraces } from './scene-content.js';
import { bundledAsset } from './assets.js';

export const LIGHT_LABELS = {sunlit:'日照',penumbra:'半影',umbra:'本影'};
const phases = ['sunlit','penumbra','umbra'];
const gold = '#fde047';
const earthImage = bundledAsset('earth-day.jpg').href;
const simpleEarthImage = bundledAsset('earth-simple.svg').href;

function displayOptions(options) {
  return {illumination:options.illumination !== false,shadow:options.shadow !== false,
    sun:options.sun !== false,mapStyle:options.mapStyle === 'simple' ? 'simple' : 'photo'};
}
function marker(state,size,illumination=true) {
  const displayedState=illumination?state:'sunlit';
  return {size,color:ORBIT_STYLES[displayedState].color,line:{color:displayedState === 'sunlit' ? gold : '#a5b4fc',width:2}};
}
function orbitTrace(coordinates,phase,threeDimensional,visible) {
  const style = ORBIT_STYLES[phase];
  const dash = threeDimensional ? style.dash : ({sunlit:'solid',penumbra:'9px,4px',umbra:'5px,4px'}[phase]);
  return {type:threeDimensional?'scatter3d':'scatter',...coordinates,mode:'lines',
    name:LIGHT_LABELS[phase],uid:`${threeDimensional?'3d':'map'}-${phase}`,
    line:{width:threeDimensional?4:2,color:style.color,dash},opacity:.95,visible,showlegend:false,connectgaps:false,
    hovertemplate:threeDimensional ? `x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>${LIGHT_LABELS[phase]}</extra>` : `経度 %{x:.2f}°<br>緯度 %{y:.2f}°<extra>${LIGHT_LABELS[phase]}</extra>`};
}
function terminatorTrace(coordinates,threeDimensional,visible) {
  return {type:threeDimensional?'scatter3d':'scatter',...coordinates,mode:'lines',name:'昼夜境界',
    line:{color:'#fef08a',width:1.35,dash:threeDimensional?'dashdot':'13px,5px,2px,5px'},
    opacity:.86,visible,hoverinfo:'skip',showlegend:false};
}
function solarTrace(coordinates,threeDimensional,visible) {
  return {type:threeDimensional?'scatter3d':'scatter',...coordinates,mode:'markers+text',text:['SUN'],
    name:'太陽直下方向',marker:{size:threeDimensional?3:5,color:gold},textposition:'top center',
    textfont:{color:gold,size:9},visible,hoverinfo:'name',showlegend:false};
}
function uniformOrbitTrace(coordinates,threeDimensional,illumination,uid) {
  return {type:threeDimensional?'scatter3d':'scatter',...coordinates,uid,mode:'lines',
    name:'軌道',line:{width:threeDimensional?4:2,color:ORBIT_STYLES.sunlit.color,dash:'solid'},
    opacity:illumination?0:.95,hoverinfo:illumination?'skip':undefined,showlegend:false,connectgaps:false,
    hovertemplate:threeDimensional?'x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>軌道</extra>':'経度 %{x:.2f}°<br>緯度 %{y:.2f}°<extra>軌道</extra>'};
}
function continuousMapPath(orbit) {
  const x=[],y=[];
  for(let index=0;index<orbit.lon.length;index++) {
    if(index>0 && Math.abs(orbit.lon[index]-orbit.lon[index-1])>180) {x.push(null);y.push(null);}
    x.push(orbit.lon[index]);y.push(orbit.lat[index]);
  }
  return {x,y};
}
export function coordinateTraces(orbit,paths,view,index,sun,options={}) {
  const display=displayOptions(options);
  const coordinates=orbit[view],r=coordinates[index];
  const theta=view==='eci'?OMEGA_EARTH*orbit.times[index]:0;
  const illumination=illuminationTraces(sun);
  return [...makeEarthTraces(theta,display.shadow?sun:null,display.mapStyle),
    uniformOrbitTrace({x:coordinates.map(r=>r[0]),y:coordinates.map(r=>r[1]),z:coordinates.map(r=>r[2])},true,display.illumination,`${view}-orbit-bounds`),
    {type:'scatter3d',x:[r[0]],y:[r[1]],z:[r[2]],uid:`${view}-satellite`,mode:'markers',
      name:'衛星',marker:marker(paths.states[index],5,display.illumination),hovertemplate:'x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>選択時刻の衛星</extra>'},
    ...phases.map(phase=>orbitTrace(paths[view][phase],phase,true,display.illumination)),
    terminatorTrace(illumination.terminator3d,true,display.shadow),solarTrace(illumination.sun3d,true,display.sun),
  ];
}
export function mapTraces(orbit,paths,index,sun,options={}) {
  const display=displayOptions(options);
  const illumination=illuminationTraces(sun);
  return [
    // Keep a single Cartesian z-order: Plotly 4.1 image layers are shared by
    // cloned z-order subplots, which can remove a below-layer background image.
    {type:'scatter',...illumination.nightMap,mode:'lines',fill:'toself',fillcolor:'rgba(2,6,23,.58)',
      line:{width:0},name:'地表の夜',visible:display.shadow,hoverinfo:'skip',showlegend:false},
    uniformOrbitTrace(continuousMapPath(orbit),false,display.illumination,'map-orbit-bounds'),
    ...phases.map(phase=>orbitTrace(paths.map[phase],phase,false,display.illumination)),
    terminatorTrace(illumination.terminatorMap,false,display.shadow),solarTrace(illumination.sunMap,false,display.sun),
    {type:'scatter',x:[orbit.lon[index]],y:[orbit.lat[index]],mode:'markers',name:'衛星',
      marker:marker(paths.states[index],9,display.illumination),hovertemplate:'経度 %{x:.2f}°<br>緯度 %{y:.2f}°<extra>選択時刻の衛星</extra>'},
  ];
}
export function mapLayout(base,options={}) {
  const display=displayOptions(options);
  const axis = {autorange:false,constrain:'domain',zeroline:false,gridcolor:'rgba(148,163,184,.16)',tickfont:{size:9},fixedrange:false};
  return {...base,plot_bgcolor:'rgba(0,0,0,0)',margin:{l:34,r:10,t:10,b:28},dragmode:'pan',uirevision:'photographic-ground-track',
    images:[{source:display.mapStyle==='simple'?simpleEarthImage:earthImage,xref:'x',yref:'y',x:-180,y:90,sizex:360,sizey:180,xanchor:'left',yanchor:'top',sizing:'stretch',opacity:display.mapStyle==='simple'?1:.78,layer:'below'}],
    xaxis:{...axis,range:[-180,180],dtick:60,title:{text:'経度 [°]',font:{size:10}}},
    yaxis:{...axis,range:[-90,90],dtick:30,scaleanchor:'x',scaleratio:1,title:{text:'緯度 [°]',font:{size:10}}}};
}
export function timeUpdate3d(container,orbit,paths,view,index,sun,options={}) {
  const display=displayOptions(options);
  const theta=view==='eci'?OMEGA_EARTH*orbit.times[index]:0;
  const updates=earthRotationUpdates(theta,display.shadow?sun:null,display.mapStyle);
  const r=orbit[view][index],light=illuminationTraces(sun);
  return {indices:[0,1,3,7,8],data:{
    x:[updates[0].x[0],updates[1].x[0],[r[0]],light.terminator3d.x,light.sun3d.x],
    y:[updates[0].y[0],updates[1].y[0],[r[1]],light.terminator3d.y,light.sun3d.y],
    z:[container.data[0].z,container.data[1].z,[r[2]],light.terminator3d.z,light.sun3d.z],
    vertexcolor:[updates[0].vertexcolor[0],undefined,undefined,undefined,undefined],
    'marker.color':[undefined,undefined,ORBIT_STYLES[display.illumination?paths.states[index]:'sunlit'].color,undefined,undefined],
    'marker.line.color':[undefined,undefined,!display.illumination||paths.states[index]==='sunlit'?gold:'#a5b4fc',undefined,undefined],
  }};
}
export function timeUpdateMap(orbit,index,sun,options={}) {
  // mapTraces owns visibility; time updates never re-enable hidden overlays.
  const light=illuminationTraces(sun);
  return {indices:[7,5,6,0],data:{
    x:[[orbit.lon[index]],light.terminatorMap.x,light.sunMap.x,light.nightMap.x],
    y:[[orbit.lat[index]],light.terminatorMap.y,light.sunMap.y,light.nightMap.y],
  }};
}
