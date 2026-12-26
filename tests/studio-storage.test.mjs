import test from 'node:test';
import assert from 'node:assert/strict';
import fs, {chmodSync, readFileSync, rmdirSync, writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {json, treeHash, write} from '../src/common.mjs';
import {changeStudio, revision} from '../src/studio.mjs';
import {studioOperation} from '../src/studio-operations.mjs';
import {workshop} from './fixtures/storage.mjs';

async function refuse(root, ...requests) {
  const before = treeHash(root);
  for (const request of requests) {
    await assert.rejects(studioOperation(root,request), error => {
      assert.equal(error.code,'UNAVAILABLE');
      assert.doesNotMatch(JSON.stringify(error), /PRIVATE|folio-storage-|actorId|requestFingerprint|replayed/);
      return true;
    });
    assert.equal(treeHash(root),before);
  }
}

async function nextPlan({root,read,preview}, text = 'Follow the turning gears.') {
  const plan = await studioOperation(root,{...preview,read:await studioOperation(root,read),text});
  return {version:1,operation:'apply',plan,accept:plan.planDigest};
}

test('08-A · read and plan a legacy Script without creating state or migrating a read-only project', async t => {
  const {root,folder,read,preview} = await workshop(t);
  rmdirSync(join(root,'.folio'));
  const before = treeHash(root);
  chmodSync(root,0o500);
  chmodSync(folder,0o500);
  try {
    assert.deepEqual(await studioOperation(root,read),preview.read);
    assert.equal((await studioOperation(root,preview)).revision,2);
    assert.equal(treeHash(root),before);
  } finally {
    chmodSync(root,0o700);
    chmodSync(folder,0o700);
  }
});

for (const [name,patch] of [
  ['unrecognized output',{layout:'PRIVATE'}], ['null config',{config:null}],
  ['array config',{config:['PRIVATE']}], ['sketch',{board:{strokes:[]}}],
]) {
  test('08-E · refuse a lossy Script edit at read, plan and apply for '+name, async t => {
    const {root,folder,read,preview,apply} = await workshop(t);
    const file = join(folder,'v1.json'), entry = json(file);
    Object.assign(entry.outputs,patch);
    write(file,entry);
    await refuse(root,read,preview,apply);
  });
}

for (const token of ['1e999','1e-999','9007199254740993','1.00000000000000001','0.50']) {
  test('08-E · guard nested settings against noncanonical numbers like '+token, async t => {
    const {root,folder,read,preview,apply} = await workshop(t);
    const file = join(folder,'v1.json');
    const source = readFileSync(file,'utf8');
    assert.match(source,/"story": 0\.5/);
    writeFileSync(file,source.replace('"story": 0.5','"story": '+token));
    await refuse(root,read,preview,apply);
    assert.equal(revision(root,'gears','script',1).version,1);
  });
}

for (const [name,damage] of [
  ['parent', row => row.parent = 99],
  ['draft status', row => row.status = 'ready'],
  ['restore marker', row => row.restoredFrom = 1],
  ['inherited agent', row => row.agent = 'Different editor'],
  ['Story pins', row => row.inputs.extra = 1],
  ['operation', row => row.operation = null],
  ['operation ID', row => row.operation.operationId = 'PRIVATE'],
  ['actor', row => delete row.operation.actorId],
  ['fingerprint', row => row.operation.requestFingerprint = 'PRIVATE'],
  ['extra operation field', row => row.operation.path = 'PRIVATE'],
  ['unchanged text', (row,first) => row.outputs.text = first.outputs.text],
  ['configuration', row => row.outputs.config.inputs.story = 2],
]) {
  test('08-D/E · invalid '+name+' in a retained draft blocks replay and a fresh append', async t => {
    const project = await workshop(t);
    const {root,folder,apply,save} = project;
    await studioOperation(root,apply);
    await save('script',2,'A later edit.');
    const next = await nextPlan(project);
    const file = join(folder,'v2.json'), row = json(file);
    damage(row,json(join(folder,'v1.json')));
    write(file,row);
    await refuse(root,apply,next);
  });
}

test('08-D · check the whole history, including duplicate receipts unrelated to the requested ID', async t => {
  const project = await workshop(t);
  const {root,folder,apply} = project;
  await studioOperation(root,apply);
  const third = await nextPlan(project);
  await studioOperation(root,third);
  const fourth = await nextPlan(project,'Stop.');
  const file = join(folder,'v3.json'), row = json(file);
  row.operation.operationId = apply.plan.operationId;
  write(file,row);
  await refuse(root,apply,fourth);
  // The same ID on a different account does not collide or satisfy this request.
  row.operation.actorId = 'a'.repeat(64);
  write(file,row);
  assert.deepEqual(await studioOperation(root,apply),{version:1,target:'script',revision:2,replayed:true});
});

test('08-D · a later guarded edit cannot silently move back to an older Story', async t => {
  const project = await workshop(t);
  const {root,folder,apply} = project;
  await studioOperation(root,apply);
  await studioOperation(root,await nextPlan(project));
  const fourth = await nextPlan(project,'Stop.');
  const file = join(folder,'v3.json'), row = json(file);
  row.inputs.story = 0;
  write(file,row);
  await refuse(root,apply,fourth);
});

test('08-D/E · a damaged later edit prevents replay until the owner restores the intact record', async t => {
  const project = await workshop(t);
  const {root,folder,config,save} = project;
  await save('story',1,'New direction.');
  const apply = await nextPlan(project);
  await studioOperation(root,apply);
  await changeStudio(root,{action:'save',video:'gears',target:'script',base:2,restore:1});
  const file = join(folder,'v3.json'), original = json(file);
  assert.equal(original.inputs.story,1);
  assert.equal(apply.plan.inputs.story,2);
  assert.equal(Object.hasOwn(original,'operation'),false);
  write(file,{...original,outputs:{text:'PRIVATE',unknown:true}});
  await refuse(root,apply);
  write(file,original);
  await save('story',2,'Another direction.');
  const before = treeHash(root);
  assert.deepEqual(await studioOperation(root,apply),{version:1,target:'script',revision:2,replayed:true});
  assert.deepEqual(revision(root,'gears','script',3).outputs.config,config);
  assert.equal(treeHash(root),before);
});

test('08-E · an invalid saved agent stops read, preview and save before publication', async t => {
  const {root,folder,read,preview,apply} = await workshop(t);
  const file = join(folder,'v1.json');
  write(file,{...json(file),agent:['PRIVATE']});
  await refuse(root,read,preview,apply);
});

for (const [name,patch] of [
  ['missing source',{restoredFrom:99}], ['self reference',{restoredFrom:4}],
  ['changed status',{status:'ready'}], ['changed agent',{agent:'PRIVATE'}],
  ['changed Story',{inputs:{story:2}}], ['changed outputs',{outputs:{text:'PRIVATE'}}],
]) {
  test('08-D/E · refuse replay and new edits after a damaged restore ('+name+')', async t => {
    const project = await workshop(t);
    const {root,folder,apply,read,save} = project;
    await studioOperation(root,apply);
    await save('script',2,'Later edit.');
    await changeStudio(root,{action:'save',video:'gears',target:'script',base:3,restore:1});
    assert.equal((await studioOperation(root,apply)).replayed,true);
    const next = await nextPlan(project);
    const file = join(folder,'v4.json');
    write(file,{...json(file),...patch});
    await refuse(root,apply,next,read);
  });
}

test('08-D · revoke access inside the lock before a successful receipt can be disclosed', async t => {
  const {root,folder,apply} = await workshop(t);
  await studioOperation(root,apply);
  const access = fs.accessSync;
  let calls = 0;
  const mock = t.mock.method(fs,'accessSync',(file,mode) => {
    if (file === folder && ++calls === 2) throw Object.assign(Error('PRIVATE'),{code:'EACCES'});
    return access(file,mode);
  });
  syncBuiltinESMExports();
  try {
    await refuse(root,apply);
    assert.equal(calls,2);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});
