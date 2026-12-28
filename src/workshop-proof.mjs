// This proof owns a disposable copy of the public example. No project, request
// or executable path is accepted from an operation guide or a review file.
import {lstatSync,mkdirSync,mkdtempSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {ROOT,digest} from './common.mjs';
import {lookProofEnvironment,proveLook,readWorkshopAsset} from './look-proof.mjs';
import {lookReadingPlan} from './look-reading.mjs';
import {readHost} from './skills-cli.mjs';
import {readLookRecipe,readLookRequest} from './look-recipes.mjs';
import {readProofSource} from './skill-files.mjs';
import {pictureHost,pictureVersions} from './skill-pulse.mjs';

const videos = ['gears','pulleys'];
const assets = ['identity.json','series.json','gears.json','pulleys.json','marker.svg']
  .map(name=>join(ROOT,'examples/identity',name))
  .concat(['DMSans.ttf','DMSans-LICENSE.txt'].map(name=>join(ROOT,'assets/fonts',name)));
const inventory = join(ROOT,'examples/skills/timing-host.json');
// Only the latest fixture can qualify a tool. Keep each historical shape
// independently readable, even if a different recipe is installed later.
const legacy = {frames:30,end:18,minInk:600,maxInk:1150,
  gears:[874,444,1114,516],pulleys:[636,764,876,836]};
const current = {version:'1.1.0',frames:48,end:42,minInk:3800,maxInk:5100,
  gears:[874,420,1146,540],pulleys:[604,740,876,860]};

// Resolve the normal npm installation without loading a native binding on
// a status read. A custom loader cannot inherit a local measurement proof.
function canvasRuntime() {
  if (process.env.NAPI_RS_NATIVE_LIBRARY_PATH || process.env.NAPI_RS_FORCE_WASI) throw Error();
  const entry = createRequire(import.meta.url).resolve('@napi-rs/canvas');
  const local = createRequire(entry), root = dirname(entry);
  // The binding loader prefers local builds and a macOS universal package
  // over the architecture-specific dependency. Never attest a shadowed file.
  if (readdirSync(root).some(name=>/^skia\..*\.node$/i.test(name))) throw Error();
  if (process.platform==='darwin') {
    let universal;
    try { universal = local.resolve('@napi-rs/canvas-darwin-universal'); } catch {}
    if (universal) throw Error();
  }
  const manifest = readProofSource(join(root,'package.json'));
  const prefix = '@napi-rs/canvas-'+process.platform+'-'+process.arch;
  const bindings = [];
  for (const name of Object.keys(JSON.parse(manifest.text).optionalDependencies).sort()) {
    if (name!==prefix && !name.startsWith(prefix+'-')) continue;
    let file;
    try { file = local.resolve(name); } catch { continue; }
    const s = lstatSync(file,{bigint:true});
    if (!s.isFile() || !s.size) throw Error();
    bindings.push([file,s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs].map(String));
  }
  if (!bindings.length) throw Error();
  return digest(manifest.hash,readProofSource(entry).hash,readProofSource(join(root,'js-binding.js')).hash,bindings);
}

function setup(id) {
  try {
    const host = lookProofEnvironment(id);
    if (!host) return null;
    const files = assets.map(file=>[basename(file),readWorkshopAsset(file)]);
    const recipe = readLookRecipe(current.version);
    const requests = videos.map(video=>readLookRequest(join(ROOT,'examples/looks',video+'-readable.json')));
    for (const request of requests) {
      const [cue] = request.labels;
      if (request.recipe.id!==recipe.id || request.recipe.version!==current.version ||
          request.fps!==30 || request.frames!==current.frames || request.scale!==1 ||
          request.labels.length!==1 || cue.id!=='axle' || cue.text!=='Axle' ||
          cue.startFrame!==6 || cue.endFrame!==current.end) return null;
      request.picture = id;
    }
    const reading = lookReadingPlan({recipe,request:requests[0],inventory:readHost(inventory)});
    if (!reading.planDigest) return null;
    const sources = ['look-reading','workshop-proof','look-placement','look-recipes','look-type','look-preview','skill-pulse']
      .map(name=>readProofSource(join(ROOT,'src',name+'.mjs')).hash);
    const fixtureDigest = digest(host.composition.hash,host.checkerDigest,sources,
      readProofSource(join(ROOT,'examples/looks/technical-drawing-readable.json')).hash,
      readProofSource(join(ROOT,'examples/looks/review.html')).hash,readProofSource(inventory).hash,
      reading.planDigest,requests,...files.map(([,bytes])=>bytes));
    const runtimeDigest = digest(host.runtime.runtimeDigest,canvasRuntime());
    return {environment:{...host.runtime,runtimeDigest,fixtureDigest},files,requests};
  } catch { return null; }
}

export function workshopEnvironment(id) {
  return setup(id)?.environment ?? null;
}

// Independent reference coordinates. A planner regression shared with the
// renderer must not shift the fixture or change how old evidence is read.
function expected(video,frame,fixture) {
  if (video==='gears') return {box:fixture.gears,marker:[832,462,868,498],leader:[868,479,874,481]};
  const step = Math.min(11,frame-6), dx = -3*step, dy = 2*step;
  const [l,t,r,b] = fixture.pulleys;
  return {
    box:[l+dx,t+dy,r+dx,b+dy],
    marker:[882+dx,782+dy,918+dx,818+dy],
    leader:[876+dx,799+dy,882+dx,801+dy],
  };
}

const fields = (o,...keys) => o && typeof o==='object' && !Array.isArray(o) &&
  Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k));

