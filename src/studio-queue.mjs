// The queue records ordering and status, never executable requests. A short
// project lock serializes admissions, controls, claims and the commit boundary.
// Rendering, waiting for a resume and copying media all happen outside the lock.
import {lstatSync, mkdirSync} from 'node:fs';
import {hostname} from 'node:os';
import {join} from 'node:path';
import {digest, safeId, write} from './common.mjs';
import {withLock} from './integrity.mjs';
import {ReviewConflict, ReviewError, ReviewNotFound} from './review-engine.mjs';
import {studioBinding, studioRecord, videoFolder} from './studio.mjs';

const need = (ok,message) => { if (!ok) throw new ReviewError(message); };
const stat = file => lstatSync(file, {throwIfNoEntry:false});
const now = () => new Date().toISOString();
const interrupted = 'The local job stopped unexpectedly. Check the active cut or delivery folder before retrying.';
export const queueLimit = 128;
const priorities = ['high','normal','low'];

export function checkPriority(priority) {
  need(priorities.includes(priority), 'Choose high, normal or low priority.');
}

// Stable sorting preserves the manual order within a priority. A running
// job owns the slot, including while paused or finishing its last save.
function rank(job) {
  return job.startedAt ? -1 : priorities.indexOf(job.priority);
}
const byPriority = (a,b) => rank(a) - rank(b);

function folder(root, create = false) {
  const state = join(root,'.folio'), jobs = join(state,'studio-jobs');
  need(stat(state)?.isDirectory(), 'Expected a local Studio state directory.');
  if (create && !stat(jobs)) mkdirSync(jobs, {recursive:true, mode:0o700});
  const info = stat(jobs);
  need(!info || info.isDirectory(), 'Expected a local Studio jobs folder.');
  return jobs;
}

function read(file, fallback) {
  const info = stat(file);
  if (!info) return fallback;
  need(info.isFile(), 'Expected a local Studio job record.');
  return studioRecord(file);
}

function historyFile(root, video) {
  need(safeId(video), 'Invalid Studio job video.');
  return join(folder(root),video+'.json');
}

function alive({host, pid}) {
  if (host !== hostname()) return true;
  need(Number.isSafeInteger(pid) && pid > 0, 'Invalid Studio job owner.');
  try { process.kill(pid, 0); return true; }
  catch (err) { return err.code !== 'ESRCH'; }
}

// Retain a private copy in the dispatcher. A byte-for-byte copy of a
// queue at the same path cannot carry the original permission to publish.
export function jobBinding(root,video) {
  return digest(studioBinding(root,videoFolder(root,video)),studioBinding(join(root,'.folio'),folder(root)));
}

export function checkLocation(root,job) {
  if (job.binding !== undefined && job.binding !== jobBinding(root,job.video)) {
    throw new ReviewConflict('Studio folders changed. Check the original project before resubmitting.');
  }
}

export function publicJob({pid,host,predecessor,binding,priority = 'normal',...job}) { return {...job,priority}; }

function uncertain(job) {
  const target = job.kind === 'render' ? 'the registered cut and render receipt' : 'the delivery folder and its receipt';
  return {status:'unknown',error:'Outcome unknown. The final save may have finished. Check '+target+' before starting another job.'};
}

function stopped(job) {
  if (job.finalizing) {
    const {finalizing,...row} = publicJob(job);
    return {...row,...uncertain(job),finishedAt:job.updatedAt};
  }
  return {...publicJob(job),status:'failed',finishedAt:job.updatedAt,error:interrupted};
}

function checkUnique(rows) {
  if (new Set(rows.map(job => job.id)).size !== rows.length)
    throw new ReviewConflict('Ambiguous job ID. Check the Studio job records.');
}

export function archived(root,video) {
  const rows = read(historyFile(root,video), []);
  need(Array.isArray(rows) && rows.every(job => job?.video === video), 'Invalid Studio job history.');
  checkUnique(rows);
  // Compatibility with a one-shot renderer started by an older Studio.
  const first = rows[0];
  if (['queued','running'].includes(first?.status) && !alive(first)) rows[0] = stopped(first);
  // A previous dispatcher could archive an interrupted final save as
  // failed with the durable flag still set. Never offer to retry that row.
  return rows.map(row => row.status === 'failed' && row.finalizing ? stopped(row) : row);
}

