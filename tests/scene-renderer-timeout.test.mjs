import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ff, json, write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {renderPlate} from '../src/scene-renderers.mjs';

// Run the real visual adapter. Only the optional HTML tool is synthetic.
// It writes a valid frame before stalling, failing or flooding stderr.
function fixture(t, mode) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-scene-limit-')));
  const prior = process.env.FOLIO_HYPERFRAMES_BIN;
  t.after(() => {
    if (prior === undefined) delete process.env.FOLIO_HYPERFRAMES_BIN;
    else process.env.FOLIO_HYPERFRAMES_BIN = prior;
    rmSync(dir,{recursive:true,force:true});
  });
  const tool = join(dir,'renderer'), ready = join(dir,'started'), movie = join(dir,'source.mp4');
  const tmp = join(dir,'render');
  write(join(tmp,'keep'),'previous');
  write(join(dir,'wheel.html'),'<div>Wheel</div>');
  ff(['-f','lavfi','-i','color=blue:size=64x64:rate=24','-frames:v','1','-c:v','libx264',movie]);
  writeFileSync(tool,`#!/bin/sh
exec '${process.execPath.replaceAll("'","'\\''")}' "$0.mjs" "$@"
`,{mode:0o700});
  writeFileSync(tool+'.mjs',`
    import {spawn} from 'node:child_process';
    import {copyFileSync,writeFileSync} from 'node:fs';
    const mode = ${JSON.stringify(mode)};
    copyFileSync(${JSON.stringify(movie)},process.argv[process.argv.indexOf('--output')+1]);
    if (mode !== 'success') {
      const child = spawn(process.execPath,['-e','setTimeout(()=>{},3500)'],{stdio:'ignore'});
      writeFileSync(${JSON.stringify(ready)},JSON.stringify([process.ppid,process.pid,child.pid]));
      if (mode === 'noisy') process.stderr.write('PRIVATE'.repeat(10000));
      if (mode === 'failed') { child.unref(); process.exit(41); }
    }
  `);
  process.env.FOLIO_HYPERFRAMES_BIN = tool;
  return {
    tmp, movie,
    async run(limits,checkpoint) {
      const source = {name:'hyperframes',entry:{file:'wheel.html'}};
      return renderPlate(source,{channel:dir,shot:{id:'wheel'},frames:1,fps:24,checkpoint},tmp,{},limits);
    },
    async stopped() {
      const pids = json(ready);
      assert.equal(pids.length,3);
      for (const pid of pids) {
        assert.ok(Number.isSafeInteger(pid) && pid > 0);
        for (let i=0;i<50;i++) {
          try { process.kill(pid,0); } catch { break; }
          await wait(10);
        }
        assert.throws(() => process.kill(pid,0),{code:'ESRCH'});
      }
      assert.deepEqual(readdirSync(tmp),['keep']);
    },
  };
}

test('10-E · a late external renderer cannot return a valid plate after timeout', async t => {
  const {run,stopped} = fixture(t,'late');
  await assert.rejects(run({timeoutMs:1500}),/hyperframes.*timed out/i);
  await stopped();
});

test('10-E · stop a noisy external renderer without echoing its output', async t => {
  const {run,stopped} = fixture(t,'noisy');
  await assert.rejects(run({maxOutputBytes:4096}),error =>
    /hyperframes.*output limit/i.test(error.message) && !error.message.includes('PRIVATE'));
  await stopped();
});

test('10-E · a failed external renderer cannot leave a running descendant', async t => {
  const {run,stopped} = fixture(t,'failed');
  await assert.rejects(run(),/failed/i);
  await stopped();
});

test('10-E · cancellation at the adapter boundary refuses the plate', async t => {
  const {run,tmp} = fixture(t,'success');
  const cancel = Error('Cancelled after external rendering');
  let checks = 0;
  await assert.rejects(run({},()=>{ if (++checks === 2) throw cancel; }),error => error === cancel);
  assert.deepEqual(readdirSync(tmp),['keep']);
});

test('10-E · a successful adapter hands off only a verified plate', async t => {
  const {run,tmp,movie} = fixture(t,'success');
  const plate = await run();
  assert.deepEqual(stamp(plate),stamp(movie));
  assert.deepEqual(readdirSync(tmp).sort(),['keep','plate.mp4']);
});

test('10-E · a changed external plate cannot pass a paused checkpoint', async t => {
  const {run,tmp} = fixture(t,'success');
  let replacement;
  await assert.rejects(run({},()=>{
    const scratch = readdirSync(tmp).find(name=>name.startsWith('.scene-'));
    if (scratch) {
      replacement = join(tmp,scratch,'plate.mp4');
      write(replacement,'other file');
    }
  }),/File changed/);
  assert.equal(readFileSync(replacement,'utf8'),'other file');
  assert.equal(existsSync(join(tmp,'plate.mp4')),false);
});
