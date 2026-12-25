import test from 'node:test';
import assert from 'node:assert/strict';
import fs, {existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join, dirname, sep} from 'node:path';
import {hostname, tmpdir} from 'node:os';
import {ROOT, ff, json, write, treeHash} from '../src/common.mjs';
import {inspectBundle, sealBundle} from '../src/integrity.mjs';
import {render, verifyMovie} from '../src/render.mjs';
import {wav} from '../src/speech.mjs';

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'folio-reuse-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cache=join(dir,'cache'), channel=join(dir,'channel'), recordings=join(dir,'takes'), out=join(dir,'out');
  const brand=json(join(ROOT,'tests/fixtures/studio.json'));
  const e={id:'switch',title:'Switch',question:'Which switch?',format:'short',
    sources:[{id:'switch',title:'Switch',url:'https://example.org/switch',locator:'Test',support:'Right'}],
    shots:[{id:'light',heading:'Switch',voice:'On the right.',direction:'Show the lamp.',
      component:'lamp',refs:['switch'],motion:0,lead:0,hold:0}]};
  const component=join(channel,'components/lamp.mjs');
  write(component,'export default c=>c.fillRect(120,120,90,90)');
  write(join(channel,'brand.json'),brand);
  write(join(channel,'episodes/switch.json'),e);
  const base=join(recordings,'switch/light'), audio=base+'.wav', timing=base+'.json';
  mkdirSync(dirname(base),{recursive:true});
  function tone(hz){
    const data=Buffer.alloc(48000);
    for(let i=0;i<24000;i++)data.writeInt16LE(Math.round(4100*Math.sin(i*hz*2*Math.PI/24000)),2*i);
    return wav(data);
  }
  writeFileSync(audio,tone(440));
  const events=[];
  const build=(settings={})=>{
    events.length=0;
    return render({channel,e,brand,out,cache,recordings,trackDefinitions:true,quiet:true,subs:'both',
      onProgress:event=>events.push(event), ...settings});
  };
  return {dir,out,cache,channel,brand,component,tone,audio,timing,events,build,shots:join(cache,'shots'),
    folder:join(out,e.id,'review')};
}

for(const warm of [false,true])test('07-C · a new component override stops a '+(warm?'hit':'miss')+' before reuse or painting',async t=>{
  const {brand,channel,build,folder,shots}=setup(t);
  brand.modules.unshift('overrides');
  mkdirSync(join(channel,'overrides'));
  write(join(channel,'brand.json'),brand);
  if(warm)await build();
  rmSync(shots,{recursive:true,force:true});
  const latest=join(folder,'latest.json');
  write(latest,{revision:'previous'});
  await assert.rejects(build({onProgress:({phase})=>{
    if(phase==='checking-cache')write(join(channel,'overrides/lamp.mjs'),'throw Error("Unexpected import")');
  }}),/component.*changed/i);
  assert.equal(json(latest).revision,'previous');
  assert.ok(!existsSync(shots));
});

test('07-C · editing a component between renders in one process changes the actual picture',async t=>{
  const {build,component}=setup(t);
  const first=await build();
  write(component,'export default c=>{c.fillStyle="red";c.fillRect(80,200,720,500)}');
  const next=await build();
  assert.notEqual(next,first);
  assert.notDeepEqual(readFileSync(join(next,'film.mp4')),readFileSync(join(first,'film.mp4')));
  assert.equal(await build(),next);
});

test('07-C · an imported helper cannot paint an older picture under its new key in the same process',async t=>{
  const {build,component,folder}=setup(t);
  const helper=join(dirname(component),'helper.mjs');
  write(helper,'export const x=10');
  write(component,"import {x} from './helper.mjs'; export default c=>c.fillRect(x,120,90,90)");
  const first=await build(),before=treeHash(folder);
  write(helper,'export const x=920');
  await assert.rejects(build(),/module.*changed.*restart/i);
  assert.equal(treeHash(folder),before);
  inspectBundle(first);
});

for(const stage of ['assembling','encoding','packaging','saving'])test('07-C · a picture replaced during '+stage+' cannot become a verified cut',async t=>{
  const {build,folder,shots}=setup(t);
  let changed=false;
  await assert.rejects(build({onProgress:({phase,message})=>{
    if(stage==='saving'?!message.includes('saving the render bundle'):phase!==stage)return;
    changed=true;
    if(stage==='assembling'){
      const shot=join(shots,readdirSync(shots).find(file=>file.endsWith('.mp4')));
      ff(['-f','lavfi','-i','color=red:s=720x1280:r=30:d=1','-c:v','libx264',shot]);
    }else{
      const tmp=join(folder,readdirSync(folder).find(name=>name.startsWith('.build-')));
      if(stage==='encoding'){
        const list=join(tmp,'shots.ffconcat');
        writeFileSync(list,readFileSync(list,'utf8')+'# changed while paused\n');
      }else writeFileSync(join(tmp,'film.mp4'),'changed after decode');
    }
  }}),/changed/i);
  assert.ok(changed);
  assert.deepEqual(readdirSync(folder),[]);
});

