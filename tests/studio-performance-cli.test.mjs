import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {cpSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, ff, treeHash, write} from '../src/common.mjs';
import {changeStudio, getStudio, initStudio, studioContext} from '../src/studio.mjs';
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

const entry = join(ROOT, 'src/cli.mjs');
const guard = join(ROOT, 'tests/fixtures/cli-import-guard.mjs');
const media = ['./render.mjs', './stage.mjs', './webplate.mjs', '@napi-rs/canvas', 'playwright-core'];
const headless = [...media, './studio-server.mjs', './review-cli.mjs', './studio-cuts.mjs', './model.mjs'];
const guardEnv = blocked => ({...process.env, FOLIO_TEST_BLOCK_IMPORTS:blocked.join(',')});

function guardedCli(args, blocked = headless, status = 0) {
  const result = spawnSync(process.execPath, ['--import', guard, entry, ...args], {
    env:guardEnv(blocked), encoding:'utf8', timeout:15000,
  });
  assert.equal(result.status, status, result.error?.message ?? result.stderr);
  if (status === 0) assert.equal(result.stderr, '');
  else assert.equal(result.stdout, '');
  return status === 0 ? result.stdout : result.stderr;
}

async function workshop(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-startup-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const {root} = initStudio(join(dir, 'Workshop'));
  await changeStudio(root, {action:'add', data:{id:'gears',title:'Gears',format:'hd'}});
  await changeStudio(root, {action:'save', video:'gears', target:'script', base:0,
    outputs:{text:'Watch the axle.\n'}});
  return root;
}

test('07-A · a fresh process returns identical Studio context without renderer or server imports', async t => {
  const root = await workshop(t);
  const before = treeHash(root);
  const expected = studioContext(root, 'gears', 'script');
  const command = ['studio','context',root,'gears','--target','script'];
  assert.equal(guardedCli(command), JSON.stringify(expected, null, 2) + '\n');
  const listing = guardedCli(['studio','ops',root,'list','consumers','gears','script']);
  assert.deepEqual(JSON.parse(listing).items.map(row => row.id), ['audio','visuals']);
  assert.equal(JSON.parse(guardedCli(['studio','list',root])).videos[0].id, 'gears');
  assert.equal(treeHash(root), before);
});

test('07-A · help and argument errors keep their output without initializing rendering', async t => {
  const root = await workshop(t);
  assert.match(guardedCli(['--help']), /folio studio --help/);
  assert.match(guardedCli(['studio','--help']), /folio studio context/);
  assert.match(guardedCli(['studio','ops','--help']), /list targets/);
  const error = guardedCli(['studio','context',root,'gears','--port','1','--json'],headless,1);
  assert.match(JSON.parse(error).error, /--port is not valid for studio context/);
  assert.match(guardedCli(['render'],media,1), /Supply an episode id/);
  assert.match(guardedCli(['render','missing'],media,1), /Unknown episode/);
  assert.match(guardedCli(['proof','rolling-wheel'],media,1), /Use proof EPISODE/);
  assert.match(guardedCli(['unknown'],media,1), /Unknown command/);
});

test('07-A · a missing shot or bundle reports the input error before loading media tools', async t => {
  const root = await workshop(t);
  assert.match(guardedCli(['verify',join(root,'missing')],media,1), /receipt\.json/);
  assert.match(guardedCli(['proof','rolling-wheel','--shot','missing'],media,1), /Expected one shot named missing/);
});

test('07-A · a shot changed while loading the renderer cannot start a proof', async t => {
  const {shotProof} = await import('../src/proof.mjs');
  const channel = mkdtempSync(join(tmpdir(), 'folio-shot-start-'));
  t.after(() => rmSync(channel,{recursive:true,force:true}));
  const episode = 'episodes/rolling-wheel.json';
  for (const file of [episode,'brand.json']) cpSync(join(ROOT,'channels/starter',file),join(channel,file));
  const pending = shotProof({channel,episodeId:'rolling-wheel',shotId:'fixed-axle',
    out:join(channel,'out'), cache:join(channel,'cache')});
  write(join(channel,episode), {id:'rolling-wheel',shots:[]});
  const before = treeHash(channel);
  await assert.rejects(pending, /Source changed before render/);
  assert.equal(treeHash(channel), before);
});

test('07-A · a missing drawing library leaves text tools usable and stops a real proof', async t => {
  const dir = await workshop(t);
  assert.match(guardedCli(['list'],media), /rolling-wheel/);
  assert.match(guardedCli(['validate','rolling-wheel'],media), /Validated 1 episode/);
  const before = treeHash(dir);
  const err = guardedCli(['proof','rolling-wheel','--shot','fixed-axle','--cache',join(dir,'cache'),
    '--out',join(dir,'out'),'--recordings',join(ROOT,'channels/starter/reference-takes')],['@napi-rs/canvas'],1);
  assert.match(err, /Unexpected CLI import: @napi-rs\/canvas/);
  assert.equal(treeHash(dir), before);
});

test('07-A · unavailable canvas blocks capture before a draft round is created', t => {
  const dir = mkdtempSync(join(tmpdir(), 'folio-no-canvas-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  cpSync(join(ROOT,'src'), join(dir,'src'), {recursive:true});
  cpSync(join(ROOT,'adapters/remotion.mjs'), join(dir,'adapters/remotion.mjs'));
  write(join(dir,'node_modules/@napi-rs/canvas/package.json'), {exports:'./unavailable.cjs'});
  ff(['-f','lavfi','-i','color=s=160x90:r=30:d=1','-c:v','libx264',join(dir,'cut.mp4')]);
  const probe = `
    import assert from 'node:assert/strict';
    import {ReviewStore} from './src/review-engine.mjs';
    const store = new ReviewStore('./store');
    store.registerVersion({project:'demo', version:'v1', root:process.cwd(), video:process.cwd()+'/cut.mp4'});
    for (const scope of ['frame','range']) {
      await assert.rejects(store.upsertComment('demo', {t:0,t_end:0.5,text:'Check',scope}),
        {statusCode:503, message:'Review capture needs @napi-rs/canvas. Check the local installation.'});
      assert.equal(store.getState('demo').rounds.length,0);
    }
  `;
  const result = spawnSync(process.execPath,['--input-type=module','-e',probe],{cwd:dir,encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stderr);
});

test('07-A · serve still starts the gallery on demand without opening a browser', {timeout:30000}, async t => {
  const root = await workshop(t);
  const child = spawn(process.execPath, ['--import',guard,entry,'studio','serve',root,'--port','0','--json'],
    {stdio:['ignore','pipe','pipe'], env:guardEnv(['./review-cli.mjs'])});
  const exited = once(child, 'exit');
  let output = '', errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  t.after(async () => {
    if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL');
    await exited;
  });
  for await (const chunk of child.stdout) {
    output += chunk;
    if (!output.endsWith('\n')) continue;
    const address = JSON.parse(output);
    assert.equal(address.root, root);
    const response = await fetch(new URL('/api/studio', address.url), {signal:AbortSignal.timeout(10000)});
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.videos[0].id, 'gears');
    child.kill('SIGTERM');
    const [status,signal] = await exited;
    assert.ok(status === 0 || signal === 'SIGTERM', errors);
    return;
  }
  assert.fail(errors || 'Studio exited before announcing its URL.');
});
