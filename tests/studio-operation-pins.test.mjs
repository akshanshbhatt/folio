import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {treeHash} from '../src/common.mjs';
import {changeStudio, initStudio, revision} from '../src/studio.mjs';
import {studioOperation} from '../src/studio-operations.mjs';

async function workshop(t) {
  const root = mkdtempSync(join(tmpdir(),'folio-guarded-pins-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  initStudio(root);
  const video = 'gears', target = 'script';
  const config = {version:1.25,inputs:{story:0.5}};
  const save = (target,base,text) => changeStudio(root,{action:'save',video,target,base,outputs:{text,config}});
  await changeStudio(root,{action:'add',data:{id:video,title:'Gears'}});
  await save('story',0,'Show the axle.');
  await save('script',0,'The axle stays still.');
  await changeStudio(root,{action:'comment',video,target,base:1,author:'Editor',text:'Shorten.'});
  const read = {version:1,operation:'read',video,target};
  const preview = {version:1,operation:'plan',read:await studioOperation(root,read),text:'A fixed axle.'};
  const plan = await studioOperation(root,preview);
  const apply = {version:1,operation:'apply',plan,accept:plan.planDigest};
  return {root,read,preview,apply,save,config};
}

async function refuseDamage(root, path, field, token, requests) {
  const file = join(root,path);
  const original = readFileSync(file,'utf8');
  const damaged = original.replace(field,token);
  assert.notEqual(damaged,original);
  writeFileSync(file,damaged);
  const before = treeHash(root);
  for (const request of requests) {
    await assert.rejects(studioOperation(root,request),{code:'UNAVAILABLE'});
    assert.equal(treeHash(root),before);
  }
  writeFileSync(file,original);
}

const stages = 'videos/gears/stages/';
for (const [path,field,token] of [
  ['studio.json','"revision": 1','"revision": 1.00000000000000001'],
  ['studio.json','"revision": 1','"revision": 9007199254740992'],
  ['videos/gears/video.json','"revision": 1','"revision": 1e0'],
  ['videos/gears/video.json','"revision": 1','"revision": 1.5'],
  [stages+'story/v1.json','"version": 1','"version": 1.00000000000000001'],
  [stages+'story/v1.json','"idea": 0','"idea": 1e-999'],
  [stages+'story/v1.json','"idea": 0','"idea": 0.5'],
  [stages+'script/v1.json','"story": 1','"story": 1.00000000000000001'],
  [stages+'script/comments.json','"version": 1','"version": 1.00000000000000001'],
  [stages+'script/comments.json','"version": 1','"version": 1.5'],
]) {
  test('10-B · guarded read, preview and save reject '+token+' in '+path, async t=>{
    const {root,read,preview,apply} = await workshop(t);
    await refuseDamage(root,path,field,token,[read,preview,apply]);
  });
}

test('10-B · an older receipt needs exact input pins, while output settings can be fractional', async t=>{
  const {root,apply,save,config} = await workshop(t);
  assert.equal((await studioOperation(root,apply)).replayed,false);
  assert.deepEqual(revision(root,'gears','script',2).outputs.config,config);
  await save('script',2,'A later edit.');
  await refuseDamage(root,stages+'script/v2.json','"story": 1','"story": 1.00000000000000001',[apply]);
  const before = treeHash(root);
  assert.deepEqual(await studioOperation(root,apply),{version:1,target:'script',revision:2,replayed:true});
  assert.equal(treeHash(root),before);
});