test('07-D · cancelling while waiting for another publisher cannot advance either pointer',async t=>{
  const {build,folder}=setup(t);
  const {inputDigest}=inspectBundle(await build());
  const latest=join(folder,'latest.json'),index=join(folder,'.by-input',inputDigest+'.json');
  const lock=join(folder,'.publish.lock');
  for(const file of [latest,index])write(file,{revision:'previous'});
  let cancelled=false;
  await assert.rejects(build({
    onProgress({unit,completed}){
      if(unit!=='shots'||completed!==1)return;
      write(lock,{host:hostname(),pid:process.pid,id:'active'});
      setImmediate(()=>{cancelled=true;rmSync(lock);});
    },
    checkpoint(){
      assert.ok(!existsSync(lock)||json(lock).id==='active');
      if(cancelled)throw Error('Cancelled');
    },
  }),/cancelled/i);
  assert.ok(cancelled);
  for(const file of [latest,index])assert.equal(json(file).revision,'previous');
  assert.ok(!readdirSync(folder).some(f=>f.startsWith('.publish.lock')));
});

test('07-D · replacing scratch while paused preserves the new owner’s files',async t=>{
  const {build,folder,dir}=setup(t);
  let replacement;
  await assert.rejects(build({onProgress:({phase})=>{
    if(phase!=='packaging')return;
    const tmp=join(folder,readdirSync(folder).find(name=>name.startsWith('.build-')));
    const moved=join(dir,'moved');
    fs.renameSync(tmp,moved);
    fs.cpSync(moved,tmp,{recursive:true});
    replacement=join(tmp,'script.md');
    write(replacement,'another job');
  }}),/folder changed/i);
  assert.equal(readFileSync(replacement,'utf8'),'another job');
  assert.ok(!existsSync(join(folder,'latest.json')));
});

test('07-C · a warm verified film needs no read of a cached picture or its receipt',async t=>{
  const {build,shots}=setup(t);
  const original=await build(),reads=[];
  for(const name of ['openSync','readFileSync','lstatSync']){
    const read=fs[name];
    t.mock.method(fs,name,(file,...args)=>{
      if(file===shots||String(file).startsWith(shots+sep))reads.push(name);
      return read(file,...args);
    });
  }
  syncBuiltinESMExports();
  try{assert.equal(await build(),original);}
  finally{t.mock.restoreAll();syncBuiltinESMExports();}
  assert.deepEqual(reads,[]);
});

test('07-C · the verified film bypasses missing, damaged and unavailable shot caches',async t=>{
  const {build,events,shots}=setup(t);
  const original=await build(),before=treeHash(original);
  const shot=join(shots,readdirSync(shots).find(name=>name.endsWith('.mp4')));
  writeFileSync(shot,'damaged');
  const untouched=treeHash(shots);
  for(const state of ['damaged','missing','unavailable']){
    if(state==='missing')rmSync(shots,{recursive:true});
    if(state==='unavailable')writeFileSync(shots,'unrelated entry');
    assert.equal(await build(),original);
    assert.deepEqual(events.filter(e=>e.unit==='shots').map(e=>e.completed),[0,1]);
    assert.ok(events.some(e=>e.phase==='checking-cache'));
    assert.ok(!events.some(e=>['drawing','assembling','encoding','packaging'].includes(e.phase)),state);
    assert.equal(treeHash(original),before);
    if(state==='damaged')assert.equal(treeHash(shots),untouched);
    if(state==='missing')assert.equal(existsSync(shots),false);
    if(state==='unavailable')assert.equal(readFileSync(shots,'utf8'),'unrelated entry');
  }
});

test('07-C · a failed receipt triggers repair once and a later hit follows the repair index',async t=>{
  const {build,events,shots}=setup(t);
  const original=await build();
  const old=inspectBundle(original);
  writeFileSync(join(original,'film.mp4'),'damaged');
  rmSync(shots,{recursive:true});
  const repaired=await build();
  assert.notEqual(repaired,original);
  assert.ok(events.some(e=>e.phase==='drawing'));
  assert.equal(inspectBundle(repaired).inputDigest,old.inputDigest);
  assert.ok(verifyMovie(join(repaired,'film.mp4'),old).fullDecode);
  assert.equal(readFileSync(join(original,'film.mp4'),'utf8'),'damaged');
  rmSync(shots,{recursive:true});
  assert.equal(await build(),repaired);
  assert.equal(existsSync(shots),false);
});

