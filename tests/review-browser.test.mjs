import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, ff, run, write} from '../src/common.mjs';
import {extractWaveform} from '../src/review-engine.mjs';
import {startReviewServer} from '../src/review-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

function registerCut(root, cli, version, intro) {
  const duration = intro + 2;
  // Check the video pixels, too. A rounded seek can leave the player on the
  // preceding picture even when the timecode and exported JPEG agree.
  const fps = version === 'v1' ? 30 : 60;
  ff(['-f', 'lavfi', '-i', `nullsrc=s=320x180:r=${fps}:d=${duration},geq=lum='16+mod(N,8)*25':cb=128:cr=128`,
    '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=48000:duration=${duration}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, version + '.mp4')]);
  write(join(root, version + '.json'), {
    scenes: [
      {scene_id: 'intro', label: 'Intro', t0: 0, t1: intro},
      {scene_id: 'map', label: 'Map', t0: intro, t1: duration},
    ],
    transcript: [{cue_id: 'route', text: 'Follow the route.', t0: intro + 0.5, t1: intro + 1.5}],
  });
  cli('register', '--root', root, '--version', version, '--video', version + '.mp4', '--manifest', version + '.json');
}

async function trace(page, selector, [from, ...path], shift = false) {
  const {x, y, width, height} = await page.locator(selector).boundingBox();
  const move = ([u, v]) => page.mouse.move(x + u * width, y + v * height);
  if (shift) await page.keyboard.down('Shift');
  await move(from);
  await page.mouse.down();
  for (const point of path) await move(point);
  await page.mouse.up();
  if (shift) await page.keyboard.up('Shift');
}

function drag(page, selector, from, to, shift = false) {
  return trace(page, selector, [from, to], shift);
}

async function reviewDesk(t) {
  let browser;
  try {
    browser = await launchLocalBrowser();
  } catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      return t.skip('No local browser installed');
    }
    throw err;
  }
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1366, height: 850}});
  page.setDefaultTimeout(10000);
  if (!await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'))) {
    return t.skip('The local browser does not support H.264/AAC playback');
  }
  const root = mkdtempSync(join(tmpdir(), 'folio-review-browser-'));
  const storeDir = join(root, 'store');
  const {url, server, store} = await startReviewServer({storeDir, port: 0});
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, {recursive: true, force: true});
  });
  const cli = (op, ...args) => JSON.parse(run(process.execPath, [
    join(ROOT, 'src/cli.mjs'), 'review', op, '--store', storeDir, '--project', 'demo', ...args,
  ]));
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });

  const input = page.locator('#commentInput');
  const note = id => page.locator(`article[data-id="${id}"]`);
  async function atFrame(n) {
    await page.waitForFunction(frame => {
      const video = document.querySelector('video');
      return video.readyState >= 2 && video.paused && !video.seeking &&
        document.querySelector('#frameChip').textContent === 'f' + frame;
    }, n);
    const counter = await page.locator('video').evaluate(video => {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(video, 0, 0);
      return Math.round(ctx.getImageData(10, 10, 1, 1).data[0] * 219 / 255 / 25);
    });
    assert.equal(counter, n % 8, `decoded picture at frame ${n}`);
  }
  async function save(text) {
    await input.fill(text);
    await page.locator('#saveCommentBtn').click();
    await page.locator('article').getByText(text, {exact: true}).waitFor();
  }
  return {root, cli, page, url, store, input, note, atFrame, save, errors};
}

test('standalone Review Desk keeps its logo and the small favicon adapts to the browser theme', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {page, url} = desk;
  await page.goto(url);
  await page.getByText('Register a cut to start reviewing').waitFor();
  assert.equal(await page.getByRole('img', {name:'Folio'}).isVisible(), true);
  assert.equal(await page.locator('#studioLink').isVisible(), false);
  const icon = await page.locator('link[rel=icon]').evaluate(link => link.href);
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme});
    await page.goto(icon);
    const colors = await page.locator('svg').evaluate(root =>
      [...root.querySelectorAll('path')].map(path => getComputedStyle(path).fill));
    assert.deepEqual(colors, colorScheme === 'dark'
      ? ['rgb(246, 245, 238)', 'rgb(255, 197, 75)']
      : ['rgb(21, 22, 25)', 'rgb(21, 22, 25)']);
  }
});

