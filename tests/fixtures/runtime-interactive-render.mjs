// One live 720p shot. Stop accepting new frames only after the editor has
// finished, then drain the encoder and check the resulting movie.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {appendFileSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {ROOT,ff,json,probe} from '../../src/common.mjs';
import {stage} from '../../src/stage.mjs';
import {identity} from './runtime-identity.mjs';

const [dir,parent] = process.argv.slice(2);
const width = 1280, height = 720;
const frame = stage({
  width,height,brand:json(join(ROOT,'channels/starter/brand.json')),
  shot:{id:'orbit'},e:{format:'hd'},duration:180,
  draw(ctx,{time,theme}) {
    ctx.fillStyle=theme.ink;
    ctx.beginPath();
    ctx.arc(500+250*Math.cos(time),410+250*Math.sin(time),48,0,2*Math.PI);
    ctx.fill();
  },
});
const movie = join(dir,'orbit.mp4');
const encoder = spawn('ffmpeg',['-nostdin','-loglevel','error','-n','-f','rawvideo',
  '-pix_fmt','rgba','-s','1280x720','-framerate','30','-i','pipe:0','-an',
  '-c:v','libx264','-preset','veryfast','-crf','18','-threads','4','-pix_fmt','yuv420p',movie],
  {stdio:['pipe','ignore','ignore']});
const closed = once(encoder,'close');
let frames = 0;
const deadline = performance.now()+150000;
try {
  while (!existsSync(join(dir,'finish'))) {
    assert.ok(performance.now()<deadline && process.ppid===Number(parent));
    const pixels = frame(frames/30).data();
    await new Promise((resolve,reject)=>encoder.stdin.write(pixels,err=>err?reject(err):resolve()));
    if (++frames%8===0) appendFileSync(join(dir,'progress'),'.');
  }
  encoder.stdin.end();
  assert.equal((await closed)[0],0);
} finally {
  if (encoder.exitCode===null && encoder.signalCode===null) encoder.kill('SIGKILL');
}
const [video] = probe(movie).streams;
assert.equal(Number(video.nb_frames),frames);
ff(['-xerror','-threads','2','-i',movie,'-f','null','-']);
writeFileSync(join(dir,'render.json'),JSON.stringify({...identity(),frames}),{flag:'wx'});
