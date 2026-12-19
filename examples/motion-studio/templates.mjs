import {geoDistance} from 'd3-geo';
import {instrumentPalette,atlasPalette,engravingPalette} from './palettes.mjs';

const k = (at,value,ease) => ({at,value,...(ease ? {ease} : {})});
const hold = (start,end,value) => [k(start,value),k(end,value)];
const grad=(from,to,colors)=>({type:'linear',from,to,stops:colors.map((color,i)=>[i/(colors.length-1),color])});
const ring=(radius,stroke,strokeWidth=2)=>({type:'circle',radius,fill:null,stroke,strokeWidth});
const circle=(radius,fill,extra={})=>({type:'circle',radius,fill,...extra});
const text=(content,x,y,fontSize,fill,extra={})=>({type:'text',text:content,x,y,fontSize,fill,fontFamily:'DM Sans',...extra});
const line=(points,stroke,strokeWidth=2,extra={})=>({type:'line',points,stroke,strokeWidth,...extra});
const group=(id,x,y,children,extra={})=>({id,type:'group',x,y,children,...extra});
const polar=(r,angle)=>[r*Math.cos(angle*Math.PI/180),r*Math.sin(angle*Math.PI/180)].map(x=>+x.toFixed(2));
const silver=grad([-250,-220],[230,320],['$reflection','$steelLight','$steelDark','$steelLight']);
const metal=grad([-150,-210],[170,240],['$graphiteLight','$graphite','$graphiteShadow']);

function screw(x,y,ang) {
  return group('screw-'+ang,x,y,[circle(11,'$graphiteShadow'),circle(8,silver),line([[-5,0],[5,0]],'$graphiteShadow',2.6)],{rotate:ang+13});
}

export function mechanism(palette=instrumentPalette) {
  const cx=820,cy=560,ink='$ink',accent='$index';
  // An original schematic. The scalloped cam, ball and spring share the same indexed positions.
  const teeth=18, turn=20;
  const profile=Array.from({length:teeth*20},(_,i)=>{
    const a=i*360/(teeth*20), radius=234 - 9*(1+Math.cos(a*teeth*Math.PI/180));
    return (i?'L':'M')+polar(radius,a).join(' ');
  }).join(' ')+' Z';
  const rack=[];
  for(let angle=0;angle<360;angle+=5) rack.push(line([polar(284,angle),polar(angle%20===0?266:277,angle)],angle%20===0?'$steelLight':'$engraving',angle%20===0?3:1.7));
  const dial=group('cam',0,0,[
    {type:'path',d:profile,fill:metal,stroke:'$steelLight',strokeWidth:2.6},
    ring(197,'$steelDark',2),ring(190,'$recess',4),
    ...Array.from({length:teeth},(_,i)=>group('rib-'+i,0,0,[
      {type:'rect',x:153,y:-4,width:31,height:8,radius:3,fill:i===0?accent:'$steel'}],{rotate:i*turn})),
    circle(127,silver),circle(111,'$graphite'),ring(98,'$steelDark',1.7),
    ...[30,150,270].map(a=>screw(...polar(79,a),a)),circle(32,'$recess'),ring(38,'$steel',3),
    line([[42,0],[115,0]],accent,4)
  ],{rotate:[k(0,0),k(2.45,0),k(2.7,-2.5),k(3.3,turn),k(4.4,turn),k(5.16,turn*2)]});
  const ballX=[k(0,232),k(2.7,232),k(2.98,250),k(3.31,232,{type:'spring',frequency:5,damping:.71}),k(4.4,232),k(4.78,250),k(5.16,232,{type:'spring',frequency:5,damping:.71})];
  const coil=[[0,0],[10,0],...Array.from({length:14},(_,i)=>[14+i*3.7,i%2?11:-11]),[70,0],[80,0]];
  const mechanism=group('instrument',cx,cy,[
    circle(311,'$graphiteShadow'),circle(304,silver),circle(294,'$graphite'),...rack,
    circle(254,'$recess'),dial,
    group('spring-seat',313,0,[{type:'rect',x:0,y:-24,width:21,height:48,radius:5,fill:silver}]),
    group('follower',ballX,0,[circle(16,'$recess'),circle(13,silver),circle(3.5,'$reflection',{x:-3,y:-4})]),
    group('spring',313,0,[line(coil.map(([x,y])=>[-x,y]),'$reflection',4)],{scaleX:[k(0,.81),k(2.7,.81),k(2.98,.59),k(3.31,.81),k(4.4,.81),k(4.78,.59),k(5.16,.81)]}),
    group('bezel',0,0,[circle(254,grad([-200,-200],[180,210],['$graphiteLight','$graphite','$graphiteShadow'])),ring(246,'$steelLight',4),ring(224,'$engraving',1),
      ...Array.from({length:48},(_,i)=>line([polar(218,i*7.5),polar(210,i*7.5)],'$steel',1.3)),
      line([polar(197,-90),polar(143,-90)],accent,11)],
      {x:[k(0,0),k(.6,0),k(1.65,285)],y:[k(0,0),k(.6,0),k(1.65,-200)],
       opacity:[k(0,1),k(.75,1),k(1.65,0)],out:1.66})
  ],{scale:1.42});
  const story=[
    text('Rotary detent',1336,520,45,ink,{fontWeight:600,opacity:[k(.82,1),k(1.12,0)],out:1.12}),
    line([[1215,545],[1355,400],[1755,400]],'$rule',2,{in:1.8,trim:[k(1.8,0),k(2.45,1)]}),
    text('Ball + spring',1373,379,48,ink,{in:2.05}),
    text('20° per notch',1373,463,30,'$annotation',{in:5.16}),
  ];
  return {version:1,width:1920,height:1080,fps:60,duration:6.8,palette,
    background:'$surface',
    cues:{uncover:.6,first:3.31,second:5.16},camera:{x:[...hold(0,1.45,960),k(2.5,1008),k(4.05,1008),k(5.7,960)],
      y:540,zoom:[...hold(0,1.45,1),k(2.5,1.095),k(4.05,1.095),k(5.7,1)]},
    layers:[...story,mechanism]};
}

