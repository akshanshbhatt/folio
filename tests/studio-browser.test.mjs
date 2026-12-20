import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {ROOT, json} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {runReviewWorker} from '../src/studio-worker.mjs';
import {inspectBundle} from '../src/integrity.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {initStudio, studioContext} from '../src/studio.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('Studio saves a sketch, submits a frame request and returns a rerendered proof for human approval', async t => {
  const page = await browserPage(t);
  if (!page) return;
  const tmp = mkdtempSync(join(tmpdir(), 'folio-studio-browser-'));
  t.after(() => rmSync(tmp, {recursive: true, force: true}));
  const demo = await createStudioDemo(tmp);
  const original = studioContext(demo.root, demo.video);
  const {url, server, store} = await startStudioServer(demo.root, 0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  const stage = name => page.locator('.steps').getByRole('link', {name}).click();

  await page.goto(url);
  await page.getByRole('heading', {name: original.project.title}).waitFor();
  await page.getByRole('link', {name:'Folio Studio', exact:true}).getByAltText('Folio').evaluate(img => img.decode());
  const poster = page.locator('.poster canvas');
  await poster.waitFor();
  // Wide tiles use three real frames from portrait cuts, separated by gutters.
  const samples = await poster.evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 1, canvas.width, 1).data;
    const strip = Math.round(canvas.height * 9 / 16);
    return [0,1,2].map(i => pixels[(i * (strip + 6) + 5) * 4 + 3]);
  });
  assert.deepEqual(samples, [255, 255, 255]);
  await page.getByRole('link', {name: original.video.title}).click();
  // A native proof lives under renders/ and must never be advertised as a master.
  await stage(/Release/);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', {name:/Active cut/}).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'film.mp4');
  assert.deepEqual(stamp(await download.path()), stamp(join(original.directory, original.items.assembly.current.outputs.config.video)));
  await stage(/Script/);
  assert.equal(await page.getByLabel('Script text').inputValue(), original.items.script.current.outputs.text);

  await stage(/Visual ideas/);
  const board = page.getByLabel('Storyboard');
  // Draw above the wheel, then check the actual canvas after undo and reload.
  const hasLine = () => board.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const sample = ctx.getImageData(canvas.width / 2 - 8, canvas.height / 10 - 8, 16, 16);
    return sample.data.some((value, i) => i % 4 === 3 && value > 128);
  });
  await page.getByRole('button', {name: 'Violet'}).click();
  await board.scrollIntoViewIfNeeded();
  const {x, y, width, height} = await board.boundingBox();
  assert.ok(Math.abs(width / height - 9 / 16) < 0.01);
  assert.equal(await hasLine(), false);
  await page.mouse.move(x + width * 0.2, y + height * 0.1);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.8, y + height * 0.1, {steps: 4});
  await page.mouse.up();
  assert.equal(await hasLine(), true);
  await page.getByRole('button', {name: 'Undo'}).click();
  assert.equal(await hasLine(), false);
  await page.getByRole('button', {name: 'Redo'}).click();
  await page.getByRole('button', {name: 'Save revision'}).click();
  await page.getByRole('button', {name: 'Compare'}).waitFor();
  await page.reload();
  assert.equal(await hasLine(), true);
  const updated = studioContext(demo.root, demo.video).items;
  assert.equal(updated.visuals.current.version, 2);
  const strokes = updated.visuals.current.outputs.board.strokes;
  assert.deepEqual(strokes.slice(0, -1), original.items.visuals.current.outputs.board.strokes);
  assert.equal(strokes.at(-1).color, '#7656b3');
  assert.equal(updated.assembly.stale, true);

  await stage(/Final review/);
  const player = page.getByLabel('Active cut');
  await player.waitFor();
  await page.waitForFunction(() => document.querySelector('.cut video')?.duration > 0);
  assert.equal(await player.evaluate(v => v.currentTime), 0);
  await page.getByRole('link', {name: /Open Review Desk/}).click();
  await page.waitForFunction(() => {
    const v = document.querySelector('video');
    return v?.readyState >= 2 && !v.seeking && v.videoHeight > v.videoWidth;
  });
  assert.equal(await page.getByLabel('Select video').inputValue(), demo.video);
  // The Studio return link must coexist with the mark, even on a phone.
  const desktop = page.viewportSize();
  for (const width of [320, 410, desktop.width]) {
    await page.setViewportSize({...desktop, width});
    const mark = page.getByRole('img', {name:'Folio', exact:true});
    await mark.evaluate(img => img.decode());
    const box = await mark.boundingBox();
    const link = await page.getByRole('link', {name:'← Studio'}).boundingBox();
    assert.ok(box && link && box.x + box.width <= link.x && link.x + link.width <= width);
  }
  const source = new URL(await page.locator('video').getAttribute('src'), url);
  assert.equal(source.searchParams.get('path'), original.items.assembly.current.outputs.config.video);

  await page.getByRole('button', {name: 'Next frame'}).click();
  await page.waitForFunction(() => !document.querySelector('video').seeking &&
    document.querySelector('#frameChip').textContent === 'f1');
  await page.locator('[data-tool=pin]').click();
  await page.locator('#overlay').click();
  const text = 'Hold the ending one second longer.';
  await page.getByLabel('Note text').fill(text);
  await page.locator('#saveCommentBtn').click();
  await page.getByAltText('Annotated frame').evaluate(img => img.decode());
  await page.locator('#submitRoundBtn').click();
  await page.locator('#roundStatusPill.submitted').waitFor();

  await page.getByRole('link', {name: '← Studio'}).click();
  await page.getByRole('heading', {name: original.video.title}).waitFor();
  await page.locator('.checklist').getByRole('link', {name: text}).waitFor();
  assert.match(await page.locator('.checklist').textContent(), /round-001 · submitted/);
  const [round] = store.getState(demo.video).rounds;
  assert.equal(round.version, demo.version);
  const [note] = round.comments;
  assert.deepEqual([note.frame, note.shapes[0].type, note.primary_scene_id], [1, 'pin', 'fixed-axle']);
  // A worker started after submission must also pick up the pending round.
  await runReviewWorker({root:demo.root, video:original.video, once:true,
    getContext:() => studioContext(demo.root, demo.video),
    command:[process.execPath, join(ROOT,'examples/studio/hold.mjs')]});
  await page.locator('#refresh').click();
  await page.locator('.checklist').getByText(/Added one second/).waitFor();
  const revised = store.getState(demo.video);
  const bundle = dirname(join(original.directory, revised.manifest.video_rel));
  const qc = json(join(bundle, 'qc.json'));
  assert.equal(qc.seconds, demo.seconds + 1);
  assert.equal(qc.audioSeconds, qc.seconds);
  assert.equal(revised.manifest.transcript.length, demo.captions);
  assert.equal(revised.rounds[0].status, 'addressed');
  await page.locator('.checklist').getByRole('link', {name:text}).click();
  await page.locator('.v-pill.active').getByText('v2').waitFor();
  await page.waitForFunction(() => document.querySelector('video')?.duration > 15);
  await page.locator('[data-act=approve]').click();
  await page.locator('#roundStatusPill.approved').waitFor();
  assert.equal(store.getState(demo.video).rounds[0].status, 'approved');
  assert.equal(inspectBundle(demo.bundle).fullDecode, true);
  assert.deepEqual(errors, []);
});

