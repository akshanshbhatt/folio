// One isolated worker for the admitted job. The dispatcher, not the UI,
// acknowledges checkpoints and arbitrates the final commit against controls.
import {parentPort,workerData} from 'node:worker_threads';
import {jobSettings,savedInputs} from './studio-jobs.mjs';
import {studioContext} from './studio.mjs';
import {renderStudio} from './studio-render.mjs';
import {deliverStudio} from './studio-delivery.mjs';

const {root,job,options,source,base,snapshot,predecessor,signal} = workerData;
const cancelled = new Error('Job cancelled.');
let lastCheck = 0;
function gate(progress,commit = false) {
  // A frame loop may check frequently. Always report actual progress and
  // always arbitrate the commit, even if the previous check just finished.
  if (!progress && !commit && performance.now()-lastCheck < 50) return;
  Atomics.store(signal,0,0);
  parentPort.postMessage({progress,commit});
  while (!Atomics.load(signal,0)) Atomics.wait(signal,0,0);
  lastCheck = performance.now();
  if (signal[0] === -1) throw cancelled;
  if (signal[0] !== 1) throw Error('Lost contact with the Studio queue.');
}

function checkQueuedInputs() {
  const ctx = studioContext(root,job.video);
  if (jobSettings(root,ctx,source).base === base) return;
  // A reordered sibling can become active first. Only accept the exact
  // successful cut recorded at completion, with unchanged inputs and review
  // decisions. The trusted source and reserved version remain as submitted.
  if (job.kind === 'render' && predecessor?.revision && ctx.review?.build &&
      predecessor.version === ctx.review.active && predecessor.revision === ctx.review.build.revision &&
      savedInputs(root,ctx,source) === snapshot) {
    options.expected.active = ctx.review.active;
    return;
  }
  throw Error('The saved inputs or cut changed while this job was queued. Check the video and retry.');
}

try {
  gate({phase:'preparing',message:'Checking saved inputs'});
  checkQueuedInputs();
  const execute = job.kind === 'render' ? renderStudio : deliverStudio;
  const result = await execute(root,job.video,{...options,
    onProgress:progress => gate(progress), checkpoint:() => gate(), beforeCommit:() => gate(null,true)});
  parentPort.postMessage({result:{status:'succeeded',result,
    progress:{phase:'complete',message:job.kind === 'render' ? 'Cut registered in Review Desk' : 'Local delivery saved'}}});
} catch (err) {
  const error = String(err?.message || 'The job failed.').slice(0,1500);
  // Keep the failure code on the dispatcher channel, outside saved results.
  const code = typeof err?.code === 'string' ? err.code : undefined;
  parentPort.postMessage({code,result:err === cancelled ? {status:'cancelled'} : {status:'failed',error}});
}
