import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,join} from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';

const cue = [300,300,1400].map((x,i) => ({
  frame:i+1,marker:[x,418,x+36,454],leader:[x+36,435,x+42,437],box:[x+42,400,x+282,472],
}));
const plan = {width:1920,height:1080,frames:5,fps:30,placements:[{frames:cue}]};
function plate(t) {
  const dir = mkdtempSync(join(tmpdir(),'PRIVATE-workshop-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'test.mp4');
  const filters = cue.flatMap(({frame,marker,box}) => [
    `drawbox=${marker[0]}:418:36:36:red:fill:enable='eq(n,${frame})'`,
    `drawbox=${box[0]}:400:240:72:lime:fill:enable='eq(n,${frame})'`,
  ]);
  execFileSync('ffmpeg',['-v','error','-nostdin','-f','lavfi','-i','color=black:s=1920x1080:r=30',
    '-vf',filters.join(','),'-frames:v','5','-c:v','libx264','-crf','0','-threads','2',file],{timeout:15000});
  return {file,dir};
}

test('04-D · inspect every RGB frame and crop each decoded boundary pair around the moving cue',async t => {
  const {decodeLookPlate} = await import('../src/look-decode.mjs');
  const {file} = plate(t), calls = [];
  function inspect(rgb,input,frame) {
    calls.push(frame);
    assert.equal(input,plan);
    assert.equal(rgb.length,1920*1080*3);
    const visible = !!cue[frame-1];
    const offset = 3*(430*1920+(frame===3 ? 1410 : 310));
    assert.equal(rgb[offset]>220,visible);
    return {frame,visible};
  }
  const {observed,sheet} = await decodeLookPlate(file,plan,{inspect});
  assert.deepEqual(calls,[0,1,2,3,4]);
  assert.deepEqual(observed,{width:1920,height:1080,frames:5,fps:30,boundaries:[
    {frame:0,visible:false},{frame:1,visible:true},{frame:3,visible:true},{frame:4,visible:false},
  ]});
  assert.ok(Buffer.isBuffer(sheet));
  assert.equal(sheet.toString('ascii',1,4),'PNG');
  const image = await loadImage(sheet), {width,height} = image;
  const ctx = createCanvas(width,height).getContext('2d');
  ctx.drawImage(image,0,0);
  const {data} = ctx.getImageData(0,0,width,height);
  let markers = 0, boxes = 0;
  for (let i=0; i<data.length; i+=4) {
    if (data[i]>230 && data[i+1]<20) markers++;
    if (data[i+1]>230 && data[i]<20) boxes++;
  }
  assert.equal(markers,2*36*36);
  assert.equal(boxes,2*240*72);
});

test('04-D · reject a stretched or rotated picture before comparing encoded pixel coordinates',async t => {
  const {decodeLookPlate} = await import('../src/look-decode.mjs');
  const {file,dir} = plate(t);
  for (const [name,before,after] of [
    ['stretched',[],['-aspect','32:9']],
    ['rotated',['-display_rotation','90'],[]],
  ]) {
    const altered = join(dir,name+'.mp4');
    const copy = (input,output) => execFileSync('ffmpeg',['-v','error','-nostdin',...input,'-i',file,
      '-c','copy',...output,altered],{timeout:15000,stdio:'pipe'});
    try { copy(before,after); } catch (error) {
      if (name!=='rotated') throw error;
      copy([],['-metadata:s:v:0','rotate=90']); // FFmpeg 5
    }
    let decoded = 0;
    await assert.rejects(decodeLookPlate(altered,plan,{inspect(rgb,input,frame) {
      decoded++;
      return {frame,visible:!!cue[frame-1]};
    }}));
    assert.equal(decoded,0);
  }
});

test('04-D · wrong clock, incomplete decoding and a failed interior frame suppress the sheet',async t => {
  const {decodeLookPlate} = await import('../src/look-decode.mjs');
  const {file,dir} = plate(t);
  let count = 0;
  function inspect(rgb,plan,frame) {
    count++;
    if (frame===2) throw Error('PRIVATE');
    return {frame,visible:!!cue[frame-1]};
  }
  const safe = e => !e.message.includes('PRIVATE');
  await assert.rejects(decodeLookPlate(file,{...plan,fps:24},{inspect}),e => safe(e) && e.frame===undefined);
  assert.equal(count,0);
  await assert.rejects(decodeLookPlate(file,plan,{inspect}),e => safe(e) && e.frame===2);
  assert.equal(count,3);
  writeFileSync(join(dir,'ffmpeg'),'#!/bin/sh\necho PRIVATE >&2\nprintf x\n',{mode:0o700});
  await assert.rejects(decodeLookPlate(file,plan,{inspect,env:{PATH:dir+delimiter+process.env.PATH}}),safe);
  assert.equal(count,3);
});

test('04-E · abort stops a stalled decoder and waits for its exit',async t => {
  const {decodeLookPlate} = await import('../src/look-decode.mjs');
  const {file,dir} = plate(t), controller = new AbortController();
  const pid = join(dir,'started');
  writeFileSync(join(dir,'ffmpeg'),'#!/bin/sh\necho $$ > "$STARTED"\nexec sleep 10\n',{mode:0o700});
  const env = {PATH:dir+delimiter+process.env.PATH,STARTED:pid};
  const timer = setInterval(() => { if (existsSync(pid)) controller.abort(); },20);
  t.after(() => clearInterval(timer));
  await assert.rejects(decodeLookPlate(file,plan,{env,signal:controller.signal,inspect:assert.fail}),
    {name:'AbortError'});
  const child = Number(readFileSync(pid,'utf8'));
  assert.throws(() => process.kill(child,0),{code:'ESRCH'});
});

test('04-E · cancellation before and during decode cannot yield a partial proof',async t => {
  const {decodeLookPlate} = await import('../src/look-decode.mjs');
  const {file} = plate(t), controller = new AbortController();
  let count = 0;
  const inspect = () => {
    count++;
    controller.abort(Error('PRIVATE'));
    return {frame:0,visible:false};
  };
  for (let i=0; i<2; i++) {
    await assert.rejects(decodeLookPlate(file,plan,{inspect,signal:controller.signal}),
      e => e.name==='AbortError' && !e.message.includes('PRIVATE'));
    assert.equal(count,1);
  }
});
