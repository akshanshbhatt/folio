// An explicit, private adapter test. Never dispatch a Studio job or publish a
// qualification from this result. Only the bundled Workshop scene executes.
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,mkdtempSync,openSync,readSync,
  realpathSync,rmSync,writeFileSync} from 'node:fs';
import {delimiter,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {canonical,digest,ROOT} from './common.mjs';
import {copyIdentityFile} from './identity-copy.mjs';
import {identitySource} from './studio-identity.mjs';
import {readProofSource} from './skill-files.mjs';
import {pulseEnvironment} from './skill-pulse.mjs';
import {resolveLook} from './look-preview.mjs';
import {readLookRequest} from './look-recipes.mjs';

const scene = join(ROOT,'examples/looks/workshop.jsx');
const license = '9af36190332437f5ecd09974de43c1f7c77a310a996cdd8ceb25628b458840e1';
const hash = value => digest(canonical(value));
const reasons = {
  STALE_PREVIEW:'Read the current shot, check the preview and retry with its digest.',
  UNSUPPORTED_PROOF:'Use one full-size Workshop v2 Axle cue on the declared Remotion path. See docs/look-proof.md.',
  PROOF_UNAVAILABLE:'Check the installed Remotion runtime, browser, FFmpeg and FFprobe.',
  STAGING_FAILED:'Check the selected files and free space in the local temporary folder.',
  RENDER_FAILED:'Check the local Remotion installation and the bounded test render.',
  CHECK_FAILED:'The plate failed the clock or decoded picture check. Inspect the cue and local tool versions.',
  PROOF_CANCELLED:'Proof cancelled. Recheck the preview before starting a new attempt.',
  CLEANUP_FAILED:'Check the private temporary proof folder before retrying.',
};

function supported(plan,request) {
  const {marker,face} = plan.assets;
  const [cue] = request.labels;
  return plan.picture === 'remotion' && plan.scale === 1 &&
    Math.max(plan.width,plan.height) === 1920 && Math.min(plan.width,plan.height) === 1080 &&
    Number.isInteger(plan.fps) && plan.fps >= 1 && plan.fps <= 60 && plan.frames <= 60 &&
    request.labels.length === 1 && cue.text === 'Axle' && cue.startFrame > 0 &&
    cue.endFrame < plan.frames && cue.endFrame-cue.startFrame >= 2 &&
    plan.controls.ink.locked && plan.controls.ink.value.toLowerCase() === '#126b68' &&
    marker.revision === 'v2' && !marker.dependencies.length && !marker.requires.length &&
    face.dependencies.length === 1 && face.dependencies[0].sha256 === license && !face.requires.length;
}

// Share host discovery with the timed plate. Exclude its unrelated cue and
// fixture from this operation's evidence. No timing decision is consulted.
function environment() {
  const setup = pulseEnvironment('remotion');
  if (!setup) return null;
  const {fixtureDigest,...runtime} = setup;
  const composition = readProofSource(scene);
  const checker = ['look-proof','look-pixels','look-decode','skill-video-check','ffmpeg-pipe']
    .map(name => readProofSource(join(ROOT,'src',name+'.mjs')).hash);
  return {runtime,composition,checkerDigest:digest(...checker)};
}

// A staged file must still be the one created for this proof. A changed
// link, pipe, replacement inode or extra bytes invalidate the attempt.
function filePin(file) {
  const identity = stat => {
    if (!stat.isFile() || !stat.size || stat.size > 16n*1024n*1024n) throw Error();
    return [stat.dev,stat.ino,stat.birthtimeNs,stat.ctimeNs,stat.size].join('/');
  };
  const current = () => identity(lstatSync(file,{bigint:true}));
  const revision = current();
  if (realpathSync(file) !== file) throw Error();
  const fd = openSync(file,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd,{bigint:true});
    if (identity(stat) !== revision) throw Error();
    const sum = createHash('sha256'), chunk = Buffer.allocUnsafe(65536);
    for (let left=Number(stat.size); left>0;) {
      const n = readSync(fd,chunk,0,Math.min(chunk.length,left),null);
      if (!n) throw Error();
      sum.update(chunk.subarray(0,n));
      left -= n;
    }
    if (current() !== revision || identity(fstatSync(fd,{bigint:true})) !== revision) throw Error();
    return {revision,sha256:sum.digest('hex')};
  } finally { closeSync(fd); }
}

