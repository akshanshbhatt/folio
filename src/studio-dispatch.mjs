// One dispatcher per submitting Studio server, with at most one active
// worker thread per project. The server may disconnect while work continues.
import {Worker} from 'node:worker_threads';
import {setTimeout as wait} from 'node:timers/promises';
import {atCheckpoint,claim,complete,projectQueue} from './studio-queue.mjs';

const requests = new Map();
let root, pumping = false;
const interrupted = 'The local job stopped unexpectedly. Check the active cut or delivery folder before retrying.';

// The worker may be inside synchronous media code. It waits here only at
// safe boundaries and never while the dispatcher holds the admission lock.
async function gate(id, message, signal) {
  let answer;
  do {
    answer = await atCheckpoint(root,id,message);
    if (answer === 'wait') {
      // A parked job must not keep writing progress or taking the lock.
      do { await wait(120); }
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
    let outcome;
    worker.on('message',message => {
      if (message.result) {
        outcome = message.result;
        // Cleanup in the pipeline has finished. A component's outstanding
        // timer should not hold the execution slot after a completed cut.
        void worker.terminate();
      }
      else gate(request.job.id,message,signal).catch(() => {
        Atomics.store(signal,0,-2);
        Atomics.notify(signal,0);
      });
    });
    worker.on('error',() => { outcome = {status:'failed',error:interrupted}; });
    worker.once('exit',() => resolve(outcome ?? {status:'failed',error:interrupted}));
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
          if (!queue.some(j => j.startedAt) && requests.has(queue.find(j => j.status === 'queued')?.id)) break;
        }
        continue;
      }
      const {id,predecessor} = claimed;
      let result;
      try { result = await run({...requests.get(id),predecessor}); }
      catch { result = {status:'failed',error:interrupted}; }
      await complete(root,id,result);
      requests.delete(id);
    }
  } finally {
    pumping = false;
  }
}

process.on('message',request => {
  root ??= request.root;
  if (request.root !== root) return;
  requests.set(request.job.id,request);
  void pump();
});