function queueFile(root) { return join(folder(root),'.queue.json'); }
function records(root) {
  const rows = read(queueFile(root), []);
  need(Array.isArray(rows) && rows.every(job => safeId(job?.video) && typeof job.id === 'string'),
    'Invalid Studio queue.');
  checkUnique(rows);
  for (const job of rows) {
    if (job.priority === undefined) job.priority = 'normal'; // pre-priority queue
    checkPriority(job.priority);
  }
  return rows.sort(byPriority);
}

function checkAttempt(job, original) {
  if (['id','video','kind','profile','version','suffix','createdAt'].some(key => original[key] !== job[key])) {
    throw new ReviewConflict('Studio job records disagree. Check the original attempt.');
  }
}

export function deliveryName({video,version,suffix}) {
  return video+'-'+version+(suffix ? '-'+suffix : '');
}

function matchesResult(root,job,result) {
  if (!result || result.version !== job.version || result.video !== job.video ||
      typeof result.revision !== 'string' || !result.revision) return false;
  if (job.kind === 'render') return result.profile === job.profile;
  // Archived deliveries may predate a project move. A live handoff still
  // requires the exact destination that this dispatcher was given.
  const suffix = '-'+deliveryName(job);
  return typeof result.directory === 'string' &&
    (root === null ? result.directory.endsWith(suffix) : result.directory === root+suffix) &&
    result.files?.['delivery.json'] === join(result.directory,'delivery.json');
}

const owned = job => job.host === hostname() && job.pid === process.pid;

// A writer archives the outcome before removing the queue row. Read in
// reverse order, once per video, so an observed completion always wins.
// Check liveness first: an exiting owner may just have saved its result.
function snapshot(root, video, scoped = false) {
  const rows = records(root);
  const histories = new Map(), queue = [], retired = [], dead = [];
  const selected = scoped ? rows.filter(job => job.video === video) : rows;
  const active = new Set(selected.filter(alive));
  function history(id) {
    if (!histories.has(id)) histories.set(id,archived(root,id));
    return histories.get(id);
  }
  for (const job of selected) {
    const saved = history(job.video).find(entry => entry.id === job.id);
    if (!saved) {
      if (job.status === 'succeeded') throw new ReviewConflict('Missing job completion record. Check the Studio job history.');
      (active.has(job) ? queue : dead).push(job);
      continue;
    }
    checkAttempt(job,saved);
    if (!['succeeded','failed','cancelled','unknown'].includes(saved.status) ||
        (saved.status === 'succeeded' && !matchesResult(root,job,saved.result))) {
      throw new ReviewConflict('A queued job and its history disagree. Check the Studio job records.');
    }
    retired.push({job,saved});
  }
  return {rows,queue,retired,dead,history:video ? history(video) : []};
}

export function projectQueue(root) {
  return snapshot(root).queue.map(publicJob);
}

export function jobSnapshot(root,video,scoped = false) {
  videoFolder(root,video);
  const {queue,history,dead} = snapshot(root,video,scoped);
  const live = queue.filter(job => job.video === video).map(publicJob);
  live.push(...dead.filter(job => job.video === video).map(stopped));
  // Changing execution order must not change which attempt was submitted last.
  live.reverse().sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return {queue:queue.map(publicJob),history:[...live,...history.map(publicJob)]};
}

export function jobHistory(root,video) {
  return {history:jobSnapshot(root,video,true).history};
}

// Give headless clients only the fields needed to recognize an attempt.
// Messages, errors and completed results can contain project or provider data.
const jobId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const statuses = ['queued','running','pausing','paused','cancelling','cancelled','failed','succeeded','unknown'];
const phases = ['queued','preparing','checking-cache','shots','drawing','assembling','encoding',
  'verifying','packaging','registering','copying','finalizing','complete'];

