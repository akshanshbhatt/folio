import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ff} from '../src/common.mjs';
import {changeStudio, getStudio, initStudio, studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

async function open(t, empty = false) {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      t.skip('No local browser installed');
      return;
    }
    throw err;
  }
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-keys-')));
  const {url,server} = await startStudioServer(root,0);
  const errors = [];
  t.after(async () => {
    await browser.close();
    await new Promise(done => server.close(done));
    rmSync(root,{recursive:true,force:true});
    assert.deepEqual(errors,[]);
  });
  if (!empty) await changeStudio(root,{action:'add',data:{id:'bay', title:'Bay'}});
  const page = await browser.newPage();
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(6000);
  const keys = async (...names) => {
    for (const key of names) await page.keyboard.press(key);
  };
  const find = async text => {
    await keys('Control+k');
    await page.locator('#query').fill(text);
    await keys('Enter');
  };
  await page.goto(empty ? url : url+'?video=bay&stage=script');
  await page.locator('#app:not([aria-busy])').waitFor();
  return {page,keys,find,root,url,context:() => studioContext(root,'bay')};
}

test('keyboard-only path from the first title through stage navigation, settings, scenes and notes', async t => {
  const studio = await open(t,true);
  if (!studio) return;
  const {page,keys,find,root,url,context} = studio;
  const focused = selector => page.locator(selector+':focus').waitFor();
  await keys('Tab','Enter');
  await focused('#working');
  await page.keyboard.type('Bay');
  await find('Project settings');
  await keys('Control+Enter');
  await focused('#working');
  assert.equal(await page.locator('#working').inputValue(),'Bay');
  await find('Standouts');
  await find('New video');
  await focused('#videoForm [name=title]');
  assert.equal(await page.locator('#videoForm [name=title]').inputValue(),'Bay');
  await keys('Escape');
  await page.locator('#browseVideos').press('Enter');
  await page.locator('#working').focus();
  await keys('Enter');
  await focused('#videoForm [name=title]');
  await keys('Meta+Enter');
  await page.locator('#editor').waitFor();
  assert.equal(getStudio(root).videos.length,1);
  await keys('?');
  await page.getByRole('heading',{name:'Keyboard shortcuts'}).waitFor();
  await keys('Escape');
  await focused('#shortcuts');
  await find('Project settings');
  await focused('#projectForm [name=title]');
  await keys('Tab');
  await page.keyboard.type('The first question?');
  await keys('Enter');
  await page.keyboard.type('A second line');
  await keys('Control+Enter');
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.equal(getStudio(root).project.brief,'The first question?\nA second line');
  await find('Video settings');
  const format = page.locator('#videoForm [name=format]');
  await format.selectOption('custom');
  await page.locator('#videoForm [name=width]').fill('0');
  await format.selectOption('hd');
  await page.locator('#videoForm [name=title]').fill('A sheltered bay');
  await keys('Enter');
  await page.getByRole('heading',{name:'A sheltered bay'}).waitFor();
  await page.locator('.step[aria-current]').focus();
  await keys('ArrowDown','ArrowRight','Enter');
  await page.getByLabel('Script text').waitFor();
  await find('Add scene');
  await page.keyboard.type('dawn');
  await keys('Enter');
  await focused('#sceneForm textarea');
  await page.keyboard.type('Tilt up.');
  await keys('Meta+Enter');
  await page.getByRole('heading',{name:'dawn'}).waitFor();
  assert.equal(context().items['scene/dawn'].current.outputs.text,'Tilt up.');
  await page.goto(url);
  await page.locator('#videos').press('End');
  await keys('Space');
  await page.locator('#next').press('Enter');
  await focused('#next');
  await keys('Meta+k');
  await page.locator('#query').fill('all videos');
  await keys('Meta+Enter');
  await page.locator('.standout').press('Space');
  await focused('.standout[aria-pressed=true]');
  await keys('Tab','Enter');
  await focused('#performanceForm input');
  await page.keyboard.type('One take');
  await keys('Control+Enter');
  await focused('.performance-note');
  assert.deepEqual(context().performance.tags,['One take']);
  await keys('Enter');
  await page.locator('#performanceForm textarea').fill('More replays');
  await keys('Meta+s');
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.equal(context().performance.note,'More replays');
});

test('a shortcut targets the active form, keeps other drafts and restores the caret', async t => {
  const studio = await open(t);
  if (!studio) return;
  const {page,keys,find,context} = studio;
  const script = page.getByLabel('Script text');
  const comment = page.locator('#comment textarea');
  const version = n => page.locator('.stage-bar .pill').filter({hasText:'v'+n}).waitFor();
  await find('Edit stage text');
  await page.keyboard.type('One?');
  await keys('Enter');
  await page.keyboard.type('Two');
  await find('Add comment');
  await page.keyboard.type('Keep this draft.');
  await script.press('ArrowLeft');
  await keys('Meta+Enter');
  await version(1);
  assert.equal(context().items.script.current.outputs.text,'One?\nTwo');
  assert.equal(await comment.inputValue(),'Keep this draft.');
  assert.equal(await script.evaluate(el => document.activeElement === el && el.selectionStart),7);
  await page.keyboard.type('!');
  await comment.press('Control+Enter');
  await page.locator('#discussion .message').waitFor();
  assert.equal(context().items.script.current.version,1);
  assert.equal(await script.inputValue(),'One?\nTw!o');
  assert.equal(await comment.inputValue(),'');
  assert.equal(await comment.evaluate(el => document.activeElement === el),true);
  const config = page.locator('#editor [name=config]');
  await page.locator('#editor details summary').press('Enter');
  await config.fill('{');
  await config.press('Control+Enter');
  await page.locator('#toast').filter({hasText:/configuration/}).waitFor();
  assert.equal(context().items.script.current.version,1);
  assert.equal(await config.inputValue(),'{');
  await config.fill('{"label":"draft"}');
  await keys('Control+Enter');
  await version(2);
  assert.equal(await config.evaluate(el => document.activeElement === el),true);
  assert.equal(context().items.script.current.outputs.config.label,'draft');
  const summary = page.locator('#editor [name=summary]');
  await summary.fill('A correction');
  for (const flags of [{repeat:true},{isComposing:true},{keyCode:229}]) {
    await summary.dispatchEvent('keydown',{key:'Enter',metaKey:true,bubbles:true,...flags});
  }
  await summary.press('Enter');
  await version(3);
  assert.equal(context().items.script.current.summary,'A correction');
  assert.equal(context().items.script.comments.length,1);
  await page.locator('#handoff').press('Enter');
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.getByLabel('Prompt').press('Control+Enter');
  await page.locator('#toast').filter({hasText:'Prompt copied'}).waitFor();
  await keys('Escape');
  assert.equal(context().items.script.current.version,3);
});

