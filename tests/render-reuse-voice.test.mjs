import assert from 'node:assert/strict';
import {copyFileSync, writeFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ROOT, json, write} from '../src/common.mjs';
import {inspectBundle} from '../src/integrity.mjs';
import {render} from '../src/render.mjs';

// The offline worker and the actual component append to one log. The order
// of requests and paints matters even if a failed attempt publishes no film.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-voice-reuse-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const channel = join(dir,'channel'), out = join(dir,'out'), cache = join(dir,'cache');
  const log = join(dir,'events'), fail = join(dir,'fail');
  const worker = join(dir,'worker.mjs'), voiceWorker = join(dir,'voice.json');
  const brand = json(join(ROOT,'tests/fixtures/studio.json'));
  const e = {id:'marks',title:'Two marks',question:'Which mark moves?',format:'short',
    sources:[{id:'ruler',title:'Ruler',url:'https://example.org/ruler',locator:'fixture',support:'Two marks.'}],
    shots:['one','two'].map((id,index) => ({id,heading:id,voice:id+'.',direction:'Show the mark.',
      component:'mark',params:{id,x:300+index*300},refs:['ruler'],motion:0,lead:.1,hold:.1}))};
  write(join(channel,'brand.json'),brand);
  write(join(channel,'components','mark.mjs'),`import {appendFileSync,existsSync} from 'node:fs';
    export default function draw(c,{params}) {
      appendFileSync(${JSON.stringify(log)},'draw '+params.id+'\\n');
      if (existsSync(${JSON.stringify(fail)})) throw Error('Broken picture');
      c.fillRect(params.x,320,40,100);
    }`);
  write(worker,`import {appendFileSync,writeFileSync} from 'node:fs';
    import {createInterface} from 'node:readline';
    import {wav} from ${JSON.stringify(new URL('../src/speech.mjs',import.meta.url).href)};
    for await (const line of createInterface({input:process.stdin})) {
      const {text,output} = JSON.parse(line);
      appendFileSync(${JSON.stringify(log)},'voice '+text+'\\n');
      const samples = Buffer.alloc(2*12000);
      const step = text === 'one.' ? 0.1 : text === 'two.' ? 0.2 : 0.3;
      for (let i=0;i<12000;i++) samples.writeInt16LE(Math.round(4000*Math.sin(i*step)),2*i);
      writeFileSync(output,wav(samples));
      console.log(JSON.stringify({ok:true}));
    }`);
  write(voiceWorker,{version:'offline',command:[process.execPath,worker]});
  const build = approveVoice => {
    write(join(channel,'episodes','marks.json'),e);
    return render({channel,e,brand,cache,out,voiceWorker,approveVoice,quiet:true,trackDefinitions:true});
  };
  // Only this disposable worker is approved by the fixture. A verified hit
  // never asks for approval. An unknown result always fails this test.
  const run = async () => {
    try{return await build();}
    catch(error){
      const approval=error.message.match(/^Check provider history and cost.*--approve-voice ([a-f0-9]{64})$/);
      if(!approval)throw error;
      return build(approval[1]);
    }
  };
  const events = () => readFileSync(log,'utf8').trim().split('\n');
  const shots = join(cache,'shots');
  const clearShots = () => {
    for (const name of readdirSync(shots)) rmSync(join(shots,name));
  };
  return {run,build,events,fail,shots,clearShots,e,cache};
}

function checkLaterMiss(log,request) {
  assert.deepEqual(log.filter(row => row.startsWith('voice ')),[request]);
  assert.equal(log[0],'draw one');
  assert.ok(log.lastIndexOf('draw one') < log.indexOf(request));
  assert.ok(log.indexOf(request) < log.indexOf('draw two'));
}

test('07-C · a failed first picture stops uncached speech for later shots, including on retry', async t => {
  const {run,events,fail} = fixture(t);
  write(fail,'stop');
  await assert.rejects(run(),/Broken picture/);
  assert.deepEqual(events(),['voice one.','draw one']);
  // Only the first sentence is cached. A lookup must not spend on the second.
  await assert.rejects(run(),/Broken picture/);
  assert.deepEqual(events(),['voice one.','draw one','draw one']);
  rmSync(fail);
  const bundle = await run();
  assert.equal(inspectBundle(bundle).narration,'custom worker');
  checkLaterMiss(events().slice(3),'voice two.');
});

test('07-C · cached speech and a verified film skip both drawing and new worker requests', async t => {
  const {run,events,shots,clearShots} = fixture(t);
  const bundle = await run(), movie = join(bundle,'film.mp4');
  const before = statSync(movie,{bigint:true}), initial = events();
  assert.deepEqual(initial.filter(row => row.startsWith('voice ')),['voice one.','voice two.']);
  assert.ok(initial.includes('draw one') && initial.includes('draw two'));
  clearShots();
  assert.equal(await run(),bundle);
  assert.deepEqual(events(),initial);
  assert.deepEqual(readdirSync(shots),[]);
  const after = statSync(movie,{bigint:true});
  assert.equal(after.ino,before.ino);
  assert.equal(after.ctimeNs,before.ctimeNs);
  assert.equal(inspectBundle(bundle).narration,'custom worker');
});

test('07-C · an edit to the second voice after a proof waits for the first draw and sends one new request', async t => {
  const {run,events,fail,clearShots,e} = fixture(t);
  const first = await run(), initial = events();
  clearShots();
  e.shots[1].voice = 'three.';
  write(fail,'stop');
  await assert.rejects(run(),/Broken picture/);
  assert.deepEqual(events(),[...initial,'draw one']);
  rmSync(fail);
  const second = await run();
  assert.notEqual(second,first);
  assert.equal(inspectBundle(first).narration,'custom worker');
  assert.equal(inspectBundle(second).narration,'custom worker');
  checkLaterMiss(events().slice(initial.length+1),'voice three.');
});

test('10-G · swapped worker takes cannot replace a verified film or trigger a new request',async t=>{
  const {run,build,cache,events}=fixture(t),bundle=await run(),initial=events();
  const directory=join(cache,'voice');
  const [one,two]=readdirSync(directory).filter(name=>name.endsWith('.wav')).map(name=>join(directory,name));
  const original=readFileSync(one),other=readFileSync(two);
  assert.notDeepEqual(original,other);
  const movie=join(bundle,'film.mp4'),before=statSync(movie,{bigint:true});
  copyFileSync(two,one);
  await assert.rejects(build(),/verify voice take/i);
  assert.deepEqual(readFileSync(one),other);
  assert.deepEqual(events(),initial);
  assert.equal(inspectBundle(bundle).narration,'custom worker');
  writeFileSync(one,original);
  assert.equal(await build(),bundle);
  assert.deepEqual(events(),initial);
  assert.equal(statSync(movie,{bigint:true}).ctimeNs,before.ctimeNs);
});
