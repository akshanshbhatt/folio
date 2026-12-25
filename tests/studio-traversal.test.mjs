import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, symlinkSync, renameSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ROOT, treeHash, json, write} from '../src/common.mjs';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {studioOperation} from '../src/studio-operations.mjs';

async function workshop(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-list-'));
  const {root} = initStudio(join(dir,'Workshop'),{brief:'PRIVATE-DIRECTION'});
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const video = 'gears';
  const edit = op => changeStudio(root,{video,...op});
  for (const id of ['pulleys',video]) await edit({action:'add', data:{id,title:'PRIVATE-TITLE'}});
  const save = (target,base=0) => edit({action:'save',target,base,outputs:{text:'PRIVATE-COPY',config:{note:'PRIVATE'}}});
  for (const target of ['story','script','visuals','scenes','scene/axle','audio','assembly']) await save(target);
  const command = (...args) => spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','ops',root,...args],
    {encoding:'utf8',cwd:dir,timeout:15000});
  function ok(...args) {
    const result = command(...args);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    assert.doesNotMatch(result.stdout,/PRIVATE|Workshop|folio-list-/);
    return JSON.parse(result.stdout);
  }
  function reject(code,...args) {
    const result = command('list',...args);
    assert.equal(result.status,1,result.stdout);
    assert.equal(result.stdout,'');
    assert.doesNotMatch(result.stderr,/PRIVATE|Workshop|folio-list-/);
    assert.equal(JSON.parse(result.stderr).code,code,result.stderr);
  }
  return {dir,root,edit,save,ok,reject,list:(...args)=>ok('list',...args)};
}

const ids = page => page.items.map(row => row.id);

test('09-A · page across two videos, follow the Workshop edges and keep the checkout unchanged', async t => {
  const {root,ok,list} = await workshop(t);
  const before = treeHash(root);
  const first = list('videos','--limit','1');
  assert.deepEqual(ids(first), ['gears']);
  assert.match(first.nextCursor,/^[a-f0-9]{64}$/);
  const last = list('videos','--limit','1','--cursor',first.nextCursor);
  assert.deepEqual(ids(last), ['pulleys']);
  assert.equal(last.nextCursor,null);
  const targets = list('targets','gears');
  assert.deepEqual(ids(targets), ids(targets).sort());
  const guide = readFileSync(join(ROOT, 'docs/studio-traversal.md'), 'utf8');
  const example = JSON.parse(guide.match(/~~~json\n([\s\S]*?)~~~/)[1]);
  assert.deepEqual(targets.items.find(r => r.kind === 'scene'), example);
  assert.equal(targets.items.find(r => r.id === 'release').revision,0);
  assert.deepEqual(ids(list('consumers','gears','script')), ['audio','visuals']);
  assert.deepEqual(ids(list('consumers','gears','visuals')), ['scene/axle','scenes','thumbnail']);
  assert.deepEqual(ids(list('inputs','gears','assembly')), ['audio','scene/axle','scenes']);
  assert.deepEqual(ids(list('inputs','gears','scene/axle')), ['visuals']);
  assert.deepEqual(ids(list('inputs','gears','idea')), []);
  assert.ok(ok('describe').operations.includes('list'));
  assert.equal(treeHash(root), before);
});

test('09-A · live Assembly inputs include unsaved shots and invalidate the prior page', async t => {
  const {list,reject,root,edit} = await workshop(t);
  const query = ['inputs','gears','assembly','--limit','2'];
  const first = list(...query);
  await edit({action:'comment', target:'scene/bearing', base:0, author:'Editor', text:'PRIVATE'});
  reject('STALE_CURSOR', ...query, '--cursor',first.nextCursor);
  const inputs = list('inputs','gears','assembly');
  assert.deepEqual(Object.fromEntries(inputs.items.map(r=>[r.id,r.revision])),
    studioContext(root,'gears','assembly').assignment.inputs);
  assert.deepEqual(ids(list('consumers','gears','scene/bearing')), ['assembly']);
});

