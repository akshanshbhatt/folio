import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../src/common.mjs';
import {changeStudio, getStudio, initStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';

async function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-performance-cli-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const {root} = initStudio(dir);
  await changeStudio(root, {action:'add', data:{id:'film', title:'Evening ferry'}});
  const command = (action, ...args) => spawnSync(process.execPath,
    [join(ROOT,'src/cli.mjs'), 'studio', action, root, ...args], {cwd:root, encoding:'utf8'});
  function cli(...args) {
    const {status, stdout, stderr} = command(...args);
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  }
  return {root, cli, command};
}

test('CLI and Studio share standout marks and preserve observations through unmarking', async t => {
  const {root, cli} = await workspace(t);
  const {url, server} = await startStudioServer(root, 0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = new URL('/api/studio', url);
  const {token, data} = await (await fetch(endpoint)).json();
  assert.deepEqual(data.performance, {});
  assert.equal(cli('context', 'film').performance, null);
  const mark = cli('performance', 'film', '--base', '0', '--standout', 'yes', '--json');
  assert.equal(mark.standout, true);
  assert.equal(mark.revision, 1);
  const context = await (await fetch(endpoint + '?video=film')).json();
  assert.deepEqual(context.data.performance, mark);
  const post = base => fetch(endpoint, {
    method:'POST', headers:{'Content-Type':'application/json', 'X-Folio-Token':token},
    body:JSON.stringify({action:'performance', video:'film', base,
      data:{tags:['Wide opening'], note:'Above the usual watch time.'}}),
  });
  const response = await post(mark.revision);
  assert.equal(response.status, 200);
  const observed = await response.json();
  assert.deepEqual(cli('list').performance, {film:observed});
  assert.deepEqual(cli('context', 'film').performance, observed);
  const unmarked = cli('performance', 'film', '--base', String(observed.revision), '--standout', 'no');
  assert.equal(unmarked.standout, false);
  assert.deepEqual(unmarked.tags, observed.tags);
  assert.equal(unmarked.note, observed.note);
  assert.equal((await post(observed.revision)).status, 409);
  const revised = cli('performance', 'film', '--base', String(unmarked.revision), '--standout', 'yes',
    '--tags', 'Wide opening, Short script, wide opening', '--note', 'Two times the usual views.');
  assert.deepEqual(revised.tags, ['Wide opening', 'Short script']);
  assert.equal(revised.note, 'Two times the usual views.');
  const cleared = cli('performance', 'film', '--base', String(revised.revision), '--tags', '', '--note', '');
  assert.equal(cleared.standout, true);
  assert.deepEqual(cleared.tags, []);
  assert.equal(cleared.note, '');
  assert.deepEqual((await (await fetch(endpoint)).json()).data.performance, {film:cleared});
});

test('performance CLI rejects stale or invalid edits as JSON without changing the catalog', async t => {
  const {root, cli, command} = await workspace(t);
  cli('performance', 'film', '--base', '0', '--standout', 'yes');
  const before = getStudio(root);
  function reject(...args) {
    const {status, stdout, stderr} = command('performance', 'film', ...args, '--json');
    assert.equal(status, 1, args.join(' '));
    assert.equal(stdout, '');
    const {error, code} = JSON.parse(stderr);
    assert.ok(error && code);
    assert.deepEqual(getStudio(root), before);
    return code;
  }
  assert.equal(reject('--base', '0', '--standout', 'no'), 409);
  reject('--standout', 'yes');
  reject('--base', '1');
  reject('--base', '1', '--standout', 'false');
  reject('--base', '1', '--standout', 'yes', '--standout', 'no');
  reject('--base', '1', '--title', 'Renamed');
  reject('--base', '1', '--standout', 'no', '--tags', 'x'.repeat(61));
});
