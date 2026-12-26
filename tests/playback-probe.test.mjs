import test from 'node:test';
import assert from 'node:assert/strict';
import {seekFrame,playWindow} from '../tools/playback-probe.mjs';

const spec = {fps:60,width:960,height:540,path:'a clip.mp4',frame:287,seconds:2};

function fake(ordinal=47) {
  const counters = {totalVideoFrames:30,droppedVideoFrames:3};
  const video = Object.assign(new EventTarget(),{
    currentSrc:'http://localhost/review-media/demo?path=a%20clip.mp4',videoWidth:960,videoHeight:540,
    paused:true,seeking:false,readyState:4,playbackRate:1,currentTime:spec.frame/spec.fps,duration:600,
    getVideoPlaybackQuality:()=>({...counters}),
    requestVideoFrameCallback(fn) { callback=fn; return 0; },
    cancelVideoFrameCallback(id) { assert.equal(id,0); callback=null; },
    async play(){ video.paused=false; },
    pause(){ video.paused=true; },
  });
  let callback,timer,poll,now=0;
  const data = new Uint8ClampedArray(spec.width*4);
  for (let i=0;i<8;i++) if (ordinal & (128>>i)) data[(60+120*i)*4]=255;
  const document = Object.assign(new EventTarget(),{
    hidden:false,querySelector:()=>video,
    createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({data})})}),
  });
  const env = {
    document, performance:{now:()=>now},
    setTimeout(fn){assert.ok(!timer);timer=fn;return 1;},clearTimeout(){timer=null;},
    setInterval(fn){poll=fn;return 2;},clearInterval(){poll=null;},
  };
  return {
    env,video,counters,
    present(frame){const fn=callback;callback=null;fn(0,{mediaTime:frame/spec.fps});},
    finish(){video.dispatchEvent(new Event('seeked'));},
    expire(){timer();},
    advance(seconds,total,dropped,wall=seconds){
      now+=wall*1000;
      video.currentTime+=seconds;
      counters.totalVideoFrames+=total;
      counters.droppedVideoFrames+=dropped;
      poll?.();
    },
    clean(){assert.ok(!callback && !timer && !poll && video.paused);},
  };
}

test('07-F · both seek signals must agree with the ordinal after a stale presentation', async()=>{
  for (const first of [true,false]) {
    const f=fake(), sample=seekFrame(spec,f.env);
    f.present(40);
    if (first) f.finish();
    f.present(287);
    if (!first) f.finish();
    const result=await sample;
    assert.equal(result.frame,287);
    assert.ok(result.ms>=0 && result.errorMs<=0.5);
    f.clean();
  }
});

test('07-F · wrong pixels, replacement, missing callback and timeout cannot pass a seek',async()=>{
  for (const fault of ['pixels','source','timeout','unsupported']) {
    const f=fake(fault==='pixels'?46:47);
    if (fault==='unsupported') delete f.video.requestVideoFrameCallback;
    const sample=seekFrame(spec,f.env);
    if (fault==='timeout') f.expire();
    else if (fault!=='unsupported') {
      f.present(287);
      if (fault==='source') f.video.currentSrc+='&other=1';
      f.finish();
    }
    await assert.rejects(sample,fault==='pixels'?/Frame mismatch/:/Seek|Unsupported/);
    f.clean();
  }
});

test('07-F · repeating pixels cannot hide a different settled or starting frame',async()=>{
  const f=fake(), sample=seekFrame(spec,f.env);
  f.present(287);
  f.video.currentTime+=4;
  f.finish();
  await assert.rejects(sample,/Frame mismatch/);
  const play=playWindow(spec,f.env);
  f.advance(2,120,0);
  await assert.rejects(play,/Playback interrupted/);
  f.clean();
});

test('07-F · reject a recovered wait, clock drift or transient counter reset',async()=>{
  for (const fault of ['wait','drift','reset']) {
    const f=fake(), sample=playWindow(spec,f.env);
    f.video.dispatchEvent(new Event('playing'));
    f.advance(1,60,0);
    if (fault==='wait') {
      f.video.dispatchEvent(new Event('waiting'));
      f.video.dispatchEvent(new Event('playing'));
    }
    if (fault==='reset') f.advance(0,-90,-3);
    f.advance(1,fault==='reset'?150:60,fault==='reset'?3:0,fault==='drift'?9:1);
    await assert.rejects(sample,/Playback/,fault);
    f.clean();
  }
});

