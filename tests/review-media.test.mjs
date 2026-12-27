import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {browserTime, frameAtTime, framePosition} from '../src/review-ui/frames.js';
import {ff} from '../src/common.mjs';
import {
  buildSvgOverlay, extractFrameJpg, extractWaveform, fmtTc,
  probeVideo, renderAnnotatedFrame, renderMotionStrip, ReviewStore,
} from '../src/review-engine.mjs';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-review-media-'));
  t.after(() => rmSync(dir, {force: true, recursive: true}));
  return dir;
}

// Adjacent frames have visibly different luminance, so a one-frame error
// can be detected in the actual JPEG even when its metadata looks right.
function makeCounter(file, fps, filters = []) {
  ff(['-f', 'lavfi', '-i', `nullsrc=s=160x90:r=${fps}:d=1,geq=lum='16+mod(N,8)*25':cb=128:cr=128`,
    ...filters, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
}

async function pixels(file) {
  const image = await loadImage(file);
  const ctx = createCanvas(image.width, image.height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  return ctx;
}

function counterAt(ctx, x = 8) {
  const luma = ctx.getImageData(x, 8, 1, 1).data[0];
  return Math.round(luma * 219 / 255 / 25);
}

test('frame captures match the displayed frame at rounded, paused, and end times', async t => {
  const dir = workspace(t);
  for (const [rate, frames] of [['30', 30], ['60', 60], ['24000/1001', 24]]) {
    const video = join(dir, `${frames}.mp4`);
    makeCounter(video, rate);
    const info = probeVideo(video);
    assert.equal(info.frame_count, frames);
    assert.equal(info.has_audio, false);
    assert.deepEqual(extractWaveform(video, 4).peaks, [0, 0, 0, 0]);
    for (const index of [1, 1.8, 2, 7, frames - 1, frames]) {
      const jpg = join(dir, `${frames}-${index}.jpg`);
      const time = Number((index / info.fps).toFixed(4));
      assert.ok(extractFrameJpg(video, time, jpg, info));
      assert.equal(counterAt(await pixels(jpg)), Math.min(frames - 1, Math.floor(index)) % 8,
        `at ${time}s (${rate}fps)`);
    }
  }
  assert.equal(fmtTc(59.999), '1:00.00');
});

test('mixed-rate clips hold sparse frames and keep their last frames accessible', async t => {
  const dir = workspace(t);
  const video = join(dir, 'mixed.mp4');
  makeCounter(video, 30, ['-vf', "select='gte(t,0.5)+not(mod(n,3))'", '-fps_mode', 'vfr']);
  const info = probeVideo(video);
  for (const [t, visible] of [[0.08, 0], [0.18, 3], [0.9, 27], [1, 29]]) {
    const jpg = join(dir, `${t}.jpg`);
    assert.ok(extractFrameJpg(video, t, jpg, info));
    assert.equal(counterAt(await pixels(jpg)), visible % 8);
  }
});

test('five-tile motion strips stay within the selection at a cut and at EOF', async t => {
  const dir = workspace(t);
  const video = join(dir, 'cut.mp4');
  makeCounter(video, 60);
  for (const [from, to, expected] of [
    [0, 5 / 60, [0, 1, 2, 3, 4]],
    [59 / 60, 1, [59, 59, 59, 59, 59]],
    [55 / 60, 1, [55, 56, 57, 58, 59]],
  ]) {
    const strip = join(dir, `strip-${from}.jpg`);
    assert.ok(await renderMotionStrip(video, from, to, strip));
    const ctx = await pixels(strip);
    assert.equal(ctx.canvas.width, 5 * 420);
    assert.deepEqual(expected.map((_, i) => counterAt(ctx, i * 420 + 20)), expected.map(n => n % 8));
  }
});

test('07-F · persisted fractional frame times round-trip on both sides of the half tick', () => {
  for (const fps of [24, 24000/1001, 30000/1001, 30, 60000/1001, 60]) {
    const info = {fps,frame_count:5000};
    for (let frame=0;frame<info.frame_count;frame++) {
      const time = Number((frame/fps).toFixed(4));
      assert.equal(frameAtTime(info,time),frame);
      assert.equal(Math.ceil(framePosition(time,fps))-1,frame-1);
      const seek = browserTime(info,time);
      assert.ok(seek>=frame/fps && seek<(frame+1)/fps);
    }
    const before = 15/fps-0.000051;
    assert.equal(frameAtTime(info,before),14);
    assert.equal(browserTime(info,before),before);
    assert.equal(frameAtTime(info,5000/fps),4999);
    assert.equal(browserTime(info,5000/fps),5000/fps);
  }
});

test('07-F · a rounded fractional-rate out point excludes the first frame after a cut', async t => {
  const dir = workspace(t);
  const video = join(dir, 'fractional.mp4');
  makeCounter(video, '60000/1001');
  // Frame 15 starts at 0.25025 s. Saving four decimals can round it up
  // by half a tick. The next tick genuinely includes some of frame 15.
  for (const [to, expected] of [
    [0.2504, [10, 11, 13, 14, 15]],
    [0.2503, [10, 11, 12, 13, 14]],
  ]) {
    const strip = join(dir, `fractional-${to}.jpg`);
    assert.ok(await renderMotionStrip(video, 0.1668, to, strip));
    const ctx = await pixels(strip);
    assert.equal(ctx.canvas.width, 5 * 420);
    assert.deepEqual(expected.map((_, i) => counterAt(ctx, i * 420 + 20)), expected.map(n => n % 8), `out at ${to}s`);
  }
});

test('audio peaks respect silence before and after the audio track', t => {
  const dir = workspace(t);
  const video = join(dir, 'offset.mp4');
  ff(['-f', 'lavfi', '-i', 'color=s=160x90:r=30:d=1',
    '-itsoffset', '0.3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.3',
    '-c:v', 'libx264', '-c:a', 'aac', video]);
  const {peaks} = extractWaveform(video, 10);
  assert.equal(peaks.length, 10);
  assert.deepEqual(peaks.slice(0, 2), [0, 0]);
  assert.ok(peaks.slice(3, 6).every(p => p > 0.8));
  assert.deepEqual(peaks.slice(7), [0, 0, 0]);
});

test('portrait captures and overlays use displayed dimensions after rotation', async t => {
  const dir = workspace(t);
  const base = join(dir, 'base.mp4');
  const video = join(dir, 'portrait.mp4');
  makeCounter(base, 30);
  try {
    ff(['-display_rotation:v:0', '90', '-i', base, '-c', 'copy', video]);
  } catch {
    // FFmpeg 5 and earlier used rotate metadata to set the display matrix.
    ff(['-i', base, '-c', 'copy', '-metadata:s:v:0', 'rotate=90', video]);
  }
  const {width, height} = probeVideo(video);
  assert.deepEqual([width, height], [90, 160]);
  const raw = join(dir, 'raw.jpg'), annotated = join(dir, 'annotated.jpg');
  assert.ok(extractFrameJpg(video, 0, raw));
  const shapes = [{type: 'rect', x: 0.8, y: 0.75, w: -0.6, h: -0.5, color: '#ff0000'}];
  await renderAnnotatedFrame(raw, shapes, annotated);
  const ctx = await pixels(annotated);
  assert.deepEqual([ctx.canvas.width, ctx.canvas.height], [width, height]);
  const [red, green] = ctx.getImageData(18, 80, 1, 1).data;
  assert.ok(red > green + 100, 'stroke at the portrait rectangle edge');
  assert.match(buildSvgOverlay(shapes, width, height), /<rect x="18.0" y="40.0" width="54.0" height="80.0"/);
});

test('lassos persist and export with an even-odd fill while freehand strokes stay open', async t => {
  const root = workspace(t);
  const video = join(root, 'cut.mp4');
  makeCounter(video, 30);
  const store = new ReviewStore(join(root, 'store'));
  store.registerVersion({project: 'demo', version: 'v1', root, video});
  const shapes = [
    // Two clockwise loops. The inner one must leave a hole.
    {type: 'lasso', color: '#ff0000', points: [
      [0.05, 0.1], [0.2, 0.3], [0.4, 0.3], [0.4, 0.7], [0.2, 0.7], [0.2, 0.3],
      [0.05, 0.1], [0.55, 0.1], [0.55, 0.9], [0.05, 0.9],
    ]},
    {type: 'freehand', color: '#ff0000', points: [[0.65, 0.1], [0.95, 0.1], [0.95, 0.9], [0.65, 0.9]]},
  ];
  const {round} = await store.upsertComment('demo', {scope: 'frame', t: 0, text: 'Retouch the border.', shapes});
  store.submitRound('demo', round.round_id);
  const [saved] = new ReviewStore(store.storeDir).getState('demo').rounds[0].comments;
  assert.deepEqual(saved.shapes, shapes);
  const dir = join(root, 'review', 'rounds', round.round_id);
  const svg = readFileSync(join(dir, saved.overlay_svg_rel), 'utf8');
  assert.match(svg, / Z" fill="#ff0000" fill-opacity="0.16" fill-rule="evenodd" stroke="#ff0000"/);
  assert.match(svg, /<path d="M104\.0,9\.0[^"Z]+" fill="none"/);
  const ctx = await pixels(join(dir, saved.annotated_frame_rel));
  const red = x => ctx.getImageData(x, 45, 1, 1).data[0];
  assert.ok(red(8) > 110, 'solid implicit closing edge');
  assert.ok(Math.abs(red(72) - 0.16 * 255) < 10, 'translucent interior');
  assert.ok(red(48) < 10, 'the inner loop is unfilled');
  assert.ok(red(104) < 10 && red(128) < 10, 'freehand has no closing edge or fill');
});

test('malformed or empty lasso regions cannot create a draft', async t => {
  const root = workspace(t);
  const video = join(root, 'cut.mp4');
  makeCounter(video, 30);
  const store = new ReviewStore(join(root, 'store'));
  store.registerVersion({project: 'demo', version: 'v1', root, video});
  const save = points => store.upsertComment('demo', {t: 0, text: 'Region', shapes: [{type: 'lasso', points}]});
  for (const points of [
    [[0, 0], [1, 1]], [[0, 0], [1, 0], [0, NaN]], [[0, 0], [1, 0], [0, 1.1]],
    [[0, 0], [1, 0], [0, 1, 2]], [[0, 0], [1, 0], null],
    [[0, 0], [0, 0], [1, 1]], [[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]],
    [[0, 0], [1, 0], [1, 1], [1, 0]],
  ]) await assert.rejects(save(points), {statusCode: 400});
  assert.deepEqual(store.getState('demo').rounds, []);
  // Crossing loops can have zero signed area and still contain usable regions.
  await save([[0, 0], [1, 1], [0, 1], [1, 0]]);
});
