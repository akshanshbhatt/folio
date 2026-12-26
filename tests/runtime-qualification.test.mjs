// Deterministic policy checks. No CI machine is asked to beat a clock.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ROOT} from '../src/common.mjs';
import {assess, collect, totals} from './fixtures/runtime-qualification.mjs';

const versions={node:'22.1.0',bun:'1.4.5'};
const environment={versions,binaries:{node:'d'.repeat(64),bun:'e'.repeat(64)},revision:'a'.repeat(40),lock:'b'.repeat(64),clean:true,
  platform:'darwin',arch:'arm64',cpu:'example',os:'1',storage:'apfs',power:'ac',cohort:'a'.repeat(32)};
const rollback={node:versions.node,bun:versions.bun,npm:'10.3.0',environment,upgrade:'verified',
  interrupted:'blocked',startupFailure:'blocked',jobs:{active:'blocked',uncertain:'blocked',reconciled:1,replayed:0},
  backups:{verified:2,damaged:'blocked',oldApproval:'blocked'},projects:{existing:[1,2,3],fresh:[1,2,3]},
  recoveredReceipts:2,mediaChecks:2,registryRequests:0};
const tools={ffmpeg:'9.1',ffprobe:'9.1',canvas:'1.1.1',browser:'159.0.0.1'};
const sample=(ms=20)=>({ms,bytes:100,peakBytes:1000});
const sha='a'.repeat(64);
function result(kind,engine) {
  if(kind==='agents')return {context:sample(engine==='node'?30:20),read:sample(engine==='node'?30:20),
    list:sample(engine==='node'?30:20),plan:sample(),save:sample(),replay:sample(),
    individual:{...sample(engine==='node'?90:60),bytes:300},assignment:{...sample(engine==='node'?150:120),bytes:600},
    ...(engine==='node'?{batch:{...sample(40),bytes:300}}:{})};
  if(kind==='proofs')return {cold:{...sample(),picture:sha},warm:{...sample(),picture:sha}};
  if(kind==='cuts')return Object.fromEntries([30,60].map(fps=>['uhd'+fps,
    {...sample(),frames:fps*600,dropped:2,total:fps*10,playbackSeconds:10,picture:String(fps).repeat(32),audio:sha}]));
  return Object.fromEntries(['idle','render'].map(condition=>[condition,Object.fromEntries(
    ['scoped','search','edit','seek'].map(name=>[name,Array.from({length:100},(_,i)=>
      name==='seek'?{...sample(),bytes:960*540*4,picture:i.toString(16).padStart(64,'0')}:sample())]))]));
}
function reports(){
  const records={rollback:structuredClone(rollback)};
  for(const [kind,count] of Object.entries({agents:100,interactive:1,proofs:6,cuts:3})){
    const runs=[0,1].map(run=>Array.from({length:count},(_,i)=>({index:i,first:(i+run)%2?'bun':'node',
      node:result(kind,'node'),bun:result(kind,'bun')})));
    records[kind]={kind,version:1,environment:structuredClone(environment),tools:{...tools},runs,
      failed:0,skipped:0,providerRequests:0,registryRequests:0};
  }
  return records;
}
const held=records=>{
  const decision=assess(records);
  assert.equal(decision.decision,'keep-node');
  assert.ok(decision.reasons.length);
  assert.doesNotMatch(JSON.stringify(decision),/PRIVATE/);
};

test('10-H · two complete paired runs permit review only, never a default change',()=>{
  const result=assess(reports());
  assert.equal(result.decision,'ready-for-review');
  assert.deepEqual(result.reasons,[]);
  assert.equal(result.runs.length,2);
  assert.equal(result.runs[0].context.bun.medianMs,20);
  assert.equal(result.runs[0].batch.node.p95Ms,40);
  assert.equal(result.runs[0].assignment.node.count,100);
});

test('10-H · one missing, failed or incomparable observation blocks a simulated switch',()=>{
  for(const corrupt of [
    r=>r.agents.runs[1].pop(), r=>r.agents.runs[1][4].first='node',
    r=>r.agents.runs[0][4].index=3, r=>r.proofs.runs[0][3].bun.warm.picture='b'.repeat(64),
    r=>r.cuts.runs[1][0].bun.uhd60.frames--, r=>r.cuts.runs[0][0].node.uhd30.dropped=6,
    r=>r.agents.runs[0][0].bun.assignment.ms=NaN,r=>r.agents.runs[0][0].bun.assignment.ms=1,
    r=>r.agents.runs[0].forEach(p=>p.node.assignment.ms=1e308),
    r=>r.agents.runs[0][0].bun.individual.ms=40,
    r=>r.agents.runs[0][0].bun.assignment.ms++,
    r=>r.interactive.runs[0][0].node.render.edit[3].peakBytes--,
    r=>{for(const value of ['node','bun'])r.interactive.runs[0][0][value].idle.seek[5].bytes=1;},
    r=>{for(const row of r.cuts.runs.flat())for(const k of ['node','bun'])row[k].uhd60.picture=row[k].uhd30.picture;},
    r=>{for(const value of ['node','bun'])r.cuts.runs[0][0][value].uhd30.bytes++;},
    r=>{for(const value of ['node','bun'])r.proofs.runs[0][0][value].cold.bytes++;},
    r=>r.agents.runs[0][0].error='PRIVATE',r=>r.cuts.runs[0][0].bun.uhd60.playbackSeconds=600,
    r=>r.cuts.runs[0][0].bun.uhd30.total=600,
    r=>r.agents.runs[0][0].node.batch.bytes=10,
    r=>r.interactive.runs[0][0].bun.idle.seek[2].picture='c'.repeat(64),
    r=>r.interactive.runs[0][0].bun.render.edit.pop(),r=>delete r.interactive.tools.browser,
    r=>r.agents.registryRequests++,r=>r.cuts.providerRequests++,r=>r.proofs.skipped++,r=>r.proofs.failed++,
    r=>r.proofs.environment.versions.node='24.2.0',r=>r.cuts.environment.power='unknown',
    r=>r.agents.environment.clean=false,r=>r.cuts.environment.binaries.bun='f'.repeat(64),
    r=>{for(const pair of r.cuts.runs.flat())for(const key of ['node','bun'])pair[key].uhd60.audio='e'.repeat(64);},
    r=>r.interactive.tools.ffmpeg='PRIVATE',r=>delete r.cuts,
  ]){
    const records=reports();
    corrupt(records);
    held(records);
  }
});