test('review desk in a browser: annotate a cut, submit, check the revision and approve', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {root, cli, page, url, store, input, note, atFrame, save, errors} = desk;
  await page.goto(url);
  await page.getByText('Register a cut to start reviewing').waitFor();
  registerCut(root, cli, 'v1', 1);
  await page.locator('#refreshBtn').click();
  await atFrame(0);
  await page.locator('#toggleTranscriptBtn').click();
  await page.waitForFunction(() => {
    const {width, height} = document.querySelector('#videoWrap').getBoundingClientRect();
    const overlay = document.querySelector('#overlay').getBoundingClientRect();
    return Math.abs(overlay.width - Math.min(width, height * 16 / 9)) < 1;
  });
  await page.getByText('Follow the route.').click();
  await atFrame(45);
  await page.keyboard.press('ArrowRight');
  await atFrame(46);

  // A reload must keep the unfinished note attached to the drawn frame.
  await page.locator('[data-tool=rect]').click();
  await drag(page, '#overlay', [0.8, 0.6], [0.2, 0.3]);
  await input.fill('Move this label.');
  await page.reload();
  await atFrame(46);
  assert.equal(await input.inputValue(), 'Move this label.');
  await input.press('Control+Enter');
  await note('c001').waitFor();
  await note('c001').locator('img').evaluate(img => img.decode());
  await page.locator('[data-tool=pin]').click();
  await page.locator('#overlay').click();
  await save('Keep the river visible.');
  const marker = page.locator('#videoLane .tl-marker');
  assert.equal(await marker.textContent(), '2×');
  await marker.click();
  await page.locator('article.selected[data-id=c001]').waitFor();
  await atFrame(46);
  await note('c001').locator('[data-act=edit]').click();
  await save('Nudge this label to the left.');
  assert.equal(await page.locator('article').count(), 2);

  await drag(page, '#videoLane', [0.45, 0.5], [0.25, 0.5], true);
  await save('Shorten the transition.');
  await note('c003').locator('img').evaluate(img => img.decode());
  await note('c003').getByText('Shorten the transition.').click();
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return video.paused && !video.seeking && Math.abs(video.currentTime - 1.35) < 0.01;
  });
  await page.locator('#toggleTranscriptBtn').click();
  await page.locator('#transcriptList').getByRole('button', {name: 'Note'}).click();
  await save('Slow down the line.');
  await page.locator('#globalModeBtn').click();
  await save('Match the colors.');
  const comments = store.getState('demo').rounds[0].comments;
  const [box, pin, range, audio, global] = comments;
  assert.deepEqual([box.frame, pin.frame], [46, 46]);
  assert.deepEqual([box.shapes[0].type, pin.shapes[0].type], ['rect', 'pin']);
  assert.ok(Math.abs(box.shapes[0].x - 0.2) < 0.01 && Math.abs(box.shapes[0].w - 0.6) < 0.01);
  assert.equal(range.scope, 'range');
  assert.ok(Math.abs(range.t - 0.75) < 0.01 && Math.abs(range.t_end - 1.35) < 0.01);
  assert.deepEqual([audio.scope, audio.audio_kind, audio.t, audio.t_end], ['audio', 'narration', 1.5, 2.5]);
  assert.deepEqual([global.scope, global.t], ['global', null]);
  await page.locator('#submitRoundBtn').click();
  await page.locator('#roundStatusPill.submitted').waitFor();
  assert.equal(cli('inbox').pending[0].comment_count, 5);
  await input.fill('One more note on v1.');

  cli('start', '--round', 'round-001');
  registerCut(root, cli, 'v2', 0.5);
  for (const {comment_id} of comments) {
    cli('address', '--round', 'round-001', '--comment', comment_id, '--version', 'v2', '--reply', 'Revised.');
  }
  await page.locator('#refreshBtn').click();
  await note('c001').getByRole('button', {name: 'Check in v2'}).click();
  await atFrame(62);
  assert.equal(await input.inputValue(), '');
  for (const {comment_id} of comments) {
    const card = note(comment_id);
    await card.locator('[data-act=approve]').click();
    await card.locator('.cc-status.approved').waitFor();
  }
  await page.locator('#roundStatusPill.approved').waitFor();
  page.once('dialog', dialog => dialog.dismiss());
  await note('c001').locator('[data-act=reopen]').click();
  await page.locator('#refreshBtn').click();
  await page.locator('#roundStatusPill.approved').waitFor();
  await page.getByRole('button', {name: 'v1', exact: true}).click();
  await page.locator('.v-pill.active').getByText('v1', {exact: true}).waitFor();
  assert.equal(await input.inputValue(), 'One more note on v1.');
  await page.locator('#saveCommentBtn').click();
  await page.locator('#notesRound').filter({hasText: 'round-002'}).waitFor();
  assert.deepEqual(store.getState('demo').rounds.map(r => [r.status, r.version, r.comments.length]), [
    ['approved', 'v1', 5], ['draft', 'v1', 1],
  ]);
  await page.setViewportSize({width: 390, height: 844});
  await page.waitForFunction(() => {
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const sidebar = document.querySelector('.sidebar').getBoundingClientRect();
    return stage.bottom <= sidebar.top && document.querySelector('#overlay').clientWidth > 100;
  });
  if (await page.locator('#transcriptDrawer').isHidden()) await page.locator('#toggleTranscriptBtn').click();
  await page.getByRole('button', {name: 'Note', exact: true}).click();
  await save('One last sound adjustment.');
  assert.ok(await page.evaluate(() => window.scrollY > 0 && document.body.scrollWidth <= innerWidth));
  page.once('dialog', dialog => dialog.accept());
  await note('c002').getByRole('button', {name: 'Delete'}).click();
  await note('c002').waitFor({state: 'detached'});
  assert.equal(store.getState('demo').rounds[1].comments.length, 1);
  assert.deepEqual(errors, []);
});

