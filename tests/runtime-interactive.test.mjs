import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readdirSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {seek} from './fixtures/review-seek.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';
import {interactiveSmoke, checkCondition} from './fixtures/runtime-interactive.mjs';

test('10-H · preserve a paused proxy picture and Script saves under one active render', async t=>{
  try { await (await launchLocalBrowser()).close(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message))
      return t.skip('Install Chromium to exercise the interactive trial');
    throw err;
  }
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-interactive-')));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const samples = join(dir,'samples');
  mkdirSync(samples);
  const records = [];
  // The timing gate belongs to a dedicated trial. Use a known tree peak
  // here to check attribution, keeping the real browser, server and render.
  const runner = {
    executable:realpathSync(process.execPath),runtime:process.versions.bun?'bun':'node',
    version:process.versions.bun ?? process.versions.node,
    run(args,settings,options) {
      const flags = process.versions.bun ? ['--no-env-file','--no-install'] : [];
      const env = {PATH:process.env.PATH,HOME:dir,TMPDIR:dir,...settings};
      assert.equal(options.measure,'tree');
      const result = spawnSync(this.executable,[...flags,...args],{env,cwd:dir,encoding:'utf8',timeout:60000});
      // Worker stacks can contain paths, request data or browser errors.
      const reason = result.stderr?.match(/Error: (Expected a paused proxy|Missing frame callbacks|Proxy seek timed out|Proxy no longer settled|Wrong decoded frame)\b/)?.[1];
      assert.equal(result.status,0,args[2]+' trial: '+(reason ?? 'interactive worker failed'));
      const observed = {...result,peakBytes:records.length+1};
      records.push(observed);
      return observed;
    },
  };
  const report = await interactiveSmoke(samples,runner);
  assert.equal(records.length,2);
  for(const [i,condition] of [report.idle,report.render].entries()) {
    for(const key of ['scoped','search','edit','seek']) {
      assert.equal(condition[key].length,3);
      for (const sample of condition[key]) {
        assert.ok(Number.isFinite(sample.ms) && sample.ms>=0);
        assert.ok(sample.bytes>0);
        assert.equal(sample.peakBytes,i+1);
      }
    }
    assert.equal(new Set(condition.seek.map(r=>r.picture)).size,3);
    for (const frame of condition.seek) assert.match(frame.picture,/^[0-9a-f]{64}$/);
  }
  assert.deepEqual(report.idle.seek.map(r=>r.picture),report.render.seek.map(r=>r.picture));
  assert.doesNotMatch(JSON.stringify(report),/axle|workshop|token|https?:|\//i);
  assert.deepEqual(readdirSync(samples),[]);
  // A plausible elapsed time cannot rescue an incorrect picture, a stale
  // grant, a missing sample or a profiler that never saw the renderer.
  const [,record] = records;
  for(const corrupt of [
    data=>{data.samples.seek[0].ordinal++;},
    data=>{data.samples.edit.pop();},
    data=>{data.renderer.after=data.renderer.before;},
    data=>{data.renderer.runtime='other';},
    data=>{data.identity.pid++;},
    data=>{data.samples.search[0].ms=-1;},
  ]){
    const data = JSON.parse(record.stdout);
    corrupt(data);
    assert.throws(()=>checkCondition({...record,stdout:JSON.stringify(data)},runner,'render',3));
  }
});

function proxy(ordinal=47) {
  let callback, sought, deadline, arms=0;
  const data = new Uint8Array(960*540*4);
  for(let i=0;i<8;i++) if(ordinal & (128>>i)) data[(60*960+60+120*i)*4]=255;
  const player = {
    paused:true,readyState:2,currentSrc:'v1-stream',videoWidth:960,videoHeight:540,
    addEventListener(name,fn) { if(name==='seeked') sought=fn; },
    removeEventListener(name,fn) { if(name==='seeked' && sought===fn) sought=null; },
    requestVideoFrameCallback(fn) { callback=fn; return 0; },
    cancelVideoFrameCallback(id) { assert.equal(id,0); callback=null; },
  };
  const document = {
    querySelector:()=>player,
    createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({data})})}),
  };
  return {
    player,
    sample:()=>seek(47,{document,
      setTimeout(fn,ms) { assert.equal(++arms,1); assert.equal(ms,10000); deadline=fn; return 1; },
      clearTimeout() { deadline=null; },
    }),
    present(frame) {
      const fn = callback;
      callback=null;
      fn?.(0,{mediaTime:frame/30});
    },
    seeked:()=>sought(),
    expire:()=>deadline(),
    clean:()=>assert.ok(!callback && !sought && !deadline),
  };
}

test('07-F · an old presentation cannot consume the target callback in either event order', async ()=>{
  for (const first of ['seeked','present']) {
    const p = proxy(), sample = p.sample();
    p.present(0);
    if (first==='seeked') p.seeked();
    p.present(47);
    if (first==='present') p.seeked();
    assert.equal((await sample).ordinal,47);
    p.clean();
  }
});

test('07-F · matching time with a different decoded picture fails parity', async ()=>{
  const p = proxy(46), sample = p.sample();
  p.seeked();
  p.present(47);
  await assert.rejects(sample,/Wrong decoded frame/);
  p.clean();
});

test('07-F · missing seek completion or matching presentation expires and releases both waits', async ()=>{
  for (const event of ['seeked','present']) {
    const p = proxy(), sample = p.sample();
    p.present(0);
    p.present(46);
    p[event](47);
    p.expire();
    await assert.rejects(sample,/Proxy seek timed out/);
    p.clean();
  }
});

test('07-F · matching pixels cannot hide a fallback or a failed decode mid-seek', async ()=>{
  for (const change of [{currentSrc:'original'}, {videoWidth:1920}, {error:{code:3}}, {readyState:1}]) {
    const p = proxy(), sample = p.sample();
    Object.assign(p.player,change);
    p.seeked();
    p.present(47);
    await assert.rejects(sample,/Proxy no longer settled/);
    p.clean();
  }
});
