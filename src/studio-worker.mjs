import {spawn} from 'node:child_process';
import {realpathSync, rmSync} from 'node:fs';
import {hostname} from 'node:os';
import {isAbsolute, join, relative} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {exists, json, safeId, write} from './common.mjs';
import {watchOutputFiles} from './export-files.mjs';
import {withLock} from './integrity.mjs';
import {localPath, realFile} from './project-file.mjs';
import {studioReviewStore} from './studio.mjs';
import {registerStudioCut, watchStudioFolders} from './studio-cuts.mjs';

const need = (ok, message) => { if (!ok) throw Error(message); };
const agent = 'Studio worker';

// Serialize only the claim. A second listener should report the live owner
// immediately, and the desk must remain writable while a command is running.
async function claimWorker(lock, folders) {
  const claim = watchOutputFiles('review handoff');
  await withLock(lock + '.claim', () => {
    need(folders(), 'The Studio folder changed while claiming the review.');
    if (exists(lock)) {
      const owner = json(lock);
      let live = true;
      if (owner.host === hostname()) {
        try { process.kill(owner.pid, 0); } catch (error) { live = error.code !== 'ESRCH'; }
      }
      need(!live, `A review worker is already running on ${owner.host} (PID ${owner.pid}).`);
    }
    write(lock, {pid: process.pid, host: hostname()});
    claim.add(lock);
  });
  return () => {
    try { claim.check(); return folders(); }
    catch { return false; }
  };
}

async function runCommand(command, cwd, request, signal, timeoutMs) {
  const input = JSON.stringify(request) + '\n';
  signal?.throwIfAborted();
  const child = spawn(command[0], command.slice(1), {cwd, shell: false, stdio: 'pipe'});
  let failure, forceKill, bytes = 0, stderr = '';
  const stdout = [];
  const stop = error => {
    if (failure) return;
    failure = error;
    child.kill('SIGTERM');
    forceKill = setTimeout(() => {
      child.kill('SIGKILL');
      // A child process of the command may still have inherited these pipes.
      for (const stream of child.stdio) stream.destroy();
    }, 1000);
  };
  const abort = () => stop(Error('Review worker stopped.'));
  const timer = setTimeout(() => stop(Error('Review command timed out.')), timeoutMs);
  signal?.addEventListener('abort', abort, {once: true});
  try {
    const code = await new Promise(resolve => {
      child.once('error', stop);
      child.once('close', resolve);
      child.stdin.on('error', stop);
      child.stdout.on('error', stop);
      child.stderr.on('error', stop);
      child.stdout.on('data', data => {
        bytes += data.length;
        if (bytes > 2 * 1024 * 1024) stop(Error('Review command output exceeds 2 MiB.'));
        else stdout.push(data);
      });
      child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-2000); });
      child.stdin.end(input);
    });
    if (failure) throw failure;
    need(code === 0, `Review command exited ${code}. ${stderr.trim()}`);
    try { return JSON.parse(Buffer.concat(stdout).toString('utf8')); }
    catch { throw Error('Expected one JSON object on stdout from the review command.'); }
  } finally {
    clearTimeout(timer);
    clearTimeout(forceKill);
    signal?.removeEventListener('abort', abort);
  }
}

function resultFile(dir, name, label) {
  need(typeof name === 'string' && name.trim(), `Expected a ${label} path.`);
  const path = isAbsolute(name) ? relative(dir, name) : name;
  return realFile(dir, localPath(path, label));
}

function readRound(store, id, dir, roundId) {
  const state = store.getState(id);
  need(realpathSync(state.project_root_abs) === dir && state.project.project_id === id,
    'The registered review belongs to another video folder.');
  const round = state.rounds.find(r => r.round_id === roundId);
  need(round, `Unknown round ${roundId}.`);
  return {round, project: state.project};
}

