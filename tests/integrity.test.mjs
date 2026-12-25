import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {hostname,tmpdir} from 'node:os';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {lstatSync,mkdirSync,mkdtempSync,writeFileSync,readFileSync,readdirSync,renameSync,rmSync,symlinkSync,truncateSync,unlinkSync} from 'node:fs';
import {ROOT,json,treeHash,write,ff} from '../src/common.mjs';
import {ensureShot,inspectBundle,withLock} from '../src/integrity.mjs';
import {render,verifyMovie} from '../src/render.mjs';
import {wav} from '../src/speech.mjs';

test('07-C · a moved review store cannot release a replacement lock or claim',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-store-lock-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const store=join(dir,'store'),moved=join(dir,'old');
  const lock=join(store,'preparation.lock');
  await assert.rejects(withLock(lock,()=>{
    renameSync(store,moved);
    mkdirSync(store);
    // Even copied owner fields must not authorize unlinking a different inode.
    for(const name of readdirSync(moved))writeFileSync(join(store,name),readFileSync(join(moved,name)));
    throw Error('store changed');
  }),/store changed/);
  assert.equal(readdirSync(moved).length,2);
  assert.equal(treeHash(store),treeHash(moved));
});

test('07-C · a replaced owner and a missing lock cannot be mistaken for cleanup of this writer',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-owner-lock-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const lock=join(dir,'registry.lock');
  await withLock(lock,()=>{
    const owner=json(lock);
    writeFileSync(lock,JSON.stringify({...owner,id:'x'.repeat(owner.id.length)}));
  });
  assert.equal(readdirSync(dir).length,2);
  for(const name of readdirSync(dir))unlinkSync(join(dir,name));
  assert.equal(await withLock(lock,()=>{unlinkSync(lock);return 'done';}),'done');
  assert.deepEqual(readdirSync(dir),[]);
});

test('07-C · another local writer can still reap the lock of an exited process',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-reap-lock-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const lock=join(dir,'registry.lock');
  const {pid,status}=childProcess.spawnSync(process.execPath,['--version']);
  assert.equal(status,0);
  write(lock,{host:hostname(),pid,id:'departed'});
  await withLock(lock,()=>assert.equal(json(lock).pid,process.pid),{deadline:Date.now()+3000});
  assert.deepEqual(readdirSync(dir),[]);
});

test('07-C · a pending writer cannot acquire a claim copied to a replacement store',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-claim-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const store=join(dir,'store'),old=join(dir,'old'),lock=join(store,'registry.lock');
  write(lock,{host:hostname(),pid:process.pid,id:'active'});
  let ran=false;
  const pending=withLock(lock,()=>{ran=true;},{deadline:Date.now()+3000});
  const token=readdirSync(store).find(f=>f.startsWith('registry.lock.claim-'));
  renameSync(store,old);
  mkdirSync(store);
  writeFileSync(join(store,token),readFileSync(join(old,token)));
  const before=treeHash(store);
  await assert.rejects(pending,/claim changed/i);
  assert.equal(ran,false);
  assert.equal(treeHash(store),before);
});

test('07-C · a damaged lock cannot supply a cleanup path',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-bad-lock-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const lock=join(dir,'registry.lock');
  const {pid}=childProcess.spawnSync(process.execPath,['--version']);
  write(lock,{host:hostname(),pid,id:'other/folder'});
  await assert.rejects(withLock(lock,()=>assert.fail('unexpected write')),/invalid writer lock/i);
  assert.deepEqual(readdirSync(dir),['registry.lock']);
});

