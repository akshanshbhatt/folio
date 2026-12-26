import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('remembered Tailscale browsers survive a restart and can be revoked independently', {
  skip:process.env.FOLIO_TAILSCALE_TEST !== '1' && 'Set FOLIO_TAILSCALE_TEST=1 to open a temporary Tailscale listener',
}, async t=>{
  const temp = mkdtempSync(join(tmpdir(),'folio-remember-'));
  const {root} = initStudio(join(temp,'Studio'));
  const serve = port=>startStudioServer(root,port,{tailscale:true,pairingDir:join(temp,'private')});
  let studio, browser;
  async function stop() {
    if (studio) await new Promise(done=>studio.server.close(done));
    studio = null;
  }
  t.after(async()=>{
    await browser?.close();
    await stop();
    rmSync(temp,{recursive:true,force:true});
  });
  studio = await serve(0);
  browser = await launchLocalBrowser();
  const {url,port,remote} = studio;
  const {origin} = new URL(remote.url);
  const status = async page=>(await page.request.get(origin+'/api/studio')).status();
  const local = async()=>{
    const response = await fetch(new URL('/api/remote',url),{headers:{'X-Folio-Token':studio.token}});
    assert.equal(response.status,200);
    return response.json();
  };
  const host = await browser.newPage();
  host.setDefaultTimeout(12000);

  // Only the host can authorize a lasting pairing, even for a valid code.
  const guest = await browser.newPage();
  const grant = await guest.request.post(origin+'/api/remote/pair',{
    headers:{origin}, data:{code:(await local()).code,remember:true},
  });
  assert.equal(grant.status(),200);
  const {token,remote:access} = await (await guest.request.get(origin+'/api/studio')).json();
  assert.ok(!access.remembered);
  assert.equal(access.pairings,undefined);
  async function denied(data) {
    const response = await guest.request.post(origin+'/api/studio',{
      headers:{origin,'X-Folio-Token':token},data:{action:'remote-access',...data},
    });
    assert.equal(response.status(),403);
  }
  await denied({operation:'pair',remember:true});

  async function remember() {
    await host.goto(url);
    await host.click('#remoteAccess');
    await host.waitForSelector('#remoteRemember');
    assert.equal(await host.isChecked('#remoteRemember'),false);
    const previous = await host.inputValue('#remoteCode');
    await host.check('#remoteRemember');
    await host.waitForFunction(old=>{
      const {value} = document.querySelector('#remoteCode');
      return value && value !== old;
    },previous);
    const page = await browser.newPage();
    await page.goto(remote.url);
    await page.fill('#code',await host.inputValue('#remoteCode'));
    await page.press('#code','Enter');
    await page.waitForSelector('#remoteAccess.connected');
    const state = await (await page.request.get(origin+'/api/studio')).json();
    assert.equal(state.remote.remembered,true);
    assert.equal(state.remote.pairings,undefined);
    return page;
  }
  const first = await remember();
  const saved = (await local()).pairings.find(pairing=>pairing.remembered);
  await denied({operation:'revoke',id:saved.id});
  const storageState = await first.context().storageState();
  assert.ok(storageState.cookies.some(cookie=>cookie.httpOnly && cookie.expires > Date.now()/1000 + 86400));
  await first.close();
  await host.goto('about:blank');
  await stop();
  studio = await serve(port);
  assert.equal(await status(guest),401);
  const restored = await browser.newPage({storageState});
  // Opening Studio via a link from a different site initially withholds
  // a Strict cookie even when the browser still has a valid pairing.
  await restored.route(url+'link',route=>route.fulfill({contentType:'text/html',
    body:'<a href="'+remote.url+'#calendar">Open Studio</a>'}));
  await restored.goto(url+'link');
  await restored.getByText('Open Studio').click();
  await restored.waitForSelector('#remoteAccess.connected',{timeout:10000});
  assert.equal(new URL(restored.url()).hash,'#calendar');

  // Two profiles on the same device must still be independently revocable.
  const second = await remember();
  await host.click('#remoteDisable');
  await host.waitForSelector('#remoteEnable:visible');
  const rows = host.locator('#remoteBrowsers .remote-browser');
  assert.equal(await rows.count(),2);
  await host.click('#remoteEnable');
  await host.waitForSelector('#remoteDisable:visible');
  const profiles = [restored,second];
  assert.deepEqual(await Promise.all(profiles.map(status)),[200,200]);
  await rows.first().getByRole('button',{name:/Revoke/}).click();
  await rows.nth(1).waitFor({state:'detached'});
  const results = await Promise.all(profiles.map(status));
  assert.deepEqual([...results].sort(),[200,401]);
  const remaining = profiles[results.indexOf(200)];
  // Re-enabling the listener kept this grant but rotated its edit token.
  // Let the original tab recover before explicitly forgetting the browser.
  await remaining.bringToFront();
  const refreshed = await remaining.waitForResponse(response =>
    response.url() === origin+'/api/studio/revision' && response.ok());
  assert.equal((await refreshed.json()).remembered,true);
  await remaining.click('#remoteAccess');
  await remaining.getByRole('button',{name:'Forget this browser'}).click();
  await remaining.waitForSelector('#code');
  assert.deepEqual((await local()).pairings,[]);
  await stop();
  studio = await serve(port);
  // Even the original saved profile must now be refused.
  assert.equal(await status(await browser.newPage({storageState})),401);
  assert.deepEqual((await local()).pairings,[]);
});
