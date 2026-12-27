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

test('01-H · skills and Studio keep independent startup paths and preserve voice approval', async t => {
  const onlySkills = [...headless,'./studio.mjs','./review-engine.mjs'];
  const onlyStudio = [...headless,'./skills-cli.mjs','./skill-files.mjs','marked','yaml'];
  const help = guardedCli(['--help'],onlyStudio);
  assert.match(help,/folio skills --help/);
  assert.match(help,/--approve-voice TOKEN/);
  assert.match(guardedCli(['verify','missing','--approve-voice','none'],onlyStudio,1),/only with --voice-worker/);
  assert.equal(JSON.parse(guardedCli(['studio','list',await workshop(t)],onlyStudio)).videos[0].id,'gears');
  const skills = (...args) => JSON.parse(guardedCli(['skills',...args,'--json'],onlySkills));
  assert.ok(skills('check').skills > 0);
  assert.ok(skills('coverage').stages.length > 0);
  const id = 'folio-label-placement';
  assert.ok(skills('list','--stage','thumbnail').some(row=>row.id===id));
  assert.equal(skills('show',id).id,id);
  const file = name=>join(ROOT,'examples/skills',name+'.json');
  assert.ok(skills('resolve','--request',file('gears'),'--host',file('workshop')).planDigest);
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

test('07-A · invalid rendering options explain the request without a working renderer', () => {
  assert.match(guardedCli(['verify'],media,1), /verify BUNDLE/);
  assert.match(guardedCli(['batch','--profile','unknown'],media,1), /--profile/);
  assert.match(guardedCli(['render','rolling-wheel','--subs','bad'],media,1), /--subs/);
  assert.match(guardedCli(['proof','rolling-wheel','--shot','fixed-axle','--renderer','bogus'],media,1),
    /No implementation declared for renderer bogus/);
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

for (const action of ['register','serve','render','deliver']) test(`07-A · a replacement project cannot inherit studio ${action}`, async t => {
  const root = await workshop(t);
  const kept = root + '-original';
  const file = root + '.mp4';
  ff(['-f','lavfi','-i','color=s=160x90:r=30:d=1','-c:v','libx264',file]);
  const before = treeHash(root);
  const probe = `
    import {renameSync} from 'node:fs';
    import {studioCli} from './src/studio-cli.mjs';
    const [root, kept, file, action] = process.argv.slice(1);
    const args = {
      register:['gears','--version','v1','--file',file], serve:['--port','0'],
      render:['gears','--version','v1','--trace-dir',kept],
      deliver:['gears','--version','v1','--dir',kept+'-export','--trace-dir',kept],
    }[action];
    if (action === 'serve') console.log = () => process.exit(0);
    const result = studioCli([action,root,...args,'--json']);
    renameSync(root,kept);
    renameSync(root+'-copy',root);
    await result;
  `;
  cpSync(root, root+'-copy', {recursive:true});
  const r = spawnSync(process.execPath,['--input-type=module','-e',probe,root,kept,file,action],
    {cwd:ROOT,encoding:'utf8',timeout:15000});
  assert.equal(r.status,1,r.stdout);
  assert.equal(JSON.parse(r.stderr).code,409);
  assert.equal(treeHash(root),before);
  assert.equal(treeHash(kept),before);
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

const unavailable = {statusCode:503, message:'Review capture needs @napi-rs/canvas. Check the local installation.'};

async function withoutCanvas(t, incomplete = false) {
  const {pathToFileURL} = await import('node:url');
  const dir = mkdtempSync(join(tmpdir(), 'folio-no-canvas-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  cpSync(join(ROOT,'src'), join(dir,'src'), {recursive:true});
  cpSync(join(ROOT,'adapters/remotion.mjs'), join(dir,'adapters/remotion.mjs'));
  write(join(dir,'node_modules/@napi-rs/canvas/package.json'), {exports:'./unavailable.cjs'});
  if (incomplete) write(join(dir,'node_modules/@napi-rs/canvas/unavailable.cjs'), 'module.exports = {};');
  const {ReviewStore} = await import(pathToFileURL(join(dir,'src/review-engine.mjs')));
  const video = join(dir,'cut.mp4');
  ff(['-f','lavfi','-i','color=s=160x90:r=30:d=1','-c:v','libx264',video]);
  const store = new ReviewStore(join(dir,'store'));
  store.registerVersion({project:'demo', version:'v1', root:dir, video});
  return {dir,store};
}

test('07-A · missing or incomplete canvas blocks capture before a draft round is created', async t => {
  for (const incomplete of [false,true]) {
    const {store} = await withoutCanvas(t,incomplete);
    for (const scope of ['frame','range']) {
      await assert.rejects(store.upsertComment('demo', {t:0,t_end:0.5,text:'Check',scope}), unavailable);
      assert.equal(store.getState('demo').rounds.length,0);
    }
  }
});

test('07-A · text edits reuse intact frame and range captures without canvas', async t => {
  const {dir,store} = await withoutCanvas(t);
  const {ReviewStore} = await import('../src/review-engine.mjs');
  const working = new ReviewStore(store.storeDir);
  for (const capture of [
    {scope:'frame',shapes:[{type:'lasso',points:[[0,0],[0,1],[1,1]]}]},
    {scope:'range',t_end:0.5},
  ]) {
    const {comment} = await working.upsertComment('demo',{...capture,t:0,text:'Check'});
    const round = join(dir,'review','rounds',comment.round_id);
    const frames = treeHash(join(round,'frames'));
    const edit = {...comment,expected_updated_at:comment.updated_at,text:'Clarified'};
    const saved = (await store.upsertComment('demo',edit)).comment;
    assert.equal(saved.text,'Clarified');
    assert.equal(treeHash(join(round,'frames')),frames);
    const before = treeHash(round);
    await assert.rejects(store.upsertComment('demo',edit), {statusCode:409});
    await assert.rejects(store.upsertComment('demo',{...saved,t:0.1}), unavailable);
    if (capture.scope === 'frame') {
      const shapes = [{type:'lasso',points:[[0,0],[0,1],[1.5,1]]}];
      await assert.rejects(store.upsertComment('demo',{...saved,shapes}), {statusCode:400});
    }
    assert.equal(treeHash(round),before);
    rmSync(join(round,saved.annotated_frame_rel ?? saved.motion_strip_rel));
    const missing = treeHash(round);
    await assert.rejects(store.upsertComment('demo',saved), unavailable);
    assert.equal(treeHash(round),missing);
  }
});

test('07-A · missing label tools stop an agent edit before claiming notes or asking a provider', async t => {
  const root = await workshop(t);
  const video = 'gears';
  const {ReviewStore} = await import('../src/review-engine.mjs');
  const store = new ReviewStore(join(root,'.folio/review'));
  const folder = join(root,'videos',video);
  const file = join(folder,'cuts/v1.mp4');
  ff(['-f','lavfi','-i','color=s=160x90:r=30:d=1','-c:v','libx264',file]);
  store.registerVersion({project:video,version:'v1',root:folder,video:file});
  await store.upsertComment(video,{scope:'global',text:'Check the heading.'});
  store.submitRound(video,'round-001');
  const before = treeHash(root);
  const probe = `
    import assert from 'node:assert/strict';
    import {reviseCut} from './src/studio-agent-tasks.mjs';
    const stop = () => assert.fail('Agent edit started');
    await assert.rejects(reviseCut({root:process.argv[1],video:'gears',
      job:{id:'demo',cut:'v1',round:'round-001'},progress:stop,ask:stop,render:stop}),
      {statusCode:503,message:/label/i});
  `;
  const r = spawnSync(process.execPath,['--import',guard,'--input-type=module','-e',probe,root],
    {cwd:ROOT,env:guardEnv(['@napi-rs/canvas']),encoding:'utf8',timeout:15000});
  assert.equal(r.status,0,r.stderr);
  assert.equal(treeHash(root),before);
});

test('07-A · serve still starts the gallery on demand without opening a browser', {timeout:30000}, async t => {
  const root = await workshop(t);
  const child = spawn(process.execPath, ['--import',guard,entry,'studio','serve',root,'--port','0','--json'],
    {stdio:['ignore','pipe','pipe'], env:guardEnv([...media,'./review-cli.mjs'])});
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
