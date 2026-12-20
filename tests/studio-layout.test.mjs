import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initStudio, changeStudio, getStudio, studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

const sizes = [
  {width: 1440, height: 900}, {width: 768, height: 1024},
  {width: 390, height: 844}, {width: 320, height: 680},
];

// Body overflow misses controls hidden by a clipped toolbar or a narrow dialog.
// Vertical scrolling and deliberately scrollable stage navigation are fine.
async function checkLayout(page, view, issues) {
  const problems = await page.evaluate(async () => {
    await document.fonts.ready;
    const errors = [];
    const dialog = document.querySelector('dialog[open]');
    if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('horizontal document scroll');
    if (dialog) {
      const box = dialog.getBoundingClientRect();
      if (box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight ||
          dialog.scrollWidth > dialog.clientWidth + 1) errors.push('dialog exceeds available space');
    }
    const scope = dialog || document;
    for (const control of scope.querySelectorAll('button, .step, input, select, textarea, #board canvas')) {
      const rect = control.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const name = control.id || control.name || control.getAttribute('aria-label') || control.textContent.trim();
      for (let parent = control.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (['auto', 'scroll'].includes(style.overflowX) && parent.scrollWidth > parent.clientWidth) break;
        const clipsX = ['hidden', 'clip'].includes(style.overflowX);
        const clipsY = ['hidden', 'clip'].includes(style.overflowY);
        if (!clipsX && !clipsY) continue;
        const clip = parent.getBoundingClientRect();
        if ((clipsX && (rect.left < clip.left - 1 || rect.right > clip.right + 1)) ||
            (clipsY && (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1))) {
          errors.push(name + ' clipped by ' + (parent.id || parent.className));
          break;
        }
      }
    }
    return errors.map(error => innerWidth + 'px ' + error);
  });
  for (const problem of problems) issues.push(view + ' · ' + problem);
}

