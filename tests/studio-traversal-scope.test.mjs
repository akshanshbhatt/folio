import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {treeHash, write} from '../src/common.mjs';
import {changeStudio, initStudio} from '../src/studio.mjs';
import {OperationError} from '../src/studio-operation-schema.mjs';
import {listStudio} from '../src/studio-traversal.mjs';

const project = {kind:'project'};
const gears = {kind:'video', id:'gears'};
const stage = target => ({kind:'target', video:'gears', target});
const query = (parent, kind, limit = 1) => ({version:1, operation:'list', parent, kind, limit});
const scope = {
  id:'editor', canVideo:id => id !== 'buried',
  canTarget:(video, target) => video !== 'buried' && !['audio', 'scene/hidden'].includes(target),
};

async function workshop(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-traversal-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const {root} = initStudio(join(dir, 'Workshop'), {title:'PRIVATE project'});
  const add = id => changeStudio(root, {action:'add', data:{id, title:'PRIVATE video'}});
  const save = (target, base = 0) => changeStudio(root, {action:'save', video:'gears', target, base,
    outputs:{text:'PRIVATE draft', config:{note:'PRIVATE configuration'}}});
  await add('gears');
  await add('pulleys');
  for (const target of ['script', 'visuals', 'scenes', 'scene/axle', 'audio', 'assembly']) await save(target);
  await changeStudio(root, {action:'comment', video:'gears', target:'script', base:1, author:'Editor', text:'PRIVATE comment'});
  return {root, dir, add, save};
}

function page(root, request, policy = scope) {
  const before = treeHash(root);
  try {
    const result = listStudio(root, request, policy);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|buried|scene\/hidden|folio-traversal-/);
    return result;
  } finally {
    assert.equal(treeHash(root), before);
  }
}

function refused(root, request, policy, code = 'UNAVAILABLE') {
  let result;
  assert.throws(() => page(root, request, policy), error => {
    assert.ok(error instanceof OperationError);
    assert.equal(error.code, code);
    result = JSON.stringify(error);
    assert.doesNotMatch(result, /PRIVATE|buried|scene\/hidden|folio-traversal-/);
    return true;
  });
  return result;
}

test('09-A/B · adding, editing and corrupting hidden records leaves visible pages and cursors unchanged', async t => {
  const {root, add, save} = await workshop(t);
  const videos = query(project, 'video'), inputs = query(stage('assembly'), 'input');
  const listings = [videos, query(gears, 'target'), inputs, query(stage('script'), 'consumer')];
  const before = listings.map(request => page(root, request));
  const [first,, sources, consumers] = before;
  assert.deepEqual(first.items.map(item => item.id), ['gears']);
  assert.deepEqual(sources.items.map(item => [item.kind, item.id]), [['scene', 'scene/axle']]);
  assert.deepEqual(consumers.items.map(item => item.id), ['visuals']);
  assert.equal(consumers.nextCursor, null);
  await add('buried');
  await save('scene/hidden');
  await save('audio', 1);
  assert.deepEqual(listings.map(request => page(root, request)), before);
  for (const path of ['buried/video.json', 'gears/scenes/hidden/v1.json', 'gears/stages/audio/v2.json']) {
    write(join(root, 'videos', path), '{PRIVATE invalid JSON');
  }
  assert.deepEqual(listings.map(request => page(root, request)), before);
  for (const [request, cursor, expected] of [[videos, first.nextCursor, 'pulleys'], [inputs, sources.nextCursor, 'scenes']]) {
    assert.match(cursor, /^[a-f0-9]{64}$/);
    const last = page(root, {...request, cursor});
    assert.deepEqual(last.items.map(item => item.id), [expected]);
    assert.equal(last.nextCursor, null);
  }
});

test('09-A/B · a denied parent looks missing even on a valid continuation', async t => {
  const {root, save} = await workshop(t);
  await save('scene/axle', 1);
  const history = query(stage('scene/axle'), 'revision');
  const first = page(root, history);
  assert.equal(first.parentRevision, 2);
  assert.deepEqual(first.items.map(item => [item.kind, item.id]), [['revision','v1']]);
  const resume = {...history, cursor:first.nextCursor};
  assert.deepEqual(page(root, resume).items.map(item => item.id), ['v2']);
  const missing = refused(root, query(stage('scene/missing'), 'revision'), scope);
  for (const denied of [false, 'true', Promise.resolve(true)]) {
    assert.equal(refused(root, resume, {...scope, canTarget:() => denied}), missing);
  }
  const targets = query(gears, 'target');
  const cursor = page(root, targets).nextCursor;
  const unavailable = refused(root, query({kind:'video', id:'missing'}, 'target'), scope);
  assert.equal(refused(root, {...targets, cursor}, {...scope, canVideo:() => false}), unavailable);
  refused(root, resume, {...scope, canVideo:() => false});
});

test('09-B · incomplete policy and non-boolean grants cannot open a video', async t => {
  const {root} = await workshop(t);
  const targets = query(gears, 'target');
  for (const policy of [
    {id:scope.id, canVideo:scope.canVideo},
    {id:scope.id, canTarget:scope.canTarget},
    {...scope, canVideo:() => 1},
    {...scope, canVideo:async () => true},
  ]) refused(root, targets, policy);
});

