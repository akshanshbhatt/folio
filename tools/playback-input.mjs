// Disposable playback fixtures. Encode only one four-second group of pictures.
// Verification and setup finish before opening the player.
import assert from 'node:assert/strict';
import {lstatSync, mkdirSync, readdirSync, realpathSync} from 'node:fs';
import {join} from 'node:path';
import {probe, run} from '../src/common.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {prepareStream} from '../src/review-stream.mjs';

const cycle = 4;
const encode = args => run('ffmpeg',['-nostdin','-v','error','-n','-filter_threads','2',...args],
  {timeout:120000,killSignal:'SIGKILL'});

function check({file,width,height,quality},fps,seconds) {
  const [video,audio] = probe(file).streams;
  assert.deepEqual([video.codec_name,video.width,video.height,video.r_frame_rate,
    Number(video.nb_frames),Number(video.duration)],['h264',width,height,fps+'/1',fps*seconds,seconds]);
  assert.deepEqual([audio.codec_name,Number(audio.sample_rate)],['aac',48000]);
  assert.ok(Math.abs(Number(audio.duration)-seconds)<=1024/48000);
  // Check presentation order rather than packet order across loop points.
  const records = run('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
    'packet=pts,flags','-of','csv=p=0',file]).trim().split('\n').map(row=>{
    const [pts,flags] = row.split(',');
    return {pts:Number(pts),key:flags.includes('K')};
  }).sort((a,b)=>a.pts-b.pts);
  const [num,den] = video.time_base.split('/').map(Number);
  assert.equal(records.length,fps*seconds);
  let last = -Infinity;
  records.forEach(({pts,key},i)=>{
    assert.equal(pts*num*fps,i*den,'Incorrect playback timestamp');
    if (quality==='original') assert.equal(key,i%(cycle*fps)===0,'Unexpected 4K keyframe');
    if (key) last=i;
    assert.ok(i-last < fps*(quality==='original'?cycle:1),'Missing playback keyframe');
  });
}

export async function makePlaybackInput(dir,fps,seconds=600,{includeProxy=true}={}) {
  assert.ok([30,60].includes(fps) && seconds>=cycle && seconds<=600 &&
    Number.isInteger(seconds) && seconds%cycle===0);
  assert.ok(lstatSync(dir).isDirectory() && readdirSync(dir).length===0);
  const root = realpathSync(dir);
  const work = join(root,'cycle');
  mkdirSync(work,{mode:0o700});
  const video = join(work,'chart.mp4');
  // Eight high-contrast cells encode the frame within this cycle, MSB first.
  const bars = Array.from({length:8},(_,i)=>
    `drawbox=x=${480*i}:y=0:w=480:h=270:c=white:t=fill:enable='bitand(n,${128>>i})'`);
  encode(['-f','lavfi','-i',`testsrc=size=320x180:rate=${fps}:duration=${cycle}`,
    '-vf',['scale=3840:2160:flags=neighbor','format=yuv420p','drawbox=w=iw:h=270:c=black:t=fill',...bars].join(','),
    '-c:v','libx264','-threads','4','-preset','ultrafast','-crf','24',
    '-g',String(cycle*fps),'-sc_threshold','0',video]);
  const sources = [['original',video,3840,2160]];
  if (includeProxy) {
    const store = new ReviewStore(join(work,'store'));
    store.registerVersion({root:work,project:'chart',version:'v1',video});
    const stream = await prepareStream(store,'chart','v1');
    sources.push(['proxy',store.resolveMediaPath('chart',stream.video_rel),960,540]);
  }
  const cuts = [];
  for (const [quality,source,width,height] of sources) {
    const file = join(root,quality+'.mp4');
    // Repeating AAC packets introduces encoder padding at each cycle.
    encode(['-stream_loop',String(seconds/cycle-1),'-i',source,
      '-f','lavfi','-i',`anullsrc=r=48000:cl=stereo:d=${seconds}`,
      '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-movflags','+faststart',file]);
    const cut = {quality,file,width,height};
    check(cut,fps,seconds);
    cuts.push(cut);
  }
  return cuts;
}
