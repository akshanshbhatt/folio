import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {changeStudio, getStudio, initStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('Videos keeps sorting, filtering and browsing local, with no gallery video transfers on remote clients', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (error) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(error.message)) {
      return t.skip('No local browser installed');
    }
    throw error;
  }
  t.after(() => browser.close());
  const {root} = initStudio(mkdtempSync(join(tmpdir(),'folio-gallery-')));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const videos = [
    {id:'late',title:'Bay 10',format:'short',release:'2099-07-03',finish:'2099-06-25'},
    {id:'early',title:'Pier',format:'hd',release:'2001-10-01'},
    {id:'unknown',title:'A river',format:'short'},
    {id:'first',title:'Bay 2',format:'uhd',release:'2099-07-03',finish:'2099-07-01'},
  ];
  for (const data of videos) await changeStudio(root,{action:'add',data});
  const original = getStudio(root);
  const {server,url} = await startStudioServer(root,0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const issues = [];
  page.on('pageerror', error => issues.push(error.message));
  page.on('request', request => {
    if (request.method() !== 'GET' || request.url().includes('/review-media/')) issues.push(request.url());
  });
  // Exercise a paired browser without opening a network listener outside loopback.
  // Two different project folders can use the same Studio address in succession.
  let folder = root;
  await page.route(u => u.pathname === '/api/studio' && !u.search, async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.root = folder;
    json.data.cuts.late = {video_rel:'cuts/v1.mp4',version:'v1',duration_sec:61};
    json.remote = {local:false,enabled:true};
    await route.fulfill({response,json});
  });
  const search = page.getByRole('searchbox',{name:'Filter videos by title or ID'});
  const sort = page.getByLabel('Sort videos by');
  const format = page.getByLabel('Filter videos by format');
  const filter = page.getByLabel('Filter videos by release or cut');
  const visible = () => page.locator('.card:visible h2').allTextContents();
  const chronological = ['Pier','Bay 2','Bay 10','A river'];
  await page.goto(url);
  await sort.waitFor();
  assert.deepEqual(await visible(),chronological);
  assert.equal(await page.locator('.poster canvas').count(),0);
  assert.match(await page.getByRole('link',{name:'Preview late'}).getAttribute('href'),/video=late&stage=review/);
  await sort.selectOption('-release');
  assert.deepEqual(await visible(),['Bay 2','Bay 10','Pier','A river']);
  await sort.selectOption('finish');
  assert.deepEqual(await visible(),['Bay 10','Bay 2','A river','Pier']);
  await sort.selectOption('-finish');
  assert.deepEqual(await visible(),['Bay 2','Bay 10','A river','Pier']);
  await sort.selectOption('title');
  assert.deepEqual(await visible(),['A river','Bay 2','Bay 10','Pier']);
  await sort.selectOption('-title');
  assert.deepEqual(await visible(),['Pier','Bay 10','Bay 2','A river']);
  await filter.selectOption('past');
  assert.deepEqual(await visible(),['Pier']);
  await filter.selectOption('undated');
  assert.deepEqual(await visible(),['A river']);
  await filter.selectOption('cut');
  assert.deepEqual(await visible(),['Bay 10']);
  await filter.selectOption('uncut');
  assert.deepEqual(await visible(),['Pier','Bay 2','A river']);
  await filter.selectOption('upcoming');
  assert.deepEqual(await visible(),['Bay 10','Bay 2']);
  await format.selectOption('wide');
  assert.deepEqual(await visible(),['Bay 2']);
  await format.selectOption('short');
  await search.fill(' LATE bay ');
  assert.deepEqual(await visible(),['Bay 10']);
  await page.locator('#list').click();
  await page.locator('#calendar').click();
  await page.locator('#videos').click();
  assert.deepEqual(await visible(),['Bay 10']);
  await page.reload();
  await search.waitFor();
  assert.equal(await search.inputValue(),' LATE bay ');
  assert.equal(await sort.inputValue(),'-title');
  assert.equal(await format.inputValue(),'short');
  assert.equal(await filter.inputValue(),'upcoming');
  assert.equal(await page.locator('#list').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await visible(),['Bay 10']);
  await search.fill('no match');
  await page.getByText('No matching videos').waitFor();
  assert.deepEqual(await visible(),[]);
  await page.setViewportSize({width:320,height:700});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button',{name:'Clear filters'}).press('Enter');
  assert.equal(await page.locator(':focus').getAttribute('id'),'videoSearch');
  assert.deepEqual(await visible(),['Pier','Bay 10','Bay 2','A river']);
  await format.selectOption('short');
  folder = root + '-another';
  await page.reload();
  await sort.waitFor();
  assert.equal(await sort.inputValue(),'release');
  assert.equal(await format.inputValue(),'');
  assert.equal(await page.locator('#grid').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await visible(),chronological);
  assert.deepEqual(getStudio(root),original);
  assert.deepEqual(issues,[]);
});
