import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ff} from '../src/common.mjs';
import {ReviewStore} from '../src/review-engine.mjs';

const manifest = {
  scenes: [
    {scene_id: 'a', t0: 0, t1: 1},
    {scene_id: 'b', t0: 1, t1: 2, local_t0: 3},
  ],
  transcript: [
    {cue_id: 'first', t0: 0, t1: 1, text: 'Opening'},
    {cue_id: 'second', t0: 1, t1: 2, text: 'Closing'},
  ],
};

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'folio-round-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const video = join(root, 'cut.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=60:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', video]);
  const store = new ReviewStore(join(root, 'store'));
  store.registerVersion({project: 'film', version: 'v1', root, video, manifest});
  return {root, video, store, roundDir: join(root, 'review', 'rounds', 'round-001')};
}

test('a frame at the cut and a range ending there belong to opposite scenes', () => {
  const next = ReviewStore.mapTimeToScenes(manifest, 1);
  assert.deepEqual(next.scene_ids, ['b']);
  assert.equal(next.scene_local_t, 3);
  assert.deepEqual(next.audio_cues.map(q => q.cue_id), ['second']);
  assert.equal(next.spans_transition, false);
  const prior = ReviewStore.mapTimeToScenes(manifest, 0, 1);
  assert.deepEqual(prior.scene_ids, ['a']);
  assert.deepEqual(prior.audio_cues.map(q => q.cue_id), ['first']);
  assert.equal(prior.spans_transition, false);
});

test('parallel captures and text notes keep unique files and IDs, including after deletion', async t => {
  const {store, roundDir} = project(t);
  const second = new ReviewStore(store.storeDir);
  const pin = {type: 'pin', x: 0.4, y: 0.3, color: '#c03045'};
  const [strip, frame] = await Promise.all([
    store.upsertComment('film', {scope: 'range', t: 0, t_end: 1 / 60, text: 'First frame'}),
    second.upsertComment('film', {t: 2, shapes: [pin], text: 'Last frame'}),
    store.upsertComment('film', {scope: 'global', text: 'Keep consistency'}),
  ]);
  assert.equal(strip.comment.t_end, 0.0167);
  assert.equal(frame.comment.frame, 119);
  assert.equal(frame.comment.t, 1.9833);
  assert.deepEqual(store.getState('film').rounds[0].comments.map(c => c.comment_id), ['c001', 'c002', 'c003']);
  assert.match(readFileSync(join(roundDir, frame.comment.overlay_svg_rel), 'utf8'), />2<\/text>/);
  const frames = join(roundDir, 'frames');
  assert.equal(readdirSync(frames).length, 4);

  store.deleteDraftComment('film', 'round-001', 'c003');
  store.deleteDraftComment('film', 'round-001', 'c001');
  const change = {round_id: 'round-001', comment_id: 'c002', expected_updated_at: frame.comment.updated_at};
  await second.upsertComment('film', {...change, scope: 'audio', t: 1, text: 'Lower music'});
  assert.deepEqual(readdirSync(frames), []);
  assert.doesNotMatch(readFileSync(join(roundDir, 'REVIEW.md'), 'utf8'), /frames\/c\d+/);
  await assert.rejects(store.upsertComment('film', {...change, t: 1, text: 'Stale edit'}), {statusCode: 409});
  assert.throws(() => store.deleteDraftComment('film', 'round-001', 'c002', frame.comment.updated_at), {statusCode: 409});
  const next = await store.upsertComment('film', {scope: 'global', text: 'New note'});
  assert.equal(next.comment.comment_id, 'c004');
  assert.equal(next.round.comments[0].text, 'Lower music');
});

