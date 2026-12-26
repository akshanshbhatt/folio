import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync, existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {hostname, tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ROOT, run, write} from '../src/common.mjs';
import {initStudio, changeStudio} from '../src/studio.mjs';
import {controlJob, jobHistory, projectQueue} from '../src/studio-queue.mjs';

// Keep the dispatcher protocol, locks and worker thread. Shorten only its
// inactivity alarm in a private copy. Even a broken alarm exits by itself.
async function start(t, mode) {
  const dir = mkdtempSync(join(tmpdir(),'folio-stall-'));
  const {root} = initStudio(join(dir,'Study'));
  await changeStudio(root,{action:'add',data:{id:'axle',title:'Axle'}});
  const dispatch = join(dir,'studio-dispatch.mjs');
  const queue = new URL('../src/studio-queue.mjs',import.meta.url).href;
  const source = readFileSync(join(ROOT,'src/studio-dispatch.mjs'),'utf8');
  write(dispatch,source.replace("'./studio-queue.mjs'",JSON.stringify(queue))
    .replace('2 * 60 * 60 * 1000','450'));
  const entered = join(dir,'entered'), finished = join(dir,'finished');
  write(join(dir,'studio-job-runner.mjs'),`
    import {parentPort,workerData} from 'node:worker_threads';
    import {writeFileSync,existsSync} from 'node:fs';
    const {signal,entered,finished,mode} = workerData;
    function gate(commit) {
      Atomics.store(signal,0,0);
      parentPort.postMessage({commit});
      while (!Atomics.load(signal,0)) Atomics.wait(signal,0,0);
      if (signal[0] !== 1) throw Error('Permission denied');
    }
    writeFileSync(entered,'started');
    if (mode === 'paused') {
      const deadline = Date.now()+3000;
      while (!existsSync(entered+'.ready') && Date.now()<deadline) await new Promise(done => setTimeout(done,10));
    }
    gate(mode === 'saving');
    if (mode !== 'paused') await new Promise(done => setTimeout(done,1400));
    if (mode !== 'saving') gate(true);
    writeFileSync(finished,'late publication');
    parentPort.postMessage({result:{status:'succeeded',
      result:{video:'axle',version:'v1',profile:'review',revision:'a'.repeat(20)}}});
  `);
  const child = fork(dispatch,[],{execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
  const exited = once(child,'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    rmSync(dir,{recursive:true,force:true});
  });
  const job = {id:'original',video:'axle',kind:'render',version:'v1',profile:'review',status:'queued',
    createdAt:new Date().toISOString(),host:hostname(),pid:child.pid};
  write(join(root,'.folio/studio-jobs/.queue.json'),[job]);
  child.send({root,job,entered,finished,mode});
  child.disconnect();
  const history = () => jobHistory(root,'axle').history;
  async function until(predicate) {
    for (let i=0;i<250;i++) {
      if (predicate()) return;
      await wait(20);
    }
    assert.fail('Dispatcher did not settle');
  }
  const control = control => controlJob(root,{id:job.id,video:job.video,control});
  return {entered,finished,history,control,until,done:async () => {
    await until(() => child.exitCode !== null || child.signalCode !== null);
    assert.equal((await exited)[0],0);
    assert.ok(existsSync(entered));
    assert.deepEqual(projectQueue(root),[]);
    assert.equal(history().length,1);
    return history()[0];
  }};
}

for (const mode of ['drawing','saving']) {
  test('10-E · stop a stalled worker during '+mode+' and reject its late publication',async t => {
    const {done,finished} = await start(t,mode);
    const job = await done();
    assert.equal(existsSync(finished),false);
    assert.equal(job.status,mode === 'saving' ? 'unknown' : 'failed');
    assert.match(job.error,mode === 'saving' ? /final save/i : /timed out/i);
  });
}

test('10-E · parked time does not consume the worker deadline after the server disconnects',async t => {
  const {entered,history,control,until,done} = await start(t,'paused');
  await until(() => history()[0].status === 'running');
  await control('pause');
  write(entered+'.ready','go');
  await until(() => history()[0].status === 'paused');
  await wait(700);
  assert.equal(history()[0].status,'paused');
  await control('resume');
  assert.equal((await done()).status,'succeeded');
});

test('10-E · a stuck synchronous media command cannot ignore its timeout or return private diagnostics', async t => {
  const dir = mkdtempSync(join(tmpdir(),'folio-media-timeout-'));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    rmSync(dir,{recursive:true,force:true});
  });
  write(join(dir,'package.json'),{type:'commonjs'});
  for (const name of ['ffmpeg','ffprobe']) {
    const tool = join(dir,name);
    write(tool,`#!/usr/bin/env node
      process.on('SIGTERM',()=>{});
      require('node:fs').writeFileSync('started','yes');
      console.error('PRIVATE');
      setTimeout(()=>require('node:fs').writeFileSync('late','yes'),1200);
    `);
    chmodSync(tool,0o700);
    process.env.PATH = dir+delimiter+path;
    assert.throws(() => run(name,[],{cwd:dir,timeout:400}),{message:/^ff(mpeg|probe) timed out\.$/});
    assert.ok(existsSync(join(dir,'started')));
    assert.ok(!existsSync(join(dir,'late')));
    rmSync(join(dir,'started'));
  }
});
