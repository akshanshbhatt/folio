import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ff, probe} from '../src/common.mjs';
import {ensureShot} from '../src/integrity.mjs';
import {encodeShot} from '../src/video.mjs';

// A disposable FFmpeg stand-in controls the real pipes. The fallback exits
// also bound the run if the parent's cancellation logic is broken.
function fixture(t, script) {
  const dir = mkdtempSync(join(tmpdir(),'folio-pipes-')), path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    rmSync(dir,{recursive:true,force:true});
  });
  const output = join(dir,'shot.mp4'), ready = join(dir,'ready'), source = join(dir,'source.mp4');
  ff(['-f','lavfi','-i','color=blue:size=64x64:rate=1','-frames:v','1','-c:v','libx264',source]);
  // TMPDIR can sit inside a checkout that defaults to ES modules.
  writeFileSync(join(dir,'package.json'),'{"type":"commonjs"}');
  writeFileSync(join(dir,'ffmpeg'),`#!/usr/bin/env node
    const fs = require('node:fs');
    const ready = ${JSON.stringify(ready)}, source = ${JSON.stringify(source)};
    const target = process.argv.at(-1);
    function copy() { fs.copyFileSync(source,target); }
    setTimeout(() => process.exit(72),3500).unref();
    ${script}
  `,{mode:0o700});
  process.env.PATH = dir + delimiter + path;
  const options = {
    output, width:64, height:64, fps:1, frames:1, e:{format:'long'},
    brand:{theme:{paper:'#ffffff'}}, draw() {}, shot:{id:'blocks'},
  };
  return {output,source,ready, run:overrides => ensureShot({...options,...overrides},encodeShot),
    untouched() {
      assert.deepEqual(readdirSync(dir).sort(), ['ffmpeg','package.json','ready','source.mp4']);
      assert.equal(probe(source).streams[0].nb_frames,'1');
    }};
}

const posix = {skip:process.platform === 'win32' && 'Requires a POSIX stand-in executable and process groups'};
const stuck = `
  const child = require('node:child_process').spawn(process.execPath,
    ['-e', 'setTimeout(()=>{},3000)'],{stdio:'inherit'});
  fs.writeFileSync(ready,JSON.stringify([process.pid,child.pid]));
`;

async function stopped(ready) {
  const pids = JSON.parse(readFileSync(ready,'utf8'));
  assert.equal(pids.length,2);
  for (const pid of pids) {
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    for (let i=0;i<50;i++) {
      try { process.kill(pid,0); }
      catch (error) { assert.equal(error.code,'ESRCH'); break; }
      await wait(10);
    }
    assert.throws(() => process.kill(pid,0),{code:'ESRCH'});
  }
}

test('10-E · cancel a blocked frame write and stop the encoder group', posix, async t => {
  const {run,ready,untouched} = fixture(t,stuck);
  const cancel = Error('Cancelled while writing');
  await assert.rejects(run({width:1920,height:1080,
    checkpoint(){ if (existsSync(ready)) throw cancel; },
  }),error => error === cancel);
  await stopped(ready);
  untouched();
});

test('10-E · stop a late encoder after EOF and preserve the previous cache entry', posix, async t => {
  const {run,ready,output} = fixture(t,`
    process.stdin.resume();
    process.stdin.on('end',()=>{
      copy();
      ${stuck}
    });
  `);
  writeFileSync(output,'previous');
  writeFileSync(output+'.sha256.json','old receipt');
  await assert.rejects(run({pipeTimeoutMs:1000}),/FFmpeg.*timed out/);
  await stopped(ready);
  assert.equal(readFileSync(output,'utf8'),'previous');
  assert.equal(readFileSync(output+'.sha256.json','utf8'),'old receipt');
});

test('10-E · stop an encoder flooding stderr without repeating its diagnostics', posix, async t => {
  const {run,ready,untouched} = fixture(t,`
    process.stdin.resume();
    process.stdin.on('end',()=>{
      copy();
      fs.writeFileSync(ready,'sent');
      process.stderr.write('PRIVATE'.repeat(160000));
    });
  `);
  await assert.rejects(run({}),error => /FFmpeg.*output limit/.test(error.message) && !error.message.includes('PRIVATE'));
  assert.equal(readFileSync(ready,'utf8'),'sent');
  untouched();
});