test('Studio project, schedule and production controls fit desktop and phone screens', async t => {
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
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const dir = mkdtempSync(join(tmpdir(), 'folio-studio-layout-'));
  const {root, project} = initStudio(dir, {title: 'Coastal stories and field recordings'});
  const {url, server} = await startStudioServer(root, 0);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, {recursive: true, force: true});
  });
  const issues = [];
  page.on('pageerror', err => issues.push(err.message));
  page.on('response', r => { if (r.status() >= 400) issues.push(r.status() + ' ' + r.url()); });
  const home = async size => {
    await page.setViewportSize(size);
    await page.goto(url);
    await page.getByRole('heading', {name: project.title, exact: true}).waitFor();
  };
  const dialog = page.getByRole('dialog');
  async function closeDialog(view, opener) {
    await checkLayout(page, view, issues);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'hidden'});
    assert.ok(await page.locator(opener).evaluate(el => el === document.activeElement), view + ' should return keyboard focus');
  }
  for (const size of sizes) {
    await home(size);
    await page.locator('.viewfinder img').evaluate(camera => camera.decode());
    await checkLayout(page, 'empty project', issues);
    await page.locator('#working').fill('Harbour lights');
    await page.locator('#calendar').click();
    await page.locator('#videos').click();
    assert.equal(await page.locator('#working').inputValue(), 'Harbour lights');
    await page.locator('#new').click();
    assert.equal(await dialog.locator('input[name=title]').inputValue(), 'Harbour lights');
    assert.equal(await dialog.locator('input[name=id]').inputValue(), 'harbour-lights');
    await dialog.locator('select[name=format]').selectOption('custom');
    await dialog.locator('input[name=width]').fill('1800');
    await dialog.locator('input[name=height]').fill('900');
    await dialog.locator('form button').last().click({trial: true});
    await closeDialog('custom video', '#new');
    await page.locator('#settings').click();
    assert.equal(await dialog.locator('input[name=title]').inputValue(), project.title);
    await closeDialog('project settings', '#settings');
  }
  assert.deepEqual(getStudio(root).videos, []);

  const day = await page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), '15'].join('-');
  });
  const feature = {id: 'harbour', format: 'uhd', finish: day,
    title: 'The ferry crossing that changed a harbour, five neighbourhoods and a century of coastal trade'};
  const short = {id: 'sunset', title: 'The last ferry', format: 'short', release: day};
  const future = {id: 'islands', title: 'An island survey'};
  for (const data of [feature, short, future]) await changeStudio(root, {action: 'add', data});
  const step = id => page.locator('.steps .step[href*="stage=' + id + '"]').click();
  async function board(ratio) {
    await step('visuals');
    const canvas = page.locator('#board canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    assert.ok(box.width > 100 && Math.abs(box.width / box.height - ratio) < 0.02);
    await page.locator('#editor textarea[name=text]').click({trial: true});
    await page.locator('#save').click({trial: true});
    await checkLayout(page, 'visual editor', issues);
    await page.locator('#focus').click();
    await page.locator('body.focusing').waitFor();
    await page.locator('#save').click({trial: true});
    await checkLayout(page, 'focus mode', issues);
    await page.keyboard.press('Escape');
    await page.locator('body.focusing').waitFor({state: 'detached'});
  }

  for (const size of sizes) {
    await home(size);
    for (const video of [feature, short, future]) await page.getByRole('link', {name: video.title}).first().waitFor();
    await checkLayout(page, 'video gallery', issues);
    await page.locator('#list').click();
    assert.equal(await page.locator('#list').getAttribute('aria-pressed'), 'true');
    await checkLayout(page, 'video list', issues);
    await page.locator('#grid').click();
    await page.locator('#find').click();
    const search = dialog.getByRole('searchbox');
    await search.fill(feature.id);
    await search.press('ArrowDown');
    assert.match(await dialog.locator('a:focus').getAttribute('href'), /video=harbour/);
    await closeDialog('video search', '#find');
    await page.getByRole('button', {name: 'Calendar'}).click();
    // Phones also show compact clickable dots. Test the full event links.
    const scheduled = video => page.locator('main a[href*="video=' + video.id + '"]:visible').last();
    await scheduled(feature).waitFor();
    await scheduled(short).waitFor();
    assert.equal(await scheduled(future).count(), 0);
    const event = await scheduled(feature).boundingBox();
    assert.ok(event.width >= 60, 'Calendar should leave room for the title at ' + size.width + 'px');
    // As in the original calendar, both kinds of date open the release plan.
    assert.match(await scheduled(feature).getAttribute('href'), /stage=release/);
    assert.match(await scheduled(feature).textContent(), /Production due/);
    assert.match(await scheduled(short).textContent(), /Release · Short/);
    await checkLayout(page, 'calendar', issues);
    await scheduled(short).click();
    await page.locator('#editor').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'release');
    await checkLayout(page, 'scheduled video', issues);
    await page.keyboard.press('Control+k');
    await search.fill('Script');
    await search.press('Enter');
    await page.getByLabel('Script text').waitFor();
    await board(9 / 16);

    await page.locator('#handoff').click();
    assert.match(await dialog.locator('textarea[name=prompt]').inputValue(), /visuals/);
    await closeDialog('handoff', '#handoff');
    const text = 'Check the edge of harboursunset_panorama_foreground_annotation_' + size.width + '.png';
    await page.locator('#comment textarea').fill(text);
    await page.locator('#comment button').click();
    await page.getByText(text, {exact:true}).waitFor();
    await checkLayout(page, 'comments', issues);

    await home(size);
    await page.getByRole('link', {name: feature.title}).first().click();
    await page.locator('#editor').waitFor();
    await checkLayout(page, 'long video title', issues);
    await board(16 / 9);
    await step('release');
    await page.locator('#editor').waitFor();
    await checkLayout(page, 'release', issues);
  }
  assert.equal(studioContext(root, short.id).items.visuals.comments.length, sizes.length);
  assert.deepEqual(issues, []);
});
