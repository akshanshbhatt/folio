import {execFileSync} from 'node:child_process';
import {accessSync,constants,lstatSync,mkdtempSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,isAbsolute,join} from 'node:path';
import {ROOT,digest,duplicateJsonKey} from './common.mjs';
import {readProofSource} from './skill-files.mjs';
import {checkPlateClock} from './skill-video-check.mjs';

const scene = join(ROOT,'examples/renderers/slider.py');
const timing = join(ROOT,'examples/renderers/slider-timing.json');
const clock = {width:320,height:180,frames:24,fps:24};

function executable(path) {
  if (!isAbsolute(path)) throw Error();
  const file = realpathSync(path), stat = statSync(file,{bigint:true});
  if (!stat.isFile() || !stat.size) throw Error();
  accessSync(file,constants.X_OK);
  // A launcher can select a different runtime by its invocation name.
  return [path,file,stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String);
}

// No child processes on status or planning reads. Bind only this proof's
// fixtures, including Blender's sequence export and the shared clock check.
function setup() {
  try {
    const bin = process.env.FOLIO_BLENDER_BIN, blender = executable(bin);
    const paths = process.env.PATH.split(delimiter).filter(isAbsolute);
    const tools = ['ffmpeg','ffprobe'].map(name => {
      for (const path of paths) {
        try { return executable(join(path,name)); } catch {}
      }
      throw Error();
    });
    const adapterDigest = digest(...['adapters/visual.mjs','adapters/blender-export.py','src/scene-renderers.mjs']
      .map(file => readProofSource(join(ROOT,file)).hash));
    const cues = readProofSource(timing), script = readProofSource(scene);
    const fixtureDigest = digest(cues.hash,script.hash,
      readProofSource(import.meta.filename).hash,readProofSource(join(ROOT,'src/skill-video-check.mjs')).hash);
    const runtimeDigest = digest(blender,tools);
    const environment = {adapterDigest,fixtureDigest,runtimeDigest,
      platform:process.platform,arch:process.arch,node:process.versions.node};
    return {environment,bin,path:paths.join(delimiter),timingText:cues.text,sceneText:script.text};
  } catch { return null; }
}

export function sliderEnvironment() {
  return setup()?.environment ?? null;
}

function run(file,args,env,maxBuffer = 65536) {
  try {
    return execFileSync(file,args,{env,timeout:15000,killSignal:'SIGKILL',maxBuffer,stdio:['ignore','pipe','pipe']});
  } catch { throw Error('Cannot inspect the slider. Check Blender, FFmpeg and FFprobe.'); }
}

function version(file,flag,env) {
  const line = run(file,[flag],env).toString().split('\n')[0];
  const value = line.match(/\b\d+(?:\.\d+){1,4}\b/)?.[0];
  if (!value || value.length > 32) throw Error();
  return value;
}

export function sliderCenters(file,env) {
  checkPlateClock(file,clock,env);
  const {width,height,frames} = clock;
  const stride = width*height*3;
  const pixels = run('ffmpeg',['-nostdin','-v','error','-xerror','-i',file,
    '-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'],env,stride*frames);
  if (pixels.length !== stride*frames) throw Error('Incomplete slider frame sequence.');
  return Array.from({length:frames},(_,frame) => {
    const rgb = pixels.subarray(frame*stride,(frame+1)*stride);
    let count = 0, sumX = 0, sumY = 0, sumSquares = 0;
    // Use the same orange mask as the performance handoff. The fixed
    // orthographic camera projects the block onto about 2,200 pixels.
    for (let i=0; i<rgb.length; i+=3) {
      if (rgb[i] > rgb[i+1]+20 && rgb[i] > rgb[i+2]+46) {
        const x = (i/3)%width, y = Math.floor(i/3/width);
        count++;
        sumX += x;
        sumY += y;
        sumSquares += x*x+y*y;
      }
    }
    if (count < 800 || count > 3500) throw Error('Check the slider area at frame '+frame+'.');
    const x = sumX/count, y = sumY/count;
    // A pair of stationary objects can fake a moving centroid. The block's
    // RMS radius is about 19 px and its track runs from (76,56) to (240,87).
    const variance = sumSquares/count-x*x-y*y;
    if (variance < 13**2 || variance > 25**2 || Math.abs(y-(56+(x-76)*31/164)) > 6) {
      throw Error('Check the slider shape and track at frame '+frame+'.');
    }
    return Math.round(x);
  });
}

// Blender frame 1 is decoded frame 0. The slider holds on the first key,
// then follows the smooth curve through the last key. Check both holds
// and every interior sample, allowing a small codec and shading tolerance.
function trajectory(xs,start,end,from,to) {
  if (!Array.isArray(xs) || xs.length !== 24 || Object.keys(xs).length !== 24 || !xs.every(Number.isInteger)) return false;
  const direction = Math.sign(to-from);
  if (Math.abs(xs[0]-from) > 5 || Math.abs(xs[23]-to) > 5) return false;
  for (let i=0; i<24; i++) {
    const t = Math.max(0,Math.min(1,(i-start)/(end-start)));
    const expected = xs[0]+(xs[23]-xs[0])*t*t*(3-2*t);
    if (Math.abs(xs[i]-expected) > (t === 0 || t === 1 ? 1 : 2)) return false;
    if (i > start && i <= end && direction*(xs[i]-xs[i-1]) <= 0) return false;
  }
  return true;
}

