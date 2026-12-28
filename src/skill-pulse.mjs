import {execFileSync} from 'node:child_process';
import {accessSync,constants,lstatSync,mkdtempSync,readFileSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {delimiter,dirname,isAbsolute,join} from 'node:path';
import {ROOT,digest,duplicateJsonKey} from './common.mjs';
import {checkPlateClock,samplePlate} from './skill-video-check.mjs';

const example = join(ROOT,'examples/renderers');
const cues = join(example,'timing.json');
const composition = id => join(example,id === 'remotion' ? 'pulse.jsx' : 'pulse.html');
const version = /^\d+(?:\.\d+){1,4}$/;

// Read-only discovery never invokes a tool. Fingerprint large host binaries
// by local file identity and change time, and hash the small Folio sources.
function identity(path, executable = false) {
  if (!isAbsolute(path)) throw Error();
  const file = realpathSync(path);
  const s = statSync(file,{bigint:true});
  if (!s.isFile() || !s.size) throw Error();
  accessSync(file,executable ? constants.X_OK : constants.R_OK);
  return [file,String(s.dev),String(s.ino),String(s.size),String(s.ctimeNs),String(s.mtimeNs)];
}

export function pictureHost(id) {
  if (id !== 'hyperframes' && id !== 'remotion') return null;
  try {
    const env = process.env;
    const paths = env.PATH.split(delimiter).filter(isAbsolute);
    // HyperFrames resolves its own Node through /usr/bin/env. It can
    // differ from the parent interpreter even on the same host.
    const commands = ['ffmpeg','ffprobe'];
    if (id === 'hyperframes') commands.push('node');
    const tools = commands.map(name => {
      for (const path of paths) {
        try { return identity(join(path,name),true); } catch {}
      }
      throw Error();
    });
    const react = id === 'remotion';
    const browser = react ? env.FOLIO_REMOTION_BROWSER_BIN : env.HYPERFRAMES_BROWSER_PATH;
    const runtime = [...tools,identity(browser,true)];
    let renderer;
    if (react) {
      const root = env.FOLIO_REMOTION_ROOT;
      if (!isAbsolute(root)) return null;
      const local = createRequire(join(root,'package.json'));
      for (const pkg of ['remotion','@remotion/renderer','@remotion/bundler','react','react-dom']) {
        const manifest = readFileSync(join(root,'node_modules',pkg,'package.json'));
        const data = JSON.parse(manifest);
        if (data.name !== pkg || !version.test(data.version)) return null;
        if (pkg === 'remotion') renderer = data.version;
        runtime.push(digest(manifest),identity(local.resolve(pkg)));
      }
    } else {
      const cli = identity(env.FOLIO_HYPERFRAMES_BIN,true);
      const root = dirname(dirname(cli[0]));
      const manifest = readFileSync(join(root,'package.json'));
      const data = JSON.parse(manifest);
      if (data.name !== id || realpathSync(join(root,data.bin.hyperframes)) !== cli[0]) return null;
      renderer = data.version;
      runtime.push(cli,digest(manifest),identity(join(root,'dist/cli.js')));
    }
    if (typeof renderer !== 'string' || renderer.length > 32 || !version.test(renderer)) return null;
    const adapters = ['adapters/visual.mjs','src/scene-renderers.mjs'];
    if (react) adapters.push('adapters/remotion.mjs');
    const adapterDigest = digest(...adapters.map(path => readFileSync(join(ROOT,path))));
    const environment = {adapterDigest,runtimeDigest:digest(runtime),
      platform:process.platform,arch:process.arch,node:process.versions.node,renderer};
    return {environment,browser,path:paths.join(delimiter)};
  } catch { return null; }
}

function setup(id) {
  const host = pictureHost(id);
  if (!host) return null;
  try {
    host.environment.fixtureDigest = digest(readFileSync(cues),readFileSync(composition(id)),
      readFileSync(import.meta.filename),readFileSync(join(ROOT,'src/skill-video-check.mjs')));
    return host;
  } catch { return null; }
}

export function pulseEnvironment(id) {
  return setup(id)?.environment ?? null;
}

export function checkPulse(file, offset = 0, env) {
  const fps = 24, frames = 24;
  checkPlateClock(file,{width:320,height:180,fps,frames},env);
  const samples = samplePlate(file,{x:234,y:88,frames},env);
  const active = samples.map(([r,g,b],i) => {
    const on = r > 210 && g > 110 && g < 190 && b < 100;
    const off = r > 150 && g > 175 && b > 180 && b > r;
    if (i >= 6+offset && i < 18+offset ? !on : !off) {
      throw Error('Unexpected receiver contact at frame '+i+'. Check the timed plate.');
    }
    return on;
  });
  return {fps,frames,boundaries:[5,6,17,18].map(i => active[i+offset])};
}

function toolVersion(file, flag, env) {
  const text = execFileSync(file,[flag],{env,encoding:'utf8',timeout:5000,killSignal:'SIGKILL',
    maxBuffer:65536,stdio:['ignore','pipe','pipe']});
  const value = text.split('\n')[0].match(/\b\d+(?:\.\d+)+\b/)?.[0];
  if (!value || value.length > 32 || !version.test(value)) throw Error();
  return value;
}

export function pictureVersions(browser,env) {
  return {browser:toolVersion(browser,'--version',env),
    ffmpeg:toolVersion('ffmpeg','-version',env),ffprobe:toolVersion('ffprobe','-version',env)};
}

export async function provePulse(id) {
  const host = setup(id);
  if (!host) throw Error('Timed plate unavailable. Check the adapter, browser and FFmpeg setup.');
  const {environment,browser,path} = host;
  const {runAdapter} = await import('./scene-renderers.mjs');
  let dir, original;
  function ownsScratch() {
    const s = lstatSync(dir,{bigint:true,throwIfNoEntry:false});
    return s?.isDirectory() && s.dev === original.dev && s.ino === original.ino && s.birthtimeNs === original.birthtimeNs;
  }
  try {
    dir = mkdtempSync(join(tmpdir(),'folio-proof-'));
    original = lstatSync(dir,{bigint:true});
    const env = {PATH:path,HOME:process.env.HOME,TMPDIR:dir};
    if (id === 'remotion') {
      env.FOLIO_REMOTION_ROOT = process.env.FOLIO_REMOTION_ROOT;
      env.FOLIO_REMOTION_BROWSER_BIN = browser;
    } else {
      env.FOLIO_HYPERFRAMES_BIN = process.env.FOLIO_HYPERFRAMES_BIN;
      env.HYPERFRAMES_BROWSER_PATH = browser;
    }
    const versions = pictureVersions(browser,env);
    const text = readFileSync(cues,'utf8'), timeline = JSON.parse(text);
    const cue = timeline.shots[0].actions[0];
    if (duplicateJsonKey(text) !== undefined || cue.id !== 'pulse' || cue.startFrame !== 6 || cue.endFrame !== 18) throw Error();
    async function render(input, offset) {
      const video = join(dir,'plate-'+offset+'.mp4');
      const inputs = {composition:composition(id),cues:input};
      const settings = id === 'remotion' ? {compositionId:'FolioPulse'} : {};
      await runAdapter(id,'review',{inputs,outputs:{video},settings},{timeoutMs:90_000,env});
      if (!ownsScratch() || !lstatSync(video).isFile()) throw Error();
      return checkPulse(video,offset,env);
    }
    const observed = await render(cues,0);
    // The React example's no-cue fallback happens to match the pilot. A
    // second render must follow a changed cue or the binding is unproven.
    for (const key of ['startFrame','endFrame','filmStartFrame','filmEndFrame']) cue[key]++;
    cue.start = cue.startFrame/24;
    cue.end = cue.endFrame/24;
    const control = join(dir,'control.json');
    writeFileSync(control,JSON.stringify(timeline),{flag:'wx'});
    await render(control,1);
    if (digest(environment) !== digest(pulseEnvironment(id))) throw Error();
    return {environment,versions,observed};
  } catch {
    throw Error('Timed plate proof failed. Check tool versions, setup, fixture and frame boundaries.');
  } finally {
    try {
      if (original && ownsScratch()) rmSync(dir,{recursive:true,force:true});
    } catch { throw Error('Check the temporary proof directory. Cleanup failed.'); }
  }
}
