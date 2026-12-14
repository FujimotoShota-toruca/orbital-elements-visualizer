import { makeEarthTraces, earthRotationUpdates } from './earth.js';
import { OMEGA_EARTH } from './orbit.js';
import { ORBIT_STYLES, illuminationTraces } from './scene-content.js';

export const LIGHT_LABELS = {sunlit:'日照',penumbra:'半影',umbra:'本影'};
const phases = ['sunlit','penumbra','umbra'];
const gold = '#fde047';
const earthImage = new URL('../assets/earth-day.jpg',import.meta.url).href;

function marker(state,size) {
  return {size,color:ORBIT_STYLES[state].color,line:{color:state === 'sunlit' ? gold : '#a5b4fc',width:2}};
}
function orbitTrace(coordinates,phase,threeDimensional) {
  const style = ORBIT_STYLES[phase];
  const dash = threeDimensional ? style.dash : ({sunlit:'solid',penumbra:'9px,4px',umbra:'5px,4px'}[phase]);
  return {type:threeDimensional?'scatter3d':'scatter',...coordinates,mode:'lines',
    name:LIGHT_LABELS[phase],uid:`${threeDimensional?'3d':'map'}-${phase}`,
    line:{width:2,color:style.color,dash},opacity:.95,showlegend:false,connectgaps:false,
    hovertemplate:threeDimensional ? `x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>${LIGHT_LABELS[phase]}</extra>` : `経度 %{x:.2f}°<br>緯度 %{y:.2f}°<extra>${LIGHT_LABELS[phase]}</extra>`};
}
function terminatorTrace(coordinates,threeDimensional) {
  return {type:threeDimensional?'scatter3d':'scatter',...coordinates,mode:'lines',name:'昼夜境界',
    line:{color:'#fef08a',width:1.35,dash:threeDimensional?'dashdot':'13px,5px,2px,5px'},
    opacity:.86,hoverinfo:'skip',showlegend:false};
}
function solarTrace(coordinates,threeDimensional) {
  return {type:threeDimensional?'scatter3d':'scatter',...coordinates,mode:'markers+text',text:['SUN'],
    name:'太陽直下方向',marker:{size:threeDimensional?3:5,color:gold},textposition:'top center',
    textfont:{color:gold,size:9},hoverinfo:'name',showlegend:false};
}
export function coordinateTraces(orbit,paths,view,index,sun) {
  const coordinates=orbit[view],r=coordinates[index];
  const theta=view==='eci'?OMEGA_EARTH*orbit.times[index]:0;
  const illumination=illuminationTraces(sun);
  return [...makeEarthTraces(theta,sun),
    {type:'scatter3d',x:coordinates.map(r=>r[0]),y:coordinates.map(r=>r[1]),z:coordinates.map(r=>r[2]),
      uid:`${view}-orbit-bounds`,mode:'lines',opacity:0,hoverinfo:'skip',showlegend:false},
    {type:'scatter3d',x:[r[0]],y:[r[1]],z:[r[2]],uid:`${view}-satellite`,mode:'markers',
      name:'衛星',marker:marker(paths.states[index],5),hovertemplate:'x: %{x:.1f} km<br>y: %{y:.1f} km<br>z: %{z:.1f} km<extra>選択時刻の衛星</extra>'},
    ...phases.map(phase=>orbitTrace(paths[view][phase],phase,true)),
    terminatorTrace(illumination.terminator3d,true),solarTrace(illumination.sun3d,true),
  ];
}
export function mapTraces(orbit,paths,index,sun) {
  const illumination=illuminationTraces(sun);
  return [
    // Keep a single Cartesian z-order: Plotly 4.1 image layers are shared by
    // cloned z-order subplots, which can remove a below-layer background image.
    {type:'scatter',...illumination.nightMap,mode:'lines',fill:'toself',fillcolor:'rgba(2,6,23,.58)',
      line:{width:0},name:'地表の夜',hoverinfo:'skip',showlegend:false},
    {type:'scatter',x:orbit.lon,y:orbit.lat,mode:'lines',opacity:0,hoverinfo:'skip',showlegend:false},
    ...phases.map(phase=>orbitTrace(paths.map[phase],phase,false)),
    terminatorTrace(illumination.terminatorMap,false),solarTrace(illumination.sunMap,false),
    {type:'scatter',x:[orbit.lon[index]],y:[orbit.lat[index]],mode:'markers',name:'衛星',
      marker:marker(paths.states[index],9),hovertemplate:'経度 %{x:.2f}°<br>緯度 %{y:.2f}°<extra>選択時刻の衛星</extra>'},
  ];
}
export function mapLayout(base) {
  const axis = {autorange:false,constrain:'domain',zeroline:false,gridcolor:'rgba(148,163,184,.16)',tickfont:{size:9},fixedrange:false};
  return {...base,plot_bgcolor:'rgba(0,0,0,0)',margin:{l:34,r:10,t:10,b:28},dragmode:'pan',uirevision:'photographic-ground-track',
    images:[{source:earthImage,xref:'x',yref:'y',x:-180,y:90,sizex:360,sizey:180,xanchor:'left',yanchor:'top',sizing:'stretch',opacity:.78,layer:'below'}],
    xaxis:{...axis,range:[-180,180],dtick:60,title:{text:'経度 [°]',font:{size:10}}},
    yaxis:{...axis,range:[-90,90],dtick:30,scaleanchor:'x',scaleratio:1,title:{text:'緯度 [°]',font:{size:10}}}};
}
export function timeUpdate3d(container,orbit,paths,view,index,sun) {
  const theta=view==='eci'?OMEGA_EARTH*orbit.times[index]:0;
  const updates=earthRotationUpdates(theta,sun);
  const r=orbit[view][index],light=illuminationTraces(sun);
  return {indices:[0,1,3,7,8],data:{
    x:[updates[0].x[0],updates[1].x[0],[r[0]],light.terminator3d.x,light.sun3d.x],
    y:[updates[0].y[0],updates[1].y[0],[r[1]],light.terminator3d.y,light.sun3d.y],
    z:[container.data[0].z,container.data[1].z,[r[2]],light.terminator3d.z,light.sun3d.z],
    vertexcolor:[updates[0].vertexcolor[0],undefined,undefined,undefined,undefined],
    'marker.color':[undefined,undefined,ORBIT_STYLES[paths.states[index]].color,undefined,undefined],
    'marker.line.color':[undefined,undefined,paths.states[index]==='sunlit'?gold:'#a5b4fc',undefined,undefined],
  }};
}
export function timeUpdateMap(orbit,index,sun) {
  const light=illuminationTraces(sun);
  return {indices:[7,5,6,0],data:{
    x:[[orbit.lon[index]],light.terminatorMap.x,light.sunMap.x,light.nightMap.x],
    y:[[orbit.lat[index]],light.terminatorMap.y,light.sunMap.y,light.nightMap.y],
  }};
}