function validBoundary(row,video,frame,fixture) {
  if (frame===5 || frame===fixture.end) return isDeepStrictEqual(row,{frame,visible:false});
  if (!fields(row,'frame','visible','inkPixels','box','marker','leader') || row.frame!==frame || row.visible!==true ||
      !Number.isSafeInteger(row.inkPixels) || row.inkPixels<=fixture.minInk || row.inkPixels>=fixture.maxInk) return false;
  if (!Object.entries(expected(video,frame,fixture)).every(([key,bounds])=>Array.isArray(row[key]) &&
    row[key].length===4 && bounds.every((edge,i)=>Number.isSafeInteger(row[key][i]) && Math.abs(row[key][i]-edge)<=1))) return false;
  const {box,marker,leader} = row;
  return marker[2]-marker[0]===36 && marker[3]-marker[1]===36 && leader[3]-leader[1]===2 &&
    (video==='gears' ? leader[0]===marker[2] && leader[2]===box[0] : leader[0]===box[2] && leader[2]===marker[0]);
}

export function validWorkshopObservation(data) {
  if (!fields(data,...videos)) return false;
  const fixture = data.gears?.frames===legacy.frames ? legacy : current;
  return videos.every(video=>{
    const shot = data[video], wide = video==='gears';
    return fields(shot,'width','height','fps','frames','boundaries','plateSha256') &&
      shot.width===(wide ? 1920 : 1080) && shot.height===(wide ? 1080 : 1920) && shot.fps===30 && shot.frames===fixture.frames &&
      typeof shot.plateSha256==='string' && /^[a-f0-9]{64}$/.test(shot.plateSha256) &&
      Array.isArray(shot.boundaries) && shot.boundaries.length===4 &&
      [5,6,fixture.end-1,fixture.end].every((frame,i)=>validBoundary(shot.boundaries[i],video,frame,fixture));
  }) && data.gears.plateSha256!==data.pulleys.plateSha256;
}

export function validCurrentWorkshopObservation(data) {
  return data?.gears?.frames===current.frames && validWorkshopObservation(data);
}

export async function proveWorkshop(id,{signal=new AbortController().signal}={}) {
  let root,owner;
  function owns() {
    const now = lstatSync(root,{bigint:true,throwIfNoEntry:false});
    return now?.isDirectory() && now.dev===owner.dev && now.ino===owner.ino &&
      now.birthtimeNs===owner.birthtimeNs && realpathSync(root)===root;
  }
  try {
    signal.throwIfAborted();
    const [{resolveLook},{changeStudio,initStudio}] = await Promise.all([
      import('./look-preview.mjs'),import('./studio.mjs'),
    ]);
    const {environment,files,requests} = setup(id);
    const {browser,path} = pictureHost(id);
    root = mkdtempSync(join(realpathSync(tmpdir()),'folio-workshop-'));
    owner = lstatSync(root,{bigint:true});
    const guard = () => {
      signal.throwIfAborted();
      if (!owns() || !isDeepStrictEqual(workshopEnvironment(id),environment)) throw Error();
    };
    initStudio(root,{title:'Workshop'});
    const library = join(root,'library');
    mkdirSync(library);
    const write = (path,bytes)=>writeFileSync(path,bytes,{flag:'wx',mode:0o600});
    for (const [name,bytes] of files) write(join(library,name),bytes);
    guard();
    const versions = pictureVersions(browser,{HOME:root,TMPDIR:root,PATH:path});
    const observed = {}, media = {};
    for (const [i,video] of videos.entries()) {
      guard();
      await changeStudio(root,{action:'add',data:{id:video,title:video,format:i===0?'hd':'short'}});
      guard();
      const request = join(root,video+'.json');
      write(request,JSON.stringify(requests[i]));
      const options = {video,shot:'axle',request,host:inventory};
      const plan = resolveLook(root,options);
      const target = Array.from({length:current.end-6},(_,j)=>({frame:j+6,...expected(video,j+6,current)}));
      if (!plan?.previewDigest || plan.picture!==id || plan.fps!==30 || plan.frames!==current.frames ||
          plan.recipe.version!==current.version || plan.fontSize!==96 ||
          !isDeepStrictEqual(plan.placements[0].frames,target)) throw Error();
      const result = await proveLook(root,options,plan.previewDigest,{guard,signal,retainPlate:true});
      guard();
      if (!result.report.proofDigest || !Buffer.isBuffer(result.media)) throw Error();
      observed[video] = {...result.report.observed,plateSha256:result.report.plateSha256};
      media[video] = result.media;
    }
    if (!validCurrentWorkshopObservation(observed)) throw Error();
    return {environment,versions,observed,media};
  } catch {
    if (signal.aborted) throw Object.assign(Error('Workshop proof cancelled.'),{name:'AbortError'});
    throw Error('Workshop proof failed. Check the installed tools, public example and frame bounds.');
  } finally {
    if (root) {
      try {
        if (!owner || !owns()) throw Error();
        rmSync(root,{recursive:true,force:true});
      } catch { throw Error('Workshop cleanup failed. Check the private temporary directory.'); }
    }
  }
}
