// Preview in a fresh directory, or refresh in place with node tools/docs-screenshots.mjs docs/diagrams
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../src/common.mjs';
import {changeStudio} from '../src/studio.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

const output = process.argv[2] || mkdtempSync(join(tmpdir(), 'folio-screenshots-'));
const project = mkdtempSync(join(tmpdir(), 'folio-demo-'));
let browser, studio;
try {
  const {video} = await createStudioDemo(project);
  const discussion = [
    ['Director', 'Can we see exactly where the wheel touches the floor?'],
    ['Animator', 'I’ll keep the axle fixed and push in as the dot returns.'],
  ];
  for (const [author, text] of discussion) {
    await changeStudio(project, {action:'comment', video, target:'visuals', base:1, author, text});
  }
  studio = await startStudioServer(project, 0);
  const {url, store} = studio;
  const note = 'Hold the ending one second longer.';
  await store.upsertComment(video, {
    t:397 / store.getState(video).manifest.render.fps, text:note,
    shapes:[{type:'pin', x:0.65, y:0.60, color:'#EC6749'}],
  });

  browser = await launchLocalBrowser();
  const page = await browser.newPage({viewport:{width:1100, height:1000}, deviceScaleFactor:2});
  // Use the monochrome identity only in this documentation session.
  const brand = join(ROOT, 'assets', 'brand');
  await page.route('**/brand/folio-header.svg', route => route.fulfill({path:join(brand, 'folio-ivory.svg')}));
  await page.route('**/brand/folio-mark.svg', route => route.fulfill({
    contentType:'image/svg+xml',
    body:readFileSync(join(brand, 'folio-mark.svg'), 'utf8').replace('#FFC54B', '#F6F5EE'),
  }));
  async function capture(name) {
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
    await page.mouse.move(0, 0);
    await page.screenshot({path:join(output, name), animations:'disabled'});
  }

  await page.goto(url + '?video=' + video + '&stage=visuals');
  await page.getByLabel('Storyboard').waitFor();
  await capture('studio-storyboard.png');

  // Show the local default. The optional duration control uses only the disposable demo.
  await page.locator('#remoteAccess').click();
  await page.locator('#remoteEnable').waitFor();
  await page.mouse.move(0,0);
  await page.locator('#modal').screenshot({path:join(output,'remote-access.png'),animations:'disabled'});
  if (process.env.FOLIO_TAILSCALE_TEST === '1') {
    await page.locator('#remoteEnable').click();
    await page.locator('#remoteRemember').check();
    await page.waitForSelector('#remoteRemember:enabled:checked');
    await page.mouse.move(0,0);
    // Crop to the choice itself. Never capture an address or a one-time code.
    const duration = page.locator('#remoteDuration');
    await duration.evaluate(el => { el.style.padding = '16px'; el.style.background = '#191a1e'; });
    await duration.screenshot({path:join(output,'remember-browser.png'),animations:'disabled'});
    await page.locator('#remoteDisable').click();
    await page.locator('#remoteEnable').waitFor();
  }
  await page.keyboard.press('Escape');

  await page.setViewportSize({width:1120, height:850});
  await page.goto(new URL('/?project=' + video, url).href);
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
  await page.getByText(note).click();
  await page.waitForFunction(() => !document.querySelector('video').seeking &&
    document.querySelector('#frameChip').textContent === 'f397');
  await capture('review-frame.png');
  if (process.env.FOLIO_WHEEL_TEST === '1') {
    await new Promise(resolve => studio.server.close(resolve));
    studio = null;
    const {root, videos} = await createStudioDemo(join(project,'.folio','comparison'), {renderers:true, format:'hd'});
    studio = await startStudioServer(root, 0);
    await page.setViewportSize({width:1380, height:940});
    await page.goto(studio.url+'?video='+videos[0].video+'&stage=scene/fixed-axle&compare=4&frame=55');
    await page.waitForSelector('#sceneFrame:enabled');
    await page.waitForFunction(()=>{
      const cuts = [...document.querySelectorAll('#modal video')];
      return cuts.length === 4 && cuts.every(v=>!v.seeking && v.readyState >= 2 && Math.floor(v.currentTime*30) === 55);
    });
    await page.evaluate(()=>document.fonts.ready);
    await page.mouse.move(0,0);
    await page.locator('#modal').screenshot({path:join(output,'compare-renderers.png'),animations:'disabled'});
  }
  console.log('Screenshots saved in', output);
} finally {
  await browser?.close();
  if (studio) await new Promise(resolve => studio.server.close(resolve));
  rmSync(project, {recursive:true, force:true});
}
