import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {probe} from './common.mjs';
import {stamp} from './project-file.mjs';

const round = n => Number(n.toFixed(3));

function settings(value, allowed, label) {
  if (value === undefined || value === false) return null;
  if (value === true) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key)) ||
      (value.enforce !== undefined && typeof value.enforce !== 'boolean')) throw Error('Invalid review.' + label + ' settings');
  return value;
}

function finiteOption(value, fallback, min, max, name) {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < min || value > max) throw Error('Invalid ' + name);
  return value;
}

// Keep area sampling and pixel format identical for both sides of a cold-source comparison.
function sampleGeometry(scene) {
  const scale = Math.min(1,96 / Math.max(scene.width,scene.height));
  const width = Math.max(1,Math.round(scene.width * scale)), height = Math.max(1,Math.round(scene.height * scale));
  return {width,height,bytes:width*height*3,filter:'scale='+width+':'+height+':flags=area,format=rgb24'};
}

function sampleDecoded(file, indexes, g) {
  const ordered = [...new Set(indexes)].sort((a,b) => a-b);
  const select = 'select=' + ordered.map(i => 'eq(n\\,'+i+')').join('+');
  const raw = execFileSync('ffmpeg',['-v','error','-xerror','-threads','2','-filter_threads','1','-i',file,'-map','0:v:0','-an','-vf',select+','+g.filter,
    '-fps_mode','passthrough','-frames:v',String(ordered.length),'-threads','1','-f','rawvideo','-'],
    {maxBuffer:g.bytes*ordered.length+4096});
  if (raw.length !== ordered.length*g.bytes) throw Error('Missing decoded comparison frames');
  return new Map(ordered.map((i,n) => [i,raw.subarray(n*g.bytes,(n+1)*g.bytes)]));
}

// Report a whole-picture mean and the busiest 8 × 8 tile so a small high-contrast change can register.
function difference(a,b,g,before) {
  const cols=Math.ceil(g.width/8), tileTotals=new Float64Array(cols*Math.ceil(g.height/8));
  const tileCounts=new Uint16Array(tileTotals.length);
  let total=0;
  for (let y=0; y<g.height; y++) for (let x=0; x<g.width; x++) {
    const pos=(y*g.width+x)*3;
    let delta=0;
    for (let k=pos; k<pos+3; k++) delta+=Math.abs(a[k]-b[k]-(before ? b[k]-before[k] : 0));
    const tile=Math.floor(y/8)*cols+Math.floor(x/8);
    tileTotals[tile]+=delta; tileCounts[tile]+=3; total+=delta;
  }
  return {mean:total/g.bytes,tilePeak:Math.max(...tileTotals.map((v,i) => v/tileCounts[i]))};
}

function compareSeam(boundary, neighbors, gain) {
  const observed={}, surrounding={}, limit={};
  let pass=true;
  for (const [key,floor] of [['mean',2],['tilePeak',8]]) {
    const local=Math.max(...neighbors.map(m => m[key]));
    observed[key]=round(boundary[key]); surrounding[key]=round(local);
    limit[key]=round(floor+gain*local);
    if (boundary[key]>floor+gain*local) pass=false;
  }
  return {observed,surrounding,limit,pass};
}

function loopReview(scene,decoded,g,options) {
  const last=scene.frames-1, p=i=>decoded.get(i);
  const gain=finiteOption(options.gain,2.25,1,20,'review.loop.gain');
  const interior=[1,2,3,4,last-3,last-2,last-1,last];
  const changes=interior.map(i=>difference(p(i),p(i-1),g));
  const neighboringAccel=[2,3,4,last-2,last-1,last].map(i=>difference(p(i),p(i-1),g,p(i-2)));
  const position=compareSeam(difference(p(0),p(last),g),changes,gain);
  const incomingVelocity=compareSeam(difference(p(0),p(last),g,p(last-1)),neighboringAccel,gain);
  const outgoingVelocity=compareSeam(difference(p(1),p(0),g,p(last)),neighboringAccel,gain);
  return {pass:position.pass && incomingVelocity.pass && outgoingVelocity.pass, gain, position,incomingVelocity,outgoingVelocity};
}