test('09-A · a cursor stays with its project, policy, relationship, parent and limit', async t => {
  const {root, dir} = await workshop(t);
  const request = query(gears, 'target');
  const resume = {...request, cursor:page(root, request).nextCursor};
  const copy = join(dir, 'copy');
  cpSync(root, copy, {recursive:true});
  refused(copy, resume, scope, 'STALE_CURSOR');
  refused(root, resume, {...scope, id:'another-editor'}, 'STALE_CURSOR');
  refused(root, {...resume, limit:2}, scope, 'STALE_CURSOR');
  refused(root, {...resume, parent:{kind:'video', id:'pulleys'}}, scope, 'STALE_CURSOR');
  const inputs = query(stage('assembly'), 'input');
  const cursor = page(root, inputs).nextCursor;
  refused(root, {...inputs, cursor, kind:'consumer'}, scope, 'STALE_CURSOR');
});

test('09-A · visible revision, membership and permission changes invalidate the original page', async t => {
  const {root, save} = await workshop(t);
  const request = query(stage('assembly'), 'input');
  const resume = () => ({...request, cursor:page(root, request).nextCursor});
  const first = resume();
  await save('scenes', 1);
  refused(root, first, scope, 'STALE_CURSOR');
  const second = resume();
  await save('scene/wheel');
  refused(root, second, scope, 'STALE_CURSOR');
  const narrower = {...scope, canTarget:(video,id) => scope.canTarget(video,id) && id !== 'scene/wheel'};
  refused(root, resume(), narrower, 'STALE_CURSOR');
});

test('09-A/D · retry a changed view once and stop if permissions keep changing', async t => {
  const {root} = await workshop(t);
  const request = query(project, 'video', 20);
  let reads = 0;
  const changing = {...scope, canVideo:id => id !== 'pulleys' || ++reads === 1};
  const result = page(root, request, changing);
  assert.deepEqual(result.items.map(row => row.id), ['gears']);
  assert.equal(reads, 4);
  reads = 0;
  refused(root, request, {...scope, canVideo:id => id !== 'pulleys' || ++reads % 2 === 1}, 'STALE_INPUT');
  assert.equal(reads, 4);
});

test('09-A · the validated parent stays fixed even if the caller reuses its request', async t => {
  const {root} = await workshop(t);
  const request = query(stage('script'), 'consumer', 20);
  const policy = {...scope, canVideo:() => {
    request.parent.target = 'visuals';
    return true;
  }};
  const result = page(root, request, policy);
  assert.deepEqual(result.parent, stage('script'));
  assert.deepEqual(result.items.map(row => row.id), ['visuals']);
  request.parent.target = 'assembly';
  assert.deepEqual(result.parent, stage('script'));
});

test('09-B · a rejected async permission cannot expose a page or crash the host', async t => {
  const {root} = await workshop(t);
  refused(root, query(gears, 'target'), {...scope, canVideo:async () => { throw new Error('PRIVATE'); }});
  await new Promise(resolve => setImmediate(resolve));
});

test('09-A/B · hidden linked entries cannot change visible pages or their cursors', async t => {
  const {root,dir} = await workshop(t);
  const requests = [query(project,'video'), query(gears,'target'), query(stage('assembly'),'input'),
    query(stage('visuals'),'consumer')];
  const before = requests.map(request => page(root, request));
  const outside = join(dir, 'outside');
  write(join(outside,'v1.json'), '{PRIVATE invalid JSON');
  for (const name of ['buried','gears/scenes/hidden']) {
    symlinkSync(outside, join(root,'videos',name), process.platform === 'win32' ? 'junction' : 'dir');
  }
  assert.deepEqual(requests.map(request => page(root, request)), before);
  for (const request of requests) refused(root, request, {id:'owner', canVideo:() => true, canTarget:() => true});
});

test('09-A/B · a narrow query checks only its parent and candidate neighbors', async t => {
  const {root} = await workshop(t);
  const seen = new Set();
  const policy = {id:'writer',canVideo:() => true,canTarget:(_, id) => { seen.add(id); return true; }};
  for (const [target, kind, expected] of [
    ['script','revision',['v1']], ['script','consumer',['audio','visuals']], ['script','input',['story']],
    ['scene/axle','input',['visuals']], ['scene/axle','consumer',['assembly']],
    ['assembly','input',['audio','scene/axle','scenes']], ['visuals','consumer',['scene/axle','scenes','thumbnail']],
  ]) {
    seen.clear();
    const result = page(root, query(stage(target), kind, 20), policy);
    assert.deepEqual(result.items.map(row => row.id), expected);
    assert.deepEqual(seen, new Set(kind === 'revision' ? [target] : [target, ...expected]));
  }
});

test('09-B · stop the current page if the policy identity changes during authorization', async t => {
  const {root} = await workshop(t);
  const policy = {...scope, canVideo() { this.id = 'replacement'; return true; }};
  refused(root, query(gears, 'target'), policy);
});
