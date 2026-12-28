// The approved contract describes a silent assembly input. This checker
// never takes commands or paths from a skill package or an agent request.
import {execFileSync} from 'node:child_process';
import {accessSync,constants,lstatSync,mkdtempSync,realpathSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,isAbsolute,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {digest,ROOT} from './common.mjs';
import {readProofSource} from './skill-files.mjs';
import {checkPlateClock} from './skill-video-check.mjs';

const clock = {width:160,height:90,fps:30,frames:6};
const rejected = ['wrong-count','wrong-chroma'];

function executable(paths,name) {
  for (const dir of paths) {
    const path = join(dir,name);
    try {
      const file = realpathSync(path), s = statSync(file,{bigint:true});
      accessSync(file,constants.X_OK);
      if (s.isFile() && s.size) return [path,file,s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs].map(String);
    } catch {}
  }
  throw Error();
}

// Discovery fingerprints the host without starting any child processes.
function setup() {
  try {
    const paths = process.env.PATH.split(delimiter).filter(isAbsolute);
    const runtimeDigest = digest(executable(paths,'ffmpeg'),executable(paths,'ffprobe'));
    const adapterDigest = digest(readProofSource(import.meta.filename).hash,
      readProofSource(join(ROOT,'src/skill-video-check.mjs')).hash);
    const fixtureDigest = digest(clock,rejected);
    return {path:paths.join(delimiter),environment:{adapterDigest,fixtureDigest,runtimeDigest,
      platform:process.platform,arch:process.arch,node:process.versions.node}};
  } catch { return null; }
}

export function finishEnvironment() {
  return setup()?.environment ?? null;
}

function run(tool,args,env) {
  return execFileSync(tool,['-v','error',...args],{env,encoding:'utf8',stdio:['ignore','pipe','pipe'],
    timeout:15000,killSignal:'SIGKILL',maxBuffer:1024*1024});
}

function observation({width,height,fps,frames}) {
  return {width,height,fps,frames,codec:'h264',pixelFormat:'yuv420p',silent:true,squarePixels:true,decodedFrames:frames};
}

// Inspect only the host's staged local MP4. Recheck the same regular file
// after the probes and full decode, before returning the measured contract.
export function checkFinish(file,{width,height,fps,frames},env) {
  const plan = {width,height,fps,frames};
  let reason;
  try {
    if (!isAbsolute(file) || !Object.values(plan).every(n=>Number.isSafeInteger(n) && n>0)
        || width>1920 || height>1920 || frames>60 || fps>60) throw Error();
    function pin() {
      const s = lstatSync(file,{bigint:true});
      if (!s.isFile() || s.nlink!==1n || !s.size || s.size>16n*1024n*1024n) throw Error();
      return [s.dev,s.ino,s.birthtimeNs,s.ctimeNs,s.size].join('/');
    }
    const before = pin();
    const input = ['-protocol_whitelist','file','-f','mov','-i',file];
    const {streams,frames:decoded} = JSON.parse(run('ffprobe',['-show_entries',
      'stream=codec_name,pix_fmt,time_base,width,height:frame=duration,pkt_duration,pix_fmt,width,height',
      '-of','json',...input],env));
    const [stream] = streams;
    const [n,d] = stream.time_base.split('/').map(Number);
    const step = d/(n*fps);
    if (streams.length!==1 || stream.codec_name!=='h264' || stream.width!==width || stream.height!==height ||
        !Number.isSafeInteger(step) || step<=0 || !Array.isArray(decoded) || !decoded.length ||
        decoded.some(row=>row.width!==width || row.height!==height ||
          (row.duration ?? row.pkt_duration)!==step || row.pix_fmt!==stream.pix_fmt) || before!==pin()) throw Error();
    if (decoded.length!==frames) {
      reason = 'wrong-count';
      throw Error();
    }
    if (stream.pix_fmt!=='yuv420p') {
      if (stream.pix_fmt==='yuv444p') reason = 'wrong-chroma';
      throw Error();
    }
    checkPlateClock(file,plan,env,{squarePixels:true});
    // Passthrough avoids synthesizing missing frames. Ask FFmpeg for its
    // final count as well as a clean exit from the strict decoder.
    const log = run('ffmpeg',['-nostdin','-xerror','-threads','2','-err_detect','explode',...input,
      '-map','0:v:0','-fps_mode','passthrough','-progress','pipe:1','-nostats','-f','null','-'],env);
    const result = Object.fromEntries(log.trim().split(/\r?\n/).map(line=>line.split('=')));
    if (result.progress!=='end' || Number(result.frame)!==frames || result.dup_frames!=='0' ||
        result.drop_frames!=='0' || before!==pin()) throw Error();
    return observation(plan);
  } catch {
    throw Object.assign(Error('Check the silent plate, frame clock, pixel format and local FFmpeg tools.'),{reason});
  }
}

export function validFinishObservation(value) {
  return isDeepStrictEqual(value,{plate:observation(clock),rejected});
}

export function proveFinish() {
  const {environment,path} = setup() ?? {};
  if (!environment) throw Error('Finish check unavailable.');
  const dir = mkdtempSync(join(realpathSync(tmpdir()),'folio-finish-'));
  const owner = lstatSync(dir,{bigint:true});
  const env = {PATH:path,HOME:dir,TMPDIR:dir};
  const guard = () => {
    const current = lstatSync(dir,{bigint:true});
    if (!current.isDirectory() || current.dev!==owner.dev || current.ino!==owner.ino ||
        current.birthtimeNs!==owner.birthtimeNs || realpathSync(dir)!==dir) throw Error();
  };
  function encode(format) {
    guard();
    const file = join(dir,format+'.mp4');
    run('ffmpeg',['-n','-nostdin','-f','lavfi','-i','testsrc2=s=160x90:r=30',
      '-frames:v','6','-threads','1','-c:v','libx264','-pix_fmt',format,file],env);
    guard();
    return file;
  }
  function refuse(file,expected,reason) {
    try { checkFinish(file,expected,env); }
    catch (error) {
      if (error.reason===reason) return;
      throw error;
    }
    throw Error('The checker accepted a negative control.');
  }
  try {
    const version = tool=>run(tool,['-version'],env).split('\n')[0].match(/\b\d+(?:\.\d+){1,4}\b/)[0];
    const versions = {ffmpeg:version('ffmpeg'),ffprobe:version('ffprobe')};
    const good = encode('yuv420p'), other = encode('yuv444p');
    const plate = checkFinish(good,clock,env);
    refuse(good,{...clock,frames:5},'wrong-count');
    // The negative control must be a complete video with the right clock.
    checkPlateClock(other,clock,env,{squarePixels:true});
    refuse(other,clock,'wrong-chroma');
    if (!isDeepStrictEqual(environment,finishEnvironment())) throw Error();
    return {environment,versions,observed:{plate,rejected:[...rejected]}};
  } finally {
    guard();
    rmSync(dir,{recursive:true,force:true});
  }
}