test('10-K · interrupted upgrade, outstanding work or a missing restore check keeps Node',()=>{
  for(const change of [r=>r.upgrade='interrupted', r=>delete r.interrupted, r=>r.jobs.active='ready',
    r=>r.jobs.uncertain='ready',r=>r.jobs.replayed++,r=>r.mediaChecks--,r=>r.projects.existing.pop(),
    r=>r.backups.oldApproval='accepted',r=>r.startupFailure='accepted',r=>r.recoveredReceipts--,
    r=>r.environment.revision='c'.repeat(40),r=>r.bun='1.5.0']){
    const records=reports();
    change(records.rollback);
    held(records);
  }
});

test('10-H · enforce each median, p95, strict latency bound and peak independently',()=>{
  function adjust({bun},field,ms,peakBytes=1000){
    bun[field]={...sample(ms),peakBytes};
    Object.assign(bun,totals(bun));
  }
  for(const change of [
    r=>r.agents.runs[0].forEach(p=>adjust(p,'context',21.1)),
    r=>r.agents.runs[1].forEach(p=>adjust(p,'plan',21)),
    r=>r.agents.runs[0].slice(0,6).forEach(p=>adjust(p,'read',34)),
    r=>adjust(r.agents.runs[1][0],'read',20,1101),
    r=>r.interactive.runs[1][0].node.idle.edit.slice(0,6).forEach(s=>s.ms=150),
    r=>r.interactive.runs[1][0].bun.render.seek.slice(0,6).forEach(s=>s.ms=100),
    r=>r.proofs.runs[1].slice(0,3).forEach(p=>p.bun.cold.ms=25),
  ]){
    const records=reports();
    change(records);
    held(records);
  }
  const boundary=reports();
  boundary.agents.runs[0].slice(0,5).forEach(p=>adjust(p,'read',36));
  boundary.proofs.runs[1][0].bun.cold.ms=1000;
  assert.equal(assess(boundary).decision,'ready-for-review');
});

test('10-H · a forced failure aborts both sides without reporting partial numbers',async()=>{
  const calls=[];
  const runners=['node','bun'].map(runtime=>({runtime}));
  await assert.rejects(collect('agents',runners,async (runner,i)=>{
    calls.push([runner.runtime,i]);
    if(i===2&&runner.runtime==='bun')throw Error('PRIVATE');
    return result('agents',runner.runtime);
  }));
  assert.deepEqual(calls.at(-1),['bun',2]);
  assert.ok(calls.some(([engine,i])=>engine==='node'&&i===2));
});

test('10-H · a malformed or missing file prints no private inputs or successful decision',t=>{
  const folder=mkdtempSync(join(tmpdir(),'folio-report-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  writeFileSync(join(folder,'trial-agents.json'),'PRIVATE');
  const result=spawnSync(process.execPath,[join(ROOT,'tools/qualify-runtime.mjs'),folder],{encoding:'utf8'});
  assert.equal(result.status,1);
  assert.equal(JSON.parse(result.stdout).decision,'keep-node');
  assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE|folio-report-/);
});

test('10-H · an absent browser invalidates the trial before any timing is reported',{
  skip:process.env.FOLIO_BUN_BIN ? false : 'Set FOLIO_BUN_BIN to select Bun',
},t=>{
  const folder=mkdtempSync(join(tmpdir(),'folio-missing-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const result=spawnSync(process.execPath,[join(ROOT,'tools/check-runtime.mjs'),
    '--trial-interactive',process.env.FOLIO_BUN_BIN],{encoding:'utf8',timeout:15000,
    env:{PATH:process.env.PATH,HOME:folder,TMPDIR:folder,FOLIO_BROWSER:join(folder,'PRIVATE-browser')}});
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/10-H prerequisites/);
  assert.doesNotMatch(result.stderr,/PRIVATE|folio-missing-/);
});