export function jobStatus(root,video,selected) {
  need(selected === undefined || jobId(selected),'Supply a full job ID.');
  const {history} = jobHistory(root,video);
  const jobs = [];
  for (const job of history) {
    const {id,kind,profile,version,status,progress,finalizing} = job;
    const {phase = null,unit,completed,total} = progress ?? {};
    need(jobId(id) && (kind === 'deliver' || (kind === 'render' && ['review','master'].includes(profile))) &&
      typeof version === 'string' && /^v\d+[\w.-]*$/.test(version) && statuses.includes(status) &&
      (phase === null || phases.includes(phase)) &&
      (status !== 'succeeded' || matchesResult(null,job,job.result)), 'Check the Studio job record.');
    if (selected !== undefined && id !== selected) continue;
    const row = {id,kind,version,status,phase};
    if (kind === 'render') row.profile = profile;
    if (finalizing === true) row.finalizing = true;
    if (['files','frames','shots'].includes(unit) && Number.isSafeInteger(completed) && Number.isSafeInteger(total) &&
        completed >= 0 && completed <= total && total > 0) Object.assign(row,{unit,completed,total});
    jobs.push(row);
  }
  if (selected !== undefined && !jobs.length) throw new ReviewNotFound('Job unavailable. Check the video and recent jobs.');
  return {video,jobs};
}

function archive(root, row) {
  const history = archived(root,row.video);
  if (!history.some(j => j.id === row.id)) {
    // Losing an unresolved reservation could enable a duplicate publication.
    const prior = history.filter((job,index) => index < 11 || job.status === 'unknown');
    write(historyFile(root,row.video),[publicJob(row),...prior]);
  }
}

export async function lockedQueue(root, edit, checkAccess) {
  try { return await updateQueue(root,edit,checkAccess); }
  catch (error) {
    if (error.code !== 'ENOSPC' && error.code !== 'EDQUOT') throw error;
    // A history write can have succeeded even when removing the queue row failed.
    throw Object.assign(new ReviewError('Cannot confirm the queue update. Check disk space and quota on the host, then inspect Project queue and Recent jobs before retrying.',507),
      {code:error.code});
  }
}

function updateQueue(root, edit, checkAccess) {
  const dir = folder(root,true);
  return withLock(join(dir,'.start.lock'), () => {
    checkAccess?.();
    const {rows,queue,retired,dead} = snapshot(root);
    // A crash between renames also loses the waiting siblings' new input
    // pins. Repair from the matching result under the same claim lock.
    for (const {job,saved} of retired) advance(queue,job,saved);
    // Persist recovery before another archive can evict the old evidence,
    // even when the requested edit (e.g. a stale retry) must be rejected.
    if (retired.length) write(queueFile(root),rows.filter(job => !retired.some(row => row.job === job)));
    while (dead.length) {
      archive(root,stopped(dead.shift()));
      write(queueFile(root),[...queue,...dead].sort(byPriority));
    }
    const before = JSON.stringify(queue);
    const result = edit(queue);
    if (JSON.stringify(queue) !== before) write(queueFile(root),queue.sort(byPriority));
    return result;
  },{checkpoint:checkAccess});
}

export function checkLegacy(root) {
  const last = read(join(folder(root),'.active.json'),null);
  if (last && ['running','queued'].includes(archived(root,last.video)[0]?.status)) {
    throw new ReviewConflict('Wait for the previous Studio renderer to finish before starting a queue.');
  }
}

function resumeClock(job) {
  if (!job.pausedAt) return;
  if (job.startedAt) job.pausedMs = (job.pausedMs || 0) + Math.max(0,Date.now()-Date.parse(job.pausedAt));
  delete job.pausedAt;
}

export function finish(root,queue,job,fields) {
  resumeClock(job);
  delete job.finalizing;
  job.updatedAt = now();
  Object.assign(job,fields,{finishedAt:job.updatedAt});
  archive(root,job);
  queue.splice(queue.indexOf(job),1);
  return publicJob(job);
}

