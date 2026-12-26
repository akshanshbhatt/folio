// One dispatcher per submitting Studio server, with at most one active
// worker thread per project. The server may disconnect while work continues.
import {Worker} from 'node:worker_threads';
import {setTimeout as wait} from 'node:timers/promises';
import {atCheckpoint,checkLocation,claim,complete,projectQueue,queueLimit} from './studio-queue.mjs';

const requests = new Map();
let root, pumping = false, storageFailure = false;
const interrupted = 'The local job stopped unexpectedly. Check the active cut or delivery folder before retrying.';

function checkStorage(error) {
  if (storageFailure || (error?.code !== 'ENOSPC' && error?.code !== 'EDQUOT')) return;
  storageFailure = true;
  // The host can outlive this worker. Stop admissions while it unwinds.
  // If the host has gone away, cleanup and completion still have to run.
  if (process.connected) process.send({storageFailure:error.code},()=>{});
}

// The worker may be inside synchronous media code. It waits here only at
// safe boundaries and never while the dispatcher holds the admission lock.
async function gate(original, message, signal) {
  if (storageFailure) throw Error('Storage unavailable.');
  const {id} = original;
  let answer;
  do {
    answer = await atCheckpoint(root,original,message);
    if (answer === 'wait') {
      // A parked job must not keep writing progress or taking the lock.
      do { await wait(120); checkLocation(root,original); }
      while (projectQueue(root).some(job => job.id === id && job.status === 'paused'));
    }
  } while (answer === 'wait');
  Atomics.store(signal,0,answer === 'cancel' ? -1 : 1);
  Atomics.notify(signal,0);
}

function run(request) {
  return new Promise(resolve => {
    const signal = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(new URL('./studio-job-runner.mjs',import.meta.url),{
      workerData:{...request,signal},execArgv:[],
    });
    // A worker may never reach its next checkpoint. Allow long synchronous
    // media operations, but exclude time waiting for a control or a lock.
    const stallMs = 2 * 60 * 60 * 1000;
    let outcome, timer, deadline, exited = false;
    function expire() {
      if (outcome || exited) return;
      outcome = {status:'failed',error:'The Studio worker timed out. Check the last step and local processes before retrying.'};
      void worker.terminate();
    }
    function arm() {
      if (outcome || exited) return;
      deadline = performance.now()+stallMs;
      timer = setTimeout(expire,stallMs);
    }
    arm();
    worker.on('message',message => {
      if (outcome || exited) return;
      clearTimeout(timer);
      if (message.result) checkStorage(message);
      if (performance.now() >= deadline) return expire();
      if (message.result) {
        outcome = message.result;
        // Cleanup in the pipeline has finished. A component's outstanding
        // timer should not hold the execution slot after a completed cut.
        void worker.terminate();
      }
      else gate(request.job,message,signal).catch(error => {
        checkStorage(error);
        Atomics.store(signal,0,-2);
        Atomics.notify(signal,0);
      }).finally(arm);
    });
    worker.on('error',error => {
      checkStorage(error);
      outcome ??= {status:'failed',error:interrupted};
    });
    worker.once('exit',() => {
      exited = true;
      clearTimeout(timer);
      resolve(outcome ?? {status:'failed',error:interrupted});
    });
  });
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (requests.size) {
      const claimed = await claim(root,requests);
      if (!claimed) {
        // Other servers may own earlier work. Wait without contending with
        // their progress updates, then recheck the claim under the lock.
        while (requests.size) {
          await wait(200);
          const queue = projectQueue(root);
          if ([...requests.keys()].some(key => !queue.some(j => j.id === key))) break;
          for (const {job} of requests.values()) checkLocation(root,job);
          if (!queue.some(j => j.startedAt) && requests.has(queue.find(j => j.status === 'queued')?.id)) break;
        }
        continue;
      }
      const {id,predecessor} = claimed;
      const request = requests.get(id);
      let result;
      try { result = await run({...request,predecessor}); }
      catch (error) {
        checkStorage(error);
        result = {status:'failed',error:interrupted};
      }
      // Let the worker unwind before recording the failure. If the final
      // save was authorized, complete() preserves the unknown outcome.
      if (storageFailure) result = {status:'failed',error:'Check free disk space and storage quota before retrying.'};
      await complete(root,request.job,result);
      if (storageFailure) process.exit(1);
      requests.delete(id);
    }
  } finally {
    pumping = false;
  }
}

process.on('message',request => {
  if (storageFailure) return;
  root ??= request.root;
  if (request.root !== root) return;
  // A parked worker cannot reach the next claim to discard cancellations.
  // Earlier admissions are durable before the server sends the next one.
  if (requests.size >= queueLimit) {
    const live = new Set(projectQueue(root).map(job => job.id));
    for (const id of requests.keys()) if (!live.has(id)) requests.delete(id);
  }
  requests.set(request.job.id,request);
  // A changed project or unreadable queue invalidates this dispatcher's
  // authority. A dead owner is observable on reopen, a stranded PID is not.
  void pump().catch(() => process.exit(1));
});
