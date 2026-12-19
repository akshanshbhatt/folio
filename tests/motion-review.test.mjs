import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {mkdtempSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {encodeRgbaFrames} from '../src/motion-cli.mjs';
import {loadMotionScene} from '../src/motion-scene.mjs';
import {reviewFilm} from '../src/motion-review.mjs';

function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'folio-seam-review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

function objectFilm(mode) {
  const width=128,height=96,fps=30,frames=60;
  const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  let progress=0, last=0;
  return {width,height,fps,frames,encodedDuration:frames/fps,cues:new Map(),draw(time) {
    let angle=time*Math.PI, x=64+32*Math.cos(angle), y=48+22*Math.sin(angle);
    if (mode==='jump') { x=20+time*42; y=48; }
    if (mode==='stateful') {
      progress+=Math.max(0,Math.min(1/fps,time-last));
      last=time;
      x=28+progress*34;
      y=48;
    }
    ctx.fillStyle='#1a2c3b';ctx.fillRect(0,0,width,height);
    ctx.fillStyle='#e8d66a';ctx.beginPath();ctx.arc(x,y,14,0,2*Math.PI);ctx.fill();
    return canvas;
  }};
}

test('a sampled orbit loops without an identical boundary frame; an actual encoded jump fails',async t=>{
  const dir=workspace(t);
  const orbit=objectFilm('orbit'), good=join(dir,'orbit.mp4');
  await encodeRgbaFrames(orbit,good);
  const report=await reviewFilm(good,dir,orbit,{review:{loop:true,moving:[[.3,.8]],coldSeek:true}},()=>objectFilm('orbit'));
  assert.equal(report.loop.pass,true);
  assert.ok(report.loop.position.observed.mean>0);
  assert.equal(report.coldSeek.pass,true);
  assert.ok(report.moving[0].distinct>1);
  assert.equal(report.decodedFrames,60);
  assert.ok(existsSync(join(dir,'contact-sheet.png')));
  const bad=objectFilm('jump'), file=join(dir,'jump.mp4');
  await encodeRgbaFrames(bad,file);
  const flagged=await reviewFilm(file,dir,bad,{review:{loop:{enforce:false}}});
  assert.equal(flagged.loop.pass,false);
  assert.ok(!flagged.loop.incomingVelocity.pass || !flagged.loop.outgoingVelocity.pass);
  await assert.rejects(reviewFilm(file,dir,bad,{review:{loop:true}}),/loop seam discontinuity/);
});

test('seam evidence distinguishes a velocity reversal from a position jump', async t=>{
  const dir=workspace(t), canvas=createCanvas(96,64),ctx=canvas.getContext('2d');
  const scene={width:96,height:64,fps:30,frames:60,encodedDuration:2,cues:new Map(),draw(t){
    // A smooth value through the seam, with slope switching directly from -9 to +9 per frame.
    const f=Math.round(t*30), brightness=60+Math.min(f,60-f,16)*9;
    ctx.fillStyle='rgb('+brightness+','+brightness+','+brightness+')';
    ctx.fillRect(0,0,96,64);
    return canvas;
  }};
  const file=join(dir,'cusp.mp4');
  await encodeRgbaFrames(scene,file);
  const report=await reviewFilm(file,dir,scene,{review:{loop:{enforce:false}}});
  assert.equal(report.loop.position.pass,true);
  assert.equal(report.loop.outgoingVelocity.pass,false);
  assert.equal(report.loop.pass,false);
});

test('cold native scenes match the delivered picture; a stateful renderer fails a cold seek',async t=>{
  const dir=workspace(t), sceneFile=join(dir,'scene.json');
  writeFileSync(sceneFile,JSON.stringify({version:1,width:128,height:96,duration:1,fps:24,background:'#213944',
    layers:[{id:'marker',type:'circle',radius:12,fill:'#f1b585',x:[{at:0,value:15},{at:1,value:110}],y:48}]}));
  const factory=()=>loadMotionScene(sceneFile);
  const scene=await factory(),good=join(dir,'native.mp4');
  await encodeRgbaFrames(scene,good);
  const ok=await reviewFilm(good,dir,scene,{review:{coldSeek:{times:[0,.25,.9]}}},factory);
  assert.ok(ok.coldSeek.samples.every(s=>s.repeatable && s.pass));
  const stateful=objectFilm('stateful'), bad=join(dir,'stateful.mp4');
  await encodeRgbaFrames(stateful,bad);
  const report=await reviewFilm(bad,dir,stateful,{review:{coldSeek:{times:[1.2],enforce:false}}},()=>objectFilm('stateful'));
  assert.equal(report.coldSeek.pass,false);
  assert.ok(report.coldSeek.samples[0].tilePeak>report.coldSeek.tileLimit);
  assert.equal(report.coldSeek.samples[0].repeatable,false);
  await assert.rejects(reviewFilm(bad,dir,stateful,{review:{coldSeek:true}},()=>objectFilm('stateful')),/differs on seek/);
  const ordinary=await reviewFilm(bad,dir,stateful,{});
  assert.equal(ordinary.loop,undefined);
  assert.equal(ordinary.coldSeek,undefined);
});
