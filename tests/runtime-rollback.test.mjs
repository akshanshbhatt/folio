import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ROOT,treeHash,write} from '../src/common.mjs';

const bun=process.env.FOLIO_BUN_BIN;
function rehearse(t,bin,extra=[],settings={}) {
  const folder=mkdtempSync(join(tmpdir(),'rollback trial '));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  writeFileSync(join(folder,'.env'),'FOLIO_RUNTIME_CANARY=PRIVATE\n');
  const result=spawnSync(process.execPath,[join(ROOT,'tools/check-runtime.mjs'),'--rollback',bin,...extra],
    {cwd:folder,encoding:'utf8',timeout:180000,killSignal:'SIGTERM',
      env:{PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:folder,npm_config_cache:process.env.npm_config_cache,FOLIO_RUNTIME_CANARY:'PRIVATE',...settings}});
  assert.deepEqual(readdirSync(folder),['.env']);
  const output=result.stdout+result.stderr;
  assert.ok(!output.includes(folder));
  assert.doesNotMatch(output,/PRIVATE|https?:|token|secret|password/i);
  return result;
}

test('10-K · refuse an unselected runtime or a real project before staging',t=>{
  for(const bin of ['bun',process.execPath]){
    const result=rehearse(t,bin);
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,bin==='bun'?/Usage/:/identity/);
  }
  assert.match(rehearse(t,process.execPath,['--project','PRIVATE']).stderr,/Usage/);
});

test('10-K · missing offline packages leave no installation or partial success',{
  skip:bun?false:'Set FOLIO_BUN_BIN to an absolute Bun executable',
},t=>{
  const folder=mkdtempSync(join(tmpdir(),'empty cache '));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const result=rehearse(t,bun,[],{HOME:folder,npm_config_cache:folder});
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/10-K offline/);
  assert.deepEqual(readdirSync(folder),[]);
});

test('10-K · interrupted upgrade blocks activation and rollback preserves both project histories',{
  skip:process.env.FOLIO_ROLLBACK_TEST==='1' && bun?false:'Set FOLIO_ROLLBACK_TEST=1 and FOLIO_BUN_BIN with a populated npm cache',
},t=>{
  const {status,stdout,stderr}=rehearse(t,bun);
  assert.equal(status,0,stderr);
  assert.equal(stderr,'');
  const {environment,...report}=JSON.parse(stdout);
  assert.equal(environment.versions.bun,report.bun);
  assert.equal(environment.versions.node,report.node);
  assert.match(report.bun,/^\d+\.\d+\.\d+$/);
  assert.match(report.npm,/^\d+\.\d+\.\d+$/);
  assert.deepEqual(report,{
    node:process.versions.node,bun:report.bun,npm:report.npm,
    upgrade:'verified',interrupted:'blocked',startupFailure:'blocked',
    jobs:{active:'blocked',uncertain:'blocked',reconciled:1,replayed:0},
    backups:{verified:2,damaged:'blocked',oldApproval:'blocked'},
    projects:{existing:[1,2,3],fresh:[1,2,3]},
    recoveredReceipts:2,mediaChecks:2,registryRequests:0,
  });
});

test('10-K · reject changed or redirected backups before creating a restore folder',async t=>{
  const {restoreCopy}=await import('./fixtures/runtime-rollback.mjs');
  const cwd=mkdtempSync(join(tmpdir(),'backup-check-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const backup=join(cwd,'backup');
  mkdirSync(backup);
  const media=join(backup,'cut.mp4');
  writeFileSync(media,'verified');
  const expected=treeHash(backup);
  writeFileSync(media,'replaced');
  assert.throws(()=>restoreCopy(cwd,backup,expected),/backup/i);
  assert.deepEqual(readdirSync(cwd),['backup']);
  rmSync(media);
  writeFileSync(join(cwd,'neighbor'),'verified');
  symlinkSync(join(cwd,'neighbor'),media);
  assert.throws(()=>restoreCopy(cwd,backup,expected),/backup/i);
  assert.deepEqual(readdirSync(cwd).sort(),['backup','neighbor']);
});

test('10-K · an empty live queue cannot hide unresolved attempts in history',async()=>{
  const {safeToSwitch}=await import('./fixtures/runtime-rollback.mjs');
  const done={status:'succeeded'};
  for(const status of ['running','unknown','paused','failed','queued']){
    assert.equal(safeToSwitch({queue:[],history:[done,{status}]}),false);
  }
  assert.equal(safeToSwitch({queue:[{status:'queued'}],history:[done]}),false);
  assert.equal(safeToSwitch({queue:[],history:[done,{status:'cancelled'}]}),true);
});

test('10-K · an activation that ignores either unresolved state invalidates the drill',async t=>{
  const {reconcile}=await import('./fixtures/runtime-rollback.mjs');
  const {initStudio,changeStudio}=await import('../src/studio.mjs');
  const {jobSnapshot}=await import('../src/studio-queue.mjs');
  const {pid}=spawnSync(process.execPath,['-e','']);
  for(const unsafe of ['unknown','running']){
    const cwd=mkdtempSync(join(tmpdir(),'switch-check-'));
    t.after(()=>rmSync(cwd,{recursive:true,force:true}));
    const root=join(cwd,'Gears');
    initStudio(root,{title:'Gears'});
    await changeStudio(root,{action:'add',data:{id:'gears',title:'Gears',format:'hd'}});
    write(join(root,'videos/gears/cuts/gears.mp4'),'completed cut');
    const attempted=[];
    await assert.rejects(reconcile(root,cwd,pid,async project=>{
      const {status}=jobSnapshot(project,'gears').history[0];
      attempted.push(status);
      return status===unsafe?'verified':'blocked';
    }),/Unsafe activation/);
    assert.deepEqual(attempted,unsafe==='unknown'?['unknown']:['unknown','running']);
  }
});

test('10-K · saving Script v3 cannot mask a changed cut, note, command or queue',async t=>{
  const {priorFiles}=await import('./fixtures/runtime-rollback.mjs');
  const root=mkdtempSync(join(tmpdir(),'draft-check-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const files=['videos/gears/cuts/gears.mp4','.folio/review/comments.json',
    'videos/gears/stages/script/v2.json','.folio/studio-jobs/.queue.json','.folio/studio-jobs/gears.json'];
  for(const name of files) write(join(root,name),'original');
  const before=priorFiles(root);
  write(join(root,'videos/gears/stages/script/v3.json'),'new draft');
  assert.equal(priorFiles(root),before);
  for(const name of files){
    write(join(root,name),'modified');
    assert.notEqual(priorFiles(root),before);
    write(join(root,name),'original');
  }
});
