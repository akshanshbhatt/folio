import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {hostname, tmpdir} from 'node:os';
import {join} from 'node:path';
import {json, write} from '../src/common.mjs';
import {initStudio, changeStudio} from '../src/studio.mjs';
import {atCheckpoint, claim, complete, controlJob, finish, jobHistory, lockedQueue, projectQueue} from '../src/studio-queue.mjs';

const now = new Date().toISOString();
const running = {id:'one', video:'axle', kind:'render', profile:'master', version:'v1',
  createdAt:now, startedAt:now, updatedAt:now, status:'running', priority:'normal', finalizing:true,
  host:hostname(), pid:process.pid, predecessor:{version:null}};
const waiting = {id:'two', video:'axle', kind:'render', profile:'review', version:'v2',
  createdAt:now, updatedAt:now, status:'paused', priority:'normal',
  host:hostname(), pid:process.pid, predecessor:{version:null}};
const success = {status:'succeeded',result:{video:'axle',version:'v1',profile:'master',revision:'a'.repeat(20)}};

async function fixture(t, ...jobs) {
  const {root} = initStudio(mkdtempSync(join(tmpdir(),'folio-retire-')));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  await changeStudio(root,{action:'add',data:{id:'axle',title:'Axle'}});
  const file = join(root,'.folio/studio-jobs/.queue.json');
  const history = join(root,'.folio/studio-jobs/axle.json');
  write(file, jobs);
  return {root,file,history};
}

test('10-F · history and the project queue agree between the two retirement renames', async t => {
  const {root,file} = await fixture(t,running,waiting);
  const snapshot = () => ({
    queue:projectQueue(root).map(job => job.id),
    history:jobHistory(root,'axle').history.map(job => [job.id,job.status]),
  });
  const during = await lockedQueue(root, queue => {
    finish(root,queue,queue[0],success);
    assert.equal(json(file).length,2);
    return snapshot();
  });
  assert.deepEqual(during,snapshot());
  assert.deepEqual(during,{queue:['two'],history:[['two','paused'],['one','succeeded']]});
});

test('10-F · a recorded cancellation wins over a stale live owner and cannot be resumed or claimed', async t => {
  const {root,file,history} = await fixture(t,waiting);
  await assert.rejects(lockedQueue(root,queue => {
    finish(root,queue,queue[0],{status:'cancelled'});
    throw Error('queue save interrupted');
  }),/interrupted/);
  assert.deepEqual(json(file),[waiting]);
  assert.deepEqual(projectQueue(root),[]);
  await assert.rejects(controlJob(root,{video:'axle',id:'two',control:'resume'}),/already finished/);
  const requests = new Map([['two',{job:waiting}]]);
  assert.equal(await claim(root,requests),undefined);
  assert.equal(requests.size,0);
  assert.deepEqual(json(file),[]);
  assert.deepEqual(json(history).map(job => job.status),['cancelled']);
});

test('10-F · a torn retirement restores only the matching render predecessor once', async t => {
  const other = {...waiting,id:'three',predecessor:{version:'v5'}};
  const {root,file,history} = await fixture(t,running,waiting,other);
  await assert.rejects(lockedQueue(root,queue => {
    finish(root,queue,queue[0],success);
    throw Error('interrupted');
  }),/interrupted/);
  const saved = json(history);
  await complete(root,running,{status:'failed',error:'late worker error'});
  assert.deepEqual(json(file),[
    {...waiting,predecessor:{version:'v1',revision:success.result.revision}},other,
  ]);
  assert.deepEqual(json(history),saved);
  assert.equal(jobHistory(root,'axle').history.length,3);
});

