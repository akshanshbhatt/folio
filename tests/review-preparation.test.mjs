import assert from 'node:assert/strict';
import {test} from 'node:test';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {ff, json, treeHash, write} from '../src/common.mjs';
import {withLock} from '../src/integrity.mjs';
import {ReviewStore, watchBundle} from '../src/review-engine.mjs';
import {reviewCli} from '../src/review-cli.mjs';

function fixture(t) {
  const parent = fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'folio-prepare-')));
  t.after(() => fs.rmSync(parent,{recursive:true,force:true}));
  const root = join(parent,'film');
  const video = join(root,'film.mp4');
  const source = join(root,'source.txt');
  write(source,'Old');
  ff(['-f','lavfi','-i','color=s=160x90:r=30:d=1','-f','lavfi','-i','sine=duration=1',
    '-c:v','libx264','-c:a','aac',video]);
  const store = new ReviewStore(join(parent,'store'));
  const options = {root,video,project:'film',version:'v1',manifest:{scenes:[{sources:['source.txt','missing.txt']}]}};
  const waveform = () => json(join(root,'review/versions/v1/waveform.json'));
  return {store,root,video,source,options,waveform};
}

test('07-C · asynchronous registration keeps probes, waveform and bulk reads off the host', async t => {
  const {store,root,video,source,options,waveform} = fixture(t);
  const inputs = new Set([video,source].map(file => fs.statSync(file).ino));
  const calls = [];
  const exec = childProcess.execFileSync;
  const read = fs.readSync;
  t.mock.method(childProcess,'execFileSync', (bin,...args) => {
    calls.push(bin);
    return exec(bin,...args);
  });
  t.mock.method(fs,'readSync', (...args) => {
    if (inputs.has(fs.fstatSync(args[0]).ino)) calls.push('readSync');
    return read(...args);
  });
  syncBuiltinESMExports();
  let registered;
  try {
    registered = await store.registerCut(options);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(calls,[]);
  assert.ok(waveform().peaks.some(n => n > 0));
  assert.equal(registered.manifest.video_sha256.length,64);
  assert.deepEqual(Object.keys(registered.manifest.scenes[0].source_fingerprints),['source.txt']);
  // The synchronous API checks the full saved manifest on replay.
  assert.deepEqual(store.registerVersion(options),registered);
  const prior = waveform();
  store.registerVersion({...options,version:'v2'});
  assert.deepEqual(json(join(root,'review/versions/v2/waveform.json')),prior);
  assert.deepEqual(await store.registerCut(options),registered);
  assert.equal(store.getState('film').version,'v2');
});

test('07-C · a new cut cannot replace an edit made after preparation or hold the review lock while preparing', async t => {
  const {store,root,options} = fixture(t);
  store.registerVersion(options);
  const pending = store.registerCut({...options,version:'v2'});
  assert.equal(fs.existsSync(join(root,'.review-write.lock')),false);
  assert.equal(fs.existsSync(join(store.storeDir,'registry.lock')),false);
  await store.upsertComment('film',{scope:'global',text:'Still working',version:'v1'});
  await pending;
  assert.equal(store.getState('film').version,'v2');
  assert.equal(store.getState('film','v1').rounds[0].comments[0].text,'Still working');
});

test('07-C · a large embedded movie comment does not exhaust the bounded probe output', async t => {
  const {store,root,options,video} = fixture(t);
  const metadata = join(root,'metadata.txt');
  const tagged = join(root,'tagged.mp4');
  write(metadata,';FFMETADATA1\ncomment=' + 'x'.repeat(1100000) + '\n');
  ff(['-i',video,'-f','ffmetadata','-i',metadata,'-map_metadata','1','-c','copy',tagged]);
  assert.ok(fs.statSync(tagged).size > 1024*1024);
  const registered = await store.registerCut({...options,video:tagged});
  assert.deepEqual(store.registerVersion({...options,video:tagged}),registered);
});

test('07-C · native imports keep watching the original take when the scene is rebased', t => {
  const {root} = fixture(t);
  const take = join(root,'project/takes/film/intro.wav');
  write(take,'Original');
  write(join(root,'project/episodes/film.json'),{id:'film',shots:[{id:'intro'}]});
  write(join(root,'timeline.json'),{fps:30,shots:[{id:'intro',frames:30,startFrame:0}]});
  const native = watchBundle(root);
  native.built.manifest.scenes[0].assets = ['../take.wav'];
  native.check();
  write(take,'Edited');
  assert.throws(native.check,{statusCode:409});
});

for (const change of ['movie','source','missing source','global source','asset','missing dependency',
  'folder','review folder','version list','authority','cancellation','active version']) {
  test('07-C · publication refuses changed '+change+' after media preparation', async t => {
    const {store,root,video,source,options} = fixture(t);
    const controller = new AbortController();
    let allowed = true, before;
    store.registerVersion(options);
    options.manifest.global_sources = ['palette.json'];
    Object.assign(options.manifest.scenes[0],{assets:['plate.png'],dependencies:['labels.json']});
    write(join(root,'palette.json'),{ink:'blue'});
    write(join(root,'plate.png'),'Old');
    store.allowProject = () => allowed;
    const attempt = store.registerCut({...options,version:'v2'}, {
      signal:controller.signal,
      withCommit(publish) {
        if (change === 'movie') {
          fs.copyFileSync(video,video+'.new');
          fs.renameSync(video+'.new',video);
        }
        if (change === 'source') fs.writeFileSync(source,'New');
        if (change === 'missing source') write(join(root,'missing.txt'),'Here');
        if (change === 'global source') write(join(root,'palette.json'),{ink:'red'});
        if (change === 'asset') write(join(root,'plate.png'),'New');
        if (change === 'missing dependency') write(join(root,'labels.json'),{label:'Updated'});
        if (change === 'review folder') {
          fs.renameSync(join(root,'review'),join(root,'saved'));
          fs.cpSync(join(root,'saved'),join(root,'review'),{recursive:true});
        }
        if (change === 'version list') {
          const file = join(root,'review/project.json');
          const record = json(file);
          record.versions[0].video_rel = 'alternate.mp4';
          write(file,record);
        }
        if (change === 'folder') {
          fs.renameSync(root,root+'-old');
          fs.cpSync(root+'-old',root,{recursive:true});
        }
        if (change === 'authority') allowed = false;
        if (change === 'cancellation') controller.abort();
        if (change === 'active version') store.registerVersion({...options,version:'v3'});
        before = treeHash(root);
        return publish();
      },
    });
    await assert.rejects(attempt,e => e.statusCode === 409 || e.statusCode === 404 || e.name === 'AbortError');
    assert.equal(treeHash(root),before);
    allowed = true;
    assert.equal(store.getState('film').version,change === 'active version' ? 'v3':'v1');
    assert.deepEqual(fs.readdirSync(store.storeDir),['projects.json']);
  });
}

test('07-C · an interrupted caller, invalid film and failed check leave the version free to retry', async t => {
  const {store,root,video,options} = fixture(t);
  const bad = join(root,'bad.mp4');
  write(bad,'This is not a movie');
  await assert.rejects(store.registerCut({...options,video:bad}));
  const controller = new AbortController();
  const pending = store.registerCut(options,{signal:controller.signal});
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  let valid = true;
  await assert.rejects(store.registerCut(options,{
    withCommit(publish) { valid = false; return publish(); },
    checkCurrent() { if (!valid) throw Error('changed while waiting'); },
  }), /changed while waiting/);
  assert.equal(fs.existsSync(join(root,'review')),false);
  assert.deepEqual(fs.readdirSync(store.storeDir),[]);
  assert.equal((await store.registerCut(options)).version,'v1');
});

test('07-C · one pending review writer cannot redirect a native registration to an edited timeline', async t => {
  const {store,root} = fixture(t);
  const timeline = join(root,'timeline.json');
  const data = {fps:30,shots:[{id:'intro',frames:30,startFrame:0,heading:'Original'}]};
  write(timeline,data);
  let result;
  await withLock(join(root,'.review-write.lock'), () => {
    result = store.registerCut({bundle:root,version:'v1',project:'film'});
    data.shots[0].heading = 'Different';
    write(timeline,data);
  });
  await assert.rejects(result,{statusCode:409});
  assert.equal(fs.existsSync(join(root,'review')),false);
});

test('07-C · review register refuses an edited external manifest and preserves the original film', async t => {
  const {store,root,video} = fixture(t);
  const manifest = join(root,'directions.json');
  write(manifest,{scenes:[{scene_id:'original'}]});
  const command = reviewCli(['register','--project','film','--root',root,'--version','v1',
    '--video',video,'--manifest',manifest,'--store',store.storeDir]);
  write(manifest,{scenes:[{scene_id:'replacement'}]});
  const before = treeHash(root);
  await assert.rejects(command,/changed/i);
  assert.equal(treeHash(root),before);
});

test('07-C · a blocked waveform path leaves no partial manifest and permits a retry', async t => {
  const {store,root,options} = fixture(t);
  const dir = join(root,'review/versions/v1');
  const blocked = join(dir,'waveform.json');
  await assert.rejects(store.registerCut(options,{withCommit(publish) {
    fs.mkdirSync(blocked,{recursive:true});
    write(join(blocked,'keep.txt'),'mine');
    return publish();
  }}));
  assert.equal(fs.existsSync(join(dir,'manifest.json')),false);
  assert.equal(fs.readFileSync(join(blocked,'keep.txt'),'utf8'),'mine');
  assert.equal(fs.existsSync(join(root,'review/project.json')),false);
  fs.rmSync(blocked,{recursive:true});
  assert.equal((await store.registerCut(options)).version,'v1');
});

test('07-D · a replaced staging folder survives cleanup and the unpublished cut can be retried', async t => {
  const {store,root,options} = fixture(t);
  const manifest = join(root,'review/versions/v1/manifest.json');
  const link = fs.linkSync;
  let replacement;
  t.mock.method(fs,'linkSync',(from,to) => {
    link(from,to);
    if (to !== manifest) return;
    const scratch = dirname(from);
    fs.renameSync(scratch,scratch+'.moved');
    replacement = join(scratch,'keep.txt');
    write(replacement,'Other writer');
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(store.registerCut(options));
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(fs.readFileSync(replacement,'utf8'),'Other writer');
  assert.equal(fs.existsSync(manifest),false);
  assert.equal(fs.existsSync(join(root,'review/project.json')),false);
  assert.equal((await store.registerCut(options)).version,'v1');
});

test('07-C · cancelling a running probe releases the preparation slot and kills its child',
  {skip:process.platform === 'win32',timeout:15000}, async t => {
    const {store,root,options} = fixture(t);
    const controller = new AbortController();
    const marker = join(root,'probing');
    const fake = join(root,'ffprobe');
    fs.writeFileSync(fake,'#!'+process.execPath+'\n'+
      'require("node:fs").writeFileSync('+JSON.stringify(marker)+',String(process.pid));\n'+
      'setTimeout(()=>process.exit(1),3000);\n',{mode:0o755});
    const prior = process.env.PATH;
    process.env.PATH = root+':'+prior;
    try {
      const result = store.registerCut(options,{signal:controller.signal});
      const outcome = assert.rejects(result,{name:'AbortError'});
      for(let i=0;i<300&&!fs.existsSync(marker);i++) await new Promise(resolve=>setTimeout(resolve,10));
      assert.ok(fs.existsSync(marker),'probe started');
      controller.abort();
      await outcome;
      const pid = Number(fs.readFileSync(marker,'utf8'));
      assert.throws(() => process.kill(pid,0),{code:'ESRCH'});
      assert.equal(fs.existsSync(join(root,'review')),false);
      assert.deepEqual(fs.readdirSync(store.storeDir),[]);
    } finally {
      process.env.PATH = prior;
    }
    assert.equal((await store.registerCut(options)).version,'v1');
  });
