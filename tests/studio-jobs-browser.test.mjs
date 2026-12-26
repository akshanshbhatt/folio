import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, realpathSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {json, write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {changeStudio, studioContext} from '../src/studio.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {jobHistory} from '../src/studio-jobs.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('browser jobs recover from render and delivery failures, reconnect, protect drafts and open the real cut', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      return t.skip('No local browser installed');
    }
    throw err;
  }
  const temp = realpathSync(mkdtempSync(join(tmpdir(),'folio-job-browser-')));
  const root = join(temp,'Film studies');
  let server;
  const video = 'rolling-wheel';
  const history = () => jobHistory(root,video).history;
  t.after(async () => {
    await browser.close();
    if (server) {
      await new Promise(resolve => server.close(resolve));
      for (let i = 0; i < 300 && ['queued','running'].includes(history()[0]?.status); i++) await wait(100);
    }
    rmSync(temp,{recursive:true,force:true});
  });
  const demo = await createStudioDemo(root);
  const original = stamp(demo.file);
  // Keep the real narration and artwork. Use a small master to limit test time.
  await changeStudio(root,{action:'spec',video,base:1,data:{format:'custom',width:360,height:640}});
  await changeStudio(root,{action:'save',video,target:'assembly',status:'failed',base:1,
    summary:'Check the final mix',outputs:{text:'Check the levels.',config:{subs:'both'}}});
  const studio = await startStudioServer(root,0);
  server = studio.server;
  const page = await browser.newPage({viewport:{width:1366,height:900}});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const stage = async name => {
    await page.goto(studio.url+'?video='+video+'&stage='+name);
    await page.locator('#editor').waitFor();
  };
  const button = name => page.getByRole('button',{name,exact:true});
  const trust = page.locator('#trustRender');
  const profile = page.getByLabel('Render profile');
  const priority = page.getByLabel('Job priority');
  const suffix = page.getByLabel('Delivery suffix');
  const text = page.locator('#editor [name=text]');
  const settled = async status => {
    await page.locator('#jobStatus[data-status=failed],#jobStatus[data-status=succeeded]').waitFor({timeout:120000});
    const box = page.locator('#jobStatus');
    assert.equal(await box.getAttribute('data-status'),status,await box.textContent());
  };
  async function start(name, field, key) {
    assert.equal(await button(name).isEnabled(),true);
    const response = page.waitForResponse(r => r.request().method()==='POST' && r.request().postDataJSON().action==='job');
    await field.press(key);
    const ack = await response;
    assert.equal(ack.status(),200,await ack.text());
    return ack.json();
  }

  await stage('assembly');
  assert.equal(await button('Start render').isDisabled(),true);
  await profile.press('Control+Enter');
  await page.locator('#toast').filter({hasText:/trust/i}).waitFor();
  assert.equal(await trust.isChecked(),false);
  assert.equal(await page.locator(':focus').getAttribute('id'),'trustRender');
  await page.keyboard.press('Space');
  assert.equal(await trust.isChecked(),true);
  for (const flags of [{repeat:true}, {isComposing:true}, {shiftKey:true}]) {
    await trust.dispatchEvent('keydown', {key:'Enter', ctrlKey:true, ...flags});
  }
  assert.equal(history().length,0);
  const failed = await start('Start render',trust,'Meta+Enter');
  await settled('failed');
  assert.match(await page.locator('#jobError').textContent(), /failed stage assembly/);
  assert.equal(studioContext(root,video).review.active,'v1');
  await page.locator('#editor [name=status]').selectOption('ready');
  await trust.check();
  await priority.press('Control+Enter');
  await page.locator('#toast').filter({hasText:/save/i}).waitFor();
  assert.equal(history().length,1,'A dirty editor must not start a job.');
  await page.locator('#save').click();
  await page.locator('.stage-bar .pill').filter({hasText:'v3'}).waitFor();
  await trust.check();
  const retried = await start('Retry render',priority,'Control+Enter');
  assert.equal(retried.retryOf,failed.id);
  await page.locator('#jobProgress').waitFor();
  await page.reload();
  await page.locator('#jobProgress').waitFor();
  assert.equal(await page.locator('#startJob').isDisabled(),true);
  await text.fill('Unsaved changes typed while rendering.');
  await settled('succeeded');
  assert.equal(await text.inputValue(),'Unsaved changes typed while rendering.');
  assert.equal(studioContext(root,video).items.assembly.current.outputs.text,'Check the levels.');
  assert.equal(studioContext(root,video).review.active,'v2');
  assert.match(await page.locator('#jobStatus').textContent(),/14\.1 s · 3 caption cues/);
  await page.locator('#save').click();
  await page.locator('.stage-bar .pill').filter({hasText:'v4'}).waitFor();
  await page.getByRole('link',{name:/Review v2/}).click();
  await page.getByLabel('Select video').waitFor();
  assert.equal(await page.getByLabel('Select video').inputValue(), video);
  const media = new URL(await page.locator('video').getAttribute('src'),studio.url);
  assert.equal(media.searchParams.get('path'),studio.store.getState(video).manifest.video_rel);
  const playback = await fetch(media,{headers:{Range:'bytes=0-31'}});
  assert.equal(playback.status,206);
  assert.equal((await playback.arrayBuffer()).byteLength,32);

  await stage('assembly');
  await profile.selectOption('master');
  await trust.check();
  const master = await start('Start render',profile,'Control+Enter');
  assert.equal(master.version,'v3');
  await page.locator('#jobProgress').waitFor();
  await page.locator('.editor').getByText(/Master v3 · 360 × 640 · 60 fps/).waitFor({timeout:120000});
  await settled('succeeded');
  assert.equal(history()[0].result.inputs.assembly,4);
  assert.deepEqual(stamp(demo.file), original);

  await stage('release');
  const path = page.locator('#deliveryDirectory');
  const occupied = await path.textContent();
  assert.equal(occupied,root+'-'+video+'-v3');
  write(join(occupied,'keep.txt'),'Keep me');
  await suffix.fill('invalid suffix');
  await suffix.press('Enter');
  assert.equal(await suffix.evaluate(el => el.matches(':invalid:focus')),true);
  assert.equal(history().length,3,'Invalid suffix must not start delivery.');
  await suffix.fill('');
  const collision = await start('Start delivery',suffix,'Enter');
  await settled('failed');
  assert.equal(await page.locator(':focus').getAttribute('id'),'deliverySuffix');
  assert.match(await page.locator('#jobError').textContent(),/new export directory/);
  assert.deepEqual(readdirSync(occupied),['keep.txt']);
  await page.reload();
  await suffix.fill('second');
  // Marking a video after the job form loads must preserve the pending
  // settings and leave the master eligible for delivery.
  await page.locator('.standout').click();
  await button('Add notes').click();
  await page.getByLabel('What did you observe?').fill('Private audience observation.');
  await button('Save notes').click();
  await button('Edit notes').waitFor();
  assert.equal(studioContext(root,video).performance.standout,true);
  assert.equal(await path.textContent(),occupied+'-second');
  const sent = await start('Retry delivery',suffix,'Meta+Enter');
  assert.equal(sent.retryOf,collision.id);
  await settled('succeeded');
  await button('Copy delivery path').waitFor();
  const output = occupied+'-second';
  assert.equal(history()[0].result.directory,output);
  const receipt = json(join(output,'delivery.json'));
  assert.ok(!JSON.stringify(receipt).includes('Private audience observation.'));
  assert.ok(!readdirSync(output).includes('standout.json'));
  assert.ok((await page.locator('#jobStatus').textContent()).includes((Object.keys(receipt.files).length+1)+' files verified'));
  assert.equal(receipt.version,'v3');
  assert.deepEqual(stamp(join(output,'film.mp4')),stamp(history()[2].result.file));
  assert.deepEqual(stamp(join(output,'captions.srt')),receipt.files['captions.srt']);
  assert.equal(receipt.inputs.assembly,4);
  assert.ok(receipt.warnings.length);
  await page.locator('#jobHistory summary').click();
  assert.match(await page.locator('#jobHistory').textContent(),/Failed/);
  // The last save may have landed. Do not offer a retry or present an
  // unconfirmed destination as a verified result, including after reload.
  const archive = join(root,'.folio/studio-jobs',video+'.json');
  const [delivery, ,renderJob] = history();
  const unknown = ({result,...job}) => ({...job,status:'unknown',error:'Inspect the final save.'});
  write(archive,[unknown(delivery),unknown(renderJob)]);
  await stage('release');
  assert.match(await page.locator('#jobStatus').textContent(),/Outcome unknown/);
  assert.match(await page.locator('#jobError').textContent(),/Inspect the final save/);
  assert.equal(await button('Copy delivery path').count(),0);
  assert.equal(await button('Retry delivery').count(),0);
  assert.equal(await button('Start delivery').isDisabled(),true);
  await suffix.fill('SECOND');
  await suffix.press('Enter');
  assert.equal(await button('Start delivery').isDisabled(),true);
  await suffix.fill('third');
  assert.equal(await button('Start delivery').isEnabled(),true);
  await stage('assembly');
  assert.match(await page.locator('#jobStatus').textContent(),/Outcome unknown/);
  assert.equal(await page.locator('#jobStatus a').count(),0);
  assert.equal(await button('Retry render').count(),0);
  assert.equal(await button('Start render').isDisabled(),true);
  assert.deepEqual(history().map(job => job.status),['unknown','unknown']);
  await page.setViewportSize({width:360,height:800});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  assert.deepEqual(errors,[]);
});
