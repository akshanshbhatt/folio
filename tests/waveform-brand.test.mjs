import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {ROOT,write} from '../src/common.mjs';
import {wav} from '../src/speech.mjs';
import {waveformColors} from '../tools/workflow/waveform.mjs';

test('waveform defaults are achromatic and recording-specific colors take precedence',()=>{
  const theme={paper:'#e8e8e8',muted:'#9b4038',accent:'#235966',ink:'#323232'};
  for (const value of Object.values(waveformColors())) assert.match(value,/^#([a-f\d]{2})\1\1$/i);
  assert.deepEqual(waveformColors({theme}),{background:theme.paper,waveform:theme.muted,focus:theme.accent,cursor:theme.ink});
  const overrides={background:'#212121',waveform:'#9991e3',focus:'#eacf71',cursor:'#ffffff'};
  assert.deepEqual(waveformColors({theme,...overrides}),overrides);
  assert.equal(waveformColors({background:'#fafafa'}).cursor,'#202020');
});

test('an audio edit and cover use the same channel theme, including a visible cursor on a light surface',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-wave-color-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const f=name=>join(dir,name), theme={paper:'#efefef',ink:'#252525',muted:'#395c87',accent:'#a74227'};
  write(f('brand.json'),{theme});
  const rate=24000,pcm=Buffer.alloc(2*rate);
  for(let i=0;i<rate;i++)pcm.writeInt16LE(Math.round(Math.sin(2*Math.PI*440*i/rate)*(i<rate/2?2000:9000)),2*i);
  writeFileSync(f('tone.wav'),wav(pcm,rate));
  write(f('art.json'),{mode:'waveform',sourceIn:0,sourceOut:1});
  const render=(executable,script,request)=>execFileSync(executable,[join(ROOT,'tools/workflow',script)],{input:JSON.stringify(request)});
  render(process.execPath,'thumbnail.mjs',{brand:f('brand.json'),inputs:{brief:f('art.json'),recording:f('tone.wav')},outputs:{cover:f('cover.png')}});
  const ctx=createCanvas(1280,720).getContext('2d');
  ctx.drawImage(await loadImage(f('cover.png')),0,0);
  const color=(x,y)=>Buffer.from(ctx.getImageData(x,y,1,1).data.slice(0,3)).toString('hex');
  assert.equal(color(20,20),'efefef');
  // Each bar has a small gutter. Sample a row across several bars to hit their exact interior.
  const row=(x,y)=>Array.from({length:18},(_,i)=>color(x+i,y));
  assert.ok(row(210,345).includes('395c87'));
  assert.ok(row(880,250).includes('a74227'));
  write(f('edit.json'),{fps:20,size:[320,180],selects:[{source:'audio',in:0,out:1,picture:'waveform'}]});
  render('python3','edit.py',{brand:f('brand.json'),inputs:{edl:f('edit.json'),audio:f('tone.wav')},outputs:{movie:f('edit.mp4')}});
  const frame=execFileSync('ffmpeg',['-v','error','-ss','0.5','-i',f('edit.mp4'),'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  const pixel=(x,y)=>Array.from(frame.subarray((320*y+x)*3,(320*y+x)*3+3));
  assert.ok(pixel(6,12).every(v=>Math.abs(v-239)<=5));
  assert.ok([158,159,160,161].some(x=>pixel(x,12).every(v=>v<65)), 'dark playhead over the light brand background');
});
