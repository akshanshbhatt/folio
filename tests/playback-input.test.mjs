import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {makePlaybackInput} from '../tools/playback-input.mjs';

function workspace(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-playback-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('07-F · playback inputs reject invalid trials and never adopt files',async t=>{
  const dir = workspace(t);
  for (const [fps,seconds] of [[24,8],[60,0],[30,5],[30,604]]) {
    await assert.rejects(makePlaybackInput(dir,fps,seconds));
  }
  assert.deepEqual(readdirSync(dir),[]);
  writeFileSync(join(dir,'original.mp4'),'existing');
  await assert.rejects(makePlaybackInput(dir,30,8));
  assert.deepEqual(readdirSync(dir),['original.mp4']);
});

test('07-F · sustained fixture skips the proxy and its staging store',async t=>{
  const dir=workspace(t);
  const cuts=await makePlaybackInput(dir,60,4,{includeProxy:false});
  assert.deepEqual(cuts.map(c=>c.quality),['original']);
  assert.deepEqual(readdirSync(join(dir,'cycle')),['chart.mp4']);
});

test('07-F · a second GOP carries the same readable frame counter on original and proxy',async t=>{
  const dir = workspace(t);
  const cuts = await makePlaybackInput(dir,30,8);
  assert.deepEqual(cuts.map(({quality,width,height})=>[quality,width,height]),
    [['original',3840,2160],['proxy',960,540]]);
  for (const {file,width,height} of cuts) {
    assert.equal(dirname(file),dir);
    // 7.5 s is frame 105 of the second four-second cycle.
    const row = execFileSync('ffmpeg',['-v','error','-threads','2','-ss','7.5','-i',file,
      '-vf',`crop=iw:2:0:${Math.floor(height/16)},format=gray`,'-frames:v','1','-f','rawvideo','pipe:1']);
    let frame = 0;
    for(let i=0;i<8;i++) frame = frame*2+Number(row[(i+0.5)*width/8]>127);
    assert.equal(frame,105);
  }
});
