import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('the storyboard supports a keyboard pen without saving the cursor or trapping Tab', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (error) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(error.message)) {
      return t.skip('No local browser installed');
    }
    throw error;
  }
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-board-keyboard-')));
  const {url, server} = await startStudioServer(root, 0);
  t.after(async () => {
    await browser.close();
    await new Promise(done => server.close(done));
    rmSync(root, {recursive:true, force:true});
  });
  await changeStudio(root, {action:'add',data:{id:'light', title:'Light', format:'short'}});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7000);
  await page.goto(url+'?video=light&stage=visuals');
  const canvas = page.getByLabel('Storyboard');
  const cursor = page.locator('.sketch-cursor');
  const keys = async (...names) => {
    for (const name of names) await page.keyboard.press(name);
  };
  const hasInk = () => canvas.evaluate(c =>
    c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(value => value));
  const strokes = () => studioContext(root, 'light').items.visuals.current.outputs.board.strokes;
  await page.locator('#focus').press('Enter');
  await page.getByRole('button', {name:'Violet'}).focus();
  await keys('Enter', 'Tab', 'ArrowRight', 'Shift+ArrowUp');
  await cursor.waitFor();
  const paper = await canvas.boundingBox(), pen = await cursor.boundingBox();
  assert.ok(Math.abs(pen.x + pen.width / 2 - paper.x - paper.width * 0.51) < 1);
  assert.ok(Math.abs(pen.y + pen.height / 2 - paper.y - paper.height * 0.4) < 1);
  assert.equal(await hasInk(), false);
  await keys('Space', 'ArrowRight');
  assert.equal(await hasInk(), true);
  await keys('Escape');
  assert.equal(await page.locator('body.focusing').count(), 1);
  assert.equal(await hasInk(), false);
  assert.equal(await page.locator('#save.unsaved').count(), 0);

  await keys('Enter', 'ArrowLeft', 'Shift+ArrowDown', 'Space', 'Control+z');
  assert.equal(await hasInk(), false);
  await keys('Control+Shift+z');
  assert.equal(await hasInk(), true);
  await keys('Space', 'Shift+ArrowRight', 'Tab');
  assert.equal(await page.locator('#editor textarea[name=text]:focus').count(), 1);
  assert.equal(await cursor.isVisible(), false);
  await keys('Shift+Tab', 'Enter', 'ArrowDown', 'Meta+Enter');
  await page.locator('.stage-bar .pill').filter({hasText:'v1'}).waitFor();
  assert.deepEqual(strokes(), [
    {color:'#7656b3',points:[[0.52,0.4],[0.51,0.4],[0.51,0.5]]},
    {color:'#7656b3',points:[[0.51,0.5],[0.61,0.5]]},
    {color:'#7656b3',points:[[0.61,0.5],[0.61,0.51]]},
  ]);
  await page.reload();
  assert.equal(await hasInk(), true);
  await canvas.click();
  await keys('Control+s');
  await page.locator('.stage-bar .pill').filter({hasText:'v2'}).waitFor();
  assert.equal(strokes().length, 4);
  assert.deepEqual(errors, []);
});
