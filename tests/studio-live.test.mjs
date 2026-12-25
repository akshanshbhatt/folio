import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ff} from '../src/common.mjs';
import {initStudio, changeStudio, studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

async function workspace(t) {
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
  return {root, browser, url};
}

test('Studio refreshes across browsers without replacing drafts or advancing their saved base', async t => {
  const studio = await workspace(t);
  if (!studio) return;
  const {root, browser, url} = studio;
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

test('07-C · a late registration reply keeps the draft attached to the review revision the editor saw', async t => {
  const studio = await workspace(t);
  if (!studio) return;
  const {root, browser, url} = studio;
  const save = (base,text) => changeStudio(root,{action:'save',video:'bay',target:'review',base,outputs:{text}});
  await save(0,'Original');
  ff(['-f','lavfi','-i','color=s=160x90:r=24:d=1','-c:v','libx264',join(root,'videos/bay/cuts/first.mp4')]);
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(url+'?video=bay&stage=review');
  const notes = page.locator('#editor textarea[name=text]');
  const version = page.locator('.stage-bar .pill');
  await version.waitFor();
  assert.equal(await version.textContent(),'v1');

  const reply = Promise.withResolvers();
  t.after(() => reply.resolve());
  await page.route('**/api/studio*', async route => {
    const request = route.request();
    if (request.method() !== 'POST' || request.postDataJSON().action !== 'cut') return route.continue();
    const response = await route.fetch();
    await reply.promise;
    await route.fulfill({response});
  });
  await page.click('#cutForm button');
  await notes.fill('Unsent draft');
  await save(1,'Other editor');
  reply.resolve();
  await page.locator('#toast').filter({hasText:/Registered v1/}).waitFor();
  assert.equal(studioContext(root,'bay').review.active,'v1');
  assert.equal(await notes.inputValue(),'Unsent draft');
  assert.equal(await version.textContent(),'v1');
  const result = page.waitForResponse(res => res.request().method() === 'POST');
  await page.click('#save');
  assert.equal((await result).status(),409);
  assert.equal(await notes.inputValue(),'Unsent draft');
  assert.equal(studioContext(root,'bay').items.review.current.outputs.text,'Other editor');
});