test('07-F · count dropped frames once and accept a complete EOF sample',async()=>{
  for (const seconds of [2,600]) {
    const f=fake();
    f.video.currentTime=0;
    const sample=playWindow({...spec,frame:0,seconds},f.env);
    await Promise.resolve();
    for (let i=0;i<seconds-1;i++) f.advance(1,60,0);
    if (seconds===600) Object.assign(f.video,{ended:true,paused:true});
    f.advance(1,60,8);
    assert.deepEqual(await sample,{total:seconds*60,dropped:8,seconds,wallMs:seconds*1000});
    f.clean();
  }
});

test('07-F · sustained checkpoints never pause or seek and require real EOF',async()=>{
  const f=fake();
  let starts=0, readings=0;
  f.video.play=async()=>{starts++; f.video.paused=false;};
  f.env.sampleRenderer=()=>{readings++;};
  f.video.currentTime=0.0001;
  const sample=playWindow({...spec,frame:0,seconds:600,checkpointSeconds:60},f.env);
  for(let s=1;s<=599;s++) {
    f.advance(1,60,s===420?15:0);
    assert.equal(f.video.paused,false);
  }
  f.advance(0.9999,60,0);
  assert.equal(readings,9);
  assert.equal(starts,1);
  assert.equal(f.video.currentTime,600);
  Object.assign(f.video,{ended:true,paused:true});
  f.video.dispatchEvent(new Event('ended'));
  const result=await sample;
  assert.equal(result.ended,true);
  assert.equal(result.checkpoints.length,9);
  assert.equal(result.checkpoints[5].dropped,0);
  assert.equal(result.checkpoints[6].dropped,15);
  assert.equal(result.total,36000);
  f.clean();
});

test('07-F · a queued pause cannot hide behind a fast restart',async()=>{
  const f=fake(), sample=playWindow(spec,f.env);
  f.advance(1,60,0);
  f.video.pause();
  await f.video.play();
  f.video.dispatchEvent(new Event('pause'));
  f.advance(1,60,0);
  await assert.rejects(sample,/Playback interrupted/);
  f.clean();
});

test('07-E · missing or failed renderer callbacks leave media measurements intact',async()=>{
  for (const callback of [undefined,()=>{throw Error('unavailable');},async()=>{throw Error('disconnected');}]) {
    const f=fake();
    f.video.currentTime=0;
    f.env.sampleRenderer=callback;
    const sample=playWindow({...spec,frame:0,checkpointSeconds:1},f.env);
    f.advance(1,60,0);
    Object.assign(f.video,{ended:true,paused:true});
    f.advance(1,60,0);
    const result=await sample;
    assert.equal(result.total,120);
    assert.equal(result.checkpoints.length,1);
    f.clean();
  }
});

test('07-F · a reset, bad counts, hidden page, source change, stall or early end invalidates playback',async()=>{
  for (const fault of ['reset','excess','missing','hidden','source','stall','early']) {
    const f=fake(), sample=playWindow(spec,f.env);
    await Promise.resolve();
    if (fault==='hidden') f.env.document.hidden=true;
    if (fault==='source') f.video.currentSrc='http://localhost/?path=Private';
    if (fault==='early') Object.assign(f.video,{ended:true,paused:true});
    if (fault==='stall') f.expire();
    else f.advance(fault==='early'?1:2,fault==='reset'?-1:fault==='missing'?70:120,fault==='excess'?121:2);
    await assert.rejects(sample,/Playback|Counter/);
    f.clean();
  }
});

test('07-F · reject missing or dishonest counters and sanitize player failures', async()=>{
  for (const fault of ['missing','invalid','rejected']) {
    const f=fake();
    if (fault==='missing') delete f.video.getVideoPlaybackQuality;
    if (fault==='invalid') f.counters.totalVideoFrames=-1;
    if (fault==='rejected') f.video.play=async()=>{throw Error('Private media URL');};
    const sample=playWindow(spec,f.env);
    if (fault==='invalid') f.advance(2,120,0);
    await assert.rejects(sample,e=>e.message.startsWith('Playback') && !e.message.includes('Private'));
    f.clean();
  }
});
