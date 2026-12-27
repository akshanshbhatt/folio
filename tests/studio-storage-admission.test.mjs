import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {once} from 'node:events';
import fs, {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {hostname, tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, json, write} from '../src/common.mjs';
import {changeStudio, initStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';

test('07-D · a full disk after dispatcher handoff refuses admission until one explicit retry', async t => {
  const dir = mkdtempSync(join(tmpdir(),'folio-storage-'));
  const {root} = initStudio(join(dir,'PRIVATE'));
  const video = 'rolling-wheel';
  await changeStudio(root,{action:'add',data:{id:video,title:'Wheel'}});
  // A paused owner keeps the real dispatcher from rendering even on retry.
  const folder = join(root,'.folio/studio-jobs'), queue = join(folder,'.queue.json');
  const now = new Date().toISOString();
  const held = {id:'held',video,kind:'render',profile:'master',version:'v1',status:'paused',
    host:hostname(),pid:process.pid,priority:'normal',createdAt:now,updatedAt:now,startedAt:now};
  write(queue,[held]);
  const before = readFileSync(queue);
  const {server,url} = await startStudioServer(root,0,{
    channel:join(ROOT,'channels/starter'),agents:{dir:join(dir,'agents')},
  });
  let dispatcher;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    try {
      if (dispatcher?.exitCode === null && dispatcher.signalCode === null) {
        dispatcher.ref();
        await once(dispatcher,'exit',{signal:AbortSignal.timeout(5000)});
      }
    } finally {
      if (dispatcher?.exitCode === null && dispatcher.signalCode === null) dispatcher.kill();
      rmSync(dir,{recursive:true,force:true});
    }
  });
  const api = new URL('/api/studio?video='+video,url);
  const read = async () => (await (await fetch(api)).json()).data.jobs;
  const {token,data} = await (await fetch(api)).json();
  const post = op => fetch(api,{method:'POST',headers:{'Content-Type':'application/json','X-Folio-Token':token},
    body:JSON.stringify({video,...op})});
  const request = {action:'job',kind:'render',profile:'review',trusted:true,base:data.jobs.base};
  const fork = childProcess.fork;
  let sent;
  const watch = t.mock.method(childProcess,'fork',(...args) => {
    dispatcher = fork(...args);
    sent = t.mock.method(dispatcher,'send');
    return dispatcher;
  });
  const rename = fs.renameSync;
  let refused;
  const fault = t.mock.method(fs,'renameSync',(from,to) => {
    if (to !== queue || refused) return rename(from,to);
    refused = json(from)[1];
    throw Object.assign(Error('No space at '+from),{code:'ENOSPC'});
  });
  syncBuiltinESMExports();
  let response;
  try { response = await post(request); }
  finally { fault.mock.restore(); watch.mock.restore(); syncBuiltinESMExports(); }
  assert.ok(refused?.id);
  assert.equal(refused.pid,dispatcher.pid);
  assert.equal(sent.mock.callCount(),1);
  assert.equal(sent.mock.calls[0].arguments[0].job.id,refused.id);
  assert.equal(response.status,507);
  const failure = await response.json();
  assert.deepEqual(Object.keys(failure),['error']);
  assert.match(failure.error,/space|storage|disk|quota/i);
  assert.doesNotMatch(JSON.stringify(failure),/PRIVATE|\.tmp|\.queue|\/|\\/);
  assert.deepEqual(readFileSync(queue),before);
  // The dispatcher may be holding the claim lock to discard its request.
  assert.deepEqual(readdirSync(folder).filter(name => !name.startsWith('.start.lock')),['.queue.json']);
  assert.deepEqual(await read(),data.jobs);

  const retry = await post(request);
  assert.equal(retry.status,200);
  const {id} = await retry.json();
  assert.ok(id && id !== refused.id);
  assert.deepEqual(sent.mock.calls.map(call => call.arguments[0].job.id),[refused.id,id]);
  assert.deepEqual((await read()).queue.map(job => [job.id,job.status]),[[held.id,'paused'],[id,'queued']]);
  assert.equal((await post({action:'job-control',control:'cancel',id})).status,200);
  const {queue:remaining,history} = await read();
  assert.deepEqual(remaining.map(job => job.id),[held.id]);
  assert.equal(history.find(job => job.id === id).status,'cancelled');
  assert.ok(!history.some(job => job.id === refused.id));

  // A worker can spend time unwinding after an out-of-space checkpoint.
  // During this interval the old dispatcher is still connected but draining.
  assert.ok(dispatcher.connected);
  dispatcher.emit('message',{storageFailure:'EDQUOT'});
  const prior=readFileSync(queue);
  const delayed=await post(request);
  assert.equal(delayed.status,507);
  assert.match((await delayed.json()).error,/space|storage|disk|quota/i);
  assert.equal(sent.mock.callCount(),2);
  assert.deepEqual(readFileSync(queue),prior);
});
