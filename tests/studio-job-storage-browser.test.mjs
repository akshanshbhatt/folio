import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {hostname,tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ROOT,write} from '../src/common.mjs';
import {initStudio,changeStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('07-D · a 507 on start or control requires an explicit recheck without replay',async t=>{
  let browser;
  try { browser=await launchLocalBrowser(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message))
      return t.skip('No local browser installed');
    throw err;
  }
  const dir=mkdtempSync(join(tmpdir(),'folio-storage-browser-'));
  let server;
  t.after(async ()=>{
    await browser.close();
    if (server) await new Promise(done=>server.close(done));
    rmSync(dir,{recursive:true,force:true});
  });
  const video='rolling-wheel';
  const {root}=initStudio(join(dir,'Workshop'));
  await changeStudio(root,{action:'add',data:{id:video,title:'Wheel'}});
  write(join(root,'.folio/studio-jobs/.queue.json'),[{video,id:'waiting',kind:'render',profile:'master',
    version:'v1',status:'queued',host:hostname(),pid:process.pid,createdAt:new Date().toISOString()}]);
  const studio=await startStudioServer(root,0,{channel:join(ROOT,'channels/starter'),agents:{dir:join(dir,'agents')}});
  server=studio.server;
  const page=await browser.newPage();
  page.setDefaultTimeout(8000);
  const posts=[];
  const errors=['Cannot confirm the queue update. Check free space.','Check Studio on the host.'];
  // Reject every write at the HTTP boundary. No worker can start.
  await page.route(url=>url.pathname==='/api/studio',route=>{
    if (route.request().method()!=='POST') return route.continue();
    posts.push(route.request().postDataJSON().action);
    return route.fulfill({status:507,json:{error:errors[posts.length-1]}});
  });
  await page.goto(studio.url+'?video='+video+'&stage=assembly');
  const start=page.locator('#startJob'), issue=page.locator('#jobIssue'), refresh=page.locator('#jobRefresh');
  const pause=page.getByRole('button',{name:'Pause',exact:true});
  for (const [i,button] of [start,pause].entries()) {
    await page.selectOption('#renderProfile','review');
    await page.check('#trustRender');
    assert.ok(await start.isEnabled());
    await button.click();
    await page.locator('#renderProfile:enabled').waitFor();
    assert.ok(await start.isDisabled());
    assert.ok(await pause.isDisabled());
    assert.ok(await issue.isVisible());
    assert.equal(await issue.textContent(),errors[i]);
    assert.ok(await refresh.isVisible());
    if (i===0) {
      await refresh.click();
      await issue.waitFor({state:'hidden'});
    }
  }
  const draft=page.locator('#editor [name=text]');
  await draft.fill('Keep this open.');
  await refresh.click();
  await issue.filter({hasText:/draft/i}).waitFor();
  assert.ok((await issue.textContent()).includes(errors[1]));
  assert.equal(await draft.inputValue(),'Keep this open.');
  assert.ok(await start.isDisabled());
  assert.deepEqual(posts,['job','job-control']);

  // The project page has queue controls but no video settings panel. A
  // background refresh must not let a different editor clear the warning.
  const home=await browser.newPage();
  home.setDefaultTimeout(8000);
  await home.goto(studio.url);
  const hold=home.getByRole('button',{name:'Pause',exact:true});
  await home.route(url=>url.pathname==='/api/studio',route=>{
    if (route.request().method()!=='POST') return route.continue();
    posts.push(route.request().postDataJSON().action);
    // The headers can arrive even if the JSON body was interrupted.
    return route.fulfill({status:507,contentType:'application/json',body:'{"error":"PRIVATE'});
  });
  await hold.click();
  await home.locator('#queueError').waitFor();
  assert.equal(await home.locator('#queueError').textContent(),'Check Studio on the host.');
  assert.ok(await hold.isDisabled());
  await home.route('**/api/studio/revision',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),revision:'other:1'}});
  });
  await home.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await home.waitForFunction(()=>!document.querySelector('#liveChanges').hidden || document.querySelector('#queueError').hidden);
  assert.ok(await home.locator('#queueError').isVisible());
  assert.ok(await hold.isDisabled());
  assert.deepEqual(posts,['job','job-control','job-control']);
});
