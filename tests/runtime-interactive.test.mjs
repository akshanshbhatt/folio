import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readdirSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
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
      assert.equal(result.status,0);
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
