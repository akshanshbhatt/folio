import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {spawnSync} from 'node:child_process';
import {hostname,tmpdir} from 'node:os';
import {join} from 'node:path';
import {json,treeHash,write,writeExclusive} from '../src/common.mjs';
import {initStudio,changeStudio} from '../src/studio.mjs';
import {atCheckpoint,complete,controlJob,jobStatus,lockedQueue} from '../src/studio-queue.mjs';

async function fixture(t) {
  const {root}=initStudio(fs.mkdtempSync(join(tmpdir(),'folio-queue-storage-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  await changeStudio(root,{action:'add',data:{id:'axle',title:'Axle'}});
  const dir=join(root,'.folio/studio-jobs'), file=join(dir,'.queue.json'), history=join(dir,'axle.json');
  const now=new Date().toISOString();
  const job={id:'original',video:'axle',kind:'render',profile:'review',version:'v2',
    createdAt:now,updatedAt:now,startedAt:now,status:'running',priority:'normal',host:hostname(),pid:process.pid,
    progress:{phase:'verifying'}};
  const success={status:'succeeded',result:{video:'axle',profile:'review',version:'v2',revision:'a'.repeat(20)}};
  write(file,[job]);
  write(history,[{...job,id:'prior',version:'v1',status:'cancelled'}]);
  write(file+'.other.tmp','unrelated');
  return {root,dir,job,file,history,success};
}

// Intercept one real filesystem operation. The mock also handles path-based
// writes so a passing test cannot depend on moving the fault off the code path.
async function partialWrite(prefix,code,operation,replace=false) {
  const {openSync,writeFileSync}=fs;
  let hit=0, path, descriptor;
  fs.openSync=(name,...args)=>{
    const fd=openSync(name,...args);
    if(String(name).startsWith(prefix)) { path=name; descriptor=fd; }
    return fd;
  };
  fs.writeFileSync=(target,data,...args)=>{
    if(!hit && (target===descriptor || String(target).startsWith(prefix))) {
      hit++;
      path ??= target;
      writeFileSync(target,'partial',...args);
      if(replace) {
        fs.renameSync(path,path+'.moved');
        writeFileSync(path,'replacement');
      }
      throw Object.assign(Error('PRIVATE '+path),{code});
    }
    return writeFileSync(target,data,...args);
  };
  syncBuiltinESMExports();
  try { await assert.rejects(operation,{code}); }
  finally { Object.assign(fs,{openSync,writeFileSync}); syncBuiltinESMExports(); }
  assert.equal(hit,1);
  return path;
}

for(const [stage,code] of [['lock','EDQUOT'],['checkpoint','ENOSPC']]){
  test('07-D · a partial '+stage+' never grants final save permission',async t=>{
    const {root,dir,job,file}=await fixture(t);
    const before=treeHash(root);
    const commit=()=>atCheckpoint(root,job,{commit:true});
    await partialWrite(stage==='lock'?join(dir,'.start.lock.claim-'):file+'.',code,commit);
    assert.equal(treeHash(root),before);
    assert.equal(jobStatus(root,'axle',job.id).jobs[0].phase,'verifying');
    assert.equal(await commit(),'continue');
    assert.equal(json(file)[0].finalizing,true);
  });
}

test('07-D · replacement files at a failed writer’s path survive cleanup',async t=>{
  const {root,dir,job,file}=await fixture(t);
  for(const prefix of [join(dir,'.start.lock.claim-'),file+'.']){
    const path=await partialWrite(prefix,'ENOSPC',()=>atCheckpoint(root,job,{commit:true}),true);
    assert.equal(fs.readFileSync(path,'utf8'),'replacement');
    assert.equal(fs.readFileSync(path+'.moved','utf8'),'partial');
    assert.deepEqual(json(file),[job]);
  }
});

test('07-D · a close error preserves the prior bytes and a name collision never acquires ownership',async t=>{
  const {root,file}=await fixture(t);
  const before=treeHash(root);
  assert.throws(()=>writeExclusive(file+'.other.tmp','new',file),{code:'EEXIST'});
  const close=fs.closeSync;
  const fault=t.mock.method(fs,'closeSync',fd=>{
    close(fd);
    throw Object.assign(Error('Quota reached at close'),{code:'EDQUOT'});
  });
  syncBuiltinESMExports();
  try { assert.throws(()=>write(file,[]),{code:'EDQUOT'}); }
  finally { fault.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(fault.mock.callCount(),1);
  assert.equal(treeHash(root),before);
});

test('07-D · missing completion receipt leaves a final save unknown on restart',async t=>{
  const {root,file,job,history,success}=await fixture(t);
  await atCheckpoint(root,job,{commit:true});
  const before=treeHash(root);
  await partialWrite(history+'.','ENOSPC',()=>complete(root,job,success));
  assert.equal(treeHash(root),before);
  // The dispatcher exits when its attempt to record completion fails.
  const pid=spawnSync(process.execPath,['--version']).pid;
  write(file,[{...json(file)[0],pid}]);
  const status=()=>jobStatus(root,'axle',job.id).jobs[0];
  assert.equal(status().status,'unknown');
  await lockedQueue(root,queue=>assert.deepEqual(queue,[]));
  assert.equal(status().status,'unknown');
  assert.deepEqual(json(history).map(row=>row.id),[job.id,'prior']);
});

test('07-D · a failed retirement preserves the receipt and reconciles exactly once',async t=>{
  const {root,file,job,history,success}=await fixture(t);
  await atCheckpoint(root,job,{commit:true});
  const before=fs.readFileSync(file);
  await partialWrite(file+'.','EDQUOT',()=>complete(root,job,success));
  assert.deepEqual(fs.readFileSync(file),before);
  assert.equal(jobStatus(root,'axle',job.id).jobs[0].status,'succeeded');
  const archived=fs.readFileSync(history);
  for(let i=0;i<2;i++)await lockedQueue(root,queue=>assert.deepEqual(queue,[]));
  assert.deepEqual(json(file),[]);
  assert.deepEqual(fs.readFileSync(history),archived);
  assert.deepEqual(fs.readdirSync(join(root,'.folio/studio-jobs')).sort(),['.queue.json','.queue.json.other.tmp','axle.json']);
});

test('07-D · a failed pause is explicit and preserves the last confirmed state',async t=>{
  const {root,file,job}=await fixture(t);
  const op={action:'job-control',video:'axle',id:job.id,control:'pause'};
  const before=treeHash(root);
  await partialWrite(file+'.','EDQUOT',async()=>{
    try { return await controlJob(root,op); }
    catch(error){
      assert.equal(error.statusCode,507);
      assert.match(error.message,/space/i);
      assert.doesNotMatch(error.message,/PRIVATE|\.queue/);
      throw error;
    }
  });
  assert.equal(treeHash(root),before);
  assert.equal((await controlJob(root,op)).status,'pausing');
});

test('07-D · a second close failure cannot mask a full disk',async t=>{
  const {file,root}=await fixture(t);
  const before=treeHash(root);
  const close=fs.closeSync;
  const fault=t.mock.method(fs,'closeSync',fd=>{
    close(fd);
    throw Object.assign(Error('Secondary failure'),{code:'EIO'});
  });
  try { await partialWrite(file+'.','ENOSPC',async()=>write(file,[])); }
  finally { fault.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(fault.mock.callCount(),1);
  assert.equal(treeHash(root),before);
});

for(const mode of ['transient','persistent','replaced']){
  test('07-D · '+mode+' lock release failure never repeats a saved operation',async t=>{
    const {root,dir,file}=await fixture(t);
    const lock=join(dir,'.start.lock');
    let attempts=0, edits=0;
    const unlink=fs.unlinkSync;
    const fault=t.mock.method(fs,'unlinkSync',path=>{
      if(path===lock && (++attempts===1 || mode==='persistent')){
        if(mode==='replaced'){
          fs.renameSync(lock,lock+'.old');
          fs.copyFileSync(lock+'.old',lock);
        }
        throw Object.assign(Error('No space for cleanup'),{code:'ENOSPC'});
      }
      unlink(path);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(lockedQueue(root,queue=>{
        edits++;
        queue[0].status='pausing';
      }),{statusCode:507});
    } finally { fault.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(edits,1);
    assert.equal(json(file)[0].status,'pausing');
    assert.equal(attempts,mode==='replaced'?1:2);
    assert.equal(fs.existsSync(lock),mode!=='transient');
    if(mode==='transient') await lockedQueue(root,queue=>assert.equal(queue[0].status,'pausing'));
  });
}
