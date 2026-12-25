import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, extname, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {probe} from './common.mjs';

const help = `folio motion check <scene.json> [--fps N] [--width PIXELS]
folio motion still <scene.json> --at SECONDS --out frame.png [--width PIXELS]
folio motion render <scene.json> --out plate.mp4 [--fps N] [--width PIXELS]
folio motion inspect <scene.json> --id LAYER/PATH [--from SEC] [--to SEC] [--every N_FRAMES]
Use the export dimensions and 60 fps by default. Explicit smaller widths and frame rates are useful for proofs.
Frame n is drawn at n / fps. See docs/motion-scene.md for the scene format.`;

function summary(scene) {
  return {width:scene.width,height:scene.height,fps:scene.fps,frames:scene.frames,seconds:scene.encodedDuration,
    authoredSeconds:scene.duration,cues:Object.fromEntries(scene.cues),layers:[...scene.layerIds]};
}

function outputFile(scene, out, extension) {
  if (typeof out !== 'string' || extname(out).toLowerCase() !== extension) throw Error('Choose --out with a ' + extension + ' extension');
  const file = resolve(out);
  if (existsSync(file) && scene.inputs?.has(realpathSync(file))) throw Error('Output would overwrite a scene input');
  mkdirSync(dirname(file),{recursive:true});
  return file;
}

export async function encodeRgbaFrames(scene, filename) {
  if (![scene.width,scene.height].every(n => Number.isSafeInteger(n) && n >= 2 && n % 2 === 0) ||
      !Number.isSafeInteger(scene.frames) || scene.frames < 1 || !Number.isSafeInteger(scene.fps) || scene.fps < 1)
    throw Error('RGBA stream needs even dimensions, positive integer fps and a positive frame count');
  const out = outputFile(scene,filename,'.mp4'), temp = out + '.' + randomUUID() + '.mp4';
  const child = spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgba',
    '-video_size',scene.width + 'x' + scene.height,'-framerate',String(scene.fps),'-i','pipe:0','-an',
    '-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1','-c:v','libx264','-preset','fast','-crf','16',
    '-threads','4','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',temp],
  {stdio:['pipe','ignore','pipe']});
  let errors = '';
  child.stderr.on('data', chunk => {errors = (errors + chunk.toString()).slice(-2000);});
  child.stdin.on('error',() => {}); // A failed encoder can close the pipe before reporting its own error.
  const completed = once(child,'close').then(([code]) => { if (code !== 0) throw Error('Motion encoder failed: ' + errors); });
  completed.catch(() => {});
  try {
    for (let frame = 0; frame < scene.frames; frame++) {
      const surface = await scene.draw(frame / scene.fps,undefined,true);
      // Wait until the pipe is finished with these bytes before modifying the native surface.
      const bytes = typeof surface.data === 'function' ? surface.data() : surface;
      if (!ArrayBuffer.isView(bytes) || bytes.byteLength !== scene.width * scene.height * 4)
        throw Error('Renderer returned an incomplete RGBA frame at frame ' + frame);
      await new Promise((ok,bad) => child.stdin.write(bytes,err => err ? bad(err) : ok()));
    }
    child.stdin.end();
    await completed;
    const video = probe(temp).streams.find(s => s.codec_type === 'video');
    const [n,d] = String(video?.avg_frame_rate).split('/').map(Number);
    if (!video || video.width !== scene.width || video.height !== scene.height || Number(video.nb_frames) !== scene.frames || n / d !== scene.fps)
      throw Error('Encoded geometry, frame count or cadence differs from the composition');
    renameSync(temp,out);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await completed.catch(() => {});
    rmSync(temp,{force:true});
  }
  return {output:out,width:scene.width,height:scene.height,fps:scene.fps,frames:scene.frames};
}

export async function encodeMotion(scene, filename) {
  const encoded = await encodeRgbaFrames(scene,filename);
  return {...encoded,...summary(scene)};
}

export function inspectMotion(scene, id, from = 0, to = scene.duration, every = 1) {
  if (!scene.layerIds.has(id)) throw Error('Unknown layer path: ' + id);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to > scene.duration ||
      !Number.isSafeInteger(every) || every < 1) throw Error('Choose a valid inspection interval and positive frame step');
  const samples = [];
  let previous = null, peakSpeed = 0;
  for (let frame = Math.ceil(from * scene.fps - 1e-9); frame / scene.fps < to && frame < scene.frames; frame += every) {
    const observe = {id}, time = frame / scene.fps;
    scene.draw(time,observe);
    const sample = {frame,time,visible:!!observe.result && observe.result.opacity > 0,...observe.result};
    if (sample.visible && previous?.visible) {
      sample.speedPxPerSecond = Math.hypot(sample.x - previous.x,sample.y - previous.y) / (time - previous.time);
      peakSpeed = Math.max(peakSpeed,sample.speedPxPerSecond);
    }
    samples.push(sample);
    previous = sample;
  }
  return {id,sampleStepFrames:every,peakSampledSpeedPxPerSecond:peakSpeed,samples};
}

export async function motionCli(argv) {
  const {positionals:[action,file,...extra],values:v} = parseArgs({args:argv,allowPositionals:true,options:{
    help:{type:'boolean',short:'h'},out:{type:'string'},fps:{type:'string'},width:{type:'string'},at:{type:'string'},
    id:{type:'string'},from:{type:'string'},to:{type:'string'},every:{type:'string'}
  }});
  if (v.help || !action) {console.log(help);return;}
  if (!['check','render','inspect','still'].includes(action) || !file || extra.length) throw Error(help);
  const allowed = {check:[],render:['out'],still:['out','at'],inspect:['id','from','to','every']}[action];
  for (const key of Object.keys(v)) if (!['width','fps',...allowed].includes(key)) throw Error('--' + key + ' does not apply to ' + action);
  const num = key => v[key] === undefined ? undefined : Number(v[key]);
  const {loadMotionScene} = await import('./motion-scene.mjs');
  const scene = await loadMotionScene(file,{fps:num('fps'),width:num('width')});
  let report;
  if (action === 'render') report = await encodeMotion(scene,v.out);
  if (action === 'check') report = summary(scene);
  if (action === 'inspect') report = inspectMotion(scene,v.id,num('from'),num('to'),num('every'));
  if (action === 'still') {
    const out = outputFile(scene,v.out,'.png');
    const temp = out + '.' + randomUUID() + '.tmp';
    try {
      const time = num('at') ?? 0;
      writeFileSync(temp,await scene.draw(time).encode('png'));
      renameSync(temp,out);
      report = {output:out,time,width:scene.width,height:scene.height};
    } finally {rmSync(temp,{force:true});}
  }
  console.log(JSON.stringify(report,null,2));
}
