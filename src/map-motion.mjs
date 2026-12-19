import {dirname} from 'node:path';
import {geoArea, geoGraticule, geoPath, geoProjection} from 'd3-geo';
import {json, safeId} from './common.mjs';
import {realFile,localPath} from './project-file.mjs';

function paperLines(bounds,spacing,diagonal) {
  if(!Number.isFinite(spacing)||spacing<4)throw Error('Paper line spacing must be at least four design pixels');
  const [left,top,right,bottom]=bounds;
  const height=bottom-top, start=diagonal?left-height:left;
  let d='';
  if(diagonal){
    for(let x=start;x<=right;x+=spacing)d+='M'+x+' '+bottom+'l'+height+' '+(-height);
  } else {
    for(let y=top;y<=bottom;y+=spacing){
      d+='M'+left+' '+y;
      for(let x=left;x<right;x+=96)d+='q24 -2 48 0t48 0';
    }
  }
  return d;
}

function point(value) {
  if (!Array.isArray(value) || value.length < 2 || !value.slice(0,2).every(Number.isFinite) ||
      Math.abs(value[0]) > 180 || Math.abs(value[1]) > 90) throw Error('Expected [longitude, latitude] in degrees');
  return value;
}

// D3 uses clockwise exteriors on the sphere; GeoJSON sources use both conventions.
// Normalize regional rings independently, preserving islands inside a MultiPolygon.
function windRegion(geometry) {
  if (!geometry) return null;
  const rings = polygon => polygon.map((ring, index) => {
    ring.forEach(point);
    const coversLargeSide = geoArea({type:'Polygon', coordinates:[ring]}) > Math.PI * 2;
    return coversLargeSide === (index === 0) ? [...ring].reverse() : ring;
  });
  switch (geometry.type) {
    case 'FeatureCollection': return {...geometry, features: geometry.features.map(windRegion)};
    case 'Feature': return {...geometry, geometry: windRegion(geometry.geometry)};
    case 'GeometryCollection': return {...geometry, geometries:geometry.geometries.map(windRegion)};
    case 'Polygon': return {...geometry, coordinates:rings(geometry.coordinates)};
    case 'MultiPolygon': return {...geometry, coordinates:geometry.coordinates.map(rings)};
    default: return geometry;
  }
}

