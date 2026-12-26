import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, realpathSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {json} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {changeStudio, studioContext} from '../src/studio.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {controlJob, jobHistory, projectQueue} from '../src/studio-jobs.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('browser queue holds, cancels and reorders real renders and deliveries by keyboard or drag', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      return t.skip('No local browser installed');
    }
    throw err;
  }
  const temp = realpathSync(mkdtempSync(join(tmpdir(),'folio-queue-ui-')));
  const root = join(temp,'Wheel');
  let server;
  t.after(async () => {
    await browser.close();
    if (server) {
      // Do not leave a test worker parked if a browser assertion fails.
      for (const job of projectQueue(root).reverse()) {
        await controlJob(root,{video:job.video,id:job.id,control:'cancel'}).catch(() => {});
      }
      for (let i=0; i<300 && projectQueue(root).length; i++) await wait(100);
      await new Promise(resolve => server.close(resolve));
    }
    rmSync(temp,{recursive:true,force:true});
  });

  const demo = await createStudioDemo(root), video = demo.video;
  const proof = stamp(demo.file);
  await changeStudio(root,{action:'spec',video,base:1,data:{format:'custom',width:540,height:960}});
  const studio = await startStudioServer(root,0);
  server = studio.server;
  const page = await browser.newPage({viewport:{width:1310,height:940}});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  const stage = name => page.goto(studio.url+'?video='+video+'&stage='+name);
  const rows = page.locator('#jobQueue li[data-job-id]');
  const row = job => page.locator(`#jobQueue [data-job-id="${job.id}"]`);
  const state = job => jobHistory(root,video).history.find(j => j.id === job.id);
  async function until(job, status) {
    const deadline = Date.now()+90000;
    while (Date.now()<deadline) {
      const value = state(job);
      if (value?.status === status) return value;
      if (['failed','succeeded','cancelled'].includes(value?.status)) {
        assert.fail('Expected '+status+', got '+value.status+' '+(value.error || ''));
      }
      await wait(15);
    }
    assert.fail('Timed out waiting for '+status);
  }
  async function change(act) {
    const [ack] = await Promise.all([page.waitForResponse(r => r.request().method() === 'POST' &&
      new URL(r.url()).pathname === '/api/studio'),act()]);
    assert.equal(ack.status(),200,await ack.text());
    return ack.json();
  }
  const click = button => change(() => button.click());
  const control = (job,name) => click(row(job).getByRole('button',{name,exact:true}));
  const priority = job => row(job).getByRole('combobox',{name:'Priority',exact:true});
  const submission = page.getByRole('combobox',{name:'Job priority',exact:true});
  async function order(...jobs) {
    const ids = jobs.map(job => job.id);
    await page.waitForFunction(expected => {
      const rows = [...document.querySelectorAll('#jobQueue li[data-job-id]')];
      return rows.length === expected.length && rows.every((row,i) => row.dataset.jobId === expected[i]);
    },ids);
    assert.deepEqual(projectQueue(root).map(job => job.id),ids);
  }
  async function drag(job,target,side,{invalid = false,escape = false} = {}) {
    await page.locator('#jobQueue').scrollIntoViewIfNeeded();
    const grip = row(job).locator('.queue-grip[data-enabled]');
    await grip.waitFor();
    const from = await grip.boundingBox(), to = await row(target).boundingBox();
    await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
    await page.mouse.down();
    try {
      await page.mouse.move(to.x+to.width/2,to.y+to.height*(side === 'before' ? .25 : .75),{steps:12});
      assert.equal(await page.locator('.queue-preview').isVisible(),true);
      assert.equal(await row(target).getAttribute('data-drop'),invalid ? null : side);
      const highlighted = await page.locator('#jobQueue [data-receiving]').evaluateAll(items => items.map(item => item.dataset.level));
      assert.deepEqual(highlighted,invalid ? [] : [await priority(target).inputValue()]);
      if (escape) await page.keyboard.press('Escape');
    } finally {
      await page.mouse.up();
    }
    assert.equal(await page.locator('#jobQueue [data-drop],#jobQueue [data-receiving],.queue-preview').count(),0);
  }
  async function pauseActive(job) {
    await until(job,'running');
    await control(job,'Pause');
    const paused = await until(job,'paused');
    assert.ok(paused.startedAt);
    await row(job).getByRole('button',{name:'Resume'}).waitFor();
    return paused;
  }
  async function render(profile) {
    await page.locator('#renderProfile').selectOption(profile);
    await page.locator('#trustRender').check();
    return click(page.locator('#startJob'));
  }
  await stage('assembly');
  assert.equal(await submission.inputValue(),'normal');
  await submission.selectOption('low');
  const master = await render('master');
  assert.equal(master.priority,'low');
  const paused = await pauseActive(master);
  const bookmark = page.url();
  assert.equal(new URL(bookmark).searchParams.get('job'),master.id);
  await page.reload();
  await row(master).getByRole('button',{name:'Resume'}).waitFor();
  assert.equal(await page.locator('#jobStatus').getAttribute('data-job-id'),master.id);
  const waiting = await render('review');
  assert.equal(waiting.version,'v3');
  await order(master,waiting);
  assert.equal(new URL(page.url()).searchParams.get('job'),waiting.id);
  // 07-B · A reopened bookmark must still follow the older attempt. Neither
  // the waiting review nor another client may change the selected job.
  const observer = await browser.newPage();
  const submissions = [];
  observer.on('request',req => {if (req.method()==='POST') submissions.push(req.url());});
  await observer.goto(bookmark);
  const observed = observer.locator('#jobStatus');
  await observed.waitFor();
  assert.equal(await observed.getAttribute('data-job-id'),master.id);
  assert.equal(await observed.getAttribute('data-status'),'paused');
  assert.ok((await observed.textContent()).includes(paused.progress.message));
  assert.equal((await control(waiting,'Pause')).status,'paused');
  assert.equal(state(waiting).startedAt,undefined);
  await page.goto(studio.url);
  await row(waiting).getByRole('button',{name:'Resume'}).waitFor();
  await order(master,waiting);
  assert.equal((await control(waiting,'Resume')).status,'queued');
  assert.deepEqual(state(master).progress,paused.progress);
  assert.equal((await control(waiting,'Cancel')).status,'cancelled');
  await row(waiting).waitFor({state:'detached'});
  assert.equal((await control(master,'Resume')).status,'running');
  const ready = await until(master,'succeeded');
  await observer.locator('#jobStatus[data-status=succeeded]').waitFor();
  assert.equal(await observed.getAttribute('data-job-id'),master.id);
  assert.deepEqual(submissions,[]);
  await observer.close();
  assert.ok(ready.pausedMs > 0);
  assert.equal(ready.result.version,'v2');
  assert.equal(studioContext(root,video).review.active,'v2');

  await stage('assembly');
  const discarded = await render('review');
  await pauseActive(discarded);
  await control(discarded,'Cancel');
  await until(discarded,'cancelled');
  await page.locator('#jobStatus[data-status=cancelled]').waitFor();
  assert.equal(studioContext(root,video).review.active,'v2');
  assert.deepEqual(stamp(demo.file),proof);

  await stage('release');
  const output = await page.locator('#deliveryDirectory').textContent();
  const delivery = await click(page.locator('#startJob'));
  await pauseActive(delivery);
  assert.equal(existsSync(output),false);
  await page.getByLabel('Delivery suffix').fill('extra');
  await submission.selectOption('high');
  const other = await click(page.getByRole('button',{name:'Queue delivery'}));
  assert.equal(other.status,'queued');
  assert.equal(other.priority,'high');
  await control(other,'Pause');
  await page.setViewportSize({width:360,height:800});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),true);
  await control(delivery,'Cancel');
  await until(delivery,'cancelled');
  assert.equal(existsSync(output),false);
  await control(other,'Resume');
  await pauseActive(other);
  assert.equal(existsSync(output+'-extra'),false);

  // Hold the active slot while arranging deliveries. Check both the
  // persisted queue and the browser's displayed order after each change.
  async function enqueue(suffix,level) {
    await page.getByLabel('Delivery suffix').fill(suffix);
    await submission.selectOption(level);
    const job = await click(page.locator('#startJob'));
    assert.equal(job.priority,level);
    assert.equal(job.suffix,suffix);
    return job;
  }
  const late = await enqueue('late','low');
  const regular = await enqueue('regular','normal');
  const first = await enqueue('first','high');
  const raised = await enqueue('raised','normal');
  await order(other,first,regular,raised,late);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),true);
  await page.setViewportSize({width:1310,height:940});
  assert.equal(await priority(regular).isEnabled(),true);
  assert.equal(await priority(other).isDisabled(),true);
  assert.equal(await row(other).locator('.queue-grip').isVisible(),false);
  for (const name of ['Move up','Move down']) {
    assert.equal(await row(other).getByRole('button',{name,exact:true}).isDisabled(),true);
  }
  assert.equal(await row(regular).getByRole('button',{name:'Move up'}).isDisabled(),true);
  assert.equal(await row(raised).getByRole('button',{name:'Move down'}).isDisabled(),true);
  await control(raised,'Pause');
  await change(() => priority(raised).selectOption('high'));
  await order(other,first,raised,regular,late);
  assert.equal(state(raised).status,'paused');
  await control(raised,'Move up');
  await order(other,raised,first,regular,late);
  await change(() => row(raised).getByRole('button',{name:'Move down'}).press('Enter'));
  await order(other,first,raised,regular,late);
  assert.equal(await row(raised).evaluate(el => el.contains(document.activeElement)),true);
  await control(first,'Move down');
  await order(other,raised,first,regular,late);
  await control(regular,'Pause');
  const fast = await enqueue('fast','high');
  await stage('assembly');
  await submission.selectOption('high');
  const proofJob = await render('review');
  await page.setViewportSize({width:1310,height:1200});
  await order(other,raised,first,fast,proofJob,regular,late);

  // Each drop must be a single request against the original order of
  // the affected waiting jobs. A paused job with an active slot stays out.
  const writes = [];
  const record = request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/studio') {
      writes.push(request.postDataJSON());
    }
  };
  page.on('request',record);
  async function drop(job,target,side,before,toPriority) {
    const pending = projectQueue(root).filter(item => !item.startedAt);
    const ids = level => pending.filter(item => item.priority === level).map(item => item.id);
    const {priority:fromPriority,status} = pending.find(item => item.id === job.id);
    const expected = {action:'job-control',control:'reorder',video,id:job.id,
      fromPriority,order:ids(fromPriority),before:before?.id ?? null};
    if (toPriority !== fromPriority) Object.assign(expected,{toPriority,targetOrder:ids(toPriority)});
    const moved = await change(() => drag(job,target,side));
    assert.deepEqual(writes.splice(0),[expected]);
    assert.equal(moved.priority,toPriority);
    assert.equal(moved.status,status);
    await priority(job).locator(`option[value="${toPriority}"]:checked`).waitFor({state:'attached'});
  }
  await drag(fast,other,'after',{invalid:true});
  await drag(first,regular,'before',{escape:true});
  await drag(proofJob,raised,'before',{escape:true});
  await order(other,raised,first,fast,proofJob,regular,late);
  assert.deepEqual(writes,[]);
  assert.equal(await priority(first).inputValue(),'high');
  await drop(proofJob,raised,'before',raised,'high');
  await order(other,proofJob,raised,first,fast,regular,late);
  await drop(raised,fast,'after',null,'high');
  await order(other,proofJob,first,fast,raised,regular,late);
  await drop(fast,proofJob,'after',first,'high');
  await order(other,proofJob,fast,first,raised,regular,late);

  await drop(proofJob,late,'after',null,'low');
  await order(other,fast,first,raised,regular,late,proofJob);
  // Promote the only normal job while paused. The next drop changes
  // priority without changing the relative order of the adjacent jobs.
  await drop(regular,first,'before',first,'high');
  await order(other,fast,regular,first,raised,late,proofJob);
  await drop(raised,late,'before',late,'low');
  await order(other,fast,regular,first,raised,late,proofJob);
  await drop(late,fast,'after',regular,'high');
  await order(other,fast,late,regular,first,raised,proofJob);
  page.off('request',record);
  assert.deepEqual(writes,[]);
  await page.reload();
  await order(other,fast,late,regular,first,raised,proofJob);
  assert.equal(await priority(regular).inputValue(),'high');
  assert.equal(await priority(late).inputValue(),'high');
  assert.equal(await priority(raised).inputValue(),'low');
  assert.equal(await priority(proofJob).inputValue(),'low');
  assert.equal(state(raised).status,'paused');
  assert.equal(state(regular).status,'paused');
  // Keep delivery attached to the original master.
  assert.equal((await control(proofJob,'Cancel')).status,'cancelled');
  await control(raised,'Resume');
  await stage('release');
  await order(other,fast,late,regular,first,raised);

  // The waiting, paused high-priority delivery must not block the low
  // one. Confirm actual dispatch times, including the drag order.
  await control(other,'Resume');
  let previousEnd = 0;
  const original = stamp(ready.result.file);
  for (const job of [other,fast,late,first,raised,regular]) {
    if (job === regular) {
      await order(regular);
      assert.equal(state(regular).startedAt,undefined);
      await control(regular,'Resume');
    }
    const {result,startedAt,finishedAt,priority:level} = await until(job,'succeeded');
    assert.equal(level,job === raised ? 'low' : 'high');
    assert.ok(Date.parse(startedAt) >= previousEnd,'Unexpected start order for '+job.suffix);
    previousEnd = Date.parse(finishedAt);
    assert.equal(result.directory,output+'-'+job.suffix);
    const receipt = json(join(result.directory,'delivery.json'));
    assert.equal(receipt.version,ready.result.version);
    assert.deepEqual(receipt.files['film.mp4'],original);
    for (const [name,expected] of Object.entries(receipt.files)) {
      assert.deepEqual(stamp(join(result.directory,name)),expected);
    }
  }
  assert.equal(existsSync(output),false);
  assert.equal(readdirSync(temp).some(s => s.startsWith('.folio-export-')),false);
  await rows.first().waitFor({state:'detached'});
  assert.deepEqual(projectQueue(root),[]);
  assert.deepEqual(errors,[]);
});
