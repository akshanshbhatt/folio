import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, renameSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {changeStudio, initStudio} from '../src/studio.mjs';
import {studioOperation} from '../src/studio-operations.mjs';
import {createConsumerReview} from '../src/studio-consumer-review.mjs';

const video = 'gears';

async function workshop(t) {
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-consumers-')));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  await changeStudio(root, {action:'add', data:{id:video, title:'Gears'}});
  const save = (target, base = 0) => changeStudio(root, {
    action:'save', video, target, base, outputs:{text:'Private text'},
  });
  return {root, save};
}

test('09-A · follow only the direct consumers of Script before choosing another branch', async t => {
  const {root} = await workshop(t);
  const request = {version:1, operation:'list', parent:{kind:'target', video, target:'script'}, kind:'consumer'};
  const {items} = await studioOperation(root, request);
  assert.deepEqual(items.map(item => item.id), ['audio','visuals']);
  const review = createConsumerReview(root, video, 'script');
  assert.throws(() => review.follow('assembly'), {code:'INVALID_REQUEST'});
  const first = review.follow('script');
  assert.deepEqual(first.pending, items.map(item => item.id));
  assert.equal(first.hops, 1);
  assert.equal(first.rows, 2);
  assert.equal(first.incomplete, true);
  assert.deepEqual(review.follow('script'), first);
  first.items[0].via.push('unrelated');
  assert.deepEqual(review.result().items[0], {id:'audio', revision:0, via:['script']});
});

test('09-A · a previously expanded Assembly keeps every visible reason exactly once', async t => {
  const {root, save} = await workshop(t);
  for (const target of ['story','script','visuals','scenes','scene/axle','audio','assembly']) await save(target);
  const review = createConsumerReview(root, video, 'script');
  for (const id of ['script','audio','assembly','visuals','scenes','scene/axle','thumbnail','review','release']) {
    review.follow(id);
  }
  const result = review.result();
  assert.equal(result.incomplete, false);
  assert.deepEqual(result.pending, []);
  assert.equal(result.hops, 9);
  assert.equal(result.rows, 11);
  assert.deepEqual(result.items.filter(item => item.id === 'assembly'), [
    {id:'assembly', revision:1, via:['audio','scene/axle','scenes']},
  ]);
  assert.doesNotMatch(JSON.stringify(result), /Private/);
});

test('09-A · hidden routes leave no reason and a changed scope invalidates cached results', async t => {
  const {root} = await workshop(t);
  const hidden = new Set(['audio']);
  const policy = {id:'local', canVideo:id => id === video, canTarget:(_, target) => !hidden.has(target)};
  const review = createConsumerReview(root, video, 'script', {policy});
  for (const target of ['script','visuals','scenes']) review.follow(target);
  assert.doesNotMatch(JSON.stringify(review.result()), /audio/);
  assert.deepEqual(review.result().items.find(item => item.id === 'assembly').via, ['scenes']);
  hidden.add('visuals');
  assert.throws(() => review.result(), {code:'UNAVAILABLE'});
  hidden.delete('visuals');
  assert.throws(() => review.follow('assembly'), {code:'UNAVAILABLE'});
  const next = createConsumerReview(root, video, 'script', {policy});
  next.follow('script');
  policy.id = 'changed';
  assert.throws(() => next.result(), {code:'UNAVAILABLE'});
});

test('09-A · malformed selectors never reach host policy callbacks', async t => {
  const {root} = await workshop(t);
  let calls = 0;
  const grant = () => { calls++; return true; };
  const policy = {id:'local', canVideo:grant, canTarget:grant};
  const review = createConsumerReview(root, '../invalid', 'script', {policy});
  assert.throws(() => review.follow('script'), {code:'INVALID_REQUEST'});
  assert.equal(calls, 0);
});

