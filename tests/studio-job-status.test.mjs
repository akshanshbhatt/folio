import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, symlinkSync} from 'node:fs';
import {hostname, tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, treeHash, write} from '../src/common.mjs';
import {changeStudio, initStudio} from '../src/studio.mjs';

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-job-status-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const {root} = initStudio(join(dir,'Workshop'));
  for (const id of ['wheel','axle']) await changeStudio(root,{action:'add',data:{id,title:id}});
  const guard = join(ROOT,'tests/fixtures/cli-import-guard.mjs');
  const blocked = ['./studio-server.mjs','./studio-dispatch.mjs','./studio-render.mjs','./render.mjs',
    './stage.mjs','./webplate.mjs','@napi-rs/canvas','playwright-core'].join(',');
  function command(code,...args) {
    const before = treeHash(root);
    const result = spawnSync(process.execPath,['--import',guard,join(ROOT,'src/cli.mjs'),
      'studio','jobs',root,...args,'--json'],{
      encoding:'utf8',timeout:15000,env:{...process.env,FOLIO_TEST_BLOCK_IMPORTS:blocked},
    });
    assert.equal(result.status,code,result.error?.message ?? result.stderr);
    assert.equal(code ? result.stdout : result.stderr,'');
    assert.equal(treeHash(root),before);
    assert.ok(!(result.stdout+result.stderr).includes(root));
    assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE/);
    return JSON.parse(code ? result.stderr : result.stdout);
  }
  const jobs = join(root,'.folio/studio-jobs');
  const review = {id:'review-1',video:'wheel',kind:'render',profile:'review',status:'paused',version:'v2',
    progress:{phase:'drawing',message:'PRIVATE',completed:2,total:4,unit:'frames'},
    host:hostname(),pid:process.pid,createdAt:'2026-01-01T00:00:00Z',title:'PRIVATE'};
  return {root,review,queue:join(jobs,'.queue.json'),history:join(jobs,'wheel.json'),
    read:(...args)=>command(0,...args),reject:(...args)=>command(1,...args)};
}

test('07-B · a fresh CLI follows one paused review through completion while a newer master waits',async t=>{
  const {read,review,queue,history}=await setup(t);
  assert.deepEqual(read('wheel'),{video:'wheel',jobs:[]});
  const master = {...review,id:'master-2',profile:'master',version:'v3',status:'queued',
    progress:{phase:'queued'},createdAt:'2026-01-01T00:00:01Z'};
  write(queue,[review,master,{...review,video:'axle',id:'another'}]);
  const delivery = {id:'copy',video:'wheel',kind:'deliver',version:'v1',status:'failed',
    error:'PRIVATE',result:{directory:'PRIVATE'},progress:{phase:'copying'}};
  write(history,[delivery]);
  const selected = () => read('wheel','--id',review.id);
  assert.deepEqual(read('wheel').jobs.map(job=>job.id),[master.id,review.id,delivery.id]);
  assert.deepEqual(selected(),{video:'wheel',jobs:[{id:review.id,kind:'render',profile:'review',version:'v2',
    status:'paused',phase:'drawing',completed:2,total:4,unit:'frames'}]});
  // A reader can see the archive before the queue drops the same ID.
  const result = {video:'wheel',version:'v2',profile:'review',revision:'abc',file:'PRIVATE'};
  write(history,[{...review,status:'succeeded',progress:{phase:'complete'},result},delivery]);
  const done = selected();
  assert.equal(done.jobs.length,1);
  assert.equal(done.jobs[0].status,'succeeded');
  assert.equal(done.jobs[0].phase,'complete');
  write(queue,[master]);
  assert.deepEqual(selected(),done);
});

test('07-B · interrupted publication keeps its last phase and never looks retryable',async t=>{
  const {read,review,queue,history}=await setup(t);
  const pid=spawnSync(process.execPath,['-e','']).pid;
  const saving={...review,status:'running',pid,finalizing:true,progress:{phase:'registering'}};
  write(queue,[saving]);
  const selected=()=>read('wheel','--id',review.id).jobs[0];
  const unknown={id:review.id,kind:'render',version:'v2',profile:'review',status:'unknown',phase:'registering'};
  assert.deepEqual(selected(),unknown);
  write(queue,[]);
  write(history,[{...saving,status:'failed',error:'PRIVATE'}]);
  assert.deepEqual(selected(),unknown);
  write(history,[{...saving,status:'unknown',finalizing:undefined}]);
  assert.deepEqual(selected(),unknown);
});