test('07-C · a changed requested sound or caption produces a distinct, verified cut',async t=>{
  const {build,audio,timing,tone}=setup(t);
  const first=await build();
  writeFileSync(audio,tone(660));
  const second=await build();
  assert.notEqual(inspectBundle(second).inputDigest,inspectBundle(first).inputDigest);
  assert.notDeepEqual(readFileSync(join(second,'narration.wav')),readFileSync(join(first,'narration.wav')));
  write(timing,[{text:'On the right.',start:0.2,end:1}]);
  const third=await build();
  assert.notEqual(inspectBundle(third).inputDigest,inspectBundle(second).inputDigest);
  assert.equal(json(join(third,'timeline.json')).captions[0].start,0.2);
  assert.equal(inspectBundle(await build({subs:'none'})).subtitleMode,'none');
});

test('07-C · a new receipt cannot substitute other settings or narration for this request',async t=>{
  const {build,tone}=setup(t);
  let film=await build();
  for(const name of ['project/takes/switch/light.wav','project/takes/switch/light.json',
    'project/brand.json','project/episodes/switch.json','narration.wav','timeline.json']){
    const file=join(film,name),before=readFileSync(file);
    if(name.endsWith('.wav'))writeFileSync(file,tone(660));
    else if(name.endsWith('light.json'))write(file,[{text:'On the right.',start:.2,end:1}]);
    else if(name==='timeline.json'){
      const data=json(file);
      data.shots[0].heading='A different scene';
      write(file,data);
    }
    else write(file,{...json(file),title:'Another project'});
    sealBundle(film);
    inspectBundle(film);
    const next=await build();
    assert.notEqual(next,film,name);
    if(name==='timeline.json')assert.deepEqual(json(join(next,name)).shots,JSON.parse(before).shots);
    else assert.deepEqual(readFileSync(join(next,name)),before);
    film=next;
  }
});

for(const change of ['film','take','cancel'])test('07-C · '+change+' during the last progress update cannot advance the pointer',async t=>{
  const {build,audio,tone}=setup(t);
  const original=await build(),folder=dirname(original),latest=join(folder,'latest.json');
  write(latest,{revision:'previous'});
  let completed=false,held;
  await assert.rejects(build({
    onProgress(event){
      if(event.unit!=='shots'||event.completed!==1)return;
      completed=true;
      held=existsSync(join(folder,'.publish.lock'));
      if(change==='film')writeFileSync(join(original,'film.mp4'),'interrupted');
      if(change==='take')writeFileSync(audio,tone(660));
    },
    checkpoint(){if(change==='cancel'&&completed)throw Error('Cancelled');},
  }),change==='cancel'?/cancelled/i:/changed/i);
  assert.ok(completed);
  assert.equal(held,false);
  assert.equal(json(latest).revision,'previous');
});

for(const change of ['take','timing','new timing','component'])test('07-C · refuse a late change to '+change+' before reactivating a film',async t=>{
  const {build,audio,timing,component,tone}=setup(t);
  if(change==='timing')write(timing,[{text:'On the right.',start:0,end:1}]);
  const first=await build(),latest=join(dirname(first),'latest.json');
  write(latest,{revision:'leave-alone'});
  await assert.rejects(build({onProgress:({phase})=>{
    if(phase!=='checking-cache')return;
    if(change==='take')writeFileSync(audio,tone(660));
    else if(change==='component')write(component,'export default c=>c.fillRect(10,10,10,10)');
    else write(timing,[{text:'On the right.',start:.2,end:1}]);
  }}),/changed/i);
  inspectBundle(first);
  assert.equal(json(latest).revision,'leave-alone');
  assert.ok(!readdirSync(dirname(first)).some(f=>f.startsWith('.build-')));
});

test('07-C · do not create scratch or a profile through a linked episode folder',
  {skip:process.platform==='win32'},async t=>{
    const {dir,out,build}=setup(t);
    const other=join(dir,'other');
    mkdirSync(other);mkdirSync(out);
    symlinkSync(other,join(out,'switch'),'dir');
    await assert.rejects(build(),/folder|directory|link/i);
    assert.deepEqual(readdirSync(other),[]);
  });
