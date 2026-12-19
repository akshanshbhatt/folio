import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {hostname, tmpdir} from 'node:os';
import {join} from 'node:path';
import {write} from '../src/common.mjs';
import {initStudio, changeStudio} from '../src/studio.mjs';
import {controlJob, projectQueue} from '../src/studio-jobs.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('touch scrolling, interrupted drops and competing tabs protect the queue and unsaved work', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      return t.skip('No local browser installed');
    }
    throw err;
  }
  const temp = mkdtempSync(join(tmpdir(),'folio-drag-ui-'));
  const {root} = initStudio(temp);
  const {server,url} = await startStudioServer(root,0);
  t.after(async () => {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    rmSync(temp,{recursive:true,force:true});
  });

  // A stationary fixture keeps all targets available while the browser
  // scrolls. The companion queue test renders and delivers the real files.
  const jobs = [];
  for (const video of ['map','river','rain','ice','tree','sky']) {
    await changeStudio(root,{action:'add', data:{id:video,title:video}});
    jobs.push({id:randomUUID(),video,kind:'render',profile:'review',version:'v1',priority:'normal',
      status:'paused',createdAt:new Date().toISOString(),pid:process.pid,host:hostname()});
  }
  write(join(root,'.folio/studio-jobs/.queue.json'),jobs);
  const page = await browser.newPage({viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(8000);
  const other = await browser.newPage();
  const errors = [], writes = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', r => { if (r.method() === 'POST') writes.push(r.postDataJSON()); });
  await Promise.all([page.goto(url+'?video=map&stage=script'),other.goto(url)]);
  const draft = page.locator('#editor textarea[name=text]');
  await draft.fill('Keep this draft.');
  const row = (video, tab = page) => tab.locator(`#jobQueue li[data-video="${video}"]`);
  const preview = page.locator('.queue-preview');
  const videos = () => projectQueue(root).map(job => job.video);
  const original = videos();
  const session = await page.context().newCDPSession(page);
  const touch = (type, point) => session.send('Input.dispatchTouchEvent',{type,touchPoints:point ? [point] : []});
  async function start() {
    await page.locator('#jobQueue ol').evaluate(list => list.scrollIntoView());
    const box = await row('map').locator('.queue-grip[data-enabled]').boundingBox();
    await touch('touchStart',{x:box.x+box.width/2,y:box.y+box.height/2});
  }
  async function over(video) {
    const box = await row(video).boundingBox();
    await touch('touchMove',{x:100,y:box.y+box.height*.7});
    await page.locator(`#jobQueue li[data-video="${video}"][data-drop=after]`).waitFor();
  }
  await start();
  const initial = await page.evaluate(() => scrollY);
  await touch('touchMove',{x:120,y:765});
  await page.waitForFunction(y => scrollY > y + 150,initial);
  await touch('touchCancel');
  await preview.waitFor({state:'detached'});
  assert.equal(await page.locator('[data-drop]').count(),0);
  assert.deepEqual(videos(),original);

  // The same slot and a release beyond the list should be no-ops.
  for (const x of [110,2]) {
    await start();
    const box = await row('river').boundingBox();
    await touch('touchMove',{x,y:box.y+box.height*(x === 2 ? .7 : .2)});
    await preview.waitFor();
    await touch('touchEnd');
    await preview.waitFor({state:'detached'});
  }
  assert.deepEqual(writes,[]);

  // The poll detects the concurrent change before the user lets go.
  await start();
  await over('rain');
  await row('sky',other).locator('select').selectOption('low');
  await page.getByText(/Queue changed during the drag/).waitFor();
  await touch('touchEnd');
  assert.deepEqual(writes,[]);
  assert.deepEqual(videos(),original);

  // A change *after* the last poll is rejected at the server instead.
  await page.route('**/api/studio?*', async route => {
    if (route.request().method() === 'POST') {
      await controlJob(root,{video:'tree',id:jobs[4].id,control:'priority',priority:'low'});
    }
    await route.continue();
  });
  await start();
  await over('river');
  await touch('touchEnd');
  await page.locator('#queueError').waitFor();
  assert.match(await page.locator('#queueError').innerText(),/order changed/i);
  assert.deepEqual(videos(),['map','river','rain','ice','sky','tree']);
  await page.unrouteAll();
  await start();
  await over('rain');
  await touch('touchEnd');
  await page.locator('#jobQueue li:nth-child(3)[data-video=map]').waitFor();
  assert.deepEqual(videos(),['river','rain','map','ice','sky','tree']);
  assert.deepEqual(writes.map(op => op.control),['reorder','reorder']);

  // Scroll up to the drop targets, then promote a paused job into the
  // empty High group. The job keeps its paused state and reserved cut.
  const band = level => page.locator(`.queue-bands [data-level="${level}"]`);
  async function overBand(level) {
    await touch('touchMove',{x:120,y:8});
    await page.waitForFunction(() => document.querySelector('.queue-bands').getBoundingClientRect().top >= 8);
    const box = await band(level).boundingBox();
    await touch('touchMove',{x:box.x+box.width/2,y:box.y+box.height/2});
    await page.locator(`.queue-bands [data-level="${level}"][data-drop=end]`).waitFor();
  }
  await start();
  await overBand('high');
  assert.equal(await band('high').locator('span').innerText(),'0');
  assert.equal(await preview.locator('span').innerText(),'Normal → High');
  await touch('touchEnd');
  await page.locator('#jobQueue li[data-video=map][data-priority=high]').waitFor();
  assert.equal(await band('high').locator('span').innerText(),'1');
  const promoted = projectQueue(root)[0];
  assert.deepEqual([promoted.id,promoted.status,promoted.version],[jobs[0].id,'paused','v1']);
  assert.deepEqual(writes.at(-1).targetOrder,[]);
  assert.equal(writes.at(-1).before,null);

  // Only the destination changes during this drag. The source is the
  // sole High job. A stale drop must not update its priority.
  await start();
  await overBand('low');
  await row('sky',other).locator('select').selectOption('normal');
  await preview.waitFor({state:'detached'});
  await touch('touchEnd');
  assert.equal(writes.length,3);
  assert.deepEqual(projectQueue(root)[0],promoted);
  await start();
  await overBand('low');
  assert.equal(await preview.locator('span').innerText(),'High → Low');
  await touch('touchEnd');
  await page.locator('#jobQueue li[data-video=map][data-priority=low]').waitFor();
  assert.deepEqual(writes.at(-1).targetOrder,[jobs[4].id]);
  assert.deepEqual(videos(),['river','rain','ice','sky','tree','map']);
  assert.equal(await band('low').locator('span').innerText(),'2');
  assert.equal(await band('high').locator('span').innerText(),'0');
  assert.equal(await page.locator('[data-drop],[data-receiving],.queue-preview').count(),0);
  assert.equal(await draft.inputValue(),'Keep this draft.');
  assert.equal(await page.locator('#queueError').isVisible(),false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  assert.deepEqual(errors,[]);
});