function coldFrames(scene,options) {
  if (options.times === undefined) return [...new Set([.19,.53,.83].map(f=>Math.round(f*(scene.frames-1))))];
  if (!Array.isArray(options.times) || !options.times.length || options.times.length>8 ||
      options.times.some(t=> !Number.isFinite(t) || t<0 || t>=scene.encodedDuration))
    throw Error('review.coldSeek.times requires 1–8 seconds inside the film');
  return [...new Set(options.times.map(t => Math.min(scene.frames-1,Math.floor(t*scene.fps+1e-9))))];
}

async function coldReview(scene,decoded,g,options,indexes,factory) {
  if (typeof factory !== 'function') throw Error('Cold-seek review requires a fresh renderer factory');
  const meanLimit=finiteOption(options.meanTolerance,5,0,255,'review.coldSeek.meanTolerance');
  const tileLimit=finiteOption(options.tileTolerance,15,0,255,'review.coldSeek.tileTolerance');
  const samples=[], instances=new WeakSet([scene]);
  for (const frame of indexes) {
    const cold=await factory();
    if (!cold || instances.has(cold) || cold.width!==scene.width || cold.height!==scene.height || cold.frames!==scene.frames || cold.fps!==scene.fps)
      throw Error('Cold renderer must be a separate instance on the same export clock');
    instances.add(cold);
    const sample=async i=>{
      const surface=await cold.draw(i/scene.fps,undefined,true);
      const rgba=typeof surface.data==='function'?surface.data():surface;
      if (!ArrayBuffer.isView(rgba) || rgba.byteLength!==scene.width*scene.height*4) throw Error('Cold renderer returned incomplete RGBA data');
      return rgba;
    };
    const pixels=await sample(frame);
    const hash=createHash('sha256').update(pixels).digest('hex');
    const raw=execFileSync('ffmpeg',['-v','error','-threads','1','-filter_threads','1','-f','rawvideo','-pixel_format','rgba','-video_size',scene.width+'x'+scene.height,
      '-i','pipe:0','-vf',g.filter,'-frames:v','1','-threads','1','-f','rawvideo','-'],{input:pixels,maxBuffer:g.bytes+4096});
    if (raw.length!==g.bytes) throw Error('Could not downsample a cold-rendered frame');
    const error=difference(raw,decoded.get(frame),g);
    const detourFrame=frame < scene.frames/2 ? scene.frames-1 : 0;
    await sample(detourFrame);
    const repeatHash=createHash('sha256').update(await sample(frame)).digest('hex');
    const repeatable=hash===repeatHash;
    samples.push({frame,seconds:frame/scene.fps,detourFrame,repeatable,
      mean:round(error.mean),tilePeak:round(error.tilePeak),pass:repeatable && error.mean<=meanLimit && error.tilePeak<=tileLimit});
  }
  return {pass:samples.every(s=>s.pass),meanLimit,tileLimit,samples};
}

async function optionalReview(file,scene,review,factory) {
  const loop=settings(review?.loop,['enforce','gain'],'loop');
  const cold=settings(review?.coldSeek,['enforce','times','meanTolerance','tileTolerance'],'coldSeek');
  if (!loop && !cold) return {};
  if (loop && scene.frames<6) throw Error('Loop review needs at least six frames on the output clock');
  const g=sampleGeometry(scene), edge=loop ? [0,1,2,3,4,...Array.from({length:5},(_,i)=>scene.frames-1-i)] : [];
  const coldIndexes=cold ? coldFrames(scene,cold) : [];
  const decoded=sampleDecoded(file,[...edge,...coldIndexes],g);
  const result={comparisonRaster:{width:g.width,height:g.height,format:'8-bit RGB'}};
  if (loop) {
    result.loop=loopReview(scene,decoded,g,loop);
    if (!result.loop.pass && loop.enforce!==false) throw Error('Decoded loop seam discontinuity: '+JSON.stringify(result.loop));
  }
  if (cold) {
    result.coldSeek=await coldReview(scene,decoded,g,cold,coldIndexes,factory);
    if (!result.coldSeek.pass && cold.enforce!==false) throw Error('Cold render differs on seek or from delivery: '+JSON.stringify(result.coldSeek.samples.filter(s=>!s.pass)));
  }
  return result;
}

