import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ff, write} from '../src/common.mjs';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

test('Studio compares a scene across unequal cuts and connects a new renderer without discarding draft settings', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (error) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(error.message))
      return t.skip('No local browser installed');
    throw error;
  }
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  if (!await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"')))
    return t.skip('The local browser does not support H.264 playback');
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  const dir = mkdtempSync(join(tmpdir(), 'folio-compare-scene-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const {root} = initStudio(join(dir,'studio'));
  const video = await changeStudio(root, {action:'add', data:{id:'demo', title:'Demo'}});
  await changeStudio(root, {action:'save', video:video.id, target:'scene/river', base:0, outputs:{text:'Follow the river.'}});
  // Red frames surround the selected scene. A seek across either edge is visible.
  async function cut(version, scene_id, renderer, fps, first, last, color) {
    const file = join(dir,version+'.mp4'), manifest = join(dir,version+'.json');
    ff(['-f','lavfi','-i',`color=red:s=160x90:r=${fps}:d=2`,
      '-vf',`drawbox=w=iw:h=ih:c=${color}:t=fill:enable='between(n,${first},${last})'`,
      '-c:v','libx264','-preset','ultrafast',file]);
    write(manifest, {scenes:[{scene_id, renderer, t0:first/fps, t1:(last+1)/fps}]});
    await registerStudioCut(root,video,{version,file,manifest});
  }
  await cut('v1','other','video',24,0,23,'white');
  await cut('v2','river','folio-map',24,12,41,'lime');
  await cut('v3','river','remotion',30,6,23,'blue');

  const {url,server} = await startStudioServer(root,0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await page.goto(url+'?video=demo&stage=scene/river');
  await page.click('#compareRenders');
  const slider = page.locator('#sceneFrame');
  await page.waitForSelector('#sceneFrame:enabled');
  assert.equal(await page.textContent('#rendererA'),'Folio · map');
  assert.equal(await page.textContent('#rendererB'),'Remotion');
  async function checkFrames(a,b) {
    await page.waitForFunction(() => [...document.querySelectorAll('.render-side video')].every(v => !v.seeking && v.readyState >= 2));
    const frames = await page.locator('.render-side video').evaluateAll(players => players.map(v => {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(v,0,0);
      const [r,g,b] = ctx.getImageData(20,20,1,1).data;
      return {time:v.currentTime, color:g > r && g > b ? 'lime' : b > r ? 'blue' : 'red'};
    }));
    assert.deepEqual(frames.map(f => f.color),['lime','blue']);
    assert.deepEqual([Math.floor(frames[0].time*24),Math.floor(frames[1].time*30)],[a,b]);
  }
  await checkFrames(12,6);
  await slider.press('ArrowRight');
  await checkFrames(12,7);
  await slider.press('End');
  await checkFrames(41,23);
  await slider.press('Home');
  await page.click('#playScene');
  await page.waitForFunction(() => document.querySelector('#sceneFrame').valueAsNumber > 0);
  await page.waitForSelector('#frameNext:disabled');
  await checkFrames(41,23);
  assert.equal(await page.textContent('#playScene'),'Play');

  await page.selectOption('#cutA','v1');
  await page.getByText(/No scene named river in v1/).waitFor();
  assert.equal(await slider.isDisabled(),true);
  await page.selectOption('#cutA','v2');
  await page.waitForSelector('#sceneFrame:enabled');
  await checkFrames(12,6);
  await page.keyboard.press('Escape');
  await page.locator('#modal').waitFor({state:'hidden'});

  // A new implementation edits only the draft until the usual revision save.
  await page.setViewportSize({width:375,height:812});
  assert.ok(await page.locator('#sceneRenderers').evaluate(el => el.scrollWidth <= el.clientWidth));
  const config = page.locator('#editor [name=config]');
  await config.fill('{"shot":');
  assert.equal(await page.isDisabled('#connectRenderer'),true);
  const blender = {file:'river.blend',assets:{'water.png':'media/water.png'}};
  await config.fill(JSON.stringify({shot:{renderer:'__proto__', renderers:{blender}},color:'blue'}));
  await page.click('#connectRenderer');
  const form = page.locator('#rendererForm');
  const file = form.locator('[name=file]');
  await form.locator('[name=engine]').selectOption('blender');
  assert.equal(await file.inputValue(),blender.file);
  assert.equal(await page.isVisible('#remotionFields'),false);
  await form.locator('[name=engine]').selectOption('remotion');
  await form.locator('[name=compositionId]').fill('River');
  await form.locator('[name=props]').fill('shots/river.json');
  for (const path of ['../river.jsx','/river.jsx','river.py']) {
    await file.fill(path);
    await form.locator('button').click();
    await form.locator('button:enabled').waitFor();
    assert.equal(await form.isVisible(),true);
  }
  await file.fill('shots/river.jsx');
  await file.press('Control+Enter');
  await page.locator('#modal').waitFor({state:'hidden'});
  assert.equal(await page.inputValue('#sceneRenderer'),'remotion');
  assert.equal(await page.textContent('#sceneSource'),'shots/river.jsx · River');
  const scene = () => studioContext(root,video.id).items['scene/river'].current;
  assert.equal(scene().version,1);
  await page.locator('#sceneRenderer').press('Meta+Enter');
  await page.locator('.stage-bar .pill').filter({hasText:'v2'}).waitFor();
  const remotion = {file:'shots/river.jsx',compositionId:'River',props:'shots/river.json'};
  assert.deepEqual(scene().outputs.config,{shot:{renderer:'remotion',renderers:{blender,remotion}},color:'blue'});
  await cut('v4','river','hyperframes',30,2,31,'cyan');
  await cut('v5','river','blender',24,3,26,'yellow');
  await page.goto(url+'?video=demo&stage=scene/river&compare=4&frame=15');
  async function ready(count,frame) {
    await page.waitForSelector('#sceneFrame:enabled');
    await page.waitForFunction(() => [...document.querySelectorAll('.render-side video')].every(v => !v.seeking && v.readyState >= 2));
    assert.equal(await page.locator('.render-side video').count(),count);
    assert.equal(await slider.inputValue(),String(frame));
    assert.ok(await page.locator('#modal').evaluate(el=>el.scrollWidth <= el.clientWidth));
  }
  await ready(4,15);
  assert.equal(await page.textContent('#cutSize'),'16:9 · 160 × 90');
  assert.deepEqual(await page.locator('.render-side b').allTextContents(),['Folio · map','Remotion','HyperFrames','Blender']);
  const currentFrames = () => page.locator('.render-side video').evaluateAll(videos =>
    videos.map((v,i) => Math.floor(v.currentTime * [24,30,30,24][i])));
  assert.deepEqual(await currentFrames(),[24,21,17,15]);
  await page.click('#playScene');
  await page.waitForSelector('#frameNext:disabled');
  await ready(4,37);
  assert.deepEqual(await currentFrames(),[41,23,31,26]);
  await slider.press('Home');
  await slider.press('ArrowRight');
  await ready(4,1);
  await page.selectOption('#cutB','v5');
  await ready(4,1);
  assert.deepEqual(await page.locator('.render-side b').allTextContents(),['Folio · map','Blender','HyperFrames','Remotion']);
  // Changing the number of panes preserves elapsed time, even at a new fps.
  await slider.evaluate(el=>{el.value=15;el.dispatchEvent(new Event('input'));});
  await page.selectOption('#compareCount','2');
  await ready(2,12);
  await page.selectOption('#compareCount','3');
  await ready(3,15);
  await page.selectOption('#compareCount','4');
  await ready(4,15);
  await page.keyboard.press('Escape');
  await page.locator('#modal').waitFor({state:'hidden'});
  await page.click('#compareRenders');
  await ready(4,0);
  assert.deepEqual(errors,[]);
});