test('10-E · cancel while reading the first directed video frame', posix, async t => {
  const {run,ready,source,untouched} = fixture(t,stuck);
  const cancel = Error('Cancelled while reading');
  await assert.rejects(run({plate:source,
    checkpoint(){ if (existsSync(ready)) throw cancel; },
  }),error => error === cancel);
  await stopped(ready);
  untouched();
});

test('10-E · a complete final frame cannot hide a failed decoder', posix, async t => {
  const {run,source,ready,untouched} = fixture(t,`
    if (target === 'pipe:1') {
      const [,w,h] = process.argv.find(x=>x.includes('scale=')).match(/scale=(\\d+):(\\d+)/);
      fs.writeFileSync(ready,'decoded');
      process.exitCode = 41;
      process.stdout.write(Buffer.alloc(Number(w)*Number(h)*4));
    } else {
      process.stdin.resume();
      process.stdin.on('end',copy);
    }
  `);
  await assert.rejects(run({plate:source}),/FFmpeg.*decoder/);
  assert.equal(readFileSync(ready,'utf8'),'decoded');
  untouched();
});

test('10-E · a paused checkpoint does not consume the encoder timeout', posix, async t => {
  const {run,ready,output} = fixture(t,`
    process.stdin.resume();
    process.stdin.on('end',()=>{
      fs.writeFileSync(ready,'waiting');
      const timer = setInterval(()=>{
        if (!fs.existsSync(ready+'.resumed')) return;
        clearInterval(timer);
        copy();
      },20);
    });
  `);
  let paused = false;
  await run({pipeTimeoutMs:1200,
    checkpoint(){
      if (!paused && existsSync(ready)) {
        paused = true;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1300);
        writeFileSync(ready+'.resumed','resume');
      }
    },
  });
  assert.ok(paused);
  assert.equal(probe(output).streams[0].nb_frames,'1');
});

test('10-E · a moved scratch file does not authorize removing its replacement on cancel', posix, async t => {
  const {run,ready,output} = fixture(t,`
    process.stdin.resume();
    process.stdin.on('end',()=>{
      copy();
      fs.writeFileSync(ready,target);
      setTimeout(()=>{},1800);
    });
  `);
  const cancel = Error('Interrupted during finalization');
  await assert.rejects(run({checkpoint(){
    if (!existsSync(ready)) return;
    const tmp = readFileSync(ready,'utf8');
    renameSync(tmp,tmp+'.moved');
    writeFileSync(tmp,'other file');
    throw cancel;
  }}),error => error === cancel);
  const tmp = readFileSync(ready,'utf8');
  assert.equal(existsSync(output),false);
  assert.equal(readFileSync(tmp,'utf8'),'other file');
  assert.equal(probe(tmp+'.moved').streams[0].nb_frames,'1');
});

test('10-E · a closed encoder cannot accept the next frame', posix, async t => {
  const {run,ready,untouched} = fixture(t,`
    fs.writeFileSync(ready,'closed');
    process.exit(0);
  `);
  await assert.rejects(run({width:1920,height:1080,frames:2,pipeTimeoutMs:2000}),
    error => /EPIPE|closed|ended|ECONNRESET/i.test(error.message));
  assert.equal(readFileSync(ready,'utf8'),'closed');
  untouched();
});

test('10-E · real FFmpeg holds the last complete frame of a shorter directed clip', async t => {
  const dir = mkdtempSync(join(tmpdir(),'folio-hold-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const output = join(dir,'shot.mp4'), plate = join(dir,'source.mp4');
  ff(['-f','lavfi','-i','color=blue:size=64x64:rate=30','-frames:v','1','-c:v','libx264',plate]);
  await ensureShot({output,plate,width:320,height:180,fps:30,frames:3,e:{format:'long'},
    brand:{theme:{paper:'#ffffff'}},shot:{id:'blocks'}},encodeShot);
  assert.equal(probe(output).streams[0].nb_frames,'3');
  const centers = execFileSync('ffmpeg',['-v','error','-xerror','-i',output,
    '-vf','crop=2:2','-pix_fmt','rgb24','-f','rawvideo','-']);
  assert.equal(centers.length,36);
  for (let i=0;i<centers.length;i+=3) {
    assert.ok(centers[i]<30 && centers[i+1]<30 && centers[i+2]>220);
  }
});
