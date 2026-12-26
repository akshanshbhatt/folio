import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {json, write} from '../src/common.mjs';
import {findBundle, inspectBundle, publishBundle, sealBundle} from '../src/integrity.mjs';
import {stamp} from '../src/project-file.mjs';

// Exercise publication independently of the media tools. The proof tests
// perform the actual decode. Only file identity and receipts matter here.
function fixture(t) {
  const dir=fs.mkdtempSync(join(tmpdir(),'folio-bundle-reuse-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const folder=join(dir,'review'),input='c'.repeat(20),bundle=join(folder,input);
  const expected={profile:'review',subtitleMode:'none',narration:'Kokoro',
    width:720,height:1280,fps:30,frames:10,fullDecode:true};
  const source='project/components/dot.mjs';
  function prepare(candidate) {
    const shot={id:'dot',component:'dot',frames:10,startFrame:0};
    write(join(candidate,'project/brand.json'),{modules:['components']});
    write(join(candidate,'project/episodes/dots.json'),{format:'short',shots:[shot]});
    write(join(candidate,'timeline.json'),{revision:input,fps:30,shots:[shot],captions:[]});
    write(join(candidate,'qc.json'),{...expected,revision:input,inputDigest:input});
    for(const file of ['film.mp4','poster.png','narration.wav','script.md','direction.md','sources.md',source]){
      write(join(candidate,file),'fixture');
    }
    return candidate;
  }
  sealBundle(prepare(bundle));
  const projectHashes={[source]:stamp(join(bundle,source)).sha256};
  const request={folder,input,expected,projectHashes};
  const publish=options=>publishBundle({...request,...options});
  const index=join(folder,'.by-input',input+'.json'),latest=join(folder,'latest.json');
  return {dir,folder,input,bundle,expected,source,projectHashes,publish,index,latest,
    build:()=>prepare(fs.mkdtempSync(join(folder,'.build-')))};
}

test('07-C · a re-sealed bundle with different sources cannot satisfy the same render request',async t=>{
  const {publish,bundle,source,latest,build,input,index}=fixture(t);
  write(join(bundle,source),'another project');
  sealBundle(bundle);
  assert.equal(await publish(),null);
  assert.ok(!fs.existsSync(latest));
  const repaired=await publish({tmp:build()});
  assert.notEqual(repaired,bundle);
  assert.equal(inspectBundle(repaired).inputDigest,input);
  assert.equal(json(index).revision,json(latest).revision);
  assert.equal(await publish(),repaired);
  assert.equal(fs.readFileSync(join(bundle,source),'utf8'),'another project');
});

test('07-C · lookup rechecks inputs after verification before advertising any hit or requesting a repaint',async t=>{
  const {publish,bundle,index,latest}=fixture(t);
  for(const hit of [true,false]){
    if(!hit)fs.unlinkSync(join(bundle,'film.mp4'));
    let checks=0;
    await assert.rejects(publish({checkInputs(){if(++checks===2)throw Error('changed while checking');}}),/changed while checking/);
    for(const file of [index,latest])assert.ok(!fs.existsSync(file));
  }
});

test('07-C · a changed movie cannot be advertised after the final input check',async t=>{
  const {bundle,publish,index,latest}=fixture(t);
  let checks=0;
  await assert.rejects(publish({checkInputs(){
    if(++checks===2)write(join(bundle,'film.mp4'),'changed');
  }}),/changed/i);
  for(const file of [index,latest])assert.ok(!fs.existsSync(file));
});

test('07-C · fresh publication rejects a movie replaced after sealing',async t=>{
  const {bundle,build,publish,index,latest}=fixture(t);
  fs.unlinkSync(join(bundle,'film.mp4'));
  const tmp=build();
  await assert.rejects(publish({tmp,checkInputs(){
    if(fs.existsSync(join(tmp,'receipt.json')))write(join(tmp,'film.mp4'),'changed');
  }}),/changed/i);
  for(const file of [index,latest])assert.ok(!fs.existsSync(file));
});

test('07-C · damaged recovery pointers never select a different revision by coercion or duplicate keys',async t=>{
  const {bundle,folder,input,expected,index,latest,publish,build}=fixture(t);
  fs.unlinkSync(join(bundle,'poster.png'));
  const repaired=await publish({tmp:build()});
  const pointer=json(index);
  assert.equal(await publish(),repaired);
  for(const value of [{...pointer,revision:[pointer.revision]}, {...pointer,inputDigest:'d'.repeat(20)},
    '{"revision":"bad",'+JSON.stringify(pointer).slice(1)]){
    write(index,value);
    assert.equal(findBundle(folder,input,expected),null);
    assert.deepEqual(json(latest),pointer);
  }
});

test('07-C · ambiguous receipts and technical metadata cannot establish a hit',async t=>{
  const {bundle,publish}=fixture(t);
  for(const name of ['receipt.json','qc.json']){
    const file=join(bundle,name),original=json(file);
    write(file,'{"revision":"bad",'+JSON.stringify(original).slice(1));
    if(name==='qc.json')sealBundle(bundle);
    assert.throws(()=>inspectBundle(bundle));
    assert.equal(await publish(),null);
    write(file,original);
  }
});

test('07-C · a linked revision or a dangling name is preserved and repaired under a fresh name',
  {skip:process.platform==='win32'},async t=>{
    const {dir,bundle,publish,build}=fixture(t);
    const prior=join(dir,'saved');
    fs.renameSync(bundle,prior);
    fs.symlinkSync(prior,bundle,'dir');
    assert.equal(await publish(),null);
    assert.throws(()=>inspectBundle(bundle));
    fs.renameSync(prior,prior+'-away');
    const repaired=await publish({tmp:build()});
    assert.notEqual(repaired,bundle);
    assert.ok(fs.lstatSync(bundle).isSymbolicLink());
    assert.equal(await publish(),repaired);
  });

test('07-C · reject linked receipts and QC before reading through them',
  {skip:process.platform==='win32'},t=>{
    const {bundle}=fixture(t);
    const read=fs.readFileSync;
    const followed=[];
    for(const name of ['receipt.json','qc.json']){
      const file=join(bundle,name);
      fs.renameSync(file,file+'.original');
      fs.symlinkSync(file+'.original',file);
      t.mock.method(fs,'readFileSync',(path,...args)=>{
        if(path===file)followed.push(name);
        return read(path,...args);
      });
      syncBuiltinESMExports();
      try{assert.throws(()=>inspectBundle(bundle));}
      finally{t.mock.restoreAll();syncBuiltinESMExports();}
      fs.unlinkSync(file);
      fs.renameSync(file+'.original',file);
    }
    assert.deepEqual(followed,[]);
  });

test('07-C · a redirected index or latest pointer cannot receive a publication',
  {skip:process.platform==='win32'},async t=>{
    const {dir,folder,index,latest,publish}=fixture(t);
    const outside=join(dir,'other');
    fs.mkdirSync(outside);
    const byInput=join(folder,'.by-input');
    fs.symlinkSync(outside,byInput,'dir');
    await assert.rejects(publish());
    assert.deepEqual(fs.readdirSync(outside),[]);
    fs.unlinkSync(byInput);
    fs.mkdirSync(byInput);
    for(const file of [latest,index]){
      fs.symlinkSync(join(outside,'target'),file);
      await assert.rejects(publish());
      assert.ok(fs.lstatSync(file).isSymbolicLink());
      fs.unlinkSync(file);
    }
    assert.deepEqual(fs.readdirSync(byInput),[]);
  });