test('release metadata and cut registration use the focused form, keeping review submission explicit', async t => {
  const studio = await open(t);
  if (!studio) return;
  const {page,keys,find,root,context} = studio;
  ff(['-f','lavfi','-i','color=blue:s=160x90:r=24:d=1','-c:v','libx264',join(root,'videos','bay','cuts','first.mp4')]);
  await find('Release');
  await page.getByLabel('Release title',{exact:true}).fill('A day at sea');
  const description = page.getByLabel('Description',{exact:true});
  await description.fill('First paragraph');
  await keys('Enter','Enter');
  await page.keyboard.type('Second paragraph');
  await keys('Meta+Enter');
  await page.locator('.stage-bar .pill').waitFor();
  assert.equal(context().items.release.current.outputs.config.description,'First paragraph\n\nSecond paragraph');
  await find('Final review');
  const version = page.locator('#cutForm input');
  await version.fill('v3');
  await page.locator('#editor [name=text]').fill('Ready for review');
  await keys('Control+Enter');
  await page.locator('.stage-bar .pill').waitFor();
  assert.equal(await version.inputValue(),'v3');
  assert.equal(context().review,null);
  await version.press('Meta+Enter');
  await page.locator('.cut .button:focus').waitFor();
  assert.equal(context().review.active,'v3');
  await keys('Enter');
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  await keys('n');
  await page.keyboard.type('More time here.');
  await keys('Control+Enter');
  await page.locator('article').getByText('More time here.').waitFor();
  assert.equal(context().review.rounds[0].status,'draft');
});

test('editing through a slow save preserves the new text and blocks duplicate submissions', async t => {
  const studio = await open(t);
  if (!studio) return;
  const {page,keys,context} = studio;
  const script = page.getByLabel('Script text');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let saves = 0;
  await page.route('**/api/studio*', async route => {
    if (route.request().method() === 'POST') {
      saves++;
      await gate;
    }
    await route.continue();
  });
  await script.fill('\nFirst line');
  try {
    await keys('Control+Enter','Control+Enter','Control+s');
    await page.locator('#save:disabled').waitFor();
    await keys('Enter');
    await page.keyboard.type('Second line');
  } finally { release(); }
  await page.locator('.stage-bar .pill').filter({hasText:'v1'}).waitFor();
  assert.equal(saves,1);
  assert.equal(context().items.script.current.outputs.text,'\nFirst line');
  assert.equal(await script.inputValue(),'\nFirst line\nSecond line');
  assert.equal(await page.locator('#saved').textContent(),'Unsaved changes');
  await keys('Control+s');
  await page.locator('.stage-bar .pill').filter({hasText:'v2'}).waitFor();
  assert.equal(context().items.script.current.outputs.text,'\nFirst line\nSecond line');
  assert.equal(await script.inputValue(),'\nFirst line\nSecond line');
  assert.equal(saves,2);
});

test('an editor refresh waits for a new keyboard or pointer stroke to finish', async t => {
  const studio = await open(t);
  if (!studio) return;
  const {page,keys,context,find} = studio;
  await find('Visual ideas');
  const canvas = page.getByLabel('Storyboard');
  const text = page.locator('#editor [name=text]');
  await canvas.waitFor();
  for (const [i,mode] of ['keyboard','pointer'].entries()) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const path = '**/api/studio*';
    const pause = async route => {
      if (route.request().method() === 'POST') await gate;
      await route.continue();
    };
    await page.route(path,pause);
    await text.fill(mode);
    try {
      await keys('Control+Enter');
      await canvas.focus();
      const box = await canvas.boundingBox();
      if (mode === 'keyboard') await keys('Space','ArrowRight');
      else {
        await page.mouse.move(box.x+20,box.y+25);
        await page.mouse.down();
      }
      await Promise.all([
        page.waitForResponse(response => response.url().includes('/api/studio?video=bay&target=visuals')),
        Promise.resolve().then(release),
      ]);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      if (mode === 'keyboard') await keys('ArrowRight','Space');
      else {
        await page.mouse.move(box.x+50,box.y+50);
        await page.mouse.up();
      }
    } finally {
      release();
      await page.unroute(path,pause);
    }
    const pill = page.locator('.stage-bar .pill');
    await pill.filter({hasText:'v'+(i*2+1)}).waitFor();
    assert.equal(await page.locator('#saved').textContent(),'Unsaved changes');
    await keys('Control+s');
    await pill.filter({hasText:'v'+(i*2+2)}).waitFor();
    const {strokes} = context().items.visuals.current.outputs.board;
    assert.equal(strokes.length,i+1);
    assert.ok(strokes[i].points.length >= 2);
  }
});
