import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {ff, json, ROOT, write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {renderPlate, runAdapter} from '../src/scene-renderers.mjs';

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
    tmp, movie, ready,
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
  const {signal} = new AbortController();
  await assert.rejects(run({timeoutMs:1500,signal}),/hyperframes.*timed out/i);
  assert.equal(getEventListeners(signal,'abort').length,0);
  await stopped();
});

const cancelled = error => /hyperframes.*cancelled/i.test(error.message) && !error.message.includes('PRIVATE');

test('04-E · a pre-cancelled render never starts the tool or leaves a plate', async t => {
  const {run,tmp,ready} = fixture(t,'late');
  const signal = AbortSignal.abort(Error('PRIVATE inputs'));
  await assert.rejects(run({signal,timeoutMs:1500}),cancelled);
  assert.equal(existsSync(ready),false);
  assert.equal(getEventListeners(signal,'abort').length,0);
  assert.deepEqual(readdirSync(tmp),['keep']);
});

test('04-E · cancelling an active renderer stops its process group and rejects the partial plate', async t => {
  const {run,ready,stopped} = fixture(t,'late');
  const controller = new AbortController();
  const {signal} = controller;
  const result = assert.rejects(run({signal,timeoutMs:5000}),cancelled);
  for (let i=0;i<300 && !existsSync(ready);i++) await wait(10);
  controller.abort(Error('PRIVATE inputs'));
  await result;
  assert.equal(getEventListeners(signal,'abort').length,0);
  await stopped();
});

