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
  for (const args of [[],['--full','--sample'],['--sample','PRIVATE'],['--sample']]) {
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

test('07-F · use nearest rank seek times and aggregate dropped frames by counts, refusing incomplete data',async()=>{
  const {playbackPlan,summarize} = await import('../tools/playback-trial.mjs');
  for (const mode of ['sample','full']) {
    const plan = playbackPlan(60,mode);
    const seeks = plan.targets.map((frame,i)=>({frame,ms:plan.targets.length-i,errorMs:0.02}));
    const plays = plan.windows.map(({seconds},i)=>({seconds,wallMs:seconds*1000,total:Math.round(seconds*60)+i,dropped:i}));
    const result = summarize(plan,seeks,plays);
    assert.equal(result.seek.p95Ms,mode==='full'?95:6);
    assert.equal(result.seek.medianMs,mode==='full'?50.5:3.5);
    assert.equal(result.playback.dropped,mode==='full'?0:3);
    assert.equal(result.withinBudget,mode==='full'?true:null);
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
