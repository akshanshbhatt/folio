import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT,json,treeHash} from '../src/common.mjs';
import {readLookRecipe,readLookRequest,validateLookRecipe} from '../src/look-recipes.mjs';

const examples = join(ROOT,'examples/looks');
const fixture = name => join(examples,name+'.json');
const wide = json(fixture('gears'));
const label = wide.labels[0], obstacle = wide.obstacles[0];
const invalid = error => error.code === 'INVALID_REQUEST' && !error.message.includes('PRIVATE');

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(),'PRIVATE-look-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'PRIVATE-request.json');
  function read(value) {
    writeFileSync(file,typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
    return readLookRequest(file);
  }
  return {dir,file,read};
}

test('04-A · read both original Workshop shots and recipe without changing any source',() => {
  const before = treeHash(examples);
  assert.deepEqual(readLookRecipe(),json(fixture('technical-drawing')));
  for (const name of ['gears','pulleys']) {
    assert.deepEqual(readLookRequest(fixture(name)),json(fixture(name)));
  }
  assert.equal(treeHash(examples),before);
});

test('04-A/F · the readable drawing has its own exact version and cannot change original pins',() => {
  const original = readLookRecipe(), readable = readLookRecipe('1.1.0');
  assert.deepEqual(readable,{...original,version:'1.1.0',placement:{
    ...original.placement,minType:96,labelWidth:272,labelHeight:120,padding:12,
  }});
  assert.deepEqual(readLookRecipe('1.0.0'),original);
  for (const version of ['1.1.1','../../PRIVATE','toString',['1.1.0'],null]) {
    assert.throws(()=>readLookRecipe(version),err=>err.code==='UNKNOWN_RECIPE' && !err.message.includes('PRIVATE'));
  }
  for (const changed of [{...original,version:readable.version},{...readable,version:original.version},
    {...readable,placement:{...readable.placement,minType:90}},{...readable,checks:[]}]) {
    assert.throws(()=>validateLookRecipe(changed),{code:'INVALID_RECIPE'});
  }
});

test('04-A · reject changed bindings, unsupported tools, invalid dimensions and embedded instructions',() => {
  const recipe = readLookRecipe(), {placement,controls,toolPaths} = recipe;
  for (const fields of [
    {schemaVersion:2},{version:'1.0.1'},{id:'../PRIVATE'},{stage:'thumbnail'},
    {skills:[]},{checks:[]},{slots:{}},{slots:{marker:'PRIVATE.svg'}},
    {controls:{...controls,ink:{from:'theme.ink'}}},{controls:{...controls,order:{from:'callout.order',value:[]}}},
    {command:'PRIVATE'},{toolPaths:[]},{toolPaths:[toolPaths[0],toolPaths[0]]},
    {toolPaths:[...toolPaths,{picture:'blender',finish:'ffmpeg'}]},
    ...[{gap:-1},{inset:Infinity},{markerSize:0},{leaderWidth:0},{labelWidth:0},{labelHeight:null},
      {captionBand:1},{captionBand:-0.1},{minType:0},{padding:36},{rename:'PRIVATE'},
      {minType:41},{padding:0},{captionBand:0},{inset:0},{gap:25},{markerSize:32}]
      .map(change => ({placement:{...placement,...change}})),
  ]) {
    assert.throws(() => validateLookRecipe({...recipe,...fields}),
      err => err.code === 'INVALID_RECIPE' && !err.message.includes('PRIVATE'));
  }
});

test('04-A · reject ambiguous, lossy and redirected request files without exposing private text',t => {
  const {dir,file,read} = scratch(t);
  const input = JSON.stringify(wide);
  for (const source of ['{"PRIVATE":',Buffer.from([0xff]),input.replace('850','1e400'),
    input.replace('850','850.0000000000000001'), input.replace('480','-0'),
    input.replace('"id":"axle"','"\\u0069d":"PRIVATE","id":"axle"'),
    input.padEnd(1024*1024+1)]) assert.throws(() => read(source),invalid);
  assert.deepEqual(read(input.padEnd(1024*1024)),wide);
  const link = join(dir,'PRIVATE-link');
  symlinkSync(file,link);
  for (const path of [link,dir,'relative.json',join(dir,'missing')]) {
    assert.throws(() => readLookRequest(path),invalid);
  }
});

test('04-A · a request cannot replace host choices or omit samples from a visible interval',t => {
  const {read} = scratch(t);
  const moving = {...label,anchor:undefined,anchors:Array.from({length:12},(_,i)=>[i+0.5,480]),side:'above'};
  const alternate = {...wide,recipe:{id:'other',version:'2.0.0'},picture:'other',scale:0.5,
    labels:[moving],fps:29.97};
  assert.deepEqual(read(alternate),JSON.parse(JSON.stringify(alternate)));
  for (const fields of [
    {schemaVersion:2},{host:'PRIVATE'},{available:[]},{recipe:{...wide.recipe,path:'PRIVATE'}},
    {recipe:{...wide.recipe,version:'latest'}},{picture:'../PRIVATE'},{scale:0.75},{fps:0},{frames:17},
    {frames:3601},{labels:[]},{labels:[label,label]},{obstacles:[obstacle,obstacle]},
    ...[{id:label.id},{box:[1,1,1,2]},{box:[1,2,3]},{startFrame:13},{endFrame:31},{extra:true}]
      .map(change => ({obstacles:[{...obstacle,...change}]})),
    ...[{id:'x'.repeat(65)},{side:'below'},{side:null},{priority:1.1},{extra:'PRIVATE'},
      {text:' '},{text:'x'.repeat(129)},{text:'a\nb'},{startFrame:-1},{endFrame:6},{startFrame:2.5},
      {anchor:[1]},{anchor:undefined},{anchor:[1,null]},{anchors:moving.anchors},
      {anchor:undefined,anchors:[[1,2]]},{anchor:undefined,anchors:moving.anchors.with(3,[1,2,3])}]
      .map(change => ({labels:[{...label,...change}]})),
  ]) assert.throws(() => read({...wide,...fields}),invalid);
});

test('04-A · enforce shot, label, obstacle and visible sample budgets before planning',t => {
  const {read} = scratch(t);
  const labels = Array.from({length:32},(_,i) => ({...label,id:'l'+i,startFrame:0,endFrame:256}));
  const obstacles = Array.from({length:64},(_,i) => ({...obstacle,id:'o'+i}));
  const full = {...wide,frames:3600,labels,obstacles};
  assert.deepEqual(read(full),full);
  assert.throws(() => read({...full,labels:[...labels,label]}),invalid);
  assert.throws(() => read({...full,obstacles:[...obstacles,obstacle]}),invalid);
  assert.throws(() => read({...full,labels:labels.with(0,{...labels[0],endFrame:257})}),invalid);
});