test('Review Desk keyboard notes preserve lines and drafts, restore picture focus and respect native controls', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {root, cli, page, url, store, input, note, atFrame, errors} = desk;
  registerCut(root, cli, 'v1', 1);
  await page.goto(url);
  await atFrame(0);
  const press = key => page.keyboard.press(key);
  const focused = selector => page.locator(selector + ':focus').waitFor();
  await press('n');
  await focused('#commentInput');
  await page.keyboard.type('Keep the title?');
  await press('Enter');
  await page.keyboard.type('Move it up.');
  const text = 'Keep the title?\nMove it up.';
  assert.equal(await input.inputValue(), text);
  await page.keyboard.press('ArrowLeft');
  await atFrame(0);
  for (const flags of [{isComposing:true}, {repeat:true}]) {
    await input.dispatchEvent('keydown', {key:'Enter', ctrlKey:true, ...flags});
  }
  await press('Escape');
  await focused('#overlay');
  assert.equal(await input.inputValue(), text);
  assert.deepEqual(store.getState('demo').rounds, []);

  await press('?');
  await page.getByRole('dialog', {name:'Keyboard shortcuts'}).waitFor();
  await press('ArrowRight');
  await atFrame(0);
  await press('Escape');
  await focused('#overlay');
  await press('Enter');
  await focused('#commentInput');
  await press('Meta+Enter');
  await note('c001').waitFor();
  await focused('#overlay');
  assert.equal(store.getState('demo').rounds[0].comments[0].text, text);
  await press('ArrowRight');
  await atFrame(1);
  await note('c001').press('Space');
  await atFrame(0);
  await press('Tab');
  await focused('[data-act=edit]');
  await press('Space');
  await focused('#commentInput');
  await input.fill('Put it above the frame.');
  await press('Control+Enter');
  await focused('#overlay');
  const [round] = store.getState('demo').rounds;
  assert.equal(round.status, 'draft');
  assert.equal(round.comments.length, 1);
  assert.equal(round.comments[0].text, 'Put it above the frame.');
  await page.locator('.tl-marker').press('Space');
  await focused('.tl-marker');
  await page.locator('#nextFrameBtn').press('Space');
  await atFrame(1);
  await page.locator('#zoomSlider').press('ArrowRight');
  assert.equal(await page.locator('#zoomSlider').inputValue(), '1.5');
  await atFrame(1);
  await page.locator('#overlay').press('Shift+P');
  await press('Shift+ArrowDown');
  await press('Shift+ArrowLeft');
  await atFrame(1);
  await press('Enter');
  await focused('#commentInput');
  await page.keyboard.type('Keep this point visible.');
  await press('Shift+ArrowLeft');
  await press('Control+Enter');
  await focused('#overlay');
  const pin = store.getState('demo').rounds[0].comments[1];
  assert.equal(pin.frame, 1);
  assert.deepEqual(pin.shapes.map(({type,x,y}) => [type,x,y]), [['pin',0.49,0.51]]);
  await press('Space');
  await page.waitForFunction(() => !document.querySelector('video').paused);
  await press('n');
  await focused('#commentInput');
  assert.ok(await page.locator('video').evaluate(video => video.paused));
  assert.deepEqual(errors, []);
});

