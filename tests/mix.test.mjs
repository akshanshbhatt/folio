import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {mixFilm} from '../src/mix.mjs';
import {ff, probe} from '../src/common.mjs';

test('stereo mix places trimmed sound, fades its tail and preserves picture packets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'folio-mix-test-'));
  const f = name => join(dir, name);
  try {
    ff(['-f','lavfi','-i','testsrc2=size=64x64:rate=25:duration=3','-c:v','libx264', f('picture.mp4')]);
    ff(['-f','lavfi','-i','aevalsrc=0.12*sin(2*PI*440*t)|0.08*sin(2*PI*880*t):s=48000:d=2','-c:a','pcm_s24le',f('music.wav')]);
    writeFileSync(f('plan.json'), JSON.stringify({picture:'picture.mp4',tracks:[
      {file:'music.wav',start:0.3,in:0.2,duration:0.8,fadeIn:0.02,fadeOut:0.12},
      {file:'music.wav',start:1.55,in:0.3,duration:0.7,gainDb:-6},
    ]}));
    const result = mixFilm(f('plan.json'), f('out.mp4'));
    assert.ok(result.after.truePeakDBTP <= -1.45);
    assert.equal(probe(f('out.mp4')).streams[1].channels, 2);
    const packets = file => execFileSync('ffprobe',['-v','error','-select_streams','v','-show_packets',
      '-show_data_hash','sha256','-show_entries','packet=pts,data_hash','-of','csv=p=0',file],{encoding:'utf8'});
    assert.equal(packets(f('out.mp4')), packets(f('picture.mp4')));
    const pcm = execFileSync('ffmpeg',['-v','error','-i',f('out.mp4'),'-map','0:a:0','-f','f32le','-'],{maxBuffer:4*1024*1024});
    function rms(sec, ch) {
      let sum=0;
      for(let n=Math.round(sec*48000),i=0;i<960;i++) sum+=pcm.readFloatLE(((n+i)*2+ch)*4)**2;
      return Math.sqrt(sum/960);
    }
    assert.ok(rms(0.1,0)<0.00001 && rms(1.28,1)<0.00001 && rms(2.8,0)<0.00001);
    assert.ok(rms(0.5,0)>rms(0.5,1)*1.35);
    assert.ok(rms(1.07,0)<rms(0.5,0)*0.4);
    const relative=20*Math.log10(rms(1.8,0)/rms(0.5,0));
    assert.ok(Math.abs(relative+6)<0.3);
    const before = readFileSync(f('out.mp4'));
    writeFileSync(f('plan.json'), JSON.stringify({picture:'picture.mp4',tracks:[{file:'music.wav',start:9}]}));
    assert.throws(()=>mixFilm(f('plan.json'), f('out.mp4')), /after picture/);
    assert.deepEqual(readFileSync(f('out.mp4')),before);
  } finally {rmSync(dir, {recursive:true,force:true});}
});
