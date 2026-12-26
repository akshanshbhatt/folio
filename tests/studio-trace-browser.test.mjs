import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {launchLocalBrowser} from '../src/webplate.mjs';
import {probeBrowser} from '../src/studio-trace-browser.mjs';

test('07-E · local browser coverage reports only four capability flags', async t => {
  const coverage = await probeBrowser();
  if (!coverage) {
    // Distinguish a missing optional install from a broken probe.
    try { await (await launchLocalBrowser()).close(); }
    catch (error) {
      if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(error.message))
        return t.skip('Install Chromium to check browser coverage');
      throw error;
    }
  }
  assert.ok(coverage);
  assert.deepEqual(Object.keys(coverage).sort(), ['aac','frameCallback','h264','playbackQuality']);
  for (const value of Object.values(coverage)) assert.equal(typeof value,'boolean');
});

test('07-E · unavailable browser does not expose launch errors', async t => {
  t.mock.method(chromium,'launch',async () => { throw Error('private browser path'); });
  assert.equal(await probeBrowser(),null);
});

test('07-E · a failed page check still closes the browser', async t => {
  const close = t.mock.fn(async () => {});
  t.mock.method(chromium,'launch',async () => ({
    newPage:async () => ({evaluate:async () => { throw Error('page lost'); }}),
    close,
  }));
  assert.equal(await probeBrowser(),null);
  assert.equal(close.mock.callCount(),1);
});