export function gulf(geography,timing,style='atlas',palette=style==='engraved'?engravingPalette:atlasPalette) {
  const {Tallinn,Helsinki}=geography.cityCoordinates;
  const km=Math.round(geoDistance(Tallinn,Helsinki)*6371.0088);
  const engraved=style==='engraved';
  const halo=engraved?'$halo':'$land', pinInk=engraved?'$pin':'$accent';
  const map={version:1,width:1920,height:1080,duration:Math.ceil(timing.spans.at(-1).end+.6),fps:60,fontFamily:'DM Sans',
    narration:timing.spans.map(s=>s.text).join(' '),timing:'timing.json',
    projection:{center:[24.9,59.82],longitudeSpan:4.3},
    palette,cues:{cross:{quote:timing.spans[1].text},arrive:{quote:timing.spans[2].text}},
    sources:[{id:'shore',file:'land.geojson',strokeWidth:1.6}],
    grid:{extent:[[17.6,55.6],[32.4,64.4]],step:[.5,.25],stroke:'$grid'},
    views:[{at:0,center:[24.85,59.69],zoom:1.32},{at:1,center:[24.85,59.69],zoom:1.32},
      {at:2.7,center:[24.83,59.795],zoom:.81},{at:4.5,center:[24.83,59.795],zoom:.81},{at:6.2,center:[24.83,59.8],zoom:1.03}],
    routes:[{id:'distance',coordinates:[Tallinn,Helsinki],stroke:'$accent',strokeWidth:5,
      trim:[k({cue:'cross'},0),k({cue:'arrive'},1)]}],
    pins:[
      {id:'estonia',position:[24.5,59.31],label:engraved?'E S T O N I A':'ESTONIA',align:'center',dot:false,ink:'$areaLabel',offset:[0,0],fontSize:27},
      {id:'finland',position:[25.38,60.29],label:engraved?'F I N L A N D':'FINLAND',align:'center',dot:false,ink:'$areaLabel',offset:[0,0],fontSize:27,in:2.3},
      {id:'tallinn',position:Tallinn,label:'Tallinn',ink:'$ink',halo,color:pinInk,fontSize:42,offset:[15,38]},
      {id:'helsinki',position:Helsinki,label:'Helsinki',ink:'$ink',halo,color:pinInk,fontSize:42,offset:[-18,-17],align:'right',in:2.1},
      {id:'gulf',position:[25.57,59.83],label:'Gulf of Finland',ink:'$seaLabel',dot:false,align:'center',fontSize:30,offset:[0,0]},
      {id:'readout',position:[24.805,59.79],label:km+' km',ink:'$accent',dot:false,align:'right',fontWeight:750,fontSize:62,offset:[-25,16],
       opacity:[k({cue:'arrive'},0),k({cue:'arrive',offset:.38},1)]},
      {id:'readout-note',position:[24.805,59.79],label:'straight-line distance',ink:'$note',dot:false,align:'right',fontSize:21,offset:[-26,49],
       opacity:[k({cue:'arrive'},0),k({cue:'arrive',offset:.38},1)]}
    ]};
  if(engraved){
    map.paper={seaSpacing:24,hatchSpacing:20,coastBands:[6,12,20,32],waterInk:'$waterInk',landInk:'$landInk'};
    for(const pin of map.pins)pin.halo=halo;
  }
  return map;
}
