import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {hostname, tmpdir} from 'node:os';
import {join} from 'node:path';
import {write} from '../src/common.mjs';
import {initStudio, changeStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('07-B · a reconnect follows the bookmarked attempt without replacing a draft or posting work', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (error) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(error.message))
      return t.skip('No local browser installed');
    throw error;
  }
  const dir = mkdtempSync(join(tmpdir(),'folio-reattach-'));
  let server;
  t.after(async () => {
    await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
    rmSync(dir,{recursive:true,force:true});
  });
  const {root} = initStudio(join(dir,'Workshop'));
  for (const id of ['gears','wheel']) await changeStudio(root,{action:'add',data:{id,title:id}});
  // This test owns the queue. No renderer or provider needs to stay parked.
  const queue = join(root,'.folio/studio-jobs/.queue.json');
  const now = new Date().toISOString();
  const review = {id:randomUUID(),video:'gears',kind:'render',profile:'review',version:'v1',status:'running',
    host:hostname(),pid:process.pid,createdAt:now,updatedAt:now,startedAt:now,
    progress:{phase:'assembling',message:'Mixing narration'}};
  const master = {...review,id:randomUUID(),profile:'master',version:'v2',status:'queued',startedAt:undefined,
    createdAt:new Date(Date.parse(now)+1).toISOString(),progress:{phase:'queued',message:'Waiting'}};
  const other = {...master,id:randomUUID(),video:'wheel'};
  write(queue,[review]);
  const studio = await startStudioServer(root,0,{agents:{dir:join(dir,'agents')}});
  server = studio.server;
  const context = await browser.newContext();
  context.setDefaultTimeout(12000);
  const posts = [];
  context.on('request',r => { if (r.method() === 'POST') posts.push(r.url()); });
  const page = await context.newPage();
  const address = studio.url+'?video=gears&stage=assembly&job=';
  const bookmark = address+review.id;
  const status = page.locator('#jobStatus');
  await page.goto(bookmark);
  assert.match(await status.textContent(),/Mixing narration/);
  let offline = true;
  await page.route(url => url.pathname === '/api/studio' && url.searchParams.has('jobs'),
    route => offline ? route.abort() : route.continue());
  const network = page.locator('#jobNetwork');
  await network.waitFor();
  const draft = page.locator('#editor [name=text]');
  await draft.fill('Keep this unsaved line.');
  assert.match(await status.textContent(),/Mixing narration/);
  write(queue,[{...review,progress:{phase:'verifying',message:'Checking the film'}},master,other]);
  offline = false;
  await network.waitFor({state:'hidden'});
  assert.match(await status.textContent(),/Review render v1.*Checking the film/s);
  assert.equal(await status.getAttribute('data-job-id'),review.id);
  assert.equal(await draft.inputValue(),'Keep this unsaved line.');

  const tab = await context.newPage();
  await tab.goto(bookmark);
  await tab.reload();
  const detail = tab.locator('#jobStatus');
  assert.equal(await detail.getAttribute('data-job-id'),review.id);
  const link = tab.locator(`#jobQueue [data-job-id="${review.id}"] a`);
  const params = new URL(await link.getAttribute('href'),studio.url).searchParams;
  assert.deepEqual(['video','stage','job'].map(key => params.get(key)),['gears','assembly',review.id]);
  // An attempt can age out of retained history while a client is away.
  write(queue,[master,other]);
  await page.locator('#jobStatus[data-status=unavailable]').waitFor();
  assert.doesNotMatch(await status.textContent(),/Review render v1|Master render v2/);
  assert.equal(await draft.inputValue(),'Keep this unsaved line.');
  await tab.goto(address+other.id);
  await tab.locator('#jobStatus[data-status=unavailable]').waitFor();
  assert.doesNotMatch(await detail.textContent(),/Review render v1|Master render v2/);
  const latest = tab.locator('#jobLatest');
  assert.equal(await latest.innerText(),'Show latest');
  await latest.click();
  assert.equal(new URL(tab.url()).searchParams.has('job'),false);
  assert.equal(await detail.getAttribute('data-job-id'),master.id);
  for (const query of ['',master.id+'&job='+master.id,master.id+'&job='+other.id]) {
    await tab.goto(address+query);
    await tab.locator('#jobStatus[data-status=unavailable]').waitFor();
    assert.doesNotMatch(await detail.textContent(),/Master render v2/);
  }
  write(queue,[{...master,status:'unsupported'}]);
  await tab.goto(address+master.id);
  await detail.waitFor();
  assert.equal(await detail.getAttribute('data-status'),'unavailable');
  assert.equal(await detail.locator('a').count(),0);
  // A worker can stop while saving. An unknown outcome is a real
  // historical attempt, distinct from an unsupported status.
  write(queue,[]);
  write(join(root,'.folio/studio-jobs/gears.json'),[
    {...master,status:'unknown',error:'Inspect the cut.',finishedAt:now},
  ]);
  await tab.reload();
  await tab.locator('#jobStatus[data-status=unknown]').waitFor();
  assert.equal(await detail.getAttribute('data-job-id'),master.id);
  assert.match(await detail.textContent(),/Outcome unknown.*Inspect the cut/s);
  assert.equal(await detail.locator('a').count(),0);
  assert.equal(await tab.getByRole('button',{name:'Retry render'}).count(),0);
  assert.deepEqual(posts,[]);
});
