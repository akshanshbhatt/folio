import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {launchLocalBrowser} from '../src/webplate.mjs';
import {excerpt} from './fixtures/runtime-cuts.mjs';

function probe(cwd,runtime,change=()=>{}) {
  const executable = realpathSync(runtime==='node' ? process.execPath : process.env.FOLIO_BUN_BIN);
  const flags = runtime==='node' ? [] : ['--no-install','--no-env-file'];
  const env = {HOME:cwd,TMPDIR:cwd,PATH:process.env.PATH};
  const version = runtime==='node' ? process.versions.node :
    spawnSync(executable,[...flags,'--version'],{cwd,env,encoding:'utf8'}).stdout.trim();
  return {runtime,executable,version,async run(args,settings,options) {
    // The decoder and browser also need supervision during cancellation.
    if (args[1]==='verify') assert.equal(options.measure,'tree');
    const result = spawnSync(executable,[...flags,...args],{env:{...env,...settings},cwd,
      encoding:'utf8',timeout:options.timeout});
    if (options.measure) {
      assert.equal(options.measure,'tree');
      // Simulate deterministic counters. Time is judged outside CI.
      result.ms=10;
      result.peakBytes=1000;
      if (args[1]==='register') change(result,args);
    }
    return result;
  }};
}

test('10-H · both proxy rates preserve each frame and the reference recording in Review Desk',async t=>{
  try { await (await launchLocalBrowser()).close(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message))
      return t.skip('Install Chromium to exercise long-cut playback');
    throw err;
  }
  const cwd = realpathSync(mkdtempSync(join(tmpdir(),'folio cuts ')));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const node = await excerpt(cwd,probe(cwd,'node'),0);
  for (const fps of [30,60]) {
    const row = node['uhd'+fps];
    assert.equal(row.frames,15*fps);
    assert.equal(row.ms,10);
    assert.equal(row.peakBytes,1000);
    assert.ok(row.bytes>0);
    assert.match(row.picture,/^[0-9a-f]{64}$/);
    assert.match(row.audio,/^[0-9a-f]{64}$/);
    assert.ok(row.playbackSeconds>=1.5 && row.total>0 && row.dropped>=0 && row.dropped<=row.total);
  }
  assert.equal(node.uhd30.audio,node.uhd60.audio);
  assert.notEqual(node.uhd30.picture,node.uhd60.picture);
  assert.doesNotMatch(JSON.stringify(node),/PRIVATE|http|\//);
  await t.test('Bun produces the same playback copies as Node',{
    skip:!process.env.FOLIO_BUN_BIN && 'Set FOLIO_BUN_BIN to the candidate executable',
  },async ()=>{
    const bun = await excerpt(cwd,probe(cwd,'bun'),1);
    for (const name of ['uhd30','uhd60']) {
      for (const field of ['frames','bytes','picture','audio']) assert.equal(bun[name][field],node[name][field]);
    }
  });
  let damaged = false;
  const changed = probe(cwd,'node',(_result,args)=>{
    writeFileSync(join(args.at(-1),'review/versions/v1-stream/stream.mp4'),'PRIVATE');
    damaged = true;
  });
  await assert.rejects(excerpt(cwd,changed,2),/cut/i);
  assert.ok(damaged);
});
