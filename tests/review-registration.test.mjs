import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {ROOT, ff, json, write} from '../src/common.mjs';
import {inspectBundle} from '../src/integrity.mjs';
import {render} from '../src/render.mjs';
import {ReviewStore} from '../src/review-engine.mjs';

const cli = join(ROOT, 'src/cli.mjs');
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-review-register-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const store = new ReviewStore(join(dir, 'store'));
  const args = (...rest) => [cli, 'review', ...rest, '--store', store.storeDir];
  const review = (...rest) => JSON.parse(execFileSync(process.execPath, args(...rest), {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }));
  return {dir, store, args, review};
}

function video(root, color = 'blue') {
  mkdirSync(join(root, 'renders'), {recursive: true});
  ff(['-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=30:d=1`, '-c:v', 'libx264', join(root, 'renders/film.mp4')]);
}

test('native profile registration pins the revision, preserves both receipts and supports the packaged rebuild recipe', async t => {
  const {dir, store, review} = workspace(t);
  const channel = join(dir, 'channel');
  const recordings = join(dir, 'recordings');
  const brand = {...json(join(ROOT, 'tests/fixtures/studio.json')), modules: ['artwork']};
  const e = {
    id: 'mark', title: 'Spot the mark', format: 'short', question: 'Where is the mark?',
    sources: [{id: 'grid', title: 'Grid', url: 'https://example.org/grid', locator: 'demo', support: 'One mark.'}],
    shots: [{id: 'square', heading: 'Center', voice: 'One square.', direction: 'Hold.',
      component: 'grid', refs: ['grid'], motion: 0, transition: 'fade'}],
  };
  write(join(channel, 'brand.json'), brand);
  write(join(channel, 'episodes/mark.json'), e);
  write(join(channel, 'artwork/grid.mjs'), 'export default function draw(c) { c.fillRect(400,400,100,100); }');
  mkdirSync(join(recordings, e.id), {recursive: true});
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=24000', join(recordings, 'mark/square.wav')]);
  const first = await render({channel, brand, e, recordings, out: join(dir, 'out'), cache: join(dir, 'cache'), quiet: true});
  const profile = dirname(first);
  const root = dirname(profile);
  const register = (path, version) => review('register', '--bundle', path, '--project', 'desk', '--version', version);
  register(profile, 'v1');
  const {manifest} = store.getState('desk');
  assert.equal(manifest.folio_revision, inspectBundle(first).revision);
  assert.equal(manifest.video_rel, `review/${manifest.folio_revision}/film.mp4`);
  assert.ok(manifest.scenes[0].sources.some(f => f.endsWith('/artwork/grid.mjs')));
  assert.equal(manifest.scenes[0].transition_in.type, 'fade');
  assert.match(manifest.scenes[0].rebuild_cmd, /folio proof mark --shot square/);
  assert.match(manifest.assembly_cmd, /--recordings .review-edit\/takes/);
  assert.equal(manifest.transcript[0].text, 'One square.');
  await store.upsertComment('desk', {scope: 'global', text: 'Move the square.'});
  store.submitRound('desk', 'round-001');
  assert.ok(existsSync(join(profile, 'rounds/round-001/REVIEW.md')));

  cpSync(join(root, manifest.source_project_rel), join(root, '.review-edit'), {recursive: true});
  write(join(root, '.review-edit/artwork/grid.mjs'), 'export default function draw(c) { c.fillRect(500,400,100,100); }');
  const second = execFileSync(process.execPath, [cli, ...manifest.assembly_cmd.split(' ').slice(1), '--quiet'], {
    cwd: root, encoding: 'utf8',
  }).trim();
  assert.notEqual(first, second);
  register(second, 'v2');
  assert.equal(store.getState('desk').manifest.folio_revision, inspectBundle(second).revision);
  assert.equal(store.getState('desk', 'v1').manifest.folio_revision, inspectBundle(first).revision);
  assert.equal(store.getState('desk').rounds[0].status, 'submitted');
  assert.throws(() => register(profile, 'v1'), /already exists/);
  register(first, 'v1');
  assert.equal(store.getState('desk').version, 'v2');
});

test('custom registration roots relative manifests and rejects invalid or conflicting project data before writing', t => {
  const {dir, store, review} = workspace(t);
  const root = join(dir, 'episode');
  video(root);
  const options = {project: 'sample', version: 'v1', root, video: 'renders/film.mp4'};
  const scene = {scene_id: 'intro', t0: 0, t1: 1, local_t0: 12};
  const register = manifest => store.registerVersion({...options, manifest});
  assert.throws(() => register({scenes: [scene, scene]}), /duplicate scene/);
  assert.throws(() => register({scenes: [{t0: 1, t1: 0}]}), /time interval/);
  assert.throws(() => register({scenes: [scene], transcript: [{text: 'Invalid'}]}), /transcript cue/);
  assert.throws(() => store.registerVersion({...options, project: 'projects'}), /reserved/);
  assert.throws(() => store.registerVersion({...options, root: store.storeDir, video: '../episode/renders/film.mp4'}), /inside the project root/);
  if (process.platform !== 'win32') {
    symlinkSync(join(root, options.video), join(dir, 'store/link.mp4'));
    assert.throws(() => store.registerVersion({...options, root: store.storeDir, video: 'link.mp4'}), /inside the project root/);
  }
  assert.equal(existsSync(join(root, 'review')), false);
  write(join(root, 'renders/manifest.json'), {scenes: [scene]});
  review('register', '--project', 'sample', '--title', 'Custom title', '--root', root, '--version', 'v1',
    '--video', options.video, '--manifest', 'renders/manifest.json');
  assert.equal(store.getState('sample').manifest.scenes[0].local_t1, 13);
  assert.throws(() => store.registerVersion({...options, project: 'another'}), /already belongs/);
  assert.throws(() => store.registerVersion({...options, root: dir, video: 'episode/renders/film.mp4'}), /registered at/);
  write(join(root, 'renders/cues.json'), {transcript: [{t0: 0, t1: 1.0004, text: 'Last line.'}]});
  review('register', '--project', 'sample', '--root', root, '--version', 'v2', '--video', options.video,
    '--manifest', 'renders/cues.json');
  const state = store.getState('sample');
  assert.equal(state.project.title, 'Custom title');
  assert.equal(state.manifest.scenes[0].scene_id, 'scene-01');
  assert.equal(state.manifest.transcript[0].t1, 1);
  assert.equal(store.listProjects().length, 1);
  video(root, 'red');
  assert.throws(() => store.registerVersion({...options, version: 'v3'}), /changed on disk/);
  assert.equal(store.getState('sample').version, 'v2');
});

test('an empty --project never advertises a global watcher or polls the wrong inbox', t => {
  const {review, store} = workspace(t);
  assert.throws(() => review('watch', '--project', '', '--timeout', '0.02'), /non-empty --project/);
  assert.throws(() => review('inbox', '--project', '  '), /non-empty --project/);
  assert.equal(existsSync(store.watchersDir), false);
  assert.deepEqual(review('inbox'), {pending:[]});
  assert.equal(review('watch', '--timeout', '0.02').event, 'timeout');
});

test('watch reports live project-specific presence, wakes on submission and clears presence on exit', async t => {
  const {dir, store, args, review} = workspace(t);
  const root = join(dir, 'episode');
  video(root);
  store.registerVersion({project: 'test', version: 'v1', root, video: 'renders/film.mp4'});
  await store.upsertComment('test', {scope: 'global', text: 'Shorten the cut.'});
  const watcher = promisify(execFile)(process.execPath, args('watch', '--project', 'test', '--interval', '0.2', '--timeout', '8'));
  for (let i = 0; i < 100 && !store.watcherStatus('test').active; i++) await delay(50);
  assert.equal(store.getState('test').watcher.active, true);
  assert.equal(store.watcherStatus('other').active, false);
  store.submitRound('test', 'round-001');
  const event = JSON.parse((await watcher).stdout);
  assert.equal(event.event, 'round_submitted');
  assert.equal(event.round_id, 'round-001');
  assert.equal(store.watcherStatus('test').active, false);
  assert.equal(review('inbox', '--project', 'test').pending[0].review_md_abs, event.review_md_abs);
  assert.equal(review('watch', '--project', 'other', '--timeout', '0.05').event, 'timeout');
  assert.equal(store.watcherStatus().active, false);
  assert.throws(() => review('watch', '--interval', 'oops'), /positive --interval/);
});

test('simultaneous CLI saves share one draft and retain every frame', async t => {
  const {dir, store, args} = workspace(t);
  const root = join(dir, 'episode');
  video(root);
  store.registerVersion({project: 'test', version: 'v1', root, video: 'renders/film.mp4'});
  const notes = ['first', 'second', 'third', 'fourth'];
  const saved = await Promise.all(notes.map(async (text, i) => {
    const payload = JSON.stringify({text, t: i / 10});
    const {stdout} = await promisify(execFile)(process.execPath, args('comment', '--project', 'test', '--json', payload));
    return JSON.parse(stdout).comment_id;
  }));
  const {rounds} = store.getState('test');
  assert.equal(rounds.length, 1);
  assert.equal(rounds[0].comments.length, notes.length);
  assert.equal(new Set(saved).size, notes.length);
  for (const [i, id] of saved.entries()) {
    const comment = rounds[0].comments.find(c => c.comment_id === id);
    assert.equal(comment.text, notes[i]);
    assert.equal(comment.frame, i * 3);
    assert.ok(existsSync(join(root, 'review/rounds/round-001', comment.annotated_frame_rel)));
  }
});