export function compileMap(spec, readGeometry) {
  if (spec.version !== 1) throw Error('Expected map version 1');
  const {width,height,duration,fps=60,projection,views,palette} = spec;
  if (![width,height].every(n => Number.isInteger(n) && n>0) || !Number.isFinite(duration) || duration<=0) throw Error('Set positive map dimensions and duration');
  const [lon,lat] = point(projection.center);
  const span = projection.longitudeSpan;
  if (!(span > 0 && span <= 360) || Math.abs(lat)>=85) throw Error('Use a positive longitudeSpan up to 360 and a regional centre below 85° latitude');
  const cos = Math.cos(lat * Math.PI / 180);
  const project = geoProjection((lambda,phi) => [lambda*cos,phi]).rotate([-lon,0])
    .center([0,lat]).scale(width / (span * Math.PI / 180 * cos))
    .translate([width/2,height/2]).precision(.22);
  const path = geoPath(project).digits(3);
  if (!Array.isArray(views) || !views.length || views[0].at !== 0) throw Error('The first camera view must start at zero');
  const projected = views.map(v => project(point(v.center)));
  for (let i=1;i<views.length;i++) if (Math.abs(projected[i][0]-projected[i-1][0])>width*180/span + 1e-8)
    throw Error('Camera crosses the projection seam; centre the projection on this route or add intermediate views');
  const key = get => views.map((v,i) => ({at:v.at,value:get(v,i),...(v.ease ? {ease:v.ease} : {})}));
  const layers = [];
  // Keep native exports editable through their own named palette, including automatic basemap paints.
  const paintRole = name => Object.hasOwn(palette,name) ? '$' + name : undefined;
  let hatch;
  if(spec.paper) {
    const coverage=views.map((v,i)=>{
      const [x,y]=projected[i],z=v.zoom??1;
      if(!Number.isFinite(z)||z<=0)throw Error('Paper camera zoom must be positive');
      return [x-width/z*.6,y-height/z*.6,x+width/z*.6,y+height/z*.6];
    });
    const bounds=coverage[0].map((_,i)=>Math.round((i<2?Math.min:Math.max)(...coverage.map(a=>a[i]))));
    if((bounds[2]-bounds[0])*(bounds[3]-bounds[1])>2e8)throw Error('Choose a smaller paper workspace or use separate regional shots');
    layers.push({id:'water-engraving',type:'path',d:paperLines(bounds,spec.paper.seaSpacing??22,false),
      fill:null,stroke:spec.paper.waterInk??'#5e767955',strokeWidth:1.3});
    hatch=paperLines(bounds,spec.paper.hatchSpacing??22,true);
  }
  for (const source of spec.sources) {
    if (!safeId(source.id) || !source.file) throw Error('Map source needs a stable id and a GeoJSON file');
    const sourceGeometry = readGeometry(source.file);
    const d = path(source.winding === 'd3' ? sourceGeometry : windRegion(sourceGeometry));
    if (!d) throw Error('Empty projected geometry for ' + source.id);
    if(spec.paper && source.engrave!==false){
      const bands=spec.paper.coastBands??[6,13,23,36];
      if(!Array.isArray(bands)||bands.length>8||!bands.every((n,i)=>Number.isFinite(n)&&n>=2&&(!i||n>bands[i-1])))throw Error('Coast band offsets must increase and be at least two pixels');
      for(const distance of [...bands].reverse()){
        for(const [suffix,lineWidth,ink] of [['edge',2*distance,spec.paper.waterInk??'#637879'],['in',2*distance-1.8,paintRole('water')]]){
          layers.push({id:source.id+'-'+suffix+'-'+String(distance).replace('.','_'),type:'path',d,fill:null,stroke:ink,strokeWidth:lineWidth,nonScalingStroke:true});
        }
      }
    }
    layers.push({id:source.id,type:'path',d,fillRule:'evenodd',fill:source.fill === undefined ? paintRole('land') : source.fill,
      stroke:source.stroke === undefined ? paintRole('coast') : source.stroke,strokeWidth:source.strokeWidth ?? 1.3,nonScalingStroke:true});
    if(hatch && source.engrave!==false)layers.push({id:source.id+'-engraving',type:'group',clip:d,
      children:[{type:'path',d:hatch,fill:null,stroke:spec.paper.landInk??'#57725565',strokeWidth:1.2}]});
  }
  if (spec.grid) {
    const {step,extent}=spec.grid;
    if (!Array.isArray(step) || step.length!==2 || !step.every(x=>Number.isFinite(x)&&x>=.1) ||
        !Array.isArray(extent) || extent.length!==2) throw Error('Set graticule step and a finite regional extent');
    extent.forEach(point);
    const grid=geoGraticule().extent(extent).step(step)();
    layers.push({id:'graticule',type:'path',d:path(grid),fill:'transparent',stroke:spec.grid.stroke,
      strokeWidth:spec.grid.strokeWidth??1,nonScalingStroke:true});
  }
  for (const route of spec.routes??[]) {
    if (!Array.isArray(route.coordinates) || route.coordinates.length<2) throw Error('Route requires at least two positions');
    const d = path({type:'LineString',coordinates:route.coordinates.map(point)});
    layers.push({id:route.id,type:'path',d,fill:'transparent',stroke:route.stroke??paintRole('accent'),
      strokeWidth:route.strokeWidth??4,nonScalingStroke:true,trim:route.trim??1,
      ...(route.in!=null?{in:route.in}:{}),...(route.out!=null?{out:route.out}:{})});
  }
  for (const pin of spec.pins??[]) {
    const [x,y]=project(point(pin.position)), [dx,dy]=pin.offset??[14,-12];
    layers.push({id:pin.id,type:'group',x,y,screenSize:true,opacity:pin.opacity??1,
      ...(pin.in!=null?{in:pin.in}:{}),...(pin.out!=null?{out:pin.out}:{}),
      children:[...(pin.dot===false?[]:[{type:'circle',radius:pin.radius??6,fill:pin.color??paintRole('accent')}]),
        {type:'text',text:pin.label,x:dx,y:dy,align:pin.align??'left',fontSize:pin.fontSize??30,
        fontWeight:pin.fontWeight??600,fill:pin.ink??paintRole('ink'),fontFamily:spec.fontFamily??'DM Sans',
        ...(pin.halo?{stroke:pin.halo,strokeWidth:3}:{})}]});
  }
  return {version:1,width,height,duration,fps,palette,background:paintRole('water'),cues:spec.cues??{},
    ...(spec.fonts ? {fonts:spec.fonts}:{}),...(spec.symbols ? {symbols:spec.symbols}:{}),
    ...(spec.timing ? {timing:spec.timing}:{}),...(spec.narration ? {narration:spec.narration}:{}),
    camera:{x:key((v,i)=>projected[i][0]),y:key((v,i)=>projected[i][1]),zoom:key(v=>v.zoom??1)},
    layers:[...layers,...(spec.overlays??[])]};
}

export function readMap(file) {
  return compileMap(json(file),name=>json(realFile(dirname(file),localPath(name,'Map source'))));
}
