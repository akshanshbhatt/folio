import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../src/common.mjs';

test('07-F · playback measurement requires explicit scope and never prints a partial report', t => {
  const dir = mkdtempSync(join(tmpdir(),'folio-measure-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for (const args of [[],['--full','--sample'],['--sample','PRIVATE'],['--sustained','PRIVATE'],
    ['--sustained','--full'],['--sample'],['--sustained']]) {
    const result = spawnSync(process.execPath,[join(ROOT,'tools/measure-playback.mjs'),...args],{
      cwd:dir,encoding:'utf8',timeout:15000,
      env:{...process.env,TMPDIR:dir,TMP:dir,TEMP:dir,FOLIO_BROWSER:join(dir,'PRIVATE')},
    });
    assert.ifError(result.error);
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.doesNotMatch(result.stderr,/PRIVATE|[/]Users[/]|file:\/\//);
    assert.equal(result.stderr.includes(dir),false);
    const {error} = JSON.parse(result.stderr);
    assert.match(error,args.length===1?/browser/i:/Usage/);
    assert.deepEqual(readdirSync(dir),[]);
  }
});

test('07-F · identical seek plans cover the long cut, with separate diagnostic and continuous windows',async()=>{
  const {playbackPlan} = await import('../tools/playback-trial.mjs');
  for (const fps of [30,60]) for (const mode of ['sample','full']) {
    const plan = playbackPlan(fps,mode);
    const {targets,windows} = plan;
    assert.deepEqual(playbackPlan(fps,mode),plan);
    assert.equal(new Set(targets).size,mode==='full'?100:6);
    assert.ok(targets.every(f=>Number.isInteger(f) && f>0 && f<600*fps));
    for (const t of [0,300,600]) assert.ok(targets.some(f=>Math.abs(f/fps-t)<10));
    assert.ok(targets.some(f=>f%(4*fps)>=3*fps));
    assert.equal(windows.length,mode==='full'?1:3);
    assert.ok(windows.every(w=>w.frame>=0 && w.seconds>0 && w.frame/fps+w.seconds<=600));
    if(mode==='full') assert.deepEqual(windows,[{frame:0,seconds:600}]);
  }
});

function continuous(fps) {
  const snapshot = m => ({seconds:m*60,wallMs:m*60000,total:m*60*fps,dropped:0});
  return {...snapshot(10),ended:true,checkpoints:Array.from({length:9},(_,i)=>snapshot(i+1))};
}

test('07-F · sustained runs only the first 4K60 original with the full set of jumps',async()=>{
  const {playbackPlan,trialScope} = await import('../tools/playback-trial.mjs');
  const plan=playbackPlan(60,'sustained'), full=playbackPlan(60,'full');
  assert.deepEqual(plan.targets,full.targets);
  assert.deepEqual(plan.windows,full.windows);
  assert.equal(plan.checkpointSeconds,60);
  assert.deepEqual(trialScope('sustained'),{rates:[60],includeProxy:false,passes:['cold']});
  for(const mode of ['sample','full'])
    assert.deepEqual(trialScope(mode),{rates:[30,60],includeProxy:true,passes:['cold','warm']});
  assert.throws(()=>playbackPlan(30,'sustained'));
  assert.throws(()=>trialScope('unknown'));
});

test('07-E · optional Chromium metrics cannot hold up the playback report',async()=>{
  const {rendererSampler} = await import('../tools/playback-trial.mjs');
  const metrics=[{name:'ThreadTime',value:12},{name:'JSHeapUsedSize',value:345}];
  const healthy=await rendererSampler({send:async()=>({metrics})});
  assert.deepEqual(await healthy(),{cpu:12,heap:345});
  for (const command of ['Performance.enable','Performance.getMetrics']) {
    for (const failure of [()=>new Promise(()=>{}),()=>Promise.reject(Error('Private')),()=>null]) {
      const read=await rendererSampler({send:async name=>name===command?failure():{metrics}},1);
      assert.equal(await read(),null);
    }
  }
});

test('07-E · include mid-playback heap peaks and discard partial renderer metrics',async()=>{
  const {rendererSummary} = await import('../tools/playback-trial.mjs');
  const rows=Array.from({length:11},(_,i)=>({cpu:i*0.5,heap:i===5?900:400}));
  assert.deepEqual(rendererSummary([rows],11),{threadCpuMs:5000,maxSampledJsHeapBytes:900});
  assert.equal(rendererSummary([rows.slice(1)],11),null);
  assert.equal(rendererSummary([rows.with(3,null)],11),null);
  assert.equal(rendererSummary([rows.with(6,rows[1])],11),null);
  assert.deepEqual(rendererSummary([[rows[0],rows[2]],[rows[8],rows[10]]],2),
    {threadCpuMs:2000,maxSampledJsHeapBytes:400});
});

test('07-F · ten minutes account for every drop, including late bursts and incomplete coverage',async()=>{
  const {playbackPlan,summarize} = await import('../tools/playback-trial.mjs');
  const plan=playbackPlan(60,'sustained');
  const seeks=plan.targets.map(frame=>({frame,ms:80,errorMs:0}));
  const row=continuous(60);
  row.checkpoints[8].dropped=180;
  row.dropped=181;
  const result=summarize(plan,seeks,[row]);
  const {minutes}=result.playback;
  assert.equal(result.withinBudget,true);
  assert.equal(minutes.length,10);
  assert.deepEqual(minutes.slice(-2).map(m=>m.dropped),[180,1]);
  assert.equal(minutes[8].droppedPercent,5);
  for(const key of ['total','dropped']) assert.equal(minutes.reduce((n,m)=>n+m[key],0),row[key]);
  assert.equal(summarize(plan,seeks,[{...row,dropped:360}]).withinBudget,false);
  assert.equal(summarize(plan,seeks.map(s=>({...s,ms:101})),[row]).withinBudget,false);
  const sparse=seeks.slice();
  delete sparse[29];
  assert.throws(()=>summarize(plan,sparse,[row]));
  for (const seconds of [599.985,600.98]) {
    const shifted={...row,seconds,wallMs:seconds*1000,total:Math.round(seconds*60)};
    assert.throws(()=>summarize(plan,seeks,[shifted]));
  }
  assert.ok(summarize(plan,seeks,[{...row,seconds:599.9999}]).withinBudget);
  assert.ok(summarize(plan,seeks,[{...row,seconds:600.021}]).withinBudget);
  assert.throws(()=>summarize(plan,seeks,[{...row,seconds:600.021,total:36005}]));
  for(const damage of [
    r=>{r.ended=false;}, r=>r.checkpoints.pop(), r=>r.checkpoints.reverse(),
    r=>{r.checkpoints[5].dropped=5;}, r=>{r.checkpoints[1].total-=60;},
    r=>{r.checkpoints[3].wallMs+=1200;}, r=>{r.checkpoints[2].seconds+=2;},
    r=>{r.dropped=179;},
  ]) {
    const broken=structuredClone(row);
    damage(broken);
    assert.throws(()=>summarize(plan,seeks,[broken]));
  }
});

test('07-F · report seek and playback limits independently before rounding',async()=>{
  const {playbackPlan,summarize} = await import('../tools/playback-trial.mjs');
  const plan=playbackPlan(60,'sustained');
  const report=(ms,total)=>summarize(plan,plan.targets.map(frame=>({frame,ms,errorMs:0})),
    [{...continuous(60),total,dropped:360}]);
  for(const [ms,total,seeks,drops] of [[100,36001,false,true],[99.9999,36000,true,false]]) {
    const row=report(ms,total);
    assert.equal(row.seek.p95Ms,100);
    assert.equal(row.playback.droppedPercent,1);
    assert.equal(row.seek.withinBudget,seeks);
    assert.equal(row.playback.withinBudget,drops);
    assert.equal(row.withinBudget,false);
  }
});

test('07-F · use nearest rank seek times and aggregate dropped frames by counts, refusing incomplete data',async()=>{
  const {playbackPlan,summarize} = await import('../tools/playback-trial.mjs');
  for (const mode of ['sample','full']) {
    const plan = playbackPlan(60,mode);
    const seeks = plan.targets.map((frame,i)=>({frame,ms:plan.targets.length-i,errorMs:0.02}));
    const plays = mode==='full'?[continuous(60)]:plan.windows.map(({seconds},i)=>
      ({seconds,wallMs:seconds*1000,total:Math.round(seconds*60)+i,dropped:i}));
    const result = summarize(plan,seeks,plays);
    assert.equal(result.seek.p95Ms,mode==='full'?95:6);
    assert.equal(result.seek.medianMs,mode==='full'?50.5:3.5);
    assert.equal(result.playback.dropped,mode==='full'?0:3);
    assert.equal(result.withinBudget,mode==='full'?true:null);
    assert.equal(result.seek.withinBudget,mode==='full'?true:null);
    assert.equal(result.playback.withinBudget,mode==='full'?true:null);
    assert.throws(()=>summarize(plan,seeks.slice(1),plays));
    assert.throws(()=>summarize(plan,seeks,plays.slice(1)));
    for (const invalid of [{ms:NaN},{errorMs:10},{frame:0}])
      assert.throws(()=>summarize(plan,[{...seeks[0],...invalid},...seeks.slice(1)],plays));
    for (const invalid of [{total:0},{dropped:Infinity},{seconds:0},{dropped:-1},{total:1}])
      assert.throws(()=>summarize(plan,seeks,[{...plays[0],...invalid},...plays.slice(1)]));
    if(mode==='full') {
      for (const invalid of [{total:32400},{wallMs:700000},{wallMs:1}])
        assert.throws(()=>summarize(plan,seeks,[{...plays[0],...invalid}]));
      assert.equal(summarize(plan,seeks,[{...plays[0],dropped:360}]).withinBudget,false);
      assert.equal(summarize(plan,seeks.map(s=>({...s,ms:100})),plays).withinBudget,false);
    }
  }
});

for (const signal of ['INT','TERM']) {
  test('07-F · SIG'+signal+' during browser launch cleans up before exiting',
    {skip:process.platform==='win32'},async t=>{
      const {writeFileSync} = await import('node:fs');
      const dir = mkdtempSync(join(tmpdir(),'folio-interrupt-test-'));
      t.after(()=>rmSync(dir,{recursive:true,force:true}));
      // Interrupt the CLI after Playwright spawns its child, before it has a browser handle.
      const browser = join(dir,'test-browser');
      writeFileSync(browser,'#!/bin/sh\nkill -'+signal+' "$PPID"\nsleep 0.1\nexit 1\n',{mode:0o700});
      const result = spawnSync(process.execPath,[join(ROOT,'tools/measure-playback.mjs'),'--sample'],{
        cwd:dir,encoding:'utf8',timeout:15000,
        env:{...process.env,TMPDIR:dir,TMP:dir,TEMP:dir,FOLIO_BROWSER:browser},
      });
      assert.ifError(result.error);
      assert.equal(result.stdout,'');
      assert.deepEqual(readdirSync(dir),['test-browser']);
      assert.equal(result.status,1);
      assert.deepEqual(JSON.parse(result.stderr),{error:'Playback trial interrupted. Discard partial measurements.'});
    });
}