test('07-B · a success needs a matching result and cannot originate in the live queue',async t=>{
  const {read,reject,review,queue,history}=await setup(t);
  const done={...review,status:'succeeded',progress:{phase:'complete'}};
  const result={video:'wheel',version:'v2',profile:'review',revision:'abc'};
  write(queue,[review]);
  write(history,[done]);
  assert.equal(reject('wheel').code,409);
  write(queue,[]);
  for(const invalid of [undefined,{...result,version:'v3'},{...result,profile:'master'}]){
    write(history,[{...done,result:invalid}]);
    assert.equal(reject('wheel').code,400);
  }
  write(history,[]);
  write(queue,[{...done,result}]);
  assert.equal(reject('wheel').code,409);
  write(queue,[]);
  const directory='/PRIVATE/previous-wheel-v2';
  const delivery={...done,kind:'deliver',profile:undefined,result:{...result,directory,files:{'delivery.json':directory+'/delivery.json'}}};
  write(history,[delivery]);
  assert.equal(read('wheel').jobs[0].status,'succeeded');
  write(history,[{...delivery,result:{...delivery.result,files:{}}}]);
  assert.equal(reject('wheel').code,400);
});

test('07-B · missing or conflicting attempts never fall back to the newest job',async t=>{
  const {reject,review,history}=await setup(t);
  write(history,[{...review,status:'cancelled'}]);
  assert.equal(reject('axle','--id',review.id).code,404);
  assert.equal(reject('wheel','--id','expired').code,404);
  for(const id of ['','../wheel','*','x'.repeat(129)])assert.equal(reject('wheel','--id',id).code,400);
  assert.match(reject('wheel','--id',review.id,'--id',review.id).error,/duplicate/i);
  assert.match(reject('wheel','--profile','review').error,/not valid/i);
  write(history,[review,review]);
  assert.equal(reject('wheel','--id',review.id).code,409);
  assert.equal(reject('wheel').code,409);
});

test('07-B · malformed history cannot expose private data or claim a job succeeded',async t=>{
  const {reject,review,history}=await setup(t);
  for(const record of ['[PRIVATE', '[{"id":"PRIVATE",'+JSON.stringify(review).slice(1)+']',
    [{...review,version:['v2']}], [{...review,status:'PRIVATE'}], [{...review,progress:{phase:'PRIVATE'}}]]) {
    write(history,record);
    assert.equal(reject('wheel').code,400);
  }
  if(process.platform!=='win32'){
    write(history+'.saved',[review]);
    rmSync(history);
    symlinkSync(history+'.saved',history);
    assert.equal(reject('wheel').code,400);
  }
});

test('07-B · a conflicting archive entry cannot replace a live attempt with the same ID',async t=>{
  const {review,queue,history,reject}=await setup(t);
  write(queue,[review]);
  write(history,[{...review,version:'v9',profile:'master',status:'succeeded',progress:{phase:'complete'}}]);
  assert.equal(reject('wheel','--id',review.id).code,409);
  write(queue,[review,review]);
  write(history,[{...review,status:'succeeded',progress:{phase:'complete'}}]);
  assert.equal(reject('wheel','--id',review.id).code,409);
});

test('07-B · missing and replaced folders cannot disclose another job',async t=>{
  const {root,reject,review,queue}=await setup(t);
  assert.equal(reject('missing').code,400);
  write(queue,[review]);
  const script = `
    import {cpSync,renameSync} from 'node:fs';
    import {studioCli} from './src/studio-cli.mjs';
    const root=process.argv[1];
    const result=studioCli(['jobs',root,'wheel','--json']);
    const folder=process.argv[2];
    renameSync(folder,folder+'-original');
    cpSync(folder+'-original',folder,{recursive:true});
    await result;
  `;
  for(const folder of [root,join(root,'.folio/studio-jobs')]){
    const result=spawnSync(process.execPath,['--input-type=module','-e',script,root,folder],{cwd:ROOT,encoding:'utf8',timeout:15000});
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.equal(JSON.parse(result.stderr).code,409);
  }
});