function shotCache(t) {
  const dir=mkdtempSync(join(tmpdir(),'folio-shot-cache-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const shots=join(dir,'shots'), key='a'.repeat(64), output=join(shots,key+'.mp4');
  mkdirSync(shots);
  const options={output,width:160,height:90,frames:3,fps:30};
  return {dir,shots,key,options,receipt:output+'.sha256.json'};
}

test('07-C · only the receipt for this shot and these exact bytes permits reuse',async t=>{
  const {dir,shots,key,options,receipt}=shotCache(t);
  const {output}=options;
  function picture(color) {
    const file=join(dir,color+'.mp4');
    ff(['-f','lavfi','-i','color='+color+':s=160x90:r=30:d=0.1','-c:v','libx264',file]);
    return readFileSync(file);
  }
  const correct=picture('blue'), other=picture('red');
  const encode=({output})=>writeFileSync(output,correct);
  const stamp=bytes=>({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  const expected={version:1,key,...stamp(correct)};
  // An unrelated, decodable shot matches all the legacy geometry and timing checks.
  writeFileSync(output,other);
  await ensureShot(options,encode);
  assert.deepEqual(readFileSync(output),correct);
  assert.deepEqual(json(receipt),expected);
  const retained=readdirSync(shots).find(name=>name.startsWith(key+'.mp4.damaged-'));
  assert.deepEqual(readFileSync(join(shots,retained)),other);
  await ensureShot(options,()=>assert.fail('repainted a verified shot'));

  for(const invalid of [
    stamp(other), {...expected,...stamp(other),key:'b'.repeat(64)},
    {...expected,...stamp(other),version:2}, {...expected,...stamp(other),bytes:other.length+1},
    {...expected,bytes:other.length}, 'invalid JSON', '["key":',
    '{"key":"wrong",'+JSON.stringify({...expected,...stamp(other)}).slice(1),
  ]){
    writeFileSync(output,other);
    write(receipt,invalid);
    await ensureShot(options,encode);
    assert.deepEqual(readFileSync(output),correct);
    assert.deepEqual(json(receipt),expected);
  }
});

test('07-C · an encoder failure preserves the unverified cache and clears only the candidate',async t=>{
  const {shots,options,receipt}=shotCache(t);
  writeFileSync(options.output,'old picture');
  writeFileSync(receipt,'broken receipt');
  const before=treeHash(shots);
  await assert.rejects(ensureShot(options,({output})=>{
    writeFileSync(output,'partial');
    throw Error('encoder failed');
  }),/encoder failed/);
  assert.equal(treeHash(shots),before);
  await assert.rejects(ensureShot(options,({output})=>writeFileSync(output,'')),/shot cache/i);
  assert.equal(treeHash(shots),before);
});

for(const failed of [false,true])test('07-C · moving the shot cache during '+(failed?'failed':'successful')+' encoding preserves the new folder',async t=>{
  const {dir,shots,options}=shotCache(t);
  let before;
  const result=ensureShot(options,({output})=>{
    writeFileSync(output,'original candidate');
    renameSync(shots,join(dir,'old'));
    mkdirSync(shots);
    writeFileSync(output,'another candidate');
    before=treeHash(shots);
    if(failed)throw Error('encoder failed');
  });
  await assert.rejects(result,failed?/encoder failed/:/cache changed/i);
  assert.equal(treeHash(shots),before);
});

test('07-C · a new picture at the destination during encode cannot be overwritten',async t=>{
  const {options,receipt}=shotCache(t);
  await assert.rejects(ensureShot(options,({output})=>{
    writeFileSync(output,'candidate');
    writeFileSync(options.output,'another cut');
    writeFileSync(receipt,'another receipt');
  }),/cache changed/i);
  assert.equal(readFileSync(options.output,'utf8'),'another cut');
  assert.equal(readFileSync(receipt,'utf8'),'another receipt');
});

test('07-C · linked shots, receipts, candidates and shot folders cannot supply or redirect a render',async t=>{
  const {dir,shots,options,receipt}=shotCache(t);
  const outside=join(dir,'outside');
  const encode=({output})=>writeFileSync(output,'test picture');
  await ensureShot(options,encode);
  for(const file of [options.output,receipt,shots]){
    renameSync(file,outside);
    symlinkSync(outside,file,file===shots?'dir':'file');
    await assert.rejects(ensureShot(options,()=>assert.fail('followed a link')),/shot cache/i);
    assert.ok(lstatSync(file).isSymbolicLink());
    unlinkSync(file);
    renameSync(outside,file);
  }
  unlinkSync(receipt);
  const before=treeHash(shots);
  writeFileSync(outside,'other file');
  await assert.rejects(ensureShot(options,({output})=>symlinkSync(outside,output)),/shot cache/i);
  assert.equal(readFileSync(outside,'utf8'),'other file');
  assert.equal(treeHash(shots),before);
});

test('a damaged export and cached shot recover together; normalized takes replay the original track', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-integrity-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const channel=join(dir,'channel'),out=join(dir,'out'),cache=join(dir,'cache'),takes=join(dir,'takes');
  const brand=json(join(ROOT,'tests/fixtures/studio.json'));
  const e={id:'repair-test',title:'Read the ruler',question:'Where is its mark?',format:'short',
    sources:[{id:'source',title:'Example ruler',url:'https://example.org/ruler',locator:'fixture',support:'A centred marker.'}],
    shots:[{id:'ruler',heading:'One mark',voice:'One visible mark.',direction:'Place the mark in the middle.',
      component:'mark',refs:['source'],motion:0,lead:.1,hold:.1}]};
  write(join(channel,'brand.json'),brand);write(join(channel,'episodes',e.id+'.json'),e);
  write(join(channel,'components','mark.mjs'),'export default function draw(c){c.fillRect(480,360,40,100)}');
  const samples=Buffer.alloc(48000*2);
  for(let i=0;i<samples.length/2;i++)samples.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*440*i/24000)),i*2);
  mkdirSync(join(takes,e.id),{recursive:true});writeFileSync(join(takes,e.id,'ruler.wav'),wav(samples));
  const settings={channel,out,cache,brand,e,recordings:takes,subs:'both',quiet:true};
  const first=await render(settings), firstQc=inspectBundle(first);
  assert.equal(firstQc.audioRemaster,undefined);assert.equal(firstQc.subtitleMode,'both');assert.match(firstQc.runtimeSources['src/mediaplate.mjs'],/^[a-f0-9]{64}$/);
  const relative=join('project','takes',e.id);
  assert.deepEqual(readFileSync(join(first,relative,'ruler.wav')),wav(samples));
  assert.deepEqual(json(join(first,relative,'ruler.json')),[{start:0,end:2,text:'One visible mark.'}]);

  const movie=join(first,'film.mp4'),bytes=readFileSync(movie);bytes[bytes.length>>1]^=1;writeFileSync(movie,bytes);
  assert.throws(()=>inspectBundle(first),/SHA-256/);
  unlinkSync(join(first,'captions.srt'));
  const pictures=join(cache,'shots'),shot=readdirSync(pictures).find(f=>f.endsWith('.mp4'));
  truncateSync(join(pictures,shot),90);
  const [fixed,other]=await Promise.all([render(settings),render(settings)]);
  assert.equal(fixed,other);assert.notEqual(first,fixed);assert.equal(inspectBundle(fixed).inputDigest,firstQc.inputDigest);
  assert.throws(()=>inspectBundle(first),/captions.srt/);
  assert.ok(readdirSync(pictures).some(f=>f.startsWith(shot+'.damaged-')));
  assert.equal(json(join(out,e.id,'review','latest.json')).revision,inspectBundle(fixed).revision);
  const second=await render({...settings,channel:join(fixed,'project'),out:join(dir,'replay'),recordings:join(fixed,'project','takes')});
  assert.deepEqual(readFileSync(join(fixed,'narration.wav')),readFileSync(join(second,'narration.wav')));
  assert.deepEqual(json(join(fixed,'timeline.json')).captions,json(join(second,'timeline.json')).captions);
  for(const subs of ['sidecar','burn','none']){
    const variant=await render({...settings,subs});
    assert.equal(inspectBundle(variant).subtitleMode,subs);
    assert.equal(readdirSync(variant).includes('captions.vtt'),subs==='sidecar');
  }
});

