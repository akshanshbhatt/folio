import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {ROOT, json, write} from '../src/common.mjs';
import {exportVerifiedFiles} from '../src/export-files.mjs';
import {wav} from '../src/speech.mjs';
import {changeStudio, initStudio, productionInputs, studioContext} from '../src/studio.mjs';
import {deliverStudio} from '../src/studio-delivery.mjs';
import {renderStudio} from '../src/studio-render.mjs';
import {encodeShot} from '../src/video.mjs';

function workspace(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'folio-progress-')));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

function assertCounts(events, unit, total) {
  for (const {phase, message} of events) {
    assert.match(phase, /^[a-z]+(?:-[a-z]+)*$/);
    assert.ok(message.trim());
  }
  const counts = events.filter(event => event.unit === unit);
  assert.ok(counts.every(event => event.total === total));
  assert.deepEqual(counts.map(event => event.completed), Array.from({length: total + 1}, (_, i) => i));
}

async function film(t) {
  const dir = workspace(t), channel = join(dir, 'channel'), id = 'blocks';
  const {root} = initStudio(join(dir, 'project'));
  await changeStudio(root, {action: 'add', data: {id, title: 'Blocks', format: 'custom', width: 320, height: 180}});
  const snapshot = () => {
    const ctx = studioContext(root, id);
    return {active: ctx.review?.active ?? null, signature: productionInputs(ctx).signature};
  };
  const before = snapshot();
  await changeStudio(root, {action: 'save', video: id, target: 'script', base: 0, status: 'ready',
    outputs: {text: 'One.\n\nTwo.'}});
  const events = [], onProgress = event => events.push(event);
  const build = (version, expected, hooks) => renderStudio(root, id,
    {version, expected, channel, profile: 'master', onProgress, ...hooks});

  write(join(channel, 'brand.json'), json(join(ROOT, 'tests/fixtures/studio.json')));
  write(join(channel, 'components/block.mjs'), 'export default c => c.fillRect(150,150,300,300)');
  const shots = ['one', 'two'].map(id => ({id, heading: id, component: 'block', direction: 'Draw the block.',
    refs: ['blocks'], lead: 0, hold: 0, motion: 0}));
  write(join(channel, 'episodes', id + '.json'), {id, shots, question: 'How many blocks?',
    sources: [{id, title: 'Blocks', locator: 'fixture', support: 'Two blocks', url: 'https://example.org/blocks'}]});
  const tone = Buffer.alloc(48000);
  for (let i = 0; i < 24000; i++) tone.writeInt16LE(Math.round(4000 * Math.sin(2 * Math.PI * 440 * i / 24000)), 2*i);
  for (const [index, shot] of shots.entries()) {
    const file = join(channel, 'takes', id, shot.id);
    write(file + '.json', [{text: ['One.', 'Two.'][index], start: 0, end: 1}]);
    writeFileSync(file + '.wav', wav(tone));
  }
  return {dir, root, channel, id, before, snapshot, build, events, onProgress};
}

test('Studio reports real shots and files, skips encoding on cache hits and rejects stale queued jobs', async t => {
  const {dir, root, id, before, snapshot, build, events, onProgress} = await film(t);
  await assert.rejects(build('v1', before), /inputs changed/);
  assert.deepEqual(events, []);
  const queued = snapshot();
  const first = await build('v1', queued);
  assertCounts(events, 'shots', 2);
  const frames = events.filter(e => e.unit === 'frames');
  // The two static holds each need only the first and last authored frame.
  assert.deepEqual(frames.filter(e => e.completed === 0).map(e => e.total), [2,2]);
  assert.equal(frames.filter(e => e.completed === e.total).length,2);
  for (const phase of ['assembling', 'encoding', 'verifying', 'packaging']) assert.ok(events.some(e => e.phase === phase));
  assert.equal(events.at(-1).phase, 'registering');

  events.length = 0;
  await assert.rejects(build('v2', queued), /active cut changed/);
  assert.deepEqual(events, []);
  const refreshed = snapshot();
  const second = await build('v2', refreshed);
  assert.equal(second.bundle, first.bundle);
  assertCounts(events, 'shots', 2);
  assert.ok(events.some(e => e.phase === 'checking-cache'));
  assert.ok(!events.some(e => e.phase === 'encoding' || e.phase === 'drawing'));

  events.length = 0;
  const destination = join(dir, 'delivery');
  const deliver = expected => deliverStudio(root, id, {version: 'v2', dir: destination, expected, onProgress});
  assert.throws(() => deliver(refreshed), /active cut changed/);
  assert.throws(() => deliver({active: 'v2', signature: before.signature}), /inputs changed/);
  assert.deepEqual(events, []);
  assert.equal(existsSync(destination), false);
  const result = deliver(snapshot());
  assertCounts(events, 'files', Object.keys(result.files).length);
  assert.equal(events[0].phase, 'verifying');
  assert.equal(events.at(-1).phase, 'finalizing');
});

