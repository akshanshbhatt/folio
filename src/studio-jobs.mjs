// Only the admitting server sends executable inputs to the dispatcher.
// The project queue and attempt histories are data, never launch recipes.
import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {hostname} from 'node:os';
import {join} from 'node:path';
import {digest,safeId} from './common.mjs';
import {ReviewConflict,ReviewError} from './review-engine.mjs';
import {productionInputs,studioBinding,studioContext,videoFolder} from './studio.mjs';
import {archived,checkLegacy,checkPriority,deliveryName,jobBinding,lockedQueue,jobSnapshot,publicJob,queueLimit} from './studio-queue.mjs';
export {controlJob,jobHistory,jobSnapshot,projectQueue} from './studio-queue.mjs';

const need = (ok,message) => { if (!ok) throw new ReviewError(message); };
const stat = file => lstatSync(file,{throwIfNoEntry:false});

// Resolve the only external inputs the server can use at startup. No speech
// program, worker command, output path or environment can come from a page.
export function jobSource({channel, episode, recordings} = {}) {
  const source = {};
  for (const [key, path] of Object.entries({channel, recordings})) {
    if (path === undefined) continue;
    need(typeof path === 'string' && path.trim(), 'Supply a folder for --'+key+'.');
    source[key] = realpathSync(path);
    need(stat(source[key]).isDirectory(), 'Expected a folder for --'+key+'.');
  }
  if (source.channel) need(stat(join(source.channel,'brand.json'))?.isFile(), 'Expected a Folio channel with brand.json.');
  if (episode !== undefined) {
    need(source.channel && safeId(episode), 'Use --episode ID with --channel DIR.');
    need(stat(join(source.channel,'episodes',episode+'.json'))?.isFile(), 'Missing channel episode '+episode+'.');
    source.episode = episode;
  }
  return source;
}

export function nextVersion(review,video,queue,history = []) {
  let n = 0;
  const pending = queue.filter(j => j.video === video && j.kind === 'render');
  const uncertain = history.filter(j => j.kind === 'render' && j.video === video && j.status === 'unknown');
  for (const cut of [...(review?.versions ?? []), ...pending, ...uncertain]) {
    const value = parseInt(cut.version.slice(1),10);
    if (Number.isSafeInteger(value + 1)) n = Math.max(n, value);
  }
  return 'v'+(n+1);
}

// Reservations can change while the page is open. Only a change in actual
// saved inputs, source selection or active cut invalidates that page.
export function savedInputs(root,ctx,source) {
  return digest(root,studioBinding(root,ctx.directory),source,ctx.video,ctx.review?.rounds ?? [],Object.values(ctx.items).map(row => row.current));
}

export function jobSettings(root,ctx,source,{queue,history} = jobSnapshot(root,ctx.video.id)) {
  const {video,review} = ctx;
  const active = review?.active ?? null;
  const version = nextVersion(review,video.id,queue,history);
  const directory = review?.build?.profile === 'master' && !review.build.stale && /^v\d+[\w.-]*$/.test(active)
    ? root+'-'+video.id+'-'+active : null;
  let label = source.channel ? 'Channel '+source.channel+(source.episode ? ' · '+source.episode : '')
    : review?.bundled ? 'Active Folio bundle '+active : null;
  if (label && source.recordings) label += ' · Recordings '+source.recordings;
  // A client that lost its reply must see any uncertain saves before a
  // fresh start. Normal reservations still do not invalidate the form.
  const unknown = history.filter(job => job.status === 'unknown').map(job => job.id).sort();
  const base = digest(savedInputs(root,ctx,source),active,review?.build ?? null,unknown);
  return {base,source:label,inputs:source,version,directory,queue:queue.map(publicJob),history};
}

function validate(op) {
  need(['render','deliver'].includes(op.kind), 'Choose render or deliver.');
  const render = op.kind === 'render';
  const allowed = ['action','video','kind','base','retry','priority', ...(render ? ['profile','trusted'] : ['suffix'])];
  need(Object.keys(op).every(k => allowed.includes(k)), 'Unsupported Studio job option.');
  if (op.priority !== undefined) checkPriority(op.priority);
  need(typeof op.base === 'string' && op.base, 'Reload the video before starting a job.');
  if (render) {
    need(['review','master'].includes(op.profile), 'Choose review or master.');
    need(op.trusted === true, 'Confirm that you trust this local render source.');
  } else if (op.suffix !== undefined) {
    need(typeof op.suffix === 'string' && /^[A-Za-z0-9-]{0,48}$/.test(op.suffix), 'Use up to 48 letters, digits or hyphens for the delivery suffix.');
  }
}

