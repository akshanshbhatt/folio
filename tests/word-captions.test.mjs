import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { makeWordCaptionPainter } from '../src/word-captions.mjs';

test('words follow the edit clock in either playback direction without moving their phrase', () => {
  const ctx = createCanvas(360, 640).getContext('2d');
  const paint = makeWordCaptionPainter([
    { start: 1, end: 2, text: 'Wind rises.', words: [{ start: 1.05, end: 1.31 }, { start: 1.55, end: 1.94 }] },
    { start: 2, end: 2.35, text: '[Cloth snaps]', kind: 'sound' }
  ]);
  const at = time => paint(ctx, time, 360, 640);
  assert.equal(at(0.99), null);
  const second = at(1.72), first = at(1.14);
  assert.equal(second.activeWord, 1);
  assert.equal(first.activeWord, 0);
  assert.deepEqual(second.bounds, first.bounds);
  assert.equal(at(1.32).activeWord, -1);
  assert.equal(at(2).cueIndex, 1);
  assert.equal(at(2.35), null);
  const [x, y, w, h] = first.bounds;
  assert.ok(x >= 360 * .065 && x + w <= 360 * .84);
  assert.ok(y + h <= 640 * .825 + .0001);
});

test('style options control sound descriptions, word accent, and the full layer', () => {
  const ctx = createCanvas(360, 640).getContext('2d');
  const speech = { start: 0, end: 1, text: 'Stay.', words: [{ start: 0, end: 1 }] };
  const sound = { start: 1, end: 2, text: '[Footstep]', kind: 'sound' };
  const render = (style, at) => makeWordCaptionPainter([speech, sound], style)(ctx, at, 360, 640);
  assert.equal(render({ soundDescriptions: false }, 1.1), null);
  assert.equal(render({ followWords: false }, .3).activeWord, -1);
  assert.equal(render({ burnIn: false }, .3), null);
  assert.throws(() => makeWordCaptionPainter([{ ...speech, words: [] }]), /One timing/);
  assert.throws(() => makeWordCaptionPainter([speech, { ...sound, start: .8 }]), /disjoint/);
});
