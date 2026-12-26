// Exercise a real loopback Studio read. The fork and worker below probe the
// dispatcher's IPC boundaries separately, without admitting a production job.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isMainThread, parentPort, Worker} from 'node:worker_threads';
import {identity} from './runtime-identity.mjs';

const actual = identity();
const entry = new URL(import.meta.url);

async function studio() {
  const {initStudio} = await import('../../src/studio.mjs');
  const {startStudioServer} = await import('../../src/studio-server.mjs');
  // Only the driver owns cleanup and can verify the scratch directory's identity.
  assert.equal(realpathSync(tmpdir()),process.cwd());
  const {root,project} = initStudio(mkdtempSync(join(process.cwd(),'studio-')));
  const {server,url} = await startStudioServer(root,0);
  try {
    const response = await fetch(new URL('/api/studio',url),{signal:AbortSignal.timeout(5000)});
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).data.project,project);
  } finally { await new Promise(done => server.close(done)); }
}

async function descendants() {
  // Keep the probe in the driver's process group so its timeout covers IPC.
  const child = fork(entry,['child'],{execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
  const timer = setTimeout(() => child.kill('SIGKILL'),6000);
  try {
    let report;
    child.once('message', value => { report = value; });
    const [code] = await once(child,'close');
    assert.equal(code,0);
    assert.deepEqual(report.child,{...actual,pid:child.pid});
    assert.deepEqual(report.worker,report.child);
    return report;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
}

if (!isMainThread) {
  parentPort.postMessage(actual);
} else if (process.argv[2] === 'child') {
  const worker = new Worker(entry,{execArgv:[]});
  const stop = () => process.exit(1);
  process.once('disconnect',stop);
  try {
    const [reply] = await once(worker,'message');
    process.send({child:actual,worker:reply});
  } finally {
    process.off('disconnect',stop);
    await worker.terminate();
  }
} else {
  await studio();
  console.log(JSON.stringify({host:actual,...await descendants()}));
}
