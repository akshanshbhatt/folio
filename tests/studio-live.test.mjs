import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initStudio, changeStudio, studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('Studio refreshes across browsers without replacing drafts or advancing their saved base', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (error) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(error.message))
      return t.skip('No local browser installed');
    throw error;
  }
  const {root} = initStudio(mkdtempSync(join(tmpdir(),'folio-live-')));
  const {server,url} = await startStudioServer(root,0);
  t.after(async () => {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    rmSync(root,{recursive:true,force:true});
  });
  await changeStudio(root,{action:'add',data:{id:'bay',title:'Bay'}});
  const a = await browser.newPage(), b = await browser.newPage();
  const errors = [];
  await Promise.all([a,b].map(async page => {
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.goto(url+'?video=bay&stage=script');
    await page.locator('#liveChanges').waitFor({state:'attached'});
  }));
  const script = '#editor textarea[name=text]';
  async function publish(page,text,n) {
    await page.fill(script,text);
    await page.click('#save');
    await page.locator('.stage-bar .pill').filter({hasText:'v'+n}).waitFor();
  }
  // An idle editor should receive another browser's work without navigation.
  await b.focus(script);
  await publish(a,'First line',1);
  await b.waitForFunction(selector => document.querySelector(selector).value === 'First line',script);
  assert.ok(await b.locator(script).evaluate(field => field === document.activeElement));
  await publish(b,'Second line',2);
  await a.locator('.stage-bar .pill').filter({hasText:'v2'}).waitFor();
  assert.equal(await a.inputValue(script),'Second line');

  // Simulate expiry of the other browser while a local edit is in progress.
  await b.fill(script,'Unsent draft');
  await b.route('**/api/studio/revision', route => route.fulfill({status:401,json:{error:'Expired'}}));
  await b.getByRole('button',{name:'Pair again'}).waitFor();
  assert.equal(await b.inputValue(script),'Unsent draft');
  await b.unroute('**/api/studio/revision');

  await publish(a,'Third line',3);
  await b.getByRole('button',{name:'Open latest'}).waitFor();
  assert.equal(await b.inputValue(script),'Unsent draft');
  assert.equal(await b.textContent('.stage-bar .pill'),'v2');
  const conflict = b.waitForResponse(res => res.request().method() === 'POST' && res.status() === 409);
  await b.click('#save');
  await conflict;
  assert.equal(await b.inputValue(script),'Unsent draft');
  assert.equal(studioContext(root,'bay').items.script.current.outputs.text,'Third line');
  assert.deepEqual(errors,[]);
});
