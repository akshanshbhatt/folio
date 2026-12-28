import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,
  renameSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {json} from '../src/common.mjs';
import {openWorkshopOutput,readWorkshopEditorial,validWorkshopEditorial} from '../src/workshop-editorial.mjs';

const media = {gears:Buffer.from('wide'),pulleys:Buffer.from('short')};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const proof = {schemaVersion:1,proofDigest:hash('proof'),observed:{
  gears:{plateSha256:hash(media.gears)},pulleys:{plateSha256:hash(media.pulleys)},
}};
const safe = error => !/PRIVATE|\.mp4|\.json|\.html/.test(error.message);

function pair(t) {
  const parent = mkdtempSync(join(tmpdir(),'PRIVATE-pair-'));
  t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const out = join(parent,'pair'), file = name => join(out,name);
  const report = file('proof.json'), review = file('editorial.json');
  const publish = openWorkshopOutput(out);
  const read = () => readWorkshopEditorial(proof,report,review);
  function approve() {
    const data = json(review);
    for (const row of Object.values(data.checks)) Object.assign(row,{
      phoneSize:true,normalSpeed:true,legibility:'pass',timing:'pass',stability:'pass',
    });
    writeFileSync(review,JSON.stringify(data));
    return data;
  }
  return {parent,out,file,report,review,publish,approve,read};
}

test('04-F · reserve a private pair and publish a pending offline review with both actual encodes', t => {
  const {out,file,report,review,publish,read,approve} = pair(t);
  assert.equal(statSync(out).mode & 0o777,0o700);
  assert.throws(()=>openWorkshopOutput(out),safe);
  publish(proof,media);
  assert.deepEqual(readdirSync(out).sort(),['editorial.json','gears.mp4','proof.json','pulleys.mp4','review.html']);
  assert.deepEqual(json(report),proof);
  const html = readFileSync(file('review.html'),'utf8');
  assert.doesNotMatch(html,/autoplay|https?:|<script/i);
  for (const name of ['gears','pulleys']) {
    assert.deepEqual(readFileSync(file(name+'.mp4')),media[name]);
    assert.ok(html.includes('src="'+name+'.mp4"'));
    assert.deepEqual(json(review).checks[name],{plateSha256:hash(media[name]),phoneSize:false,normalSpeed:false,
      legibility:'pending',timing:'pending',stability:'pending',exceptions:[]});
  }
  assert.throws(read,safe);
  const data = approve();
  assert.deepEqual(read(),data);
  assert.ok(validWorkshopEditorial(proof,data));
  assert.throws(()=>publish(proof,media),safe);
  assert.deepEqual(read(),data);
});

test('04-F · refuse incomplete decisions, exceptions, duplicate fields and substituted evidence', t => {
  const {file,report,review,publish,read,approve} = pair(t);
  publish(proof,media);
  const good = approve();
  for (const update of [{phoneSize:false},{normalSpeed:1},{legibility:'pending'},{timing:'fail'},
    {stability:'pending'},{exceptions:['PRIVATE']},{plateSha256:hash(media.gears)},{extra:true}]) {
    const data = structuredClone(good);
    Object.assign(data.checks.pulleys,update);
    assert.equal(validWorkshopEditorial(proof,data),false);
    writeFileSync(review,JSON.stringify(data));
    assert.throws(read,safe);
  }
  for (const bad of [{...good,proofDigest:hash('other')},{...good,schemaVersion:2},{...good,extra:1},null,{}]) {
    assert.equal(validWorkshopEditorial(proof,bad),false);
  }
  const raw = JSON.stringify(good);
  for (const invalid of [raw.replace('true','false,"phoneSize":true'),raw.replace('":1,','":1.00000000000000001,')]) {
    writeFileSync(review,invalid);
    assert.throws(read,safe);
  }
  writeFileSync(review,raw);
  writeFileSync(report,JSON.stringify({...proof,extra:1}));
  assert.throws(read,safe);
  writeFileSync(report,JSON.stringify(proof));
  const page = file('review.html'), saved = readFileSync(page);
  writeFileSync(page,'<video src="other.mp4"></video>');
  assert.throws(read,safe);
  writeFileSync(page,saved);
  for (const name of ['gears','pulleys']) {
    writeFileSync(file(name+'.mp4'),'PRIVATE');
    assert.throws(read,safe);
    writeFileSync(file(name+'.mp4'),media[name]);
  }
  assert.deepEqual(read(),good);
});

test('04-E · reject aliases, shared files, sibling checklists and a public folder', t => {
  const {out,file,report,review,publish,read,approve,parent} = pair(t);
  publish(proof,media);
  approve();
  const other = join(parent,'other');
  writeFileSync(other,readFileSync(review));
  assert.throws(()=>readWorkshopEditorial(proof,report,other),safe);
  chmodSync(out,0o755);
  assert.throws(read,safe);
  chmodSync(out,0o700);
  for (const path of [report,review,file('gears.mp4'),file('pulleys.mp4')]) {
    renameSync(path,path+'.saved');
    for (const connect of [symlinkSync,linkSync]) {
      connect(path+'.saved',path);
      assert.throws(read,safe);
      rmSync(path);
    }
    renameSync(path+'.saved',path);
  }
  assert.ok(read());
});

test('04-E · unsafe parents, a replaced folder, wrong bytes or an occupied slot cannot publish a proof', t => {
  const {parent,out,file,publish,report} = pair(t);
  const fresh = join(parent,'new');
  chmodSync(parent,0o755);
  assert.throws(()=>openWorkshopOutput(fresh),safe);
  chmodSync(parent,0o700);
  writeFileSync(join(parent,'studio.json'),'{}');
  assert.throws(()=>openWorkshopOutput(fresh),safe);
  rmSync(join(parent,'studio.json'));
  writeFileSync(join(parent,'v1.json'),'prior decision');
  assert.throws(()=>openWorkshopOutput(fresh),safe);
  rmSync(join(parent,'v1.json'));
  symlinkSync(parent,join(parent,'alias'));
  assert.throws(()=>openWorkshopOutput(join(parent,'alias','new')),safe);
  assert.equal(existsSync(fresh),false);
  renameSync(out,out+'-prior');
  mkdirSync(out,{mode:0o700});
  assert.throws(()=>publish(proof,media),safe);
  assert.deepEqual(readdirSync(out),[]);
  const wrong = openWorkshopOutput(fresh);
  assert.throws(()=>wrong(proof,{...media,gears:media.pulleys}),safe);
  assert.equal(existsSync(join(fresh,'proof.json')),false);
  rmSync(out,{recursive:true});
  const occupied = openWorkshopOutput(out);
  writeFileSync(file('pulleys.mp4'),'PRIVATE');
  assert.throws(()=>occupied(proof,media),safe);
  assert.equal(readFileSync(file('pulleys.mp4'),'utf8'),'PRIVATE');
  assert.equal(existsSync(report),false);
});

test('04-E · an output name cannot turn its parent into a project, history or proof',t=>{
  const {parent} = pair(t);
  const before = readdirSync(parent);
  for (const name of ['.git','.Git','STUDIO.json','series.json','workflow.json','skill.json','SKILL.md',
    'guide.json','v1.json','.review.lock','proof.json','editorial.json']) {
    assert.throws(()=>openWorkshopOutput(join(parent,name)),{code:'INVALID_OUTPUT'});
    assert.deepEqual(readdirSync(parent),before);
  }
  writeFileSync(join(parent,'workflow.json'),'{}');
  assert.throws(()=>openWorkshopOutput(join(parent,'new')),{code:'INVALID_OUTPUT'});
  assert.ok(!existsSync(join(parent,'new')));
});