async function browserPage(t) {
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
  const page = await browser.newPage({viewport: {width: 1366, height: 900}, deviceScaleFactor: 2});
  page.setDefaultTimeout(10000);
  if (!await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'))) {
    return t.skip('The local browser does not support H.264/AAC playback');
  }

  return page;
}

test('start with an empty project, plan a Short, discuss, compare and restore a scene independently', async t => {
  const page = await browserPage(t);
  if (!page) return;
  const tmp = mkdtempSync(join(tmpdir(), 'folio-studio-empty-'));
  t.after(() => rmSync(tmp, {recursive:true, force:true}));
  const {root} = initStudio(tmp, {agent:'Writer'});
  const {url, server} = await startStudioServer(root, 0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const issues = [];
  page.on('pageerror', err => issues.push(err.message));
  const button = name => page.getByRole('button', {name, exact:true}).click();
  const edit = (label, text) => page.getByLabel(label, {exact:true}).fill(text);
  const go = name => page.locator('.steps').getByRole('link', {name}).click();
  const context = () => studioContext(root,'sunrise');
  await page.goto(url);
  await button('＋ New video');
  await edit('Working title','Sunrise');
  await page.getByLabel('Delivery format').selectOption('short');
  const day = new Date();
  const today = [day.getFullYear(),String(day.getMonth()+1).padStart(2,'0'),'15'].join('-');
  await edit('Planned release', today);
  await page.locator('#videoForm button').click();
  await edit('Direction and notes','How does a shadow move?');
  await page.locator('#focus').click();
  assert.equal(await page.locator('.side').isVisible(),false);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByLabel('Direction and notes').inputValue(),'How does a shadow move?');
  await button('Save revision');
  await page.getByText('v1', {exact:true}).waitFor();
  await go(/Scenes/);
  await button('＋ Scene');
  await edit('Scene ID','dawn');
  await edit('What should happen on screen?', 'Pan past the clock.');
  await button('Add scene');
  await page.getByRole('heading', {name:'dawn'}).waitFor();
  await edit('Comment','Watch the horizon.');
  await button('Add comment');
  await page.getByText('Watch the horizon.', {exact:true}).waitFor();
  await edit('Contributor or model','Second artist');
  await page.locator('#editor textarea[name=text]').fill('Keep the camera still.');
  await edit('Visual identity and on-screen details', 'A brass clock');
  await button('Save revision');
  await button('Compare');
  await page.getByText('Pan past the clock.', {exact:true}).waitFor();
  await page.locator('#diff').getByText('Keep the camera still.', {exact:true}).waitFor();
  await button('Restore as new version');
  await page.getByText('v3', {exact:true}).waitFor();
  await button('Prepare handoff ↗');
  assert.match(await page.getByLabel('Prompt').inputValue(), /scene\/dawn.*--agent 'Writer'/);
  await button('Close');
  const state = context();
  assert.equal(state.items['scene/dawn'].current.outputs.text, 'Pan past the clock.');
  assert.equal(state.items['scene/dawn'].comments[0].version, 1);
  assert.equal(state.items.idea.current.version, 1);
  assert.equal(state.video.release, today);
  await page.setViewportSize({width:390,height:844});
  await go(/Release/);
  await edit('Release title','The clock at sunrise');
  await edit('Voice permissions','Permission pending.');
  await button('Save revision');
  await page.getByText('v1', {exact:true}).waitFor();
  assert.equal(context().items.release.current.outputs.config.voices,'Permission pending.');
  await page.getByRole('link',{name:'Folio Studio',exact:true}).click();
  await button('Calendar');
  await page.locator('.day.booked').getByText(/Sunrise/).waitFor();
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(issues, []);
});
