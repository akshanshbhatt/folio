import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {ROOT} from '../src/common.mjs';
import {shotProof} from '../src/proof.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

const favicon = join(ROOT,'assets/brand/favicon.svg');

test('catalog library and nested film pages share one verified, portable favicon', async t => {
  const root = mkdtempSync(join(tmpdir(), 'folio-catalog-icon-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const out = join(root,'renders'), channel = join(ROOT,'channels/starter');
  const bundle = await shotProof({channel, episodeId:'rolling-wheel', shotId:'fixed-axle',
    recordings:join(channel,'reference-takes'), out, cache:join(root,'cache'), quiet:true});
  const site = join(root,'Offline films');
  const catalog = (...args) => execFileSync('python3', ['-B',join(ROOT,'tools/catalog.py'),'--output',site,...args],
    {encoding:'utf8', stdio:'pipe'});
  catalog('--channel',join(bundle,'project'),'--renders',join(out,'shot-proofs/fixed-axle'),'--profile','review');
  const icon = join(site,'catalog-assets/favicon.svg');
  assert.deepEqual(readFileSync(icon), readFileSync(favicon));
  for (const html of ['index.html','Films/rolling-wheel/index.html']) {
    const file = join(site,html);
    const [,href] = readFileSync(file,'utf8').match(/<link rel="icon"[^>]* href="([^"]+)"/);
    assert.equal(new URL(href,pathToFileURL(file)).href, pathToFileURL(icon).href);
  }
  assert.match(catalog('--verify-only'), /Verified 1 film/);
  rmSync(icon);
  writeFileSync(icon,'changed');
  assert.throws(() => catalog('--verify-only'), /Catalog asset changed: catalog-assets\/favicon.svg/);
});

test('offline catalog search opens the first filtered film and preserves native link navigation', async t => {
  let browser;
  try { browser = await launchLocalBrowser(); }
  catch (err) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
      return t.skip('No local browser installed');
    }
    throw err;
  }
  const root = mkdtempSync(join(tmpdir(), 'folio-catalog-keys-'));
  t.after(async () => {
    await browser.close();
    rmSync(root, {recursive:true, force:true});
  });
  const tools = join(ROOT,'tools');
  const index = join(root,'index.html');
  const items = ['Hill','Bay','Beach'].map(title => ({
    title, id:title.toLowerCase(), format:'short', strand:'Landscapes', question:'Where?', time:'0:10',
  }));
  writeFileSync(index, execFileSync('python3',['-B','-c',`
import sys, json
from catalog_ui import overview
print(overview("Films", json.load(sys.stdin), {"shorts":3,"features":0,"seconds":30}, False, ""))
`],{cwd:tools, input:JSON.stringify(items)}));
  cpSync(join(tools,'catalog_assets'),join(root,'catalog-assets'),{recursive:true});
  cpSync(favicon,join(root,'catalog-assets/favicon.svg'));
  for (const {id,title} of items) {
    const film = join(root,'Films',id);
    mkdirSync(join(film,'bundle'),{recursive:true});
    writeFileSync(join(film,'bundle','poster.png'),createCanvas(16,9).toBuffer('image/png'));
    writeFileSync(join(film,'index.html'), '<h1>'+title+'</h1>');
  }

  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const search = page.getByRole('searchbox',{name:'Search films'});
  const open = () => page.goto(pathToFileURL(index).href);
  await open();
  await page.locator('link[rel="icon"]').evaluate(async link => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
  });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('no results');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#search:focus').count(),1);
  assert.equal(await page.locator('#results').textContent(),'0 films');
  await page.keyboard.press('Meta+k');
  await page.keyboard.type('B');
  assert.equal(await search.inputValue(),'B');
  for (const flags of [{repeat:true}, {isComposing:true}, {shiftKey:true}, {altKey:true}]) {
    await search.dispatchEvent('keydown',{key:'Enter', ...flags});
  }
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('.card:focus h3').textContent(),'Bay');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByRole('heading',{name:'Beach'}).waitFor();
  for (const key of ['Enter','Control+Enter','Meta+Enter']) {
    await open();
    await search.fill('B');
    await search.press(key);
    await page.getByRole('heading',{name:'Bay'}).waitFor();
  }
});
