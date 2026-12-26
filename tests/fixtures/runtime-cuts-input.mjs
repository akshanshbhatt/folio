// Build one reusable source outside the measured registration runs.
// Share only these verified input movies, never a registry or proxy.
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, realpathSync, symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT, ff, json, probe, write} from '../../src/common.mjs';
import {identity} from './runtime-identity.mjs';

const [dir,mode] = process.argv.slice(2);
assert.ok(['full','excerpt'].includes(mode));
const full = mode==='full', cycles = full ? 40 : 1;
const recipe = mkdtempSync(join(dir,'source '));
for (const name of ['src','adapters','assets/fonts','channels/starter','tools/kokoro_voice.py','package-lock.json']) {
  cpSync(realpathSync(join(ROOT,name)),join(recipe,name),{recursive:true});
}
symlinkSync(realpathSync(join(ROOT,'node_modules')),join(recipe,'node_modules'),'dir');
// As in the cold-media check, keep the renderer's pipe under the trial
// process group so an interrupted fixture build cannot strand FFmpeg.
const pipe = join(recipe,'src/ffmpeg-pipe.mjs'), source = readFileSync(pipe,'utf8');
const marker = "const detached = process.platform !== 'win32';";
assert.equal(source.split(marker).length,2);
write(pipe,source.replace(marker,'const detached = false;'));
const {shotProof} = await import(pathToFileURL(join(recipe,'src/proof.mjs')).href);

const channel = join(recipe,'channels/starter'), episodeId = 'rolling-wheel', shotId = 'fixed-axle';
const file = join(channel,'episodes',episodeId+'.json'), episode = json(file);
const recordings = join(channel,'reference-takes'), voice = join(recordings,episodeId,shotId+'.wav');
const shot = episode.shots.find(item=>item.id===shotId);
const width = full ? 3840 : 1280, height = full ? 2160 : 720;
episode.studio = {schema:1,width,height};
shot.hold = 15 - (shot.lead ?? 0.12) - Number(probe(voice).format.duration);
assert.ok(shot.hold>0);
write(file,episode);
const bundle = await shotProof({channel,episodeId,shotId,format:'long',profile:'master',subs:'both',
  recordings,quiet:true,out:join(dir,'renders'),cache:join(dir,'cache')});
const {shots,captions} = json(join(bundle,'timeline.json'));
assert.equal(shots[0].frames,900);
assert.equal(captions.map(c=>c.text).join(' '),shot.voice);
assert.deepEqual(shots[0].actions.map(a=>a.type),['pan','zoom','reveal']);
const transcript = Array.from({length:cycles},(_,i)=>captions.map(cue=>({
  t0:cue.start+i*15,t1:cue.end+i*15,text:cue.text,
}))).flat();
write(join(dir,'transcript.json'),transcript);

// Keep the audio separate until the final mux. Repeating AAC packets
// would introduce padding between cycles and move the narration.
const movie = join(bundle,'film.mp4'), track = join(bundle,'narration.wav');
const input = ['-threads','3','-i',movie,'-an'];
for (const fps of [30,60]) {
  const cycle = join(dir,fps+'fps.mp4');
  const codec = fps===60 ? ['-c:v','copy'] : ['-vf',"select='not(mod(n,2))',setpts=N/(30*TB)",
    '-r','30','-c:v','libx264','-threads','4','-preset','veryfast','-crf','17'];
  ff([...input,...codec,cycle]);
  const loop = ['-stream_loop',String(cycles-1),'-i'];
  ff([...loop,cycle,...loop,track,'-map','0:v:0','-map','1:a:0','-c:v','copy',
    '-c:a','aac','-ar','48000','-b:a','128k','-movflags','+faststart',join(dir,'cut'+fps+'.mp4')]);
}

console.log(JSON.stringify({identity:identity()}));
