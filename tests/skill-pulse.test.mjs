import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

const expected = {fps:24,frames:24,boundaries:[false,true,true,false]};
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-test-pulse-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('03-D · inspect the decoded clock and every contact, including the four cue boundaries', async t => {
  const {checkPulse} = await import('../src/skill-pulse.mjs');
  const root = workspace(t);
  function movie(condition, fps = 24, jitter = false) {
    const file = join(root,'pulse.mp4');
    const shift = jitter ? ",settb=1/48,setpts='PTS+eq(N,9)'" : '';
    execFileSync('ffmpeg',['-nostdin','-v','error','-y','-f','lavfi','-i','color=0xbfcdd1:s=320x180:r='+fps,
      '-vf',"drawbox=x=212:y=68:w=46:h=44:color=0xff993f:t=fill:enable='"+condition+"'"+shift,
      ...(jitter ? ['-fps_mode','passthrough','-enc_time_base','1:48'] : []),
      '-frames:v','24','-c:v','libx264',file]);
    return file;
  }
  assert.deepEqual(checkPulse(movie('between(n,6,17)')),expected);
  for (const condition of ['between(n,7,18)','between(n,6,16)','between(n,6,17)*not(eq(n,11))']) {
    const path = movie(condition);
    assert.throws(() => checkPulse(path),/contact.*frame/i);
  }
  const wrongClock = movie('between(n,6,17)',25);
  assert.throws(() => checkPulse(wrongClock),/clock/i);
  const lateFrame = movie('between(n,6,17)',24,true);
  assert.throws(() => checkPulse(lateFrame),/clock/i);
  writeFileSync(wrongClock,'private invalid media');
  assert.throws(() => checkPulse(wrongClock), error => !error.message.includes(root));
});

test('03-E · status detects a changed or absent child Node and browser without launching them', async t => {
  const {pulseEnvironment,provePulse} = await import('../src/skill-pulse.mjs');
  const root = workspace(t), bin = join(root,'bin','hyperframes.mjs'), browser = join(root,'browser');
  const marker = join(root,'launched');
  mkdirSync(join(root,'bin'));
  mkdirSync(join(root,'dist'));
  const child = join(root,'node');
  for (const file of [child,bin,browser,join(root,'dist/cli.js'),join(root,'ffmpeg'),join(root,'ffprobe')]) {
    writeFileSync(file,'#!/bin/sh\n: > "' + marker + '"\n',{mode:0o700});
  }
  const manifest = version => writeFileSync(join(root,'package.json'),
    JSON.stringify({name:'hyperframes',version,bin:{hyperframes:'./bin/hyperframes.mjs'}}));
  manifest('1.0.0');
  const saved = process.env;
  process.env = {...saved,PATH:root,FOLIO_HYPERFRAMES_BIN:bin,HYPERFRAMES_BROWSER_PATH:browser};
  t.after(() => { process.env = saved; });
  const before = pulseEnvironment('hyperframes');
  assert.equal(before.renderer,'1.0.0');
  assert.ok(!JSON.stringify(before).includes(root));
  manifest('1.0.1');
  assert.notEqual(pulseEnvironment('hyperframes').runtimeDigest,before.runtimeDigest);
  manifest('1.0.0');
  chmodSync(child,0o600);
  assert.equal(pulseEnvironment('hyperframes'),null);
  await assert.rejects(provePulse('hyperframes'),/unavailable/i);
  writeFileSync(child,'#!/bin/sh\nexit 1\n');
  chmodSync(child,0o700);
  const replaced = pulseEnvironment('hyperframes');
  assert.notEqual(replaced.runtimeDigest,before.runtimeDigest);
  writeFileSync(browser,'#!/bin/sh\nexit 1\n');
  assert.notEqual(pulseEnvironment('hyperframes').runtimeDigest,replaced.runtimeDigest);
  chmodSync(browser,0o600);
  assert.equal(pulseEnvironment('hyperframes'),null);
  await assert.rejects(provePulse('hyperframes'),/unavailable/i);
  assert.equal(pulseEnvironment('../custom'),null);
  await assert.rejects(provePulse('../custom'));
  assert.equal(existsSync(marker),false);
});

for (const [id,root,browser] of [
  ['hyperframes','FOLIO_HYPERFRAMES_BIN','HYPERFRAMES_BROWSER_PATH'],
  ['remotion','FOLIO_REMOTION_ROOT','FOLIO_REMOTION_BROWSER_BIN'],
]) {
  const skip = !(process.env[root] && process.env[browser]) && 'Set '+root+' and '+browser;
  test('03-D · prove the contact timing with the real '+id+' adapter',{skip},async () => {
    const {pulseEnvironment,provePulse} = await import('../src/skill-pulse.mjs');
    const {environment,versions,observed} = await provePulse(id);
    assert.deepEqual(environment,pulseEnvironment(id));
    assert.deepEqual(observed,expected);
    for (const key of ['adapterDigest','fixtureDigest','runtimeDigest']) assert.match(environment[key],/^[a-f0-9]{64}$/);
    for (const key of ['browser','ffmpeg','ffprobe']) assert.match(versions[key],/^\d+(\.\d+)+$/);
  });
}
