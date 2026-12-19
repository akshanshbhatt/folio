import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {exists, ff, json, write} from '../src/common.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {runReviewWorker} from '../src/studio-worker.mjs';

async function until(condition) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for worker');
    await wait(10);
  }
}

async function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'folio-worker-')));
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    rmSync(root, {force: true, recursive: true});
  });
  initStudio(root, {title: 'Valley studio'});
  const video = await changeStudio(root, {action: 'add', data: {id: 'valley', title: 'A valley'}});
  const dir = join(root, 'videos', video.id);
  mkdirSync(join(dir, 'renders'));
  for (const [name, color] of [['v1', 'blue'], ['edited', 'red']]) {
    ff(['-f', 'lavfi', '-i', `color=${color}:s=160x90:r=24:d=1`, '-c:v', 'libx264',
      '-preset', 'ultrafast', join(dir, 'renders', name + '.mp4')]);
  }
  await registerStudioCut(root, video, {version: 'v1', file: join(dir, 'renders/v1.mp4')});
  const store = new ReviewStore(join(root, '.folio', 'review'));
  await store.upsertComment(video.id, {scope: 'audio', t: 0.5, text: 'Lower the score.'});
  await store.upsertComment(video.id, {scope: 'global', text: 'Warmer colors.'});
  const command = [process.execPath, 'local worker.mjs', 'literal $HOME'];
  writeFileSync(join(dir, command[1]), `
    import {readFileSync, writeFileSync, copyFileSync, existsSync} from 'node:fs';
    import {setTimeout as wait} from 'node:timers/promises';
    const request = JSON.parse(readFileSync(0, 'utf8'));
    writeFileSync('request.json', JSON.stringify({...request, arg: process.argv[2]}));
    while (existsSync('hold')) await wait(10);
    const version = request.activeVersion === 'v1' ? 'v2' : 'v3';
    const file = 'renders/' + version + '.mp4';
    const manifest = 'renders/' + version + '.json';
    copyFileSync('renders/edited.mp4', file);
    writeFileSync(manifest, JSON.stringify({scenes: [{scene_id: 'scene-01', label: 'Revised', t0: 0, t1: 1}]}));
    const replies = Object.fromEntries(request.outstanding.map(cid => [cid, 'Changed ' + cid]));
    console.log(JSON.stringify({version, file, manifest, replies}));
  `);
  const run = overrides => runReviewWorker({
    root, video, command, getContext: () => studioContext(root, video.id), once: true,
    signal: controller.signal, timeoutMs: 5000, intervalMs: 15, ...overrides,
  });
  const submit = () => store.submitRound(video.id, 'round-001');
  const state = () => store.getState(video.id);
  return {root, dir, video, store, controller, submit, state, run};
}

test('an exclusive listener hands a submitted review to a local command and leaves approval to the owner', async t => {
  const {run, submit, state, store, video, dir} = await fixture(t);
  const pending = run();
  await until(() => store.watcherStatus(video.id).active);
  await assert.rejects(run(), /already running/);
  assert.equal(store.watcherStatus('another-film').active, false);
  const {review_md_abs} = submit();
  assert.deepEqual(await pending, {round_id: 'round-001', version: 'v2', status: 'addressed'});
  const request = json(join(dir, 'request.json'));
  assert.equal(request.arg, 'literal $HOME');
  assert.equal(request.activeVersion, 'v1');
  assert.equal(request.context.project.title, 'Valley studio');
  assert.equal(request.context.review.rounds[0].status, 'in_progress');
  assert.equal(request.round.status, 'in_progress');
  assert.equal(request.reviewPath, review_md_abs);
  assert.deepEqual(request.outstanding, ['c001', 'c002']);
  assert.equal(state().watcher.active, false);
  assert.equal(state().version, 'v2');
  assert.equal(state().manifest.scenes[0].label, 'Revised');
  assert.deepEqual(state().rounds[0].comments.map(c => c.replies[0].text), ['Changed c001', 'Changed c002']);
  assert.equal(state().rounds[0].status, 'addressed');

  store.ownerDecideComment(video.id, 'round-001', 'c001', 'approved');
  store.ownerDecideComment(video.id, 'round-001', 'c002', 'reopened');
  await run();
  assert.deepEqual(json(join(dir, 'request.json')).outstanding, ['c002']);
  const [approved, revised] = state().rounds[0].comments;
  assert.equal(approved.status, 'approved');
  assert.equal(approved.replies.length, 1);
  assert.equal(revised.status, 'addressed');
  assert.equal(revised.addressed_in_version, 'v3');
});