function validateControl(op) {
  const fields = ['action','video','control','id'];
  need(typeof op.id === 'string' && op.id, 'Supply a job ID.');
  if (op.control === 'reorder') {
    fields.push('fromPriority','order','before');
    checkPriority(op.fromPriority);
    const validId = id => typeof id === 'string' && id.trim().length > 0;
    const validOrder = order => Array.isArray(order) && order.every(validId) && new Set(order).size === order.length;
    need(validId(op.id) && validOrder(op.order) && op.order.length, 'Supply the ordered list of distinct waiting job IDs.');
    need(op.before === null || validId(op.before), 'Supply a destination job ID or null for the end.');
    if (op.toPriority !== undefined || op.targetOrder !== undefined) {
      fields.push('toPriority','targetOrder');
      checkPriority(op.toPriority);
      need(op.toPriority !== op.fromPriority && validOrder(op.targetOrder),
        'Supply a different priority and its ordered list of distinct waiting job IDs.');
    }
  } else if (op.control === 'priority' || op.control === 'move') {
    fields.push('fromPriority');
    if (op.fromPriority !== undefined) checkPriority(op.fromPriority);
    if (op.control === 'priority') {
      fields.push('priority');
      checkPriority(op.priority);
    } else {
      fields.push('direction','neighbor');
      need(['up','down'].includes(op.direction) && typeof op.neighbor === 'string' && op.neighbor,
        'Supply up or down and the adjacent job ID.');
    }
  } else {
    need(['pause','resume','cancel'].includes(op.control), 'Choose a Studio job control.');
  }
  need(Object.keys(op).every(key => fields.includes(key)), 'Unsupported Studio job control option.');
}

const waiting = job => !job.startedAt && ['queued','paused'].includes(job.status);

function checkedGroup(queue, priority, order) {
  const group = queue.filter(row => row.priority === priority && waiting(row));
  if (group.length !== order.length || group.some((row,i) => row.id !== order[i])) {
    throw new ReviewConflict('The waiting order changed. Check the queue and try again.');
  }
  return group;
}

function reorder(queue, job, op) {
  if (!waiting(job)) {
    throw new ReviewConflict('Only waiting jobs can be reordered.');
  }
  if (op.fromPriority !== undefined && op.fromPriority !== job.priority) {
    throw new ReviewConflict('Priority changed. Check the queue and try again.');
  }
  const index = queue.indexOf(job);
  if (op.control === 'reorder') {
    // Validate both snapshots under the claim lock before changing the job.
    // Unrelated priorities may change while the user is dragging.
    const source = checkedGroup(queue, job.priority, op.order);
    const destination = op.toPriority ? checkedGroup(queue, op.toPriority, op.targetOrder) : source;
    const target = destination.find(row => row.id === op.before);
    if (op.before !== null && (!target || target === job)) {
      throw new ReviewConflict('Choose another waiting job in the destination priority or the end of the group.');
    }
    job.priority = op.toPriority ?? job.priority;
    queue.splice(index,1);
    // A tail insertion sorts last in its priority, even for an empty group.
    queue.splice(target ? queue.indexOf(target) : queue.length,0,job);
    return;
  }
  if (op.control === 'priority') {
    if (job.priority === op.priority) return;
    job.priority = op.priority;
    // The stable sort on save puts this job last in its new group.
    queue.splice(index,1);
    queue.push(job);
    return;
  }
  // Match both identities under the claim lock. A delayed click from another
  // tab must never swap the wrong pair or displace a newly started job.
  const other = index + (op.direction === 'up' ? -1 : 1);
  const neighbor = queue[other];
  if (!neighbor || neighbor.id !== op.neighbor || neighbor.startedAt || neighbor.priority !== job.priority) {
    throw new ReviewConflict('Move beside a waiting job of the same priority. Check the current queue order.');
  }
  [queue[index],queue[other]] = [neighbor,job];
}