test('invalid targets, times and malformed drawings never create a draft', async t => {
  const {store} = project(t);
  for (const bad of [
    {t: NaN}, {t: -1}, {t: 4}, {t: '0.5'}, {scope: 'range', t_end: 0}, {scope: 'range'},
    {scope: 'audio', t_end: 4}, {scope: 'audio', audio_kind: 'invalid'},
    {version: '../v1'}, {version: 'v8'}, {round_id: '../round-001'}, {comment_id: 'c001'},
    {shapes: [{type: 'pin', x: 0.5, y: 1.1}]}, {shapes: [{type: 'arrow'}]},
    {shapes: [{type: 'rect', x: 0.5, y: 0.5, w: 1, h: 0.2}]},
    {shapes: [{type: 'pin', x: 0, y: 0, color: 'bogus'}]},
    {shapes: [{type: 'freehand', points: [[0, 0], null]}]},
  ]) {
    await assert.rejects(store.upsertComment('film', {text: 'Invalid', t: 0, ...bad}),
      err => [400, 404].includes(err.statusCode));
  }
  assert.throws(() => store.getState('film', '../v1'), {statusCode: 400});
  assert.throws(() => store.submitRound('film', '../round-001'), {statusCode: 400});
  assert.deepEqual(store.getState('film').rounds, []);
});

test('a failed recapture leaves the old frame, annotation and draft intact', async t => {
  const {store, video, roundDir} = project(t);
  const {comment} = await store.upsertComment('film', {t: 0.25, text: 'Keep this frame'});
  const raw = join(roundDir, comment.raw_frame_rel);
  const original = readFileSync(raw);
  writeFileSync(video, 'unreadable');
  await assert.rejects(store.upsertComment('film', {...comment, t: 1.5, text: 'Moved'}), {statusCode: 422});
  assert.deepEqual(readFileSync(raw), original);
  assert.deepEqual(store.getState('film').rounds[0].comments, [comment]);
  assert.ok(!readdirSync(roundDir).some(f => f.startsWith('.capture-')));
});

test('a locked round cannot overwrite a new draft and owner decisions follow actual replies', async t => {
  const {store} = project(t);
  const {comment} = await store.upsertComment('film', {scope: 'global', text: 'Unify colors'});
  const address = (reply = 'Updated', version = 'v1') => store.markCommentAddressed('film', 'round-001', 'c001', reply, version);
  const decide = decision => store.ownerDecideComment('film', 'round-001', 'c001', decision);
  assert.throws(() => address(), {statusCode: 409});
  assert.throws(() => decide('approved'), {statusCode: 409});
  store.submitRound('film', 'round-001');
  const next = await store.upsertComment('film', {scope: 'global', text: 'Different note'});
  assert.equal(next.comment.comment_id, comment.comment_id);
  await assert.rejects(store.upsertComment('film', {...comment, text: 'Stale tab'}), {statusCode: 409});
  assert.equal(store.getState('film').rounds[1].comments[0].text, 'Different note');
  assert.throws(() => decide('reopened'), {statusCode: 409});
  store.startRoundWork('film', 'round-001');
  assert.throws(() => address(''), {statusCode: 400});
  assert.throws(() => address('Updated', 'v9'), {statusCode: 404});
  address();
  assert.equal(decide('approved').round.status, 'approved');
  assert.throws(() => address(), {statusCode: 409});
  assert.equal(decide('reopened').round.addressed_in_version, null);
  assert.equal(store.getState('film').inbox.pending_rounds[0].status, 'submitted');
  address();
  assert.equal(decide('approved').round.status, 'approved');
  assert.deepEqual(store.getState('film').inbox.pending_rounds, []);
});