test('Freeform regions survive reload and Select moves, targets and deletes marks on the paused frame', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {root, cli, page, url, store, atFrame, save, errors} = desk;
  registerCut(root, cli, 'v1', 1);
  await page.goto(url);
  await atFrame(0);
  await page.locator('#nextFrameBtn').click();
  await atFrame(1);
  const draftShapes = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('folio-review-draft::demo::v1'))?.shapes ?? []);
  const select = page.locator('[data-tool=select]');

  await page.keyboard.press('l');
  await page.locator('[data-tool=lasso][aria-pressed=true]').waitFor();
  // Release away from the first point. Freeform closes the outline itself.
  await trace(page, '#overlay', [[0.15, 0.25], [0.32, 0.21], [0.39, 0.36], [0.32, 0.5], [0.14, 0.43]]);
  await page.reload();
  await atFrame(1);
  const [region] = await draftShapes();
  assert.equal(region.type, 'lasso');
  assert.ok(region.points.length >= 4);

  await select.click();
  await drag(page, '#overlay', [0.25, 0.35], [0.55, 0.45]);
  await save('Move this area.');
  const [first] = store.getState('demo').rounds[0].comments;
  assert.equal(first.frame, 1);
  assert.deepEqual(first.shapes.map(s => s.type), ['lasso']);
  const moved = first.shapes[0].points;
  assert.equal(moved.length, region.points.length);
  region.points.forEach(([x, y], i) => {
    assert.ok(Math.abs(moved[i][0] - x - 0.3) < 0.005);
    assert.ok(Math.abs(moved[i][1] - y - 0.1) < 0.005);
  });

  await save('Another note on the same frame.');
  await page.locator('article.selected[data-id=c002]').waitFor();
  await select.click();
  await trace(page, '#overlay', [[0.55, 0.45]]);
  await page.locator('article.selected[data-id=c001]').waitFor();
  await atFrame(1);
  assert.equal(await page.locator('video').evaluate(v => v.played.length), 0);

  await drag(page, '#overlay', [0.7, 0.7], [0.9, 0.85]);
  assert.deepEqual((await draftShapes()).map(s => s.type), ['rect']);
  await page.keyboard.press('Delete');
  assert.deepEqual(await draftShapes(), []);
  assert.ok(await page.locator('#clearShapeBtn').isDisabled());
  await atFrame(1);
  await page.locator('#undoShapeBtn').click();
  assert.deepEqual((await draftShapes()).map(s => s.type), ['rect']);
  await page.locator('#clearShapeBtn').click();
  await page.keyboard.press('ArrowRight');
  await atFrame(2);
  assert.ok(await page.locator('#undoShapeBtn').isDisabled());
  assert.deepEqual(store.getState('demo').rounds[0].comments.map(c => c.shapes.map(s => s.type)), [['lasso'], []]);
  assert.deepEqual(errors, []);
});