// A version can contain a suffix itself, and a video ID can contain a
// version component. Check the actual destination against only the video
// histories whose names could produce it.
function checkDelivery(root,queue,job) {
  const name = deliveryName(job).toLowerCase();
  const same = row => row.kind === 'deliver' && deliveryName(row).toLowerCase() === name;
  if (queue.some(same)) throw new ReviewConflict('That delivery is already in the project queue.');
  for (const match of name.matchAll(/-v\d/g)) {
    const video = name.slice(0,match.index);
    if (safeId(video) && archived(root,video).some(row => row.status === 'unknown' && same(row))) {
      throw new ReviewConflict('Delivery outcome unknown. Inspect the original folder and use a fresh suffix for a separate copy.');
    }
  }
}

function admit(root,source,op,send,checkAccess) {
  validate(op);
  videoFolder(root,op.video);
  return lockedQueue(root,queue => {
    checkLegacy(root);
    if (queue.length >= queueLimit) throw new ReviewConflict('Project queue is full. Wait for a slot or cancel a waiting job.');
    const ctx = studioContext(root,op.video);
    const previous = archived(root,op.video);
    const settings = jobSettings(root,ctx,source,{queue,history:previous});
    if (settings.base !== op.base) throw new ReviewConflict('The saved inputs or cut changed. Reload the video before starting a job.');
    const render = op.kind === 'render';
    const suffix = op.suffix ?? '';
    const expected = {active:ctx.review?.active ?? null,signature:productionInputs(ctx).signature};
    if (render && queue.some(job => job.video === op.video && job.kind === 'render' && job.profile === op.profile)) {
      throw new ReviewConflict('That job is already in the project queue.');
    }
    const job = {id:randomUUID(),video:op.video,title:ctx.video.title,kind:op.kind,status:'queued',priority:op.priority ?? 'normal',
      createdAt:new Date().toISOString(),progress:{phase:'queued',message:'Waiting in the project queue'}};
    job.updatedAt = job.createdAt;
    if (op.retry !== undefined) {
      const failed = previous.find(row => row.id === op.retry);
      if (failed?.status === 'unknown') throw new ReviewConflict('Outcome unknown. Check the final save before starting a separate job.');
      need(failed && ['failed','cancelled'].includes(failed.status) && failed.kind === job.kind && failed.profile === op.profile,
        'Choose a failed or cancelled attempt for this video and operation.');
      if (previous.find(row => row.kind === op.kind && row.profile === op.profile) !== failed ||
          (!render && failed.version !== expected.active)) {
        throw new ReviewConflict('This attempt was superseded. Check the latest job and cut.');
      }
      job.retryOf = failed.id;
    }
    let options;
    if (render) {
      need(settings.source, 'Supply a trusted --channel when starting Studio or register a native Folio bundle.');
      job.version = settings.version;
      job.profile = op.profile;
      options = {...source,version:job.version,profile:job.profile,expected};
      // Do not silently start using a bundle produced by a job ahead of us.
      if (!source.channel) options['source-version'] = expected.active;
    } else {
      need(settings.directory, 'Render a current Studio master before delivery.');
      job.version = expected.active;
      job.suffix = suffix;
      checkDelivery(root,queue,job);
      options = {version:job.version,dir:root+'-'+deliveryName(job),expected};
    }
    const bound = {...job,binding:jobBinding(root,op.video)};
    checkAccess?.();
    const pid = send({root,job:bound,options,source,base:settings.base,snapshot:savedInputs(root,ctx,source)});
    // Keep the cut we expect separate from the trusted source in the dispatcher.
    const predecessor = render ? {version:expected.active} : undefined;
    queue.push({...bound,host:hostname(),pid,predecessor});
    return job;
  },checkAccess);
}

// A dispatcher holds this server's authorized inputs in memory. Multiple
// servers share one ordered file and must claim the same single project slot.
export function jobService(root,source) {
  let child, draining, closed = false;
  function send(request) {
    need(!closed,'Studio is closing. Reopen the project to submit work.');
    if (draining) throw Object.assign(Error('Studio dispatcher is stopping.'),{code:draining});
    if (!child?.connected) {
      const next = fork(new URL('./studio-dispatch.mjs',import.meta.url),[],{
        execArgv:[],detached:true,stdio:['ignore','ignore','ignore','ipc'],
      });
      next.on('error',() => { if (next.connected) next.disconnect(); });
      next.on('message',message => {
        const code = message?.storageFailure;
        if (child === next && (code === 'ENOSPC' || code === 'EDQUOT')) draining = code;
      });
      next.once('exit',() => {
        if (child === next) { child = undefined; draining = undefined; }
      });
      need(next.pid,'Could not start the Studio job dispatcher.');
      child = next;
    }
    child.send(request);
    return child.pid;
  }
  return {
    start:(op,checkAccess) => admit(root,source,op,send,checkAccess),
    close() {
      closed = true;
      if (child?.connected) child.disconnect();
      child?.unref();
    },
  };
}