export async function reviewFilm(file, folder, scene, project, freshScene) {
  const info=probe(file);
  const video=info.streams.find(s=>s.codec_type==='video');
  const audio=info.streams.find(s=>s.codec_type==='audio');
  const [n,d]=video.avg_frame_rate.split('/').map(Number);
  if(n/d!==scene.fps || video.width!==scene.width || video.height!==scene.height ||
     +video.nb_frames!==scene.frames) throw Error('Delivery geometry or frame clock changed after mux');
  if((project.audio || project.accents?.length) && (!audio || audio.codec_name!=='aac')) throw Error('Expected final AAC audio');
  const decoded=execFileSync('ffmpeg',['-v','error','-xerror','-threads','2','-filter_threads','1','-i',file,'-map','0:v:0','-an','-vf','scale=96:54:flags=area,format=gray','-fps_mode','passthrough','-f','framemd5','-'],{encoding:'utf8',maxBuffer:Math.max(3_000_000,scene.frames*180)});
  const rows=decoded.split('\n').filter(s=>s && !s.startsWith('#')).map(s=>s.split(',').map(t=>t.trim()));
  if(rows.length!==scene.frames || rows.some((r,i)=>+r[2]!==i || +r[3]!==1)) throw Error('Decoded presentation clock has a missing, extra or repeated timestamp');
  const holds=[];
  for(let i=0;i<rows.length;) {
    let end=i+1;
    while(end<rows.length && rows[end][5]===rows[i][5])end++;
    if(end-i>=Math.max(2,scene.fps*.2))holds.push({from:i/scene.fps,to:end/scene.fps,frames:end-i});
    i=end;
  }
  const active=(project.review?.moving??[]).map(([start,end])=>{
    if(!(Number.isFinite(start)&&Number.isFinite(end)&&start>=0&&end<=scene.encodedDuration&&end>start))throw Error('Invalid review.moving interval');
    const sample=rows.slice(Math.ceil(start*scene.fps),Math.ceil(end*scene.fps));
    const distinct=new Set(sample.map(r=>r[5])).size;
    if(sample.length>1 && distinct<2)throw Error('Expected visible motion at '+start+'–'+end+' s; decoded sample is frozen');
    return {start,end,frames:sample.length,distinct};
  });
  const positions=Array.from({length:12},(_,i)=>Math.round((scene.frames-1)*i/11));
  const frames=[...new Set(positions)], select='select='+frames.map(f=>'eq(n\\,'+f+')').join('+');
  const w=288,h=Math.max(2,Math.round(w*scene.height/scene.width));
  const sheet=createCanvas(w*4,(h+26)*3),ctx=sheet.getContext('2d');
  ctx.fillStyle='#262729';ctx.fillRect(0,0,sheet.width,sheet.height);
  // One decoder pass; contact frames come from the delivered encoding.
  const pngs=execFileSync('ffmpeg',['-v','error','-threads','2','-filter_threads','1','-i',file,'-an','-vf',select+',scale='+w+':'+h+',tile='+frames.length+'x1:nb_frames='+frames.length,'-frames:v','1','-c:v','png','-f','image2pipe','-'],{maxBuffer:32_000_000});
  const strip=await loadImage(pngs);
  for(let i=0;i<positions.length;i++){
    const x=(i%4)*w,y=Math.floor(i/4)*(h+26),f=positions[i];
    ctx.drawImage(strip,frames.indexOf(f)*w,0,w,h,x,y,w,h);
    ctx.fillStyle='#f5f5f5';ctx.font='14px sans-serif';ctx.fillText((f/scene.fps).toFixed(2)+' s',x+7,y+h+18);
  }
  writeFileSync(join(folder,'contact-sheet.png'),await sheet.encode('png'));
  return {version:1,width:scene.width,height:scene.height,fps:scene.fps,decodedFrames:rows.length,
    seconds:scene.encodedDuration,film:stamp(file),audio:audio?{codec:audio.codec_name,channels:audio.channels,sampleRate:+audio.sample_rate}:null,
    sample:'96 × 54 luma fingerprints from the delivered picture; holds may be intentional.',
    distinctSampledFrames:new Set(rows.map(r=>r[5])).size,holds,moving:active,cues:Object.fromEntries(scene.cues),
    pixelSequenceSHA256:createHash('sha256').update(rows.map(r=>r[5]).join('\n')).digest('hex'),
    ...await optionalReview(file,scene,project.review,freshScene)};
}