test('pins and their unfinished notes stay on one exact frame across stepping, playback, saving and reload', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {root, cli, page, url, store, input, atFrame, save, errors} = desk;
  registerCut(root, cli, 'v2', 0.5);
  await page.goto(url);
  await atFrame(0);

  // Inspect the actual canvas. The left and right pins are only 1/60 s apart.
  async function marks(left, right) {
    const result = await page.locator('#overlay').evaluate(canvas => {
      const ctx = canvas.getContext('2d');
      const {width, height} = canvas;
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const visible = [false, false];
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i]) visible[Number(Math.floor(i / 4) % width >= width / 2)] = true;
      }
      return visible;
    });
    assert.deepEqual(result, [left, right]);
  }
  async function step(delta, frame) {
    await page.locator(delta > 0 ? '#nextFrameBtn' : '#prevFrameBtn').click();
    await atFrame(frame);
  }
  await step(1, 1);
  await page.locator('[data-tool=pin]').click();
  await trace(page, '#overlay', [[0.24, 0.45]]);
  await marks(true, false);
  await input.fill('Left pin only');
  await step(-1, 0);
  await marks(false, false);
  assert.equal(await input.inputValue(), '');
  await step(1, 1);
  await marks(true, false);
  assert.equal(await input.inputValue(), 'Left pin only');
  await step(1, 2);
  await marks(false, false);
  await page.keyboard.press('p');
  await trace(page, '#overlay', [[0.73, 0.52]]);
  await marks(false, true);
  await page.reload();
  await atFrame(2);
  await marks(false, true);
  await save('Right pin only');
  assert.ok(await page.locator('#submitRoundBtn').isDisabled());
  await page.locator('#pendingFrames button').click();
  await atFrame(1);
  await marks(true, false);
  assert.equal(await input.inputValue(), 'Left pin only');
  await page.locator('#saveCommentBtn').click();
  await page.getByText('Left pin only', {exact: true}).waitFor();
  assert.deepEqual(store.getState('demo').rounds[0].comments.map(c => [c.frame, c.text, c.shapes.length]),
    [[2, 'Right pin only', 1], [1, 'Left pin only', 1]]);
  await step(1, 2);
  await marks(false, true);
  await step(1, 3);
  await marks(false, false);
  await page.getByText('Left pin only', {exact: true}).click();
  await atFrame(1);
  await marks(true, false);
  // Moving a saved pin enters Update mode on the original note. An edit
  // must not follow us to the next picture or leak onto its other note.
  await page.keyboard.press('v');
  await drag(page, '#overlay', [0.24, 0.45], [0.76, 0.45]);
  await marks(false, true);
  assert.equal(await page.locator('#saveCommentBtn').textContent(), 'Update note');
  await page.locator('#undoShapeBtn').click();
  await marks(true, false);
  await step(1, 2);
  await marks(false, true);
  await step(-1, 1);
  await marks(true, false);
  await drag(page, '#overlay', [0.24, 0.45], [0.32, 0.65]);
  await save('Adjusted left pin');
  const edited = store.getState('demo').rounds[0].comments;
  assert.deepEqual(edited.map(c => c.frame), [2, 1]);
  assert.ok(Math.abs(edited[1].shapes[0].x - 0.32) < 0.005);
  await marks(true, false);
  await page.locator('#playBtn').click();
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.1);
  await marks(false, false);
  await page.locator('#playBtn').click();
  await marks(false, false);
  assert.deepEqual(errors, []);
});

test('a click on the picture starts a deferred video and changing quality keeps frame notes on the cut', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {root, cli, page, url, store, input, atFrame, save, errors} = desk;
  registerCut(root, cli, 'v1', 1);
  cli('stream', '--version', 'v1');

  // A browser may defer loading media until a gesture. The annotations canvas
  // must let that first click reach the player even without a decoded frame.
  const gate = Promise.withResolvers();
  await page.route('**/review-media/**', async route => {
    await gate.promise;
    await route.continue();
  }, {times:1});
  try {
    await page.goto(url, {waitUntil:'domcontentloaded'});
    await page.locator('#overlay.awaiting-frame').waitFor();
    await page.locator('video').click();
    await page.waitForFunction(() => !document.querySelector('video').paused);
  } finally {
    gate.resolve();
  }
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.05);
  await page.locator('#playBtn').click();
  await page.locator('#toggleTranscriptBtn').click();
  await page.getByText('Follow the route.').click();
  await atFrame(45);
  await input.fill('Check the marker.');
  const quality = page.getByRole('combobox', {name:'Playback quality'});
  assert.equal(await quality.inputValue(), 'original');
  assert.deepEqual(await page.locator('.v-pill').allTextContents(), ['v1']);
  await quality.selectOption('stream');
  await page.waitForFunction(() => document.querySelector('video').currentSrc.endsWith('stream.mp4'));
  await atFrame(45);
  assert.equal(await input.inputValue(), 'Check the marker.');
  await save('Check the marker.');
  const [round] = store.getState('demo').rounds;
  assert.equal(round.version, 'v1');
  assert.equal(round.comments[0].frame, 45);
  assert.deepEqual(errors, []);
});

