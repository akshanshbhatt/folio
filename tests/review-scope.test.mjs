import assert from 'node:assert/strict';
import fs, {existsSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ff, json, write} from '../src/common.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {changeStudio, initStudio, openStudio, studioContext} from '../src/studio.mjs';
import {runReviewWorker} from '../src/studio-worker.mjs';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-scope-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const {root} = initStudio(join(dir, 'Workshop'));
  const store = new ReviewStore(openStudio(root).storeDir);
  const folder = id => join(root, 'videos', id);
  const review = id => join(folder(id), 'review');
  return {root, store, folder, review};
}

function observeInboxes(t) {
  const reads = [];
  const original = ReviewStore.prototype._readInbox;
  t.mock.method(ReviewStore.prototype, '_readInbox', function(dir) {
    reads.push(dir);
    return original.call(this, dir);
  });
  return reads;
}

async function registeredWheel(t) {
  const {root, store, folder, review} = workspace(t);
  await changeStudio(root, {action:'add', data:{id:'wheel', title:'Wheel'}});
  await changeStudio(root, {action:'save', video:'wheel', target:'script', base:0, outputs:{text:'Watch the axle.'}});
  const video = join(folder('wheel'), 'cuts', 'first.mp4');
  ff(['-f','lavfi','-i','color=s=160x90:r=24:d=1','-f','lavfi','-i','sine=duration=1',
    '-c:v','libx264','-c:a','aac',video]);
  store.registerVersion({project:'wheel', version:'v1', root:folder('wheel'), video});
  const dir = review('wheel');
  return {store, dir, version:join(dir, 'versions/v1'), context:() => studioContext(root, 'wheel', 'script')};
}