test('04-E · a group cleanup error preserves the cancellation and adds a safe warning',
  {skip:process.platform==='win32'},async t => {
    const {run,ready,stopped} = fixture(t,'late');
    const controller = new AbortController();
    const kill = process.kill.bind(process);
    // Deliver the signal, then simulate a host that cannot confirm cleanup.
    t.mock.method(process,'kill',(pid,signal) => {
      if (pid < 0 && signal === 'SIGKILL') {
        try { kill(pid,signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
        throw Object.assign(Error('PRIVATE'),{code:'EPERM'});
      }
      return kill(pid,signal);
    });
    const result = assert.rejects(run({signal:controller.signal,timeoutMs:5000}),
      error => cancelled(error) && error.cleanupUncertain === true && /cleanup uncertain/i.test(error.message));
    for (let i=0;i<300 && !existsSync(ready);i++) await wait(10);
    controller.abort();
    await result;
    await stopped();
  });

test('04-E · a failed launch leaves no process or cancellation listener', async t => {
  const {run,tmp,ready} = fixture(t,'late');
  const controller = new AbortController();
  const {signal} = controller;
  const result = run({signal,env:{INVALID:'\0'}});
  controller.abort();
  await assert.rejects(result,{code:'ERR_INVALID_ARG_VALUE'});
  assert.equal(getEventListeners(signal,'abort').length,0);
  assert.equal(existsSync(ready),false);
  assert.deepEqual(readdirSync(tmp),['keep']);
});

const browser = process.env.FOLIO_REMOTION_BROWSER_BIN;
const runtime = process.env.FOLIO_REMOTION_ROOT;
test('04-E · cancelling Remotion after browser launch closes its detached browser', {
  skip:process.platform==='win32' || !browser || !runtime
    ? 'Set FOLIO_REMOTION_ROOT and FOLIO_REMOTION_BROWSER_BIN on a POSIX host' : false,
  timeout:35_000,
},async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-browser-stop-')));
  const wrapper = join(dir,'browser'), ready = wrapper+'.pid', composition = join(dir,'hold.jsx');
  const video = join(dir,'plate.mp4');
  const controller = new AbortController();
  let pid;
  t.after(() => {
    controller.abort();
    if (Number.isSafeInteger(pid) && pid>1) {
      try { process.kill(-pid,'SIGKILL'); } catch (error) { if (error.code!=='ESRCH') throw error; }
    }
    rmSync(dir,{recursive:true,force:true});
  });
  writeFileSync(wrapper,'#!/bin/sh\necho "$$" > "$0.pid"\nexec "$TEST_BROWSER" "$@"\n',{mode:0o700});
  // Hold the first browser open so completion cannot mask a lost process.
  const pulse = readFileSync(join(ROOT,'examples/renderers/pulse.jsx'),'utf8');
  writeFileSync(composition,"import {delayRender} from 'remotion'; delayRender('Wait for cancellation');\n"+pulse);
  const request = {inputs:{composition},settings:{compositionId:'FolioPulse'},outputs:{video}};
  const env = {HOME:dir,TMPDIR:dir,PATH:process.env.PATH,TEST_BROWSER:browser,
    FOLIO_REMOTION_ROOT:runtime,FOLIO_REMOTION_BROWSER_BIN:wrapper};
  const result = assert.rejects(runAdapter('remotion','review',request,
    {signal:controller.signal,env,timeoutMs:25_000}),/remotion scene renderer cancelled/);
  for (let i=0;i<1500 && !existsSync(ready);i++) await wait(10);
  pid = Number(readFileSync(ready,'utf8'));
  assert.ok(Number.isSafeInteger(pid) && pid>1);
  await wait(1000);
  process.kill(pid,0);
  controller.abort();
  await result;
  for (let i=0;i<50;i++) {
    try { process.kill(pid,0); } catch { break; }
    await wait(10);
  }
  assert.throws(() => process.kill(pid,0),{code:'ESRCH'});
  pid = undefined;
  assert.equal(existsSync(video),false);
});

test('04-E · cancellation stops a Remotion helper even if the adapter exits promptly on TERM',
  {skip:process.platform==='win32',timeout:10_000},async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-render-helper-')));
    const preload = join(dir,'adapter.mjs'), ready = join(dir,'started');
    const controller = new AbortController();
    let pid;
    t.after(() => {
      controller.abort();
      if (Number.isSafeInteger(pid) && pid>1) {
        try { process.kill(pid,'SIGKILL'); } catch (error) { if (error.code!=='ESRCH') throw error; }
      }
      rmSync(dir,{recursive:true,force:true});
    });
    // The helper shares the process group but holds none of the adapter's
    // pipes, so the adapter can close while the helper ignores TERM.
    writeFileSync(preload,`
      import {spawn} from 'node:child_process';
      process.on('SIGTERM',()=>process.exit(0));
      spawn(process.execPath,['-e',\`
        process.on('SIGTERM',()=>{});
        require('node:fs').writeFileSync(process.env.READY,String(process.pid));
        setTimeout(()=>{},7000);
      \`],{env:{READY:process.env.READY},stdio:'ignore'});
      await new Promise(()=>{});
    `);
    const env = {READY:ready,NODE_OPTIONS:'--import='+pathToFileURL(preload).href};
    const result = assert.rejects(runAdapter('remotion','review',{},
      {signal:controller.signal,timeoutMs:5000,env}),/remotion scene renderer cancelled/);
    for (let i=0;i<300 && !existsSync(ready);i++) await wait(10);
    pid = Number(readFileSync(ready,'utf8'));
    assert.ok(Number.isSafeInteger(pid) && pid>1);
    controller.abort();
    await result;
    for (let i=0;i<50;i++) {
      try { process.kill(pid,0); } catch { break; }
      await wait(10);
    }
    assert.throws(() => process.kill(pid,0),{code:'ESRCH'});
    pid = undefined;
  });

test('04-E · a stalled Remotion timeout handler cannot prevent forced cleanup',
  {skip:process.platform==='win32',timeout:10_000},async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-stalled-render-')));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    // Stall just this adapter before loading any optional packages.
    const preload = join(dir,'stall.mjs'), received = join(dir,'term');
    writeFileSync(preload,`
      import {writeFileSync} from 'node:fs';
      process.on('SIGTERM',()=>writeFileSync(process.env.TERM_FILE,String(process.pid)));
      setTimeout(()=>{writeFileSync(process.env.TERM_FILE,'still running'); process.exit(1);},7000);
      await new Promise(()=>{});
    `);
    const env = {TERM_FILE:received,NODE_OPTIONS:'--import='+pathToFileURL(preload).href};
    await assert.rejects(runAdapter('remotion','review',{},{timeoutMs:1000,env}),/remotion scene renderer timed out/);
    const pid = Number(readFileSync(received,'utf8'));
    assert.ok(Number.isSafeInteger(pid) && pid>1);
    assert.throws(() => process.kill(pid,0),{code:'ESRCH'});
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
  const controller = new AbortController();
  const plate = await run({signal:controller.signal});
  assert.equal(getEventListeners(controller.signal,'abort').length,0);
  controller.abort();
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
