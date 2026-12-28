// An explicit, private adapter test. Never dispatch a Studio job or publish a
// qualification from this result. Only the bundled Workshop scene executes.
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,mkdtempSync,openSync,readSync,
  realpathSync,rmSync,writeFileSync} from 'node:fs';
import {basename,delimiter,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {canonical,digest,ROOT} from './common.mjs';
import {copyIdentityFile} from './identity-copy.mjs';
import {readProofSource} from './skill-files.mjs';
import {pictureHost} from './skill-pulse.mjs';
import {readLookRequest} from './look-recipes.mjs';

const scenes = {remotion:'workshop.jsx',hyperframes:'workshop.html'};
const license = '9af36190332437f5ecd09974de43c1f7c77a310a996cdd8ceb25628b458840e1';
const hash = value => digest(canonical(value));
const reasons = {
  STALE_PREVIEW:'Read the current shot, check the preview and retry with its digest.',
  UNSUPPORTED_PROOF:'Use one full-size Workshop v2 Axle cue with Remotion or HyperFrames. See docs/look-proof.md.',
  PROOF_UNAVAILABLE:'Check the selected renderer, browser, FFmpeg and FFprobe.',
  STAGING_FAILED:'Check the selected files and free space in the local temporary folder.',
  RENDER_FAILED:'Check the local renderer installation and the bounded test render.',
  CHECK_FAILED:'The plate failed the clock or decoded picture check. Inspect the cue and local tool versions.',
  FINISH_FAILED:'The plate failed the independent finish check. Inspect the format, stream and clock.',
  PROOF_CANCELLED:'Proof cancelled. Recheck the preview before starting a new attempt.',
  CLEANUP_FAILED:'Check the private temporary proof folder before retrying.',
};

export function supportsLookProof(plan,request) {
  const {marker,face} = plan.assets;
  const [cue] = request.labels;
  return Object.hasOwn(scenes,plan.picture) && plan.scale === 1 &&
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
export function lookProofEnvironment(picture) {
  const setup = pictureHost(picture);
  if (!setup) return null;
  const composition = readProofSource(join(ROOT,'examples/looks',scenes[picture]));
  const checker = ['look-proof','look-pixels','look-decode','skill-video-check','ffmpeg-pipe']
    .map(name => readProofSource(join(ROOT,'src',name+'.mjs')).hash);
  return {runtime:setup.environment,composition,checkerDigest:digest(...checker)};
}

// A staged file must still be the one created for this proof. A changed
// link, pipe, replacement inode or extra bytes invalidate the attempt.
function filePin(file,retain=false) {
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
    const bytes = retain ? Buffer.alloc(Number(stat.size)) : undefined;
    for (let left=Number(stat.size); left>0;) {
      const n = readSync(fd,chunk,0,Math.min(chunk.length,left),null);
      if (!n) throw Error();
      sum.update(chunk.subarray(0,n));
      if (bytes) chunk.copy(bytes,bytes.length-left,0,n);
      left -= n;
    }
    if (current() !== revision || identity(fstatSync(fd,{bigint:true})) !== revision) throw Error();
    return {revision,sha256:sum.digest('hex'),...(retain ? {bytes} : {})};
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
  const html = plan.picture === 'hyperframes';
  // Only the two validated dimensions enter HTML. The clock is expanded
  // by the adapter. Layout data stays in a separate local JSON asset.
  inputs.composition = write(scenes[plan.picture],html
    ? composition.text.replaceAll('@@width@@',String(width)).replaceAll('@@height@@',String(height))
    : composition.text);
  inputs.cues = write('clock.json',JSON.stringify({fps,shots:[{id:'axle',frames,actions}]}));
  inputs.props = write('layout.json',JSON.stringify({text,fontSize,ink:plan.controls.ink.value,
    rows:plan.placements[0].frames}));
  const settings = html
    ? {quality:'high',assets:{marker:'marker.svg',face:'drawing.ttf',props:'layout.json'}}
    : {width,height,compositionId:'WorkshopCallout',assets:{marker:'public/marker.svg',face:'public/drawing.ttf'}};
  const input = {inputs,settings,outputs:{video:join(dir,'plate.mp4')}};
  const intact = () => [...pins].every(([file,pin]) => hash(filePin(file)) === hash(pin));
  return {input,intact};
}

export function readWorkshopAsset(file) {
  return filePin(file,true).bytes;
}

export async function proveLook(root,options,previewDigest,{guard,signal,retainPlate=false,finishCheck,profile='review'}) {
  const [{resolveLook},{identitySource}] = await Promise.all([
    import('./look-preview.mjs'),import('./studio-identity.mjs'),
  ]);
  const {video,shot} = options;
  const block = (code,details) => ({report:{schemaVersion:1,video,shot,proofDigest:null,
    blockers:[{code,action:reasons[code],...details}]}});
  const plan = resolveLook(root,options);
  if (!plan?.previewDigest || plan.previewDigest !== previewDigest) return block('STALE_PREVIEW');
  let dir,owner,videoFile,plate,cleanupUncertain = false,phase = 'STALE_PREVIEW';
  const owns = () => {
    const now = lstatSync(dir,{bigint:true,throwIfNoEntry:false});
    return now?.isDirectory() && now.dev === owner.dev && now.ino === owner.ino &&
      now.birthtimeNs === owner.birthtimeNs && realpathSync(dir) === dir;
  };
  try {
    const request = readLookRequest(resolve(options.request));
    if (hash(request) !== plan.requestDigest) return block('STALE_PREVIEW');
    if (!supportsLookProof(plan,request)) return block('UNSUPPORTED_PROOF');
    const source = identitySource(root,video,shot);
    if (source?.selection.identityDigest !== plan.identityDigest) return block('STALE_PREVIEW');

    phase = 'PROOF_UNAVAILABLE';
    const {picture} = plan;
    const host = lookProofEnvironment(picture);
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
    const tool = picture === 'hyperframes' ? {
      FOLIO_HYPERFRAMES_BIN:process.env.FOLIO_HYPERFRAMES_BIN,
      HYPERFRAMES_BROWSER_PATH:process.env.HYPERFRAMES_BROWSER_PATH,
      HYPERFRAMES_NO_OPTIONAL_INSTALL:'1',HYPERFRAMES_NO_AUTO_INSTALL:'1',
      HYPERFRAMES_NO_ORPHAN_CLEANUP:'1',HYPERFRAMES_OWNER:basename(dir),HF_STATIC_DEDUP:'false',
    } : {
      FOLIO_REMOTION_ROOT:process.env.FOLIO_REMOTION_ROOT,FOLIO_REMOTION_BROWSER_BIN:process.env.FOLIO_REMOTION_BROWSER_BIN,
    };
    const env = {...tool,HOME:dir,TMPDIR:dir,PATH:process.env.PATH.split(delimiter).filter(isAbsolute).join(delimiter)};
    const renderEnv = picture==='remotion' && profile==='production' && process.env.REMOTION_PRIVATE_LICENSE_KEY
      ? {...env,REMOTION_PRIVATE_LICENSE_KEY:process.env.REMOTION_PRIVATE_LICENSE_KEY} : env;
    const {input,intact} = stage(dir,source,plan,request,host.composition);
    videoFile = input.outputs.video;
    const recheck = () => {
      phase = 'STALE_PREVIEW';
      signal.throwIfAborted();
      guard();
      if (!owns() || resolveLook(root,options)?.previewDigest !== previewDigest ||
          hash(lookProofEnvironment(picture)) !== hash(host) || !intact()) throw Error();
    };
    recheck();
    if (lstatSync(videoFile,{throwIfNoEntry:false})) return block('CLEANUP_FAILED');
    phase = 'RENDER_FAILED';
    await runAdapter(picture,profile,input,{env:renderEnv,signal,timeoutMs:90_000});
    phase = 'CHECK_FAILED';
    const {bytes,...pin} = filePin(videoFile,retainPlate);
    plate = pin;
    recheck();
    phase = 'CHECK_FAILED';
    const {observed,sheet} = await decodeLookPlate(videoFile,plan,{env,signal,inspect:inspectLookFrame});
    recheck();
    let finishEvidence;
    if (finishCheck) {
      phase = 'FINISH_FAILED';
      finishEvidence = await finishCheck(videoFile,plan,{PATH:env.PATH,HOME:dir,TMPDIR:dir});
      recheck();
    }

    const result = {schemaVersion:1,video,shot,picture,operation:'workshop-callout',
      previewDigest,identityDigest:plan.identityDigest,sourceDigest:host.composition.hash,
      environment:host.runtime,checkerDigest:host.checkerDigest,plateSha256:plate.sha256,
      observed,verification:{placement:'passed',finish:'unverified'},qualification:'unreviewed',blockers:[]};
    return {report:{...result,proofDigest:digest('workshop-proof-v1',canonical(result))},sheet,
      ...(retainPlate ? {media:bytes} : {}),...(finishCheck ? {finishEvidence} : {})};
  } catch (error) {
    if (error?.cleanupUncertain) {
      cleanupUncertain = true;
      return block('CLEANUP_FAILED');
    }
    const frame = phase === 'CHECK_FAILED' && Number.isInteger(error?.frame) ? {frame:error.frame} : {};
    return block(signal.aborted ? 'PROOF_CANCELLED' : phase,frame);
  } finally {
    if (dir && !cleanupUncertain) {
      try {
        // Chromium can finish flushing its private profile just after
        // HyperFrames exits. Retry only a busy scratch directory from an
        // interrupted adapter, while the original directory is still ours.
        for (let retry=0;;retry++) {
          if (!owner || !owns()) throw Error();
          // A failed adapter never handed off an output. Preserve anything
          // at that name, even a dangling link or a late competing write.
          if (plate ? hash(filePin(videoFile)) !== hash(plate)
              : videoFile && lstatSync(videoFile,{throwIfNoEntry:false})) throw Error();
          try {
            rmSync(dir,{recursive:true,force:true});
            break;
          } catch (error) {
            if (plan.picture !== 'hyperframes' || phase !== 'RENDER_FAILED' || retry >= 3 ||
                !['ENOTEMPTY','EBUSY'].includes(error.code)) throw error;
            await wait(50*(retry+1));
          }
        }
      } catch { return block('CLEANUP_FAILED'); }
    }
  }
}