test('10-F · conflicting records are preserved and block mutation', async t => {
  const {root,file,history} = await fixture(t,running,waiting);
  for (const mismatch of [{version:'v8'},{profile:'review'},{kind:'deliver'},{createdAt:'different'},
    {status:'queued'},{result:{...success.result,version:'v8'}}]) {
    const records = [{...running,...success,finishedAt:now,...mismatch}];
    write(history,records);
    assert.throws(() => projectQueue(root),/disagree|conflict/i);
    assert.throws(() => jobHistory(root,'axle'),/disagree|conflict/i);
    await assert.rejects(lockedQueue(root,queue => queue.splice(0)),/disagree|conflict/i);
    assert.deepEqual(json(file),[running,waiting]);
    assert.deepEqual(json(history),records);
  }
  write(history,[]);
  write(file,[waiting,waiting]);
  await assert.rejects(lockedQueue(root,queue => queue.splice(0)),/ambiguous/i);
  assert.deepEqual(json(file),[waiting,waiting]);
  write(file,[waiting]);
  write(history,'[{"id":"old","video":"axle","status":"failed","status":"succeeded"}]');
  await assert.rejects(lockedQueue(root,queue => queue.splice(0)),/duplicate/i);
  assert.deepEqual(json(file),[waiting]);
});

test('10-F · lost worker confirmation during final save stays unknown despite a late success', async t => {
  const {root} = await fixture(t,running);
  const job = await complete(root,running,{status:'failed',error:'Lost contact with worker'});
  assert.equal(job.status,'unknown');
  assert.match(job.error,/final save/i);
  assert.equal(job.finalizing,undefined);
  assert.equal(await complete(root,running,success),undefined);
  assert.deepEqual(jobHistory(root,'axle').history,[job]);
});

test('10-E · another dispatcher cannot claim or finish a replaced queue entry', async t => {
  const foreign = {...waiting,status:'queued',host:hostname()+'.other'};
  const {root,file} = await fixture(t,foreign);
  const requests = new Map([['two',{job:waiting}]]);
  assert.equal(await claim(root,requests),undefined);
  assert.equal(requests.size,0);
  assert.deepEqual(json(file),[foreign]);
  const active = {...running,host:foreign.host};
  write(file,[active]);
  assert.equal(await complete(root,running,success),undefined);
  assert.deepEqual(json(file),[active]);
});

test('10-F · history rotation preserves uncertain reservations while limiting ordinary records', async t => {
  const {root,history} = await fixture(t,running);
  const original = await complete(root,running,{status:'failed'});
  for (let i = 0; i < 16; i++) {
    await lockedQueue(root,queue => {
      const job = {...waiting,id:'waiting-'+i};
      queue.push(job);
      finish(root,queue,job,{status:'cancelled'});
    });
  }
  assert.deepEqual(json(history).slice(12),[original]);
  assert.equal(json(history)[0].id,'waiting-15');
});

test('10-E · a success without permission to publish cannot advance the next render',async t => {
  const active = {...running,finalizing:false};
  const {root,file} = await fixture(t,active,waiting);
  const result = await complete(root,running,success);
  assert.equal(result.status,'failed');
  assert.equal(result.result,undefined);
  assert.deepEqual(json(file),[waiting]);
});

test('10-F · reopening interrupted saves from older Studio versions preserves their reservation',async t => {
  const {root,history} = await fixture(t);
  const old = [{...waiting,status:'cancelled'},{...running,status:'failed',finishedAt:now}];
  write(history,old);
  const {history:rows} = jobHistory(root,'axle');
  assert.deepEqual(rows.map(row => row.status),['cancelled','unknown']);
  assert.equal(rows[1].finalizing,undefined);
  assert.deepEqual(json(history),old);
});

test('10-E · reuse of an ID and owner cannot switch the admitted attempt at the final gate',async t => {
  const changed = {...running,version:'v3',finalizing:false};
  const {root,file} = await fixture(t,changed);
  await assert.rejects(atCheckpoint(root,running,{commit:true}),/disagree/);
  await assert.rejects(complete(root,running,success),/disagree/);
  assert.deepEqual(json(file),[changed]);
  write(file,[running]);
  const mismatch = {...success,result:{...success.result,version:'v5'}};
  const job = await complete(root,running,mismatch);
  assert.equal(job.status,'unknown');
  assert.equal(job.result,undefined);
});