function stage(dir,source,plan,request,composition) {
  const inputs = {}, pins = new Map();
  function remember(file,expected) {
    const pin = filePin(file);
    if (pin.sha256 !== expected) throw Error();
    pins.set(file,pin);
    return file;
  }
  for (const slot of ['marker','face']) {
    const selected = source.assets.find(a => a.asset === plan.assets[slot].asset);
    for (const item of [selected,...selected.dependencies]) {
      copyIdentityFile(dirname(source.manifest),dir,item);
      remember(join(dir,item.sha256),item.sha256);
    }
    inputs[slot] = join(dir,selected.sha256);
  }
  const {width,height,fps,frames,fontSize} = plan;
  const {startFrame,endFrame,text} = request.labels[0];
  const actions = [{id:'axle',start:startFrame/fps,end:endFrame/fps,startFrame,endFrame}];
  const write = (name,content) => {
    const path = join(dir,name);
    writeFileSync(path,content,{flag:'wx',mode:0o600});
    return remember(path,createHash('sha256').update(content).digest('hex'));
  };
  inputs.composition = write('workshop.jsx',composition.text);
  inputs.cues = write('clock.json',JSON.stringify({fps,shots:[{id:'axle',frames,actions}]}));
  inputs.props = write('layout.json',JSON.stringify({text,fontSize,ink:plan.controls.ink.value,
    rows:plan.placements[0].frames}));
  const settings = {width,height,compositionId:'WorkshopCallout',
    assets:{marker:'public/marker.svg',face:'public/drawing.ttf'}};
  const input = {inputs,settings,outputs:{video:join(dir,'plate.mp4')}};
  const intact = () => [...pins].every(([file,pin]) => hash(filePin(file)) === hash(pin));
  return {input,intact};
}

export async function proveLook(root,options,previewDigest,{guard,signal}) {
  const {video,shot} = options;
  const block = (code,details) => ({report:{schemaVersion:1,video,shot,proofDigest:null,
    blockers:[{code,action:reasons[code],...details}]}});
  const plan = resolveLook(root,options);
  if (!plan?.previewDigest || plan.previewDigest !== previewDigest) return block('STALE_PREVIEW');
  let dir,owner,videoFile,plate,phase = 'STALE_PREVIEW';
  const owns = () => {
    const now = lstatSync(dir,{bigint:true,throwIfNoEntry:false});
    return now?.isDirectory() && now.dev === owner.dev && now.ino === owner.ino &&
      now.birthtimeNs === owner.birthtimeNs && realpathSync(dir) === dir;
  };
  try {
    const request = readLookRequest(resolve(options.request));
    if (hash(request) !== plan.requestDigest) return block('STALE_PREVIEW');
    if (!supported(plan,request)) return block('UNSUPPORTED_PROOF');
    const source = identitySource(root,video,shot);
    if (source?.selection.identityDigest !== plan.identityDigest) return block('STALE_PREVIEW');

    phase = 'PROOF_UNAVAILABLE';
    const host = environment();
    if (!host) return block(phase);
    const [{runAdapter},{decodeLookPlate},{inspectLookFrame}] = await Promise.all([
      import('./scene-renderers.mjs'),import('./look-decode.mjs'),import('./look-pixels.mjs'),
    ]);
    signal.throwIfAborted();
    phase = 'STAGING_FAILED';
    const parent = realpathSync(tmpdir());
    const rel = relative(root,parent);
    if (rel !== '..' && !rel.startsWith('..'+sep) && !isAbsolute(rel)) return block(phase);
    dir = mkdtempSync(join(parent,'folio-look-'));
    owner = lstatSync(dir,{bigint:true});
    const env = {HOME:dir,TMPDIR:dir,PATH:process.env.PATH.split(delimiter).filter(isAbsolute).join(delimiter),
      FOLIO_REMOTION_ROOT:process.env.FOLIO_REMOTION_ROOT,FOLIO_REMOTION_BROWSER_BIN:process.env.FOLIO_REMOTION_BROWSER_BIN};
    const {input,intact} = stage(dir,source,plan,request,host.composition);
    const recheck = () => {
      phase = 'STALE_PREVIEW';
      signal.throwIfAborted();
      guard();
      if (!owns() || resolveLook(root,options)?.previewDigest !== previewDigest ||
          hash(environment()) !== hash(host) || !intact()) throw Error();
    };
    recheck();
    phase = 'RENDER_FAILED';
    await runAdapter('remotion','review',input,{env,signal,timeoutMs:90_000});
    phase = 'CHECK_FAILED';
    videoFile = input.outputs.video;
    plate = filePin(videoFile);
    recheck();
    phase = 'CHECK_FAILED';
    const {observed,sheet} = await decodeLookPlate(videoFile,plan,{env,signal,inspect:inspectLookFrame});
    recheck();

    const result = {schemaVersion:1,video,shot,picture:'remotion',operation:'workshop-callout',
      previewDigest,identityDigest:plan.identityDigest,sourceDigest:host.composition.hash,
      environment:host.runtime,checkerDigest:host.checkerDigest,plateSha256:plate.sha256,
      observed,verification:{placement:'passed',finish:'unverified'},qualification:'unreviewed',blockers:[]};
    return {report:{...result,proofDigest:digest('workshop-proof-v1',canonical(result))},sheet};
  } catch (error) {
    const frame = phase === 'CHECK_FAILED' && Number.isInteger(error?.frame) ? {frame:error.frame} : {};
    return block(signal.aborted ? 'PROOF_CANCELLED' : phase,frame);
  } finally {
    if (dir) {
      try {
        if (!owner || !owns()) throw Error();
        // A replacement may belong to another writer. Withhold even a
        // completed sheet and leave the private directory for inspection.
        if (videoFile && (!plate || hash(filePin(videoFile)) !== hash(plate))) throw Error();
        rmSync(dir,{recursive:true,force:true});
      } catch { return block('CLEANUP_FAILED'); }
    }
  }
}