export function controlJob(root, op, checkAccess) {
  validateControl(op);
  videoFolder(root,op.video);
  return lockedQueue(root, queue => {
    const job = queue.find(j => j.id === op.id && j.video === op.video);
    if (!job) {
      if (archived(root,op.video).some(j => j.id === op.id)) throw new ReviewConflict('This job has already finished.');
      throw new ReviewNotFound('Unknown Studio job.');
    }
    checkLocation(root,job);
    if (job.finalizing) throw new ReviewConflict('The final save has started and cannot be interrupted.');
    const {status} = job;
    job.updatedAt = now();
    if (op.control === 'priority' || op.control === 'move' || op.control === 'reorder') {
      reorder(queue,job,op);
    } else if (op.control === 'pause' && status === 'queued') {
      job.status = 'paused';
      job.pausedAt = job.updatedAt;
    } else if (op.control === 'pause' && status === 'running') {
      job.status = 'pausing';
    } else if (op.control === 'resume' && status === 'paused') {
      resumeClock(job);
      job.status = job.startedAt ? 'running' : 'queued';
    } else if (op.control === 'cancel' && status !== 'cancelling') {
      if (!job.startedAt) return finish(root,queue,job,{status:'cancelled'});
      resumeClock(job);
      job.status = 'cancelling';
    } else {
      throw new ReviewConflict('Job state changed. Check its current status.');
    }
    return publicJob(job);
  },checkAccess);
}

// Only the dispatcher holding the private, admitted request can claim it.
// A paused waiting job is skipped. A running job keeps its slot while paused.
export function claim(root, requests) {
  return lockedQueue(root,queue => {
    const admitted = new Map(queue.filter(owned).map(job => [job.id,job]));
    for (const [id,request] of requests) {
      if (!admitted.has(id)) requests.delete(id);
      else {
        checkLocation(root,request.job);
        checkAttempt(admitted.get(id),request.job);
      }
    }
    if (queue.some(j => j.startedAt)) return;
    const next = queue.find(j => j.status === 'queued');
    if (!next || !requests.has(next.id)) return;
    next.startedAt = next.updatedAt = now();
    next.status = 'running';
    next.progress = {phase:'preparing',message:'Checking saved inputs'};
    return {id:next.id,predecessor:next.predecessor};
  });
}

function activeAttempt(root,queue,original) {
  const job = queue.find(j => j.id === original.id);
  if (!job || !owned(job) || !job.startedAt) return;
  checkLocation(root,original);
  checkAttempt(job,original);
  return job;
}

export function atCheckpoint(root,original,{progress,commit}) {
  return lockedQueue(root,queue => {
    const job = activeAttempt(root,queue,original);
    if (!job || job.status === 'cancelling') return 'cancel';
    if (progress) job.progress = progress;
    if (progress || commit || job.status === 'pausing') job.updatedAt = now();
    if (job.status === 'pausing') {
      job.status = 'paused';
      job.pausedAt = job.updatedAt;
    }
    if (job.status === 'paused') return 'wait';
    if (commit) job.finalizing = true;
    return 'continue';
  });
}

function advance(queue,job,fields) {
  // A later submission can now run first. Record the actual cut that
  // finished while a sibling waited, even across separate dispatchers.
  // Only advance siblings expecting the same input cut. An intervening
  // external cut must still invalidate older jobs. Never advance delivery.
  if (job.kind === 'render' && fields.status === 'succeeded') {
    for (const pending of queue) {
      if (!pending.startedAt && pending.video === job.video && pending.kind === 'render' &&
          pending.predecessor?.version === job.predecessor?.version) {
        pending.predecessor = {version:fields.result.version,revision:fields.result.revision};
      }
    }
  }
}

export function complete(root,original,fields) {
  return lockedQueue(root,queue => {
    const job = activeAttempt(root,queue,original);
    if (!job) return;
    if (job.status === 'cancelling') fields = {status:'cancelled'};
    if (fields.status === 'succeeded' && !job.finalizing) fields = {status:'failed',error:interrupted};
    if (job.finalizing && (fields.status !== 'succeeded' || !matchesResult(root,job,fields.result))) fields = uncertain(job);
    advance(queue,job,fields);
    return finish(root,queue,job,fields);
  });
}