test('cancellation during painting releases the encoder, the cache lock and the temporary build', async t => {
  const {root, id, snapshot, build} = await film(t);
  const stopped = Error('Cancelled');
  for (const stopAt of [0, 1]) {
    let drawing = false, frames = 0;
    await assert.rejects(build('v1', snapshot(), {
      onProgress(event) { drawing = event.phase === 'drawing'; },
      checkpoint() { if (drawing && frames++ === stopAt) throw stopped; },
      beforeCommit() { assert.fail('Cancelled while drawing'); },
    }), error => error === stopped);
    assert.equal(snapshot().active, null);
    const dir = join(root, 'videos', id);
    assert.deepEqual(readdirSync(join(dir, '.folio/render-cache/shots')), []);
    assert.deepEqual(readdirSync(join(dir, 'renders/studio', id, 'master')), []);
  }
});

test('a looping image overlay can be cancelled before or after its first input frame', async t => {
  const channel = workspace(t);
  writeFileSync(join(channel, 'overlay.png'), createCanvas(36, 64).toBuffer('image/png'));
  const stopped = Error('Cancelled');
  for (const stopAt of [0, 1]) {
    let drawing = false, frames = 0;
    await assert.rejects(encodeShot({
      channel, output: join(channel, 'out.mp4'), width: 320, height: 180, fps: 60, frames: 120,
      e: {format: 'long'}, brand: {theme: {paper: '#ffffff'}}, draw() {},
      shot: {id: 'still', component: 'media', params: {file: 'overlay.png'}},
      onFrames() { drawing = true; },
      checkpoint() { if (drawing && frames++ === stopAt) throw stopped; },
    }), error => error === stopped);
    assert.deepEqual(readdirSync(channel), ['overlay.png']);
  }
});

test('registration closes the control window once, outside the lock, then rechecks the original sources', async t => {
  const {root, id, channel, snapshot, build} = await film(t);
  const stopped = Error('Cancelled');
  const queued = snapshot();
  for (const action of ['cancel', 'edit', 'edit-output', 'commit']) {
    let commits = 0;
    const pending = build('v1', queued, {
      checkpoint() { assert.equal(commits, 0); },
      onProgress() { assert.equal(commits, 0); },
      beforeCommit() {
        assert.equal(existsSync(join(root, '.folio/studio.lock')), false);
        commits++;
        if (action === 'cancel') throw stopped;
        if (action === 'edit') write(join(channel, 'components/block.mjs'), 'export default c => c.fillRect(0,0,80,80)');
        if (action === 'edit-output') {
          const folder = join(root, 'videos', id, 'renders/studio', id, 'master');
          const {revision} = json(join(folder, 'latest.json'));
          write(join(folder, revision, 'timeline.json'), {});
        }
      },
    });
    if (action === 'cancel') await assert.rejects(pending, error => error === stopped);
    if (action === 'edit') await assert.rejects(pending, /Source changed during render/);
    if (action === 'edit-output') await assert.rejects(pending, /File changed during render/);
    if (action === 'commit') await pending;
    assert.equal(commits, 1);
    assert.equal(snapshot().active, action === 'commit' ? 'v1' : null);
  }
});

test('delivery cleans staged files on cancellation and checks previously copied media after the last pause', async t => {
  const {dir, root, id, snapshot, build} = await film(t);
  const cut = await build('v1', snapshot());
  const stopped = Error('Cancelled');
  for (const action of ['copy', 'cancel', 'commit', 'edit']) {
    const destination = join(dir, action);
    let commits = 0, copied = 0;
    const deliver = () => deliverStudio(root, id, {version: 'v1', dir: destination,
      checkpoint() {
        assert.equal(commits, 0);
        if (action === 'copy' && copied === 1) throw stopped;
      },
      onProgress(event) {
        assert.equal(commits, 0);
        if (event.unit === 'files') copied = event.completed;
      },
      beforeCommit() {
        assert.equal(existsSync(join(root, '.folio/studio.lock')), false);
        assert.equal(existsSync(destination), false);
        commits++;
        if (action === 'cancel') throw stopped;
        if (action === 'edit') writeFileSync(cut.file, 'replaced while paused');
      },
    });
    if (action === 'commit') deliver();
    else if (action === 'edit') assert.throws(deliver, /changed during export/);
    else assert.throws(deliver, error => error === stopped);
    assert.equal(commits, action === 'copy' ? 0 : 1);
    assert.equal(existsSync(destination), action === 'commit');
    assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('.folio-export-')), []);
  }
});

test('a failed copy never advances the file count or starts finalizing', t => {
  const dir = workspace(t), {root} = initStudio(join(dir, 'project'));
  const destination = join(dir, 'out');
  const events = [];
  assert.throws(() => exportVerifiedFiles({
    destination, exclude: root, checkFresh() { assert.fail('Copy did not finish'); },
    files: {notes: {content: 'Draft'}, project: {path: join(root, 'studio.json'), sha256: '0'.repeat(64)}},
    onProgress: event => events.push(event),
  }), /changed during export/);
  assert.deepEqual(events.map(e => [e.phase, e.completed, e.total]), [['copying', 0, 2], ['copying', 1, 2]]);
  assert.equal(existsSync(destination), false);
});