test('07-F · a rounded frame note seeks the same picture on the original and stream', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {root, cli, page, url, store, input, save, errors} = desk;
  // Encode the whole ordinal in eight stripes. A matching timestamp or
  // repeating color alone could hide a picture from a different frame.
  const bits = Array.from({length:8}, (_, i) =>
    `drawbox=x=${i*40}:y=0:w=40:h=180:c=white:t=fill:enable='bitand(n,${128>>i})'`);
  ff(['-f','lavfi','-i','color=black:s=320x180:r=60000/1001:d=2',
    '-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=0.008,adelay=1856,apad=whole_dur=2.002',
    '-vf',bits.join(','),'-c:v','libx264','-threads','2','-g','120','-sc_threshold','0',
    '-pix_fmt','yuv420p','-c:a','aac',join(root,'ordinal.mp4')]);
  write(join(root,'ordinal.json'), {
    scenes:[{scene_id:'wheel',label:'Wheel',t0:0,t1:2}],
    transcript:[{cue_id:'turn',text:'Turn the wheel.',t0:1.8518,t1:1.8685}],
  });
  cli('register','--root',root,'--version','v1','--video','ordinal.mp4','--manifest','ordinal.json');
  const stream = cli('stream','--version','v1');
  // The short audio pulse sits inside the same one-frame transcript cue.
  for (const file of ['ordinal.mp4',stream.video_rel]) {
    const {peaks} = extractWaveform(join(root,file),120);
    assert.equal(peaks.indexOf(1),111);
  }

  async function picture(frame, stream = false) {
    await page.waitForFunction(({frame,stream}) => {
      const video = document.querySelector('video');
      return video.paused && !video.seeking && video.readyState >= 2 &&
        video.currentSrc.endsWith('stream.mp4') === stream &&
        document.querySelector('#frameChip').textContent === 'f' + frame;
    }, {frame,stream});
    const ordinal = await page.locator('video').evaluate(video => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video,0,0);
      const pixels = ctx.getImageData(0,90,320,1).data;
      let number = 0;
      for (let x = 20; x < 320; x += 40) number = number * 2 + Number(pixels[x*4] > 127);
      return number;
    });
    assert.equal(ordinal,frame,stream ? 'decoded stream frame' : 'decoded original frame');
    assert.equal(await page.locator('#transcriptList .now').count(),Number(frame === 111));
  }

  await page.goto(url);
  await picture(0);
  await page.locator('#toggleTranscriptBtn').click();
  await page.getByText('Turn the wheel.').click();
  await picture(111);
  await page.keyboard.press('ArrowLeft');
  await picture(110);
  await page.keyboard.press('ArrowRight');
  await picture(111);
  await page.keyboard.press('Shift+P');
  await input.fill('Watch this turn.');
  const quality = page.getByRole('combobox',{name:'Playback quality'});
  await quality.selectOption('stream');
  await picture(111,true);
  assert.equal(await input.inputValue(),'Watch this turn.');
  await save('Watch this turn.');
  const [round] = store.getState('demo').rounds;
  assert.deepEqual([round.version,round.comments[0].frame,round.comments[0].t],['v1',111,1.8518]);
  assert.equal(round.comments[0].shapes[0].type,'pin');
  await page.locator('#nextFrameBtn').click();
  await picture(112,true);
  await page.getByText('Watch this turn.',{exact:true}).click();
  await picture(111,true);
  await quality.selectOption('original');
  await picture(111);
  assert.deepEqual(errors,[]);
});

test('07-F · build transcript rows on first open and clear them on a cut change', async t => {
  const desk = await reviewDesk(t);
  if (!desk) return;
  const {root, cli, page, url, atFrame, errors} = desk;
  registerCut(root, cli, 'v1', 1);
  registerCut(root, cli, 'v2', 0.5);
  await page.goto(url);
  await atFrame(0);
  const rows = page.locator('#transcriptList .tr-line');
  const toggle = page.locator('#toggleTranscriptBtn');
  assert.equal(await rows.count(),0);
  await toggle.click();
  await rows.locator('.tr-jump').click();
  await atFrame(60);
  assert.equal(await page.locator('#transcriptList .now').count(),1);
  const first = await rows.elementHandle();
  await toggle.click();
  await toggle.click();
  assert.ok(await first.evaluate(row => row.isConnected));
  await toggle.click();
  await page.getByRole('button',{name:'v1',exact:true}).click();
  await atFrame(0);
  assert.equal(await rows.count(),0);
  await toggle.click();
  await rows.locator('.tr-jump').click();
  await atFrame(45);
  // Keep unchanged rows without discarding other refreshed fields.
  const unchanged = await rows.elementHandle();
  let reviseCue = false;
  await page.route('**/api/review/demo?version=v1',async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.manifest.scenes[1].label = 'Updated map';
    if (reviseCue) json.manifest.transcript = [{text:'A revised cue.',t0:2,t1:2.5}];
    await route.fulfill({response,json});
  });
  await page.locator('#refreshBtn').click();
  await page.locator('#sceneChip').filter({hasText:'Updated map'}).waitFor();
  assert.ok(await unchanged.evaluate(row => row.isConnected));
  // A refresh can supply new cue times without changing the cut.
  reviseCue = true;
  await page.locator('#refreshBtn').click();
  await page.getByText('A revised cue.').click();
  await atFrame(60);
  assert.deepEqual(errors,[]);
});