async function workOnRound({root, video, dir, store, command, execute, expectedVersion, owner, getContext, signal, timeoutMs, log, checkWorker}, roundId, resume) {
  const {id} = video;
  need(/^round-\d+$/.test(roundId), 'Invalid review round ID.');
  const review = join(dir,'review'), rounds = join(review,'rounds');
  const ownRound = watchStudioFolders(review,rounds,join(rounds,roundId));
  const checkOwner = () => {
    checkWorker();
    need(ownRound(), 'The review folder changed. Inspect the original round and agent history before retrying.');
  };
  const reviewPath = realFile(dir, `review/rounds/${roundId}/REVIEW.md`);
  const {round, project} = await store.withProjectLock(id, () => {
    checkOwner();
    signal?.throwIfAborted();
    const current = readRound(store, id, dir, roundId);
    const expected = resume ? 'in_progress' : 'submitted';
    need(current.round.status === expected, `Expected ${roundId} to be ${expected}.`);
    need(!expectedVersion || current.project.active_version === expectedVersion, 'The active cut changed before this handoff.');
    need(!resume || !owner || current.round.started_by === owner, 'Another worker claimed this review.');
    return {round: store.startRoundWork(id, roundId, owner || agent).round, project: current.project};
  });

  const activeVersion = project.active_version;
  const progress = join(store.storeDir, id + '-' + roundId + '.json');
  let step = 'preparing the brief';
  // Never copy a command line or stderr into the browser. Either can
  // contain credentials. The terminal retains the detailed diagnostic.
  const report = status => {
    checkOwner();
    write(progress, {round:roundId, status, step, updated:new Date().toISOString()});
  };
  const outstanding = round.comments.filter(c => c.status === 'in_progress').map(c => c.comment_id);
  const checkCurrent = version => {
    checkOwner();
    const current = readRound(store, id, dir, roundId);
    // Registration adds offsets to every earlier note, leaving the review itself intact.
    if (version !== activeVersion) {
      for (const c of current.round.comments) delete c.remapped_times?.[version];
    }
    need(current.project.active_version === version && isDeepStrictEqual(round, current.round),
      'The cut or review changed while the command was working. Discarding stale replies.');
  };

  try {
    report('running');
    need(outstanding.length, 'No outstanding notes in this round.');
    log(`Working on ${roundId} for ${id} (${outstanding.length} ${outstanding.length === 1 ? 'note' : 'notes'}).`);
    const context = getContext();
    const currentVideo = context?.video?.id === video.id ? context.video : video;
    step = 'running the revision command';
    const request = {
      task: 'Address the outstanding review notes on the active cut. Preserve prior versions. Write a new MP4 in the video folder. ' +
        'Return JSON with a fresh version, file path, optional manifest path, and replies keyed by outstanding comment ID. ' +
        'Folio will register the cut and post the replies. Leave approval to the owner.',
      context, video: currentVideo, activeVersion, round, outstanding, reviewPath,
    };
    const result = execute ? await execute(request) : await runCommand(command, dir, request, signal, timeoutMs);
    checkOwner();
    step = 'checking the returned cut and replies';
    const {version, replies} = result ?? {};
    need(typeof version === 'string' && /^v\d+[a-zA-Z0-9._-]*$/.test(version) &&
      !project.versions.some(v => v.version === version), 'Return a new version such as v2.');
    for (const cid of outstanding) {
      need(typeof replies?.[cid] === 'string' && replies[cid].trim(), `Missing reply for ${cid}.`);
    }
    const file = resultFile(dir, result.file, 'video');
    const manifest = result.manifest == null ? undefined : resultFile(dir, result.manifest, 'manifest');
    need(!project.versions.some(v => join(dir, v.video_rel) === file), 'Write the new cut to a fresh file.');

    signal?.throwIfAborted();
    step = 'registering the revised cut';
    checkCurrent(activeVersion);
    await registerStudioCut(root, currentVideo, {version, file, manifest, expectedVersion: activeVersion},
      {signal, checkCurrent:() => checkCurrent(activeVersion)});
    // Once published, finish the replies as one serialized operation, even
    // if the listener is asked to stop. Approval remains an owner decision.
    step = 'posting replies';
    checkOwner();
    await store.withProjectLock(id, () => {
      checkCurrent(version);
      for (const cid of outstanding) {
        const author = execute && result.authors?.[cid] || agent;
        store.markCommentAddressed(id, roundId, cid, replies[cid], version, [relative(dir, file)], author);
      }
    });
    report('addressed');
    log(`${roundId} addressed in ${version}. Awaiting owner review.`);
    return {round_id: roundId, status: 'addressed', version};
  } catch (error) {
    report('failed');
    throw Error(`${error.message} Inspect ${reviewPath} before retrying an in-progress round with --resume ${roundId}.`, {cause: error});
  }
}

export async function runReviewWorker({
  root, video, command, getContext, once = false, signal, log = () => {},
  resumeRound = null, timeoutMs = 3_600_000, intervalMs = 1_000,
  execute, submittedRound, expectedVersion, owner,
}) {
  need(isAbsolute(root) && safeId(video?.id) && video.id !== 'projects', 'Expected a studio directory and video ID.');
  need(execute ? typeof execute === 'function' && (submittedRound || resumeRound) && !command :
    Array.isArray(command) && command.every(arg => typeof arg === 'string' && !arg.includes('\0')) && command[0]?.trim(),
    'Supply a trusted review command and its arguments.');
  need(typeof getContext === 'function', 'Supply the video context reader.');
  need([timeoutMs, intervalMs].every(n => Number.isFinite(n) && n >= 1 && n <= 2 ** 31 - 1), 'Invalid worker timing.');
  if (signal?.aborted) return;
  root = realpathSync(root);
  const dir = join(root, 'videos', video.id);
  need(realpathSync(dir) === dir, 'The video folder cannot be a symbolic link.');
  const store = studioReviewStore(join(root, '.folio', 'review'), video.id, dir);
  const lock = join(store.storeDir, `worker-${video.id}.lock`);
  // Losing the video or round still permits release of our original claim.
  // A different store or lock must not receive even a failure status.
  const ownVideo = watchStudioFolders(join(root,'videos'),dir);
  const owned = await claimWorker(lock, watchStudioFolders(root,join(root,'.folio'),store.storeDir));
  const checkWorker = () => need(owned() && ownVideo(),
    'The Studio folder or worker claim changed. Inspect the original project and agent history before retrying.');
  const options = {root, video, dir, store, command, execute, expectedVersion, owner, getContext, signal, timeoutMs, log, checkWorker};
  try {
    checkWorker();
    if (resumeRound) return await workOnRound(options, resumeRound, true);
    if (submittedRound) return await workOnRound(options, submittedRound, false);
    log(`Waiting for submitted reviews of ${video.id}.`);
    while (!signal?.aborted) {
      checkWorker();
      const next = store.pendingReviews(video.id).find(r => r.status === 'submitted');
      if (next) {
        store.clearWatcherHeartbeat();
        const result = await workOnRound(options, next.round_id, false);
        if (once) return result;
      } else {
        store.touchWatcherHeartbeat(process.pid, video.id, intervalMs);
        try { await wait(intervalMs, undefined, {signal}); }
        catch (error) { if (!signal?.aborted) throw error; }
      }
    }
  } finally {
    if (owned()) {
      store.clearWatcherHeartbeat();
      rmSync(lock, {force: true});
    }
  }
}
