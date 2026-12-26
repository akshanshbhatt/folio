import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ROOT, json, run, write} from '../src/common.mjs';
import {inspectBundle} from '../src/integrity.mjs';
import {render, verifyMovie} from '../src/render.mjs';
import {studioMasterSize} from '../src/render-size.mjs';
import {wav} from '../src/speech.mjs';

function fixture(t, seconds = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-resolution-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const channel = join(dir, 'channel'), recordings = join(dir, 'takes'), cache = join(dir, 'cache');
  const brand = json(join(ROOT, 'tests/fixtures/studio.json'));
  const episode = {
    id: 'square', format: 'short', title: 'Check the shape', question: 'Is it a square?',
    sources: [{id: 'drawing', title: 'Square', url: 'https://example.org/drawing', locator: 'fixture', support: 'Identical sides'}],
    shots: [{id: 'box', heading: 'Box', direction: 'Center the square.', voice: 'Equal sides.',
      component: 'box', refs: ['drawing'], lead: 0, hold: 0, motion: 0}],
  };
  write(join(channel, 'brand.json'), brand);
  write(join(channel, 'components/box.mjs'), 'export default c => {c.fillStyle="black"; c.fillRect(300,210,400,400)}');
  const tone = Buffer.alloc(48000 * seconds);
  for (let i = 0; i < 24000 * seconds; i++) tone.writeInt16LE(Math.round(4000 * Math.sin(2 * Math.PI * 440 * i / 24000)), 2*i);
  mkdirSync(join(recordings, episode.id), {recursive: true});
  writeFileSync(join(recordings, episode.id, 'box.wav'), wav(tone));
  const phases = [];
  const build = (studio, extra = {}, profile = 'master') => render({
    e: {...episode, studio, ...extra}, channel, recordings, brand, cache, out: join(dir, 'out'), quiet: true, profile,
    onProgress: ({phase}) => phases.push(phase),
  });
  const cacheCount = () => readdirSync(join(cache, 'shots')).filter(f => f.endsWith('.mp4')).length;
  return {build, cacheCount, phases};
}

function firstFrame(bundle) {
  return run('ffmpeg', ['-v', 'error', '-i', join(bundle, 'film.mp4'), '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], {encoding: null});
}

test('only explicit schema 1 Studio master dimensions override the native profile', () => {
  for (const studio of [undefined, null, {}, {schema: 1}, {schema: 1, width: null, height: null},
    {schema: 2, width: 320, height: 180}]) assert.equal(studioMasterSize({studio}), null);
  for (const [width, height] of [[1920, 1080], [1080, 1920], [3840, 2160], [7680, 4320], [8192, 1024]]) {
    assert.deepEqual(studioMasterSize({studio: {schema: 1, width, height}}), [width, height]);
  }
  for (const [width, height] of [[-2, 2], [2, null], [undefined, 32], [0, 2], [2.5, 2], [301, 120],
    [2, '32'], [8194, 512], [8192, 8192]]) {
    assert.throws(() => studioMasterSize({studio: {schema: 1, width, height}}), /Studio master dimensions/);
  }
});

test('master and proof caches stay separate at custom dimensions and review stays native', async t => {
  const {build, cacheCount} = fixture(t);
  const size = {schema: 1, width: 180, height: 320};
  const clean = await build(size);
  const proof = await build(size, {proofOf: {shot: 'box'}});
  assert.ok(!firstFrame(proof).equals(firstFrame(clean)), 'The proof label must not be reused in the clean master.');
  assert.equal(await build(size), clean);
  assert.equal(cacheCount(), 2);
  const smaller = await build({...size, width: 144, height: 256});
  assert.equal(cacheCount(), 3);
  inspectBundle(smaller, {profile: 'master', width: 144, height: 256, fps: 60});
  const review = await build(size, {}, 'review');
  inspectBundle(review, {profile: 'review', width: 720, height: 1280, fps: 30});

  const source = join(clean, 'project/episodes/square.json');
  const episode = json(source);
  write(source, {...episode, studio: {...size, width: 320}});
  assert.throws(() => inspectBundle(clean), /profile geometry/);
  write(source, {...episode, studio: undefined});
  assert.throws(() => inspectBundle(clean), /profile geometry/);
});

test('an unset Studio size preserves the native master and invalid dimensions stop before rendering', async t => {
  const {build, cacheCount} = fixture(t);
  const master = await build({schema: 1, width: null, height: null});
  inspectBundle(master, {profile: 'master', width: 1440, height: 2560, fps: 60});
  await assert.rejects(build({schema: 1, width: 215, height: 384}), /Studio master dimensions/);
  assert.equal(cacheCount(), 1);
});

function keyframes(bundle) {
  const packets = JSON.parse(run('ffprobe', ['-v','error','-select_streams','v:0',
    '-show_entries','packet=pts,flags','-of','json',join(bundle,'film.mp4')])).packets;
  return packets.sort((a,b)=>a.pts-b.pts).flatMap((packet,i)=>packet.flags.includes('K')?[i]:[]);
}

test('07-F · new UHD masters bound seek distance on both the direct and fitted paths', async t => {
  const {build, cacheCount, phases} = fixture(t);
  // Check both orientations and a landscape stage fitted to portrait.
  for (const [width,height,format] of [[3840,2160,'long'],[2160,3840,'short'],[2160,3840,'long']]) {
    const size = {schema:1,width,height};
    const bundle = await build(size,{format});
    inspectBundle(bundle,{profile:'master',width,height,fps:60,frames:60,fullDecode:true});
    assert.deepEqual(keyframes(bundle),[0,30]);
    const count = cacheCount();
    assert.ok(phases.includes('drawing'));
    phases.length = 0;
    assert.equal(await build(size,{format}),bundle);
    assert.ok(phases.includes('checking-cache'));
    assert.ok(!phases.includes('drawing') && !phases.includes('assembling'));
    assert.equal(cacheCount(),count);
  }
});

test('07-F · smaller masters and review proofs keep their existing keyframe spacing', async t => {
  // A one-second review proof ends just before a leaked -g 30 would be visible.
  const {build} = fixture(t, 2);
  const size = {schema:1,width:1920,height:1080};
  assert.deepEqual(keyframes(await build(size,{format:'long'})),[0]);
  const proof = await build({...size,width:3840,height:2160},{format:'long'},'review');
  inspectBundle(proof,{profile:'review',fps:30,frames:60});
  assert.deepEqual(keyframes(proof),[0]);
});

test('a square Studio master fits portrait and landscape without distorting the drawing', async t => {
  const {build} = fixture(t);
  for (const format of ['short', 'long']) {
    const size = 322;
    const bundle = await build({schema: 1, width: size, height: size}, {format});
    const qc = inspectBundle(bundle, {width: size, height: size, fps: 60, frames: 60});
    verifyMovie(join(bundle, 'film.mp4'), qc);
    const pixels = firstFrame(bundle);
    const at = (x, y) => pixels[y * size + x];
    // The 16:9 stage fits into about 322 × 181 pixels with a 70px border.
    const cross = n => format === 'short' ? at(n, 10) : at(10, n);
    assert.ok(cross(65) < 20 && cross(75) > 220 && cross(245) > 220 && cross(255) < 20);
    const radius = (dx, dy) => {
      for (let r = 0; r < 100; r++) if (at(size/2 + r*dx, size/2 + r*dy) > 120) return r;
      assert.fail('No edge of the square found.');
    };
    const x = radius(1, 0), y = radius(0, 1);
    assert.ok(x > 20 && Math.abs(x - y) <= 1, `Expected equal half-width and half-height, got ${x} × ${y}`);
  }
});