test('09-B · an unavailable or changing policy ID cannot expose cached results or host errors', async t => {
  const {root} = await workshop(t);
  const policy = {id:'editor', canVideo:() => true, canTarget:() => true};
  const review = createConsumerReview(root, video, 'script', {policy});
  review.follow('script');
  policy.canVideo = () => {
    policy.id = 'new-scope';
    return true;
  };
  assert.throws(() => review.result(), {code:'UNAVAILABLE'});
  policy.id = 'editor';
  assert.throws(() => review.result(), {code:'UNAVAILABLE'});

  Object.defineProperty(policy, 'id', {get() { throw new Error('Private host detail'); }});
  assert.throws(() => createConsumerReview(root, video, 'script', {policy}), {code:'UNAVAILABLE'});
});

for (const replaced of ['project', 'video']) {
  test(`09-A/B · replacing the ${replaced} directory cannot mix projects across hops`, async t => {
    const {root, save} = await workshop(t);
    const other = await workshop(t);
    const stash = mkdtempSync(join(tmpdir(), 'folio-original-'));
    t.after(() => rmSync(stash, {recursive:true, force:true}));
    const policy = {id:'original', canVideo:id => id === video, canTarget:() => true};
    const review = createConsumerReview(root, video, 'script', {policy});
    assert.deepEqual(review.follow('script').pending, ['audio', 'visuals']);

    // Keep the other directory's identity and all observed revisions fixed.
    const dir = root => join(root, 'videos', video);
    if (replaced === 'project') {
      renameSync(root, join(stash, 'project'));
      renameSync(other.root, root);
      renameSync(dir(root), join(stash, 'unused'));
      renameSync(dir(join(stash, 'project')), dir(root));
    } else {
      renameSync(dir(root), join(stash, 'video'));
      renameSync(dir(other.root), dir(root));
    }
    await save('scene/from-replacement');
    assert.throws(() => review.follow('visuals'), {code:'UNAVAILABLE'});
    assert.throws(() => review.result(), {code:'UNAVAILABLE'});
  });
}

test('09-A · stop if the same parent or shared consumer has two revisions', async t => {
  const {root, save} = await workshop(t);
  const review = createConsumerReview(root, video, 'script');
  review.follow('script');
  await save('audio');
  assert.throws(() => review.follow('audio'), {code:'STALE_INPUT'});
  assert.throws(() => review.result(), {code:'STALE_INPUT'});
  const next = createConsumerReview(root, video, 'script');
  for (const id of ['script','audio','visuals']) next.follow(id);
  await save('assembly');
  assert.throws(() => next.follow('scenes'), {code:'STALE_INPUT'});
});

test('09-A · pages require explicit calls, count rows and never spend an extra hop', async t => {
  const {root, save} = await workshop(t);
  for (let i = 0; i < 21; i++) await save('scene/gear-' + i);
  const review = createConsumerReview(root, video, 'visuals', {maxRows:40, maxHops:1});
  const first = review.follow('visuals');
  assert.equal(first.rows, 20);
  assert.ok(first.pending.includes('visuals'));
  const second = review.follow('visuals');
  assert.equal(second.rows, 23);
  assert.equal(second.hops, 1);
  assert.ok(!second.pending.includes('visuals'));
  assert.equal(second.incomplete, true);
  assert.deepEqual(review.follow('scenes'), second);
  const limited = createConsumerReview(root, video, 'visuals', {maxRows:21});
  const partial = limited.follow('visuals');
  assert.deepEqual(limited.follow('visuals'), partial);
  assert.equal(partial.incomplete, true);
  const stale = createConsumerReview(root, video, 'visuals');
  stale.follow('visuals');
  await save('scene/extra');
  assert.throws(() => stale.follow('visuals'), {code:'STALE_CURSOR'});
  assert.throws(() => stale.result(), {code:'STALE_CURSOR'});
});

test('09-A · lower the first page limit to the remaining row budget', async t => {
  const {root} = await workshop(t);
  const review = createConsumerReview(root, video, 'script', {maxRows:1});
  const result = review.follow('script');
  assert.equal(result.rows, 1);
  assert.equal(result.incomplete, true);
  assert.deepEqual(review.follow('audio'), result);
  for (const options of [{maxRows:0}, {maxHops:Infinity}, {maxRows:1.5}]) {
    assert.throws(() => createConsumerReview(root, video, 'script', options), {code:'INVALID_REQUEST'});
  }
});