export function validSliderObservation(data,fixtureDigest) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 4 ||
      !['fps','frames','centers','control'].every(key => Object.hasOwn(data,key)) ||
      data.fps !== 24 || data.frames !== 24 || !trajectory(data.centers,6,18,76,240)) return false;
  // Keep histories from the 3e7a947 preview readable. Its original fixture
  // fingerprint cannot match a live approval or selection on this build.
  if (fixtureDigest !== 'df076622bf4b1e3e1c0f3cb3d964fe24a7ee89bd585c0a3258dde5e3dfaf631d') {
    return trajectory(data.control,7,15,240,117);
  }
  if (!trajectory(data.control,7,19,240,76)) return false;
  const sum = data.centers[0]+data.centers[23];
  return data.control.slice(1).every((x,i) => Math.abs(x+data.centers[i]-sum) <= 2);
}

export function parseSliderTiming(text) {
  const timeline = JSON.parse(text);
  const shot = timeline.shots?.[0], cue = shot?.actions?.[0];
  if (duplicateJsonKey(text) !== undefined || timeline.fps !== clock.fps ||
      !Array.isArray(timeline.shots) || timeline.shots.length !== 1 || shot.startFrame !== 0 ||
      shot.frames !== clock.frames || !Array.isArray(shot.actions) || shot.actions.length !== 1 ||
      cue.id !== 'slide' || cue.type !== 'animate' || cue.target !== 'slider' || cue.property !== 'position' ||
      shot.objects.slider.properties.position !== -1.38 || cue.to !== 1.38 || cue.curve !== 'smooth' ||
      cue.startFrame !== 6 || cue.endFrame !== 18 || cue.start !== 6/clock.fps || cue.end !== 18/clock.fps ||
      cue.filmStartFrame !== 6 || cue.filmEndFrame !== 18) throw Error('Check the bundled slider timing.');
  return timeline;
}

export async function proveSlider() {
  const host = setup();
  if (!host) throw Error('Slider proof unavailable. Check Blender and FFmpeg setup.');
  const {runAdapter} = await import('./scene-renderers.mjs');
  let dir, original;
  function ownsScratch() {
    const now = lstatSync(dir,{bigint:true,throwIfNoEntry:false});
    return now?.isDirectory() && now.dev === original.dev && now.ino === original.ino &&
      now.birthtimeNs === original.birthtimeNs;
  }
  try {
    const timeline = parseSliderTiming(host.timingText);
    const shot = timeline.shots[0], cue = shot.actions[0], props = shot.objects.slider.properties;
    dir = mkdtempSync(join(tmpdir(),'folio-slider-'));
    original = lstatSync(dir,{bigint:true});
    const snapshot = join(dir,'slider.py');
    writeFileSync(snapshot,host.sceneText,{flag:'wx'});
    const env = {HOME:dir,TMPDIR:dir,PATH:host.path,FOLIO_BLENDER_BIN:host.bin};
    const versions = {blender:version(host.bin,'--version',env),
      ffmpeg:version('ffmpeg','-version',env),ffprobe:version('ffprobe','-version',env)};
    async function render(name) {
      const cues = join(dir,name+'.json'), video = join(dir,name+'.mp4');
      writeFileSync(cues,JSON.stringify(timeline),{flag:'wx'});
      await runAdapter('blender','review',{inputs:{scene:snapshot,cues},outputs:{video}},{timeoutMs:90_000,env});
      if (!ownsScratch() || !lstatSync(video).isFile()) throw Error();
      return sliderCenters(video,env);
    }
    const centers = await render('forward');
    // Vary both keys independently. Mirroring the values and shifting both
    // times equally lets a scene infer the final key from the initial one.
    props.position = 1.38;
    cue.to = -0.69;
    cue.startFrame = cue.filmStartFrame = 7;
    cue.endFrame = cue.filmEndFrame = 15;
    cue.start = cue.startFrame/clock.fps;
    cue.end = cue.endFrame/clock.fps;
    const control = await render('reverse');
    const observed = {fps:24,frames:24,centers,control};
    if (!validSliderObservation(observed) || digest(host.environment) !== digest(sliderEnvironment())) throw Error();
    return {environment:host.environment,versions,observed};
  } catch {
    throw Error('Slider proof failed. Check the scene, timing, tools and delayed reverse motion.');
  } finally {
    try {
      if (original && ownsScratch()) rmSync(dir,{recursive:true,force:true});
    } catch { throw Error('Check the temporary slider directory. Cleanup failed.'); }
  }
}