test('bad output cannot publish a partial revision or trigger a retry without explicit resume', async t => {
  const {run, submit, state, dir, root} = await fixture(t);
  submit();
  const resumeRound = 'round-001';
  const result = {version: 'v2', file: 'renders/edited.mp4', replies: {c001: 'Changed', c002: 'Changed'}};
  const respond = data => [process.execPath, '-e', 'process.stdin.resume(); console.log(process.argv[1])', JSON.stringify(data)];
  await assert.rejects(run({once: false, command: respond({...result, replies: {c001: 'Changed'}})}), /c002.*--resume round-001/);
  const failure = studioContext(root, state().project.project_id).review.rounds[0].worker;
  assert.equal(failure.status, 'failed');
  assert.match(failure.step, /replies/);
  write(join(root, 'outside.json'), {scenes: []});
  symlinkSync(join(root, 'outside.json'), join(dir, 'link.json'));
  for (const [override, error] of [
    [{version: 'v1'}, /new version/], [{file: 'renders/v1.mp4'}, /fresh file/],
    [{manifest: 'link.json'}, /outside/], [{file: '../outside.mp4'}, /traversal/],
  ]) {
    await assert.rejects(run({resumeRound, command: respond({...result, ...override})}), error);
  }
  assert.equal(state().version, 'v1');
  assert.equal(state().rounds[0].status, 'in_progress');
  assert.ok(state().rounds[0].comments.every(c => c.replies.length === 0));
  assert.equal((await run({resumeRound, once: false})).version, 'v2');
});

test('a stale worker result cannot displace a concurrently published cut', async t => {
  const {root, dir, video, submit, state, run} = await fixture(t);
  submit();
  const hold = join(dir, 'hold');
  writeFileSync(hold, '');
  const pending = run();
  await until(() => exists(join(dir, 'request.json')));
  const file = join(dir, 'renders/alternate.mp4');
  copyFileSync(join(dir, 'renders/edited.mp4'), file);
  await registerStudioCut(root, video, {version: 'v9', file});
  rmSync(hold);
  await assert.rejects(pending, /changed.*stale/);
  assert.equal(state().version, 'v9');
  assert.equal(state().rounds[0].status, 'in_progress');
});

test('a competing reply is preserved and prevents publication of the stale batch', async t => {
  const {dir, video, store, submit, state, run} = await fixture(t);
  submit();
  const hold = join(dir, 'hold');
  writeFileSync(hold, '');
  const pending = run();
  await until(() => exists(join(dir, 'request.json')));
  await store.withProjectLock(video.id, () =>
    store.markCommentAddressed(video.id, 'round-001', 'c001', 'Already updated', 'v1'));
  rmSync(hold);
  await assert.rejects(pending, /changed.*stale/);
  assert.equal(state().version, 'v1');
  const [first, second] = state().rounds[0].comments;
  assert.equal(first.replies[0].text, 'Already updated');
  assert.equal(second.status, 'in_progress');
});

test('aborting the listener, command failures and timeouts release the worker and its heartbeat', async t => {
  const {dir, run, submit, state, controller} = await fixture(t);
  const idle = run({once: false});
  await until(() => state().watcher.active);
  controller.abort();
  await idle;
  assert.equal(state().watcher.active, false);
  submit();
  await assert.rejects(run({signal: undefined, command: [join(dir, 'missing-binary')]}), /ENOENT/);
  writeFileSync(join(dir, 'hold'), '');
  await assert.rejects(run({signal: undefined, resumeRound: 'round-001', timeoutMs: 200}), /timed out/);
  rmSync(join(dir, 'request.json'), {force: true});
  const busy = new AbortController();
  const pending = run({signal: busy.signal, resumeRound: 'round-001'});
  await until(() => exists(join(dir, 'request.json')));
  busy.abort();
  await assert.rejects(pending, /stopped.*--resume round-001/);
  assert.equal(state().version, 'v1');
  assert.equal(state().rounds[0].status, 'in_progress');
  assert.equal(state().watcher.active, false);
});
