import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ff, probe, run} from '../src/common.mjs';
import {cliEntry} from './fixtures/runtime-identity.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {prepareStream} from '../src/review-stream.mjs';

function fixture(t, portrait = false) {
  const root = mkdtempSync(join(tmpdir(),'folio-stream-test-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const store = new ReviewStore(join(root,'store'));
  const video = join(root,'cut.mp4');
  ff(['-f','lavfi','-i','testsrc2=size='+(portrait ? '720x1280' : '320x180')+':rate=30:duration=2',
    ...(portrait ? [] : ['-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','aac']),
    '-c:v','libx264','-threads','2','-preset','ultrafast',video]);
  store.registerVersion({project:'demo',root,video,version:'v1'});
  return {root,store,video};
}

test('stream keeps the active cut, drafts and original frame grid across registrations',async t => {
  const {store,video,root} = fixture(t);
  const draft = {scope:'frame',version:'v1',t:1.5,text:'Check the wheel.'};
  await store.upsertComment('demo',draft);
  const before = store.getState('demo');
  const result = JSON.parse(run(process.execPath,[...cliEntry,'review','stream',
    '--project','demo','--store',store.storeDir,'--version','v1']));
  const file = store.resolveMediaPath('demo',result.video_rel);
  const bytes = readFileSync(file);
  assert.ok(bytes.indexOf('moov') > 0 && bytes.indexOf('moov') < bytes.indexOf('mdat'));
  assert.deepEqual(probe(file).streams.map(s=>s.codec_name),['h264','aac']);
  assert.equal(result.stream_for,'v1');
  assert.equal(result.fps,30);
  assert.deepEqual(await prepareStream(store,'demo'),result);
  const current = store.getState('demo');
  assert.equal(current.project.active_version,'v1');
  assert.equal(store.listProjects()[0].version_count,1);
  assert.deepEqual(current.rounds,before.rounds);
  assert.deepEqual(current.manifest,before.manifest);
  const timestamps = path => run('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
    'packet=pts_time','-of','csv=p=0',path]).trim().split('\n').sort();
  assert.deepEqual(timestamps(file),timestamps(video));
  assert.throws(()=>store.resolveMediaPath('demo','review/versions/v1-stream/manifest.json'),/Unknown review media/);
  await assert.rejects(store.upsertComment('demo',{...draft,version:result.version}),/Unknown version/);
  await store.registerCut({project:'demo',root,video,version:'v2'});
  const {comment} = await store.upsertComment('demo',{...draft,t:1.1});
  assert.deepEqual(Object.keys(comment.remapped_times),['v2']);
  assert.equal(store.getState('demo').version,'v2');
});

test('portrait streams preserve orientation and silence, and detect a damaged copy',async t => {
  const {store} = fixture(t,true);
  const stream = await prepareStream(store,'demo');
  assert.deepEqual([stream.width,stream.height],[540,960]);
  const file = store.resolveMediaPath('demo',stream.video_rel);
  assert.deepEqual(probe(file).streams.map(s=>s.codec_type),['video']);
  writeFileSync(file,'corrupt');
  await assert.rejects(prepareStream(store,'demo'),/Playback copy changed/);
});

test('stream publication refuses path collisions and changed source cuts',async t => {
  const {root,store,video} = fixture(t);
  const index = join(root,'review','project.json');
  const before = readFileSync(index);
  symlinkSync(root,join(root,'review','versions','v1-stream'));
  await assert.rejects(prepareStream(store,'demo'),/already in use/);
  writeFileSync(video,'new source');
  await assert.rejects(prepareStream(store,'demo'),/Registered cut changed/);
  assert.deepEqual(readFileSync(index),before);
});