test('07-A · Script context reads each selected review record once and skips the waveform', async t => {
  const {store, dir, version, context} = await registeredWheel(t);
  const before = context();
  assert.equal(before.assignment.base, 1);
  assert.deepEqual(before.review.rounds, []);
  await store.upsertComment('wheel', {scope:'global', text:'Check the axle'});
  store.submitRound('wheel', 'round-001');

  const paths = [store.registryPath, join(dir,'project.json'), join(dir,'inbox.json'),
    join(version,'manifest.json'), join(dir,'rounds/round-001/round.json'), join(version,'waveform.json')];
  const reads = [];
  const read = fs.readFileSync;
  const spy = t.mock.method(fs, 'readFileSync', (file, ...args) => {
    reads.push(file);
    return read(file, ...args);
  });
  syncBuiltinESMExports();
  let after;
  try {
    after = context();
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(paths.map(path => reads.filter(file => file === path).length), [1,1,1,1,1,0]);
  assert.deepEqual(after.assignment, before.assignment);
  assert.equal(after.review.active, 'v1');
  assert.equal(after.review.rounds[0].status, 'submitted');
  assert.equal(after.review.rounds[0].notes[0].text, 'Check the axle');
  const desk = store.getState('wheel');
  assert.ok(desk.waveform.peaks.some(n => n > 0));
  assert.equal(desk.inbox.pending_rounds[0].round_id, 'round-001');
  assert.deepEqual(after.review.watcher, desk.watcher);
});

test('07-A · a damaged waveform affects the desk but leaves Script context available', async t => {
  const {store, version, context} = await registeredWheel(t);
  const original = context();
  write(join(version, 'waveform.json'), '{');
  assert.throws(() => store.getState('wheel'), SyntaxError);
  assert.deepEqual(context(), original);
  write(join(version, 'manifest.json'), '{');
  assert.throws(context, SyntaxError);
});

test('07-A · replacing the review folder during lookup cannot mix two cuts', async t => {
  const {dir, context} = await registeredWheel(t);
  const read = ReviewStore.prototype._readInbox;
  t.mock.method(ReviewStore.prototype, '_readInbox', function(path) {
    const inbox = read.call(this, path);
    fs.renameSync(dir, dir + '-original');
    fs.cpSync(dir + '-original', dir, {recursive:true});
    write(join(dir, 'rounds/round-001/round.json'), {round_id:'round-001', comments:[{text:'Other cut'}]});
    return inbox;
  }, {times:1});
  assert.throws(context, /review folder changed/i);
  assert.equal(context().review.rounds[0].notes[0].text, 'Other cut');
});

test('07-A · registration in the same folder invalidates an in-flight context read', async t => {
  const {dir, store, context} = await registeredWheel(t);
  const read = ReviewStore.prototype._readInbox;
  t.mock.method(ReviewStore.prototype, '_readInbox', function(path) {
    const inbox = read.call(this, path);
    const root = join(dir, '..');
    fs.copyFileSync(join(root, 'cuts/first.mp4'), join(root, 'cuts/next.mp4'));
    store.registerVersion({project:'wheel', version:'v2', root, video:'cuts/next.mp4'});
    return inbox;
  }, {times:1});
  assert.throws(context, /review.*changed/i);
  const {review} = context();
  assert.equal(review.active, 'v2');
  assert.deepEqual(review.versions.map(row => row.version), ['v1', 'v2']);
});

test('07-A · a Script read skips other cuts, including before the first registration', async t => {
  const {root, store, folder, review} = workspace(t);
  for (const id of ['gears', 'wheel']) {
    await changeStudio(root, {action:'add', data:{id, title:id}});
  }
  const register = id => {
    const video = join(folder(id), 'cuts', 'first.mp4');
    ff(['-f','lavfi','-i','color=s=160x90:r=24:d=1','-c:v','libx264',video]);
    store.registerVersion({project:id, version:'v1', root:folder(id), video});
  };
  register('gears');
  const reads = observeInboxes(t);
  const context = () => studioContext(root, 'wheel', 'script');
  assert.equal(context().review, null);
  assert.deepEqual(reads, []);

  register('wheel');
  await store.upsertComment('wheel', {scope:'global', text:'Check the axle'});
  store.submitRound('wheel', 'round-001');
  reads.length = 0;
  const {assignment, review:cut} = context();
  assert.equal(assignment.target, 'script');
  assert.equal(cut.active, 'v1');
  assert.equal(cut.rounds[0].notes[0].text, 'Check the axle');
  assert.deepEqual(reads, [review('wheel')]);

  const registry = json(store.registryPath);
  registry.projects.wheel.project_root = folder('gears');
  write(store.registryPath, registry);
  reads.length = 0;
  assert.throws(context, /belongs to another folder/);
  assert.deepEqual(reads, []);
});

test('07-A · a worker rejects a different video folder before polling or claiming a round', async t => {
  const {root, store, folder} = workspace(t);
  const video = await changeStudio(root, {action:'add', data:{id:'wheel', title:'Wheel'}});
  write(store.registryPath, {projects:{wheel:{project_root:folder('gears')}}});
  write(join(folder('gears'), 'review/project.json'), {project_id:'gears'});
  const reads = observeInboxes(t);
  await assert.rejects(runReviewWorker({
    root, video, command:[process.execPath], getContext:() => assert.fail('unexpected handoff'),
    signal:AbortSignal.timeout(500), intervalMs:10,
  }), /belongs to another folder/);
  assert.deepEqual(reads, []);
  assert.equal(store.watcherStatus().active, false);
  assert.equal(existsSync(join(store.storeDir, 'worker-wheel.lock')), false);
});

test('07-A · a linked review folder cannot redirect Studio to another inbox', async t => {
  const {root, store, folder, review} = workspace(t);
  await changeStudio(root, {action:'add', data:{id:'wheel', title:'Wheel'}});
  write(store.registryPath, {projects:{wheel:{project_root:folder('wheel')}}});
  write(join(review('gears'), 'project.json'), {project_id:'gears'});
  symlinkSync(review('gears'), review('wheel'), 'dir');
  const reads = observeInboxes(t);
  assert.throws(() => studioContext(root, 'wheel'), /local folder/);
  assert.deepEqual(reads, []);
});

function projects(t) {
  const {store, folder, review} = workspace(t);
  const registry = {projects:{}};
  for (const [id, day] of [['gears', '01'], ['wheel', '02']]) {
    registry.projects[id] = {project_root:folder(id)};
    write(join(review(id), 'project.json'), {
      title:id, updated_at:'2026-01-' + day, active_version:'v1',
      versions:[{version:'v1'}, {version:'stream', stream_for:'v1'}],
    });
    write(join(review(id), 'inbox.json'), {pending_rounds:[{round_id:'round-001', status:'submitted'}]});
  }
  write(store.registryPath, registry);
  return {store, folder, review, reads:observeInboxes(t)};
}

test('07-A · a scoped poll reads one inbox once and sees new work on the next poll', t => {
  const {store, review, reads} = projects(t);
  const [round] = store.pendingReviews('wheel');
  assert.deepEqual(round, {project_id:'wheel', title:'wheel', round_id:'round-001', status:'submitted'});
  assert.deepEqual(reads, [review('wheel')]);
  write(join(review('wheel'), 'inbox.json'), {pending_rounds:[
    {round_id:'round-001', status:'in_progress'}, {round_id:'round-002', status:'submitted'},
  ]});
  assert.deepEqual(store.pendingReviews('wheel').map(r => r.status), ['in_progress', 'submitted']);
  assert.deepEqual(reads, [review('wheel'), review('wheel')]);
});

test('07-A · scoped access checks only a registered ID and never widens a denied or missing read', t => {
  const {store, review, reads} = projects(t);
  const checked = [];
  const limited = new ReviewStore(store.storeDir, id => {
    checked.push(id);
    return id === 'gears';
  });
  for (const id of ['', 'missing', 'constructor', '__proto__', 'wheel']) {
    assert.deepEqual(limited.pendingReviews(id), []);
  }
  assert.deepEqual(checked, ['wheel']);
  assert.deepEqual(reads, []);
  assert.deepEqual(limited.pendingReviews().map(r => r.project_id), ['gears']);
  assert.deepEqual(reads, [review('gears')]);
});

test('07-A · global results keep ordering, counts and summary fields, skipping unreadable entries', t => {
  const {store, folder, review, reads} = projects(t);
  const list = store.listProjects();
  assert.deepEqual(list.map(p => p.project_id), ['wheel', 'gears']);
  assert.deepEqual(list[0], {
    project_id:'wheel', title:'wheel', project_root:folder('wheel'),
    latest_version:'v1', version_count:1, pending_rounds:1, updated_at:'2026-01-02',
  });
  reads.length = 0;
  assert.deepEqual(store.pendingReviews().map(r => r.project_id), ['wheel', 'gears']);
  assert.deepEqual(reads.sort(), [review('gears'), review('wheel')].sort());
  write(join(review('wheel'), 'inbox.json'), '{');
  assert.deepEqual(store.pendingReviews('wheel'), []);
  assert.deepEqual(store.listProjects(), [list[1]]);
  write(store.registryPath, '{');
  assert.throws(() => store.pendingReviews('wheel'), SyntaxError);
});

test('07-A · a malformed queue cannot break polling for a healthy neighbor', t => {
  const {store, review} = projects(t);
  write(join(review('wheel'), 'inbox.json'), {pending_rounds:{}});
  assert.deepEqual(store.pendingReviews('wheel'), []);
  assert.deepEqual(store.pendingReviews().map(r => r.project_id), ['gears']);
});

test('07-A · damaged registrations and mismatched review files cannot redirect a poll', t => {
  const {store, review, reads} = projects(t);
  const registry = json(store.registryPath);
  registry.projects.missing = null;
  registry.projects.invalid = {project_root:42};
  write(store.registryPath, registry);
  write(join(review('wheel'), 'project.json'), {project_id:'gears'});
  assert.deepEqual(store.pendingReviews().map(r => r.project_id), ['gears']);
  assert.deepEqual(reads, [review('gears')]);
  write(join(review('wheel'), 'project.json'), {project_id:'wheel'});
  write(join(review('wheel'), 'inbox.json'), {project_id:'gears', pending_rounds:[{status:'submitted'}]});
  assert.deepEqual(store.pendingReviews('wheel'), []);
  assert.deepEqual(store.pendingReviews().map(r => r.project_id), ['gears']);
});

test('07-A · a stored round cannot change the identity of its project', t => {
  const {store, review} = projects(t);
  write(join(review('wheel'), 'inbox.json'), {pending_rounds:[
    {round_id:'round-001', status:'submitted', project_id:'gears', title:'gears'},
  ]});
  assert.deepEqual(store.pendingReviews('wheel'), [
    {round_id:'round-001', status:'submitted', project_id:'wheel', title:'wheel'},
  ]);
});