test('09-A · history orders revision numbers across page boundaries and rejects a changed listing', async t => {
  const {save,list,reject} = await workshop(t);
  for (let i=1;i<11;i++) await save('scene/axle',i);
  const query = ['revisions','gears','scene/axle','--limit','9'];
  const first = list(...query);
  assert.deepEqual(first.items.map(r=>r.revision),[1,2,3,4,5,6,7,8,9]);
  const page = list(...query,'--cursor',first.nextCursor);
  assert.deepEqual(ids(page), ['v10','v11']);
  assert.ok(page.items.every(row=>row.kind === 'revision' && row.next.length === 0));
  await save('scene/axle',11);
  reject('STALE_CURSOR', ...query,'--cursor',first.nextCursor);
});

test('09-A · paths, patterns, duplicate flags, partial selectors and linked records never authorize a read', async t => {
  const {root,dir,reject} = await workshop(t);
  const before = treeHash(root);
  for (const args of [['videos','extra'],['targets'],['consumers','gears','scene/*'],
    ['inputs','gears','scene/../PRIVATE'],['revisions','gears','bogus'],['targets','../PRIVATE'],
    ['videos','--limit','51'],['videos','--limit','1e1'],['videos','--limit','0'],
    ['videos','--limit','1','--limit','2'],['videos','--cursor','PRIVATE'],['targets','gears','--plan','PRIVATE']]) {
    reject('INVALID_REQUEST', ...args);
  }
  reject('UNAVAILABLE','inputs','gears','scene/missing');
  assert.equal(treeHash(root), before);
  const source = join(root,'videos/gears/scenes/axle/v1.json');
  const outside = join(dir,'PRIVATE');
  renameSync(source,outside);
  symlinkSync(outside,source);
  reject('UNAVAILABLE','revisions','gears','scene/axle');
  reject('UNAVAILABLE','inputs','gears','assembly');
});

test('09-A · the public service uses the documented default, maximum and shared dependency graph', async t => {
  const {root} = await workshop(t);
  for(let i=0;i<45;i++) mkdirSync(join(root,'videos/gears/scenes','shot-'+i));
  const parent = {kind:'video', id:'gears'};
  const request = {version:1,operation:'list',parent,kind:'target'};
  const before = treeHash(root);
  const first = await studioOperation(root,request);
  assert.equal(first.items.length,20);
  assert.equal((await studioOperation(root,{...request,limit:50})).items.length,50);
  const targets = Object.keys(studioContext(root,'gears').items).sort();
  const actual = [...first.items];
  let next = first.nextCursor;
  while (next) {
    const page = await studioOperation(root,{...request,cursor:next});
    actual.push(...page.items);
    next=page.nextCursor;
    assert.ok(actual.length<=targets.length);
  }
  assert.deepEqual(actual.map(row=>row.id), targets);
  assert.equal(treeHash(root), before);
});

test('09-A/B · damaged or misplaced records never authorize a listing', async t => {
  const {root,save,reject,list} = await workshop(t);
  const dir = join(root,'videos/gears');
  const file = join(dir,'stages/audio/v1.json'), audio = json(file);
  write(file, {...audio,video:'pulleys'});
  reject('UNAVAILABLE','consumers','gears','script');
  reject('UNAVAILABLE','inputs','gears','audio');
  write(file,audio);
  await save('audio',1);
  write(file, '{PRIVATE-INVALID');
  reject('UNAVAILABLE','revisions','gears','audio');
  assert.deepEqual(ids(list('consumers','gears','script')), ['audio','visuals']);
  const video = join(dir,'video.json');
  write(video, {...json(video),revision:0});
  reject('UNAVAILABLE','videos');
  reject('UNAVAILABLE','targets','gears');
  const project = join(root,'studio.json');
  write(project, {...json(project),revision:'PRIVATE'});
  reject('UNAVAILABLE','videos');
});
