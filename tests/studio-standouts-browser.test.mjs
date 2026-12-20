import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {changeStudio, getStudio, initStudio, studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

async function workspace(t) {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      t.skip('No local browser installed');
      return;
    }
    throw err;
  }
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-standouts-')));
  const {server,url} = await startStudioServer(root,0);
  t.after(async () => {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    rmSync(root, {recursive:true, force:true});
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  for (const [id,title,format] of [['bay','Bay','short'],['dune','Dune','short'],['hill','Hill','hd'],['pond','Pond','hd']]) {
    await changeStudio(root, {action:'add',data:{id,title,format}});
  }
  return {root, url, page, errors};
}

test('mark and compare standouts across grid, list and video workspace, including an empty collection', async t => {
  const studio = await workspace(t);
  if (!studio) return;
  const {page,url,root,errors} = studio;
  const count = page.locator('#standoutCount');
  const group = id => page.locator('[data-performance="'+id+'"]');
  const mark = id => group(id).locator('.standout');
  const dialog = page.getByRole('dialog');
  const save = async () => {
    await dialog.getByRole('button',{name:'Save notes'}).click();
    await dialog.waitFor({state:'hidden'});
  };
  const fit = async () => assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('dialog[open],.tag-options')].every(
      el => el.scrollWidth <= el.clientWidth + 1)), true);
  await page.goto(url+'#standouts');
  await page.locator('#browseVideos').click();
  assert.equal(await count.textContent(),'0');
  await mark('bay').press('Space');
  await group('bay').getByText('Add notes').click();
  await dialog.getByLabel('What might have worked?').fill('Cold open, cold   OPEN, <b>literal</b>');
  await dialog.getByRole('button',{name:'Thumbnail'}).click();
  const observation = 'Twice the usual views after 24 hours. <i>Opening</i>';
  await dialog.getByLabel('What did you observe?').fill(observation);
  await save();
  assert.equal(await page.locator(':focus').textContent(),'Edit notes');
  assert.deepEqual(getStudio(root).performance.bay.tags, ['Cold open','<b>literal</b>','Thumbnail']);
  await page.locator('#list').click();
  await mark('dune').click();
  await group('dune').getByText('Add notes').click();
  await dialog.getByRole('button',{name:'Cold open'}).click();
  await save();
  await mark('hill').click();
  await group('hill').getByText('Add notes').waitFor();
  await page.locator('#standouts').click();
  await page.reload();
  await page.locator('.patterns').waitFor();
  assert.equal(await count.textContent(),'3');
  assert.equal(await page.locator('.card').count(),3);
  assert.equal(await page.locator('.observations p').textContent(),observation);
  assert.equal(await page.locator('.observations i, .record-tags b').count(),0);
  const repeated = page.locator('[data-tag="cold open"]');
  assert.match(await repeated.textContent(),/2 of 3/);
  await repeated.click();
  assert.deepEqual(await page.locator('.card h2').allTextContents(),['Bay','Dune']);
  const format = page.getByLabel('Filter standouts by format');
  await format.selectOption('hd');
  assert.equal(await page.locator('.card h2').textContent(),'Hill');
  assert.equal(await repeated.count(),0);
  await format.selectOption('short');
  assert.match(await repeated.textContent(),/2 of 2/);
  await page.setViewportSize({width:320,height:700});
  await fit();
  await page.locator('#list').click();
  await fit();
  await group('bay').getByText('Edit notes').click();
  await fit();
  await page.keyboard.press('Escape');
  await page.locator('.card').first().getByRole('link',{name:'Script'}).click();
  const script = page.getByLabel('Script text');
  await script.fill('Keep this unsaved line.');
  await mark('bay').click();
  await group('bay').locator('[aria-pressed=false]').waitFor();
  assert.equal(await script.inputValue(),'Keep this unsaved line.');
  assert.equal(studioContext(root,'bay').performance.note,observation);
  await page.locator('#save').click();
  await page.locator('#editor #saved').getByText(/Saved/).waitFor();
  await page.goto(url+'#standouts');
  await mark('dune').waitFor();
  assert.equal(await repeated.count(),0);
  assert.equal(await mark('bay').count(),0);
  for (const id of ['dune','hill']) {
    await mark(id).click();
    await mark(id).waitFor({state:'detached'});
  }
  await page.locator('#browseVideos').waitFor();
  assert.equal(await count.textContent(),'0');
  assert.equal(await page.locator('#grid').count(),0);
  await page.locator('#browseVideos').click();
  await mark('bay').click();
  await group('bay').locator('[aria-pressed=true]').waitFor();
  await page.locator('#standouts').click();
  assert.equal(await page.locator('.observations p').textContent(),observation);
  assert.deepEqual(errors,[]);
});

test('a competing change cannot silently replace performance notes or discard the draft', async t => {
  const studio = await workspace(t);
  if (!studio) return;
  const {page,url,root,errors} = studio;
  const edit = (base,data) => changeStudio(root,{action:'performance',video:'bay',base,data});
  await edit(0,{standout:true});
  await page.goto(url+'#standouts');
  await page.getByText('Add notes').click();
  const draft = page.getByLabel('What did you observe?');
  await draft.fill('My observation');
  await edit(1, {note:'Different observation'});
  await page.getByRole('button',{name:'Save notes'}).click();
  await page.locator('#toast').getByText(/Another edit/).waitFor();
  assert.equal(await draft.inputValue(),'My observation');
  assert.equal(getStudio(root).performance.bay.note,'Different observation');
  await page.reload();
  assert.equal(await page.locator('.observations p').textContent(),'Different observation');
  assert.deepEqual(errors,[]);
});
