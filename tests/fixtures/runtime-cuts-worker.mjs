// One engine per command. Keep verification and playback outside the timed run.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {digest,ff,json,probe,run} from '../../src/common.mjs';
import {ReviewStore} from '../../src/review-engine.mjs';
import {prepareStream} from '../../src/review-stream.mjs';
import {identity} from './runtime-identity.mjs';

const [action,mode,rate,root] = process.argv.slice(2);
const fps = Number(rate), project = 'wheel', version = 'v1', full = mode==='full';
const seconds = full ? 600 : 15, frames = fps*seconds;
const video = join(root,'movie.mp4'), transcript = json(join(root,'transcript.json'));
const storeDir = join(root,'store'), store = new ReviewStore(storeDir);

async function register() {
  const {manifest} = await store.registerCut({project,root,video,version,transcript});
  const stream = await prepareStream(store,project,version);
  assert.equal(stream.stream_for,version);
  assert.deepEqual([stream.width,stream.height,stream.fps],[960,540,fps]);
  return {master:manifest.video_sha256,proxy:stream.video_sha256};
}

function audioTrack(file,width,height) {
  const [v,a] = probe(file).streams;
  assert.deepEqual([v.codec_name,v.width,v.height,v.r_frame_rate,Number(v.nb_frames)],
    ['h264',width,height,fps+'/1',frames]);
  assert.deepEqual([a.codec_name,Number(a.sample_rate)],['aac',48000]);
  assert.ok(Math.abs(a.duration-seconds)<=1024/48000);
  const pts = run('ffprobe',['-v','error','-select_streams','V:0','-show_entries','packet=pts_time',
    '-of','csv=p=0',file]).trim().split('\n').map(Number).sort((a,b)=>a-b);
  assert.equal(pts.length,frames);
  assert.ok(pts.every((time,i)=>Math.abs(time*fps-i)<0.001));
  const hash = ff(['-xerror','-threads','2','-i',file,'-map','0:a:0','-f','hash','-hash','sha256','pipe:1']);
  assert.match(hash.trim(),/^SHA256=[a-f0-9]{64}$/);
  return hash.trim();
}

async function playback(path) {
  const {startReviewServer} = await import('../../src/review-server.mjs');
  const {launchLocalBrowser} = await import('../../src/webplate.mjs');
  const {server,url} = await startReviewServer({storeDir,port:0});
  let browser;
  try {
    browser = await launchLocalBrowser();
    const page = await browser.newPage();
    let failed = false;
    page.on('pageerror',()=>{failed=true;});
    await page.route('**/*',route=>{
      if (route.request().url().startsWith(url)) return route.continue();
      failed = true;
      return route.abort();
    });
    await page.goto(url+'?project='+project);
    await page.selectOption('#quality','stream');
    await page.waitForFunction(path=>{
      const v = document.querySelector('video');
      return v.currentSrc && new URL(v.currentSrc).searchParams.get('path')===path && v.readyState>=2 && !v.seeking;
    },path);
    const span = full ? 3 : 0.5;
    let dropped = 0, total = 0, playbackSeconds = 0;
    for (const start of [0.25,seconds/2,seconds-4]) {
      const before = await page.evaluate(async start=>{
        const v = document.querySelector('video');
        v.pause();
        await new Promise(resolve=>{
          v.addEventListener('seeked',resolve,{once:true});
          v.currentTime = start;
        });
        const q = v.getVideoPlaybackQuality(), time = v.currentTime;
        await v.play();
        return {total:q.totalVideoFrames,dropped:q.droppedVideoFrames,time};
      },start);
      assert.ok(Math.abs(before.time-start)<0.005);
      await page.waitForFunction(end=>document.querySelector('video').currentTime>=end,
        before.time+span,{timeout:15000});
      const after = await page.evaluate(path=>{
        const v = document.querySelector('video');
        if (v.error || v.paused || v.seeking || v.playbackRate!==1 ||
            v.videoWidth!==960 || v.videoHeight!==540 || document.querySelector('#quality').value!=='stream' ||
            new URL(v.currentSrc).searchParams.get('path')!==path) throw Error('Playback interrupted');
        v.pause();
        const q = v.getVideoPlaybackQuality();
        return {total:q.totalVideoFrames,dropped:q.droppedVideoFrames,time:v.currentTime};
      },path);
      const n = after.total-before.total, lost = after.dropped-before.dropped;
      assert.ok(n>=Math.floor(span*fps*0.9) && lost>=0 && lost<n && !failed);
      assert.ok(after.time-before.time>=span);
      dropped += lost;
      total += n;
      playbackSeconds += after.time-before.time;
    }
    return {total,dropped,playbackSeconds};
  } finally {
    try { await browser?.close(); }
    finally { await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}); }
  }
}

async function verify() {
  const state = store.getState(project), {manifest} = state;
  assert.equal(state.version,version);
  assert.equal(manifest.render.frame_count,frames);
  assert.ok(manifest.render.has_audio && state.waveform.peaks.some(p=>p>0));
  assert.deepEqual(manifest.transcript,transcript);
  const stream = state.project.versions.find(v=>v.stream_for===version);
  const proxy = store.resolveMediaPath(project,stream.video_rel);
  assert.equal(proxy,join(root,'review/versions/v1-stream/stream.mp4'));
  const audio = digest(audioTrack(video,full?3840:1280,full?2160:720),audioTrack(proxy,960,540));
  // Hash the full media bytes and a checksum of every decoded YUV picture.
  const rows = ff(['-xerror','-threads','3','-i',proxy,'-map','0:v:0','-threads','2',
    '-fps_mode','passthrough','-f','framecrc','pipe:1']).trim().split('\n').filter(row=>!row.startsWith('#'));
  assert.equal(rows.length,frames);
  assert.ok(rows.every((row,i)=>{
    const [,dts,pts,duration,size] = row.split(',').map(Number);
    return dts===i && pts===i && duration===1 && size===960*540*1.5;
  }));
  const picture = digest(manifest.video_sha256,stream.video_sha256,rows,transcript);
  return {frames,picture,audio,...await playback(stream.video_rel)};
}

assert.ok(['register','verify'].includes(action));
const report = action==='register' ? await register() : await verify();
console.log(JSON.stringify({identity:identity(),...report}));
