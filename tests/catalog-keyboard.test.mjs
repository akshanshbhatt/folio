import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {ROOT} from '../src/common.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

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