test('remapping follows each endpoint through trims and refreshes both the brief and older drafts', async t => {
  const {store, root, video, roundDir} = project(t);
  await store.upsertComment('film', {scope: 'audio', t: 0.25, t_end: 1.5, text: 'Check levels'});
  store.submitRound('film', 'round-001', 'Focus on dialogue.');
  store.registerVersion({project: 'film', version: 'v2', root, video, manifest: {
    scenes: [{scene_id: 'a', t0: 0, t1: 0.5}, {scene_id: 'b', t0: 0.5, t1: 2, local_t0: 3.25}],
  }});
  const [c] = store.getState('film').rounds[0].comments;
  assert.equal(c.t_end, 1.5);
  assert.equal(c.remapped_times.v2.t, 0.25);
  assert.equal(c.remapped_times.v2.t_end, 0.75);
  const md = readFileSync(join(roundDir, 'REVIEW.md'), 'utf8');
  assert.match(md, /Focus on dialogue/);
  assert.match(md, /0:00.25 to 0:00.75/);

  const {comment} = await store.upsertComment('film', {version: 'v1', scope: 'audio', t: 1.5, text: 'Adjust'});
  assert.equal(comment.remapped_times.v2.t, 0.75);
  await assert.rejects(store.upsertComment('film', {...comment, version: 'v2'}), {statusCode: 409});
  const edit = await store.upsertComment('film', {...comment, t: 1.75});
  assert.equal(edit.comment.remapped_times.v2.t, 1);
});

test('07-F · a rounded 59.94 fps note, cue and exported picture stay on the incoming frame',async t=>{
  const root = mkdtempSync(join(tmpdir(),'folio-fractional-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const video = join(root,'cut.mp4');
  // Only the incoming frame is white. The saved clock rounds down a half tick.
  const frame = 3867, fps = 60000/1001, boundary = 64.5144;
  assert.equal(Number((frame/fps).toFixed(4)),boundary);
  ff(['-f','lavfi','-i','color=black:s=160x90:r=60000/1001:d=65',
    '-vf',"drawbox=w=iw:h=ih:c=white:t=fill:enable='eq(n,3867)'",
    '-c:v','libx264','-threads','1','-preset','ultrafast','-g','300',video]);
  const store = new ReviewStore(join(root,'store'));
  store.registerVersion({project:'film',version:'v1',root,video,manifest:{
    scenes:[{scene_id:'out',t0:0,t1:boundary},{scene_id:'in',t0:boundary,t1:65}],
    transcript:[{cue_id:'on',text:'Flash',t0:boundary,t1:64.53}],
  }});
  const {comment} = await store.upsertComment('film',{t:frame/fps,text:'Hold this flash.'});
  assert.equal(comment.frame,frame);
  assert.equal(comment.t,boundary);
  assert.equal(comment.primary_scene_id,'in');
  assert.deepEqual(comment.audio_cues.map(c=>c.cue_id),['on']);
  const {createCanvas,loadImage} = await import('@napi-rs/canvas');
  const ctx = createCanvas(160,90).getContext('2d');
  ctx.drawImage(await loadImage(join(root,'review/rounds/round-001',comment.raw_frame_rel)),0,0);
  assert.ok(ctx.getImageData(80,45,1,1).data[0]>240);
});

test('07-F · precise transcript boundaries agree with saved frame notes and exclusive ranges',()=>{
  const fps = 60000/1001, cut = 111/fps;
  const data = {render:{fps},transcript:[
    {cue_id:'before',t0:0,t1:cut}, {cue_id:'turn',t0:cut,t1:112/fps},
  ]};
  const cues = (...args)=>ReviewStore.mapTimeToScenes(data,...args).audio_cues;
  assert.deepEqual(cues(1.8518).map(c=>c.cue_id),['turn']);
  assert.equal(cues(1.8518)[0].t0,cut);
  assert.deepEqual(cues(0,1.8518).map(c=>c.cue_id),['before']);
  assert.deepEqual(cues(0,1.8520).map(c=>c.cue_id),['before','turn']);
});

test('07-F · choose the frame before rounding a precise API timestamp for storage',async t=>{
  const {store} = project(t);
  const {comment} = await store.upsertComment('film',{t:0.03326,text:'Still on the second frame.'});
  assert.deepEqual([comment.frame,comment.t],[1,0.0167]);
});
