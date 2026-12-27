// Selected-engine process. All tool output stays in the disposable trial.
import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT, digest, ff, json, run, treeHash, write} from '../../src/common.mjs';
import {render} from '../../src/render.mjs';

const [mode,dir,approveVoice]=process.argv.slice(2);
const channel=join(dir,'channel'), cache=join(dir,'cache');
const brand=json(join(channel,'brand.json')), e=json(join(channel,'episodes/mark.json'));
const voiceWorker=join(dir,'voice.json');
const build=out=>render({channel,brand,e,voiceWorker,approveVoice,cache,out:join(dir,out),
  trackDefinitions:true,quiet:true,subs:'both'});
const draws=()=>statSync('draws').size;

function decoded(bundle) {
  const movie=join(bundle,'film.mp4'), input=['-xerror','-threads','2','-i',movie];
  const frames=ff([...input,'-map','0:v:0','-pix_fmt','rgb24','-f','framehash','-hash','sha256','pipe:1'])
    .trim().split('\n').filter(line=>!line.startsWith('#'));
  assert.equal(frames.length,30);
  for (const frame of frames) assert.match(frame,/, [a-f0-9]{64}$/);
  const audio=ff([...input,'-map','0:a:0','-f','hash','-hash','sha256','pipe:1']).trim();
  assert.match(audio,/^SHA256=[a-f0-9]{64}$/);
  return {pictures:digest(frames),frames:frames.length,audio};
}

function inputs() {
  const lock=json(join(ROOT,'package-lock.json'));
  function installed(name) {
    const key='node_modules/'+name;
    const {version}=json(join(ROOT,key,'package.json'));
    assert.equal(version,lock.packages[key].version);
    return version;
  }
  const version=tool=>run(tool,['-version']).split('\n')[0];
  const tools={ffmpeg:version('ffmpeg'),ffprobe:version('ffprobe'),
    canvas:installed('@napi-rs/canvas'),playwright:installed('playwright-core')};
  return {source:treeHash(join(ROOT,'src')),fonts:treeHash(join(ROOT,'assets/fonts')),
    lock:digest(lock),worker:digest(json(voiceWorker)),tools};
}

if (mode==='plan') {
  let approval;
  await assert.rejects(build('out'),error=>{
    approval=error.message.match(/--approve-voice ([a-f0-9]{64})/)?.[1];
    return !!approval;
  });
  console.log(JSON.stringify({approval}));
} else if (mode==='damaged') {
  await assert.rejects(build('out'),/cannot verify voice take/i);
  console.log(JSON.stringify({refused:true}));
} else {
  if (mode==='repair') {
    const shots=join(cache,'shots'), movies=readdirSync(shots).filter(name=>name.endsWith('.mp4'));
    assert.equal(movies.length,1);
    ff(['-f','lavfi','-i','color=red:s=720x1280:r=30:d=1','-c:v','libx264',join(shots,movies[0])]);
  }
  const before=draws();
  const bundle=await build(['cold','warm','cross'].includes(mode)?'out':mode);
  const result={bundle,inputs:inputs(),decoded:decoded(bundle),draws:draws()-before};
  if (mode==='repair') {
    // The repair loaded both modules. Change the entry, then its imported
    // helper without exiting. Compare the entry edit with a fresh process.
    const component=join(channel,'components/mark.mjs'), helper=join(channel,'components/offset.mjs');
    write(component,readFileSync(component,'utf8').replace('x+0','x+480'));
    const start=draws(), edited=await build('edited');
    result.edited={bundle:edited,decoded:decoded(edited),draws:draws()-start};
    const old=readFileSync(helper,'utf8');
    write(helper,'export const x=280;');
    await assert.rejects(build('edited'),/module.*changed.*restart/i);
    assert.equal(draws(),start+result.edited.draws);
    write(helper,old);
  }
  console.log(JSON.stringify(result));
}