test('technical verification rejects a decodable file whose video clock is wrong', t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-clock-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'wrong-clock.mp4');
  ff(['-f','lavfi','-i','color=blue:s=160x90:r=15:d=2','-f','lavfi','-i','sine=frequency=501:duration=1',
    '-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-c:a','aac','-ar','48000',file]);
  assert.throws(()=>verifyMovie(file,{width:160,height:90,frames:30,fps:30}),/frame rate/);
});

test('the master corrects decoded AAC peaks and keeps the original picture and timing',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'folio-aac-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const channel=join(dir,'channel'),out=join(dir,'out'),cache=join(dir,'cache'),takes=join(dir,'takes');
  const brand=json(join(ROOT,'tests/fixtures/studio.json'));
  const e={id:'aac-peak',title:'Transient test',format:'short',question:'Where is the transient?',
    sources:[{id:'tone',title:'Tone generator',url:'https://example.org/signal',locator:'fixture',support:'A set of brief tone bursts.'}],
    shots:[{id:'tone',heading:'Tone bursts',voice:'Listen to the change.',component:'mark',
      refs:['tone'],direction:'Hold the grid.',lead:0,hold:0,motion:0}]};
  write(join(channel,'brand.json'),brand);
  write(join(channel,'components/mark.mjs'),'export default function draw(c){c.fillRect(90,200,120,25)}');
  const rate=24000,samples=Buffer.alloc(3*rate*2);
  for(let i=0;i<3*rate;i++)samples.writeInt16LE(Math.round(5000*Math.sin(2*Math.PI*1000*i/rate)),2*i);
  mkdirSync(join(takes,e.id),{recursive:true});writeFileSync(join(takes,e.id,'tone.wav'),wav(samples));

  // Make the same 4 ms burst after normalization on every master encode.
  // The decoded AAC must clear the peak limit through real attenuation,
  // even on encoders that no longer overshoot the original transient fixture.
  const run=childProcess.execFileSync;
  t.mock.method(childProcess,'execFileSync',(cmd,args,options)=>{
    if(cmd==='ffmpeg'&&args.includes('aac')&&args.includes('-af')){
      args=[...args];
      args[args.indexOf('-af')+1]+=",aeval='val(0)*(1+4*between(t,1,1.004))':c=same";
    }
    return run(cmd,args,options);
  });
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});

  const bundle=await render({channel,out,cache,brand,e,recordings:takes,quiet:true});
  const qc=inspectBundle(bundle),movie=join(bundle,'film.mp4');
  assert.ok(qc.audioRemaster?.length>=1&&qc.audioRemaster.length<=2);
  assert.ok(qc.audioRemaster[0].truePeakDBTP>-.8);
  assert.ok(qc.audioRemaster[0].attenuationDb>0);
  const verified=verifyMovie(movie,qc);
  assert.ok(verified.truePeakDBTP<=-.8&&Math.abs(verified.integratedLUFS+17)<=2);
  assert.equal(verified.frames,90);assert.equal(verified.audioSeconds,3);
  const pictureDir=join(cache,'shots'),pictures=readdirSync(pictureDir).filter(f=>f.endsWith('.mp4'));
  assert.equal(pictures.length,1);
  const frameHash=file=>ff(['-i',file,'-map','0:v:0','-f','hash','-hash','sha256','-']);
  assert.equal(frameHash(movie),frameHash(join(pictureDir,pictures[0])));
});
