import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {ROOT, ff, write} from '../src/common.mjs';
import {ReviewStore, manifestFromFolioBundle} from '../src/review-engine.mjs';
import {startReviewServer} from '../src/review-server.mjs';

function makeTestMp4(outFile, durationSec, colorHex = '0x16636E', freqHz = 220) {
  ff([
    '-f', 'lavfi', '-i', `color=c=${colorHex}:s=640x360:r=30:d=${durationSec}`,
    '-f', 'lavfi', '-i', `sine=frequency=${freqHz}:sample_rate=48000:duration=${durationSec}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-shortest',
    outFile,
  ]);
}

test('native Folio bundle auto-ingests shots, components, captions, and rebuild recipes', () => {
  const td = mkdtempSync(join(tmpdir(), 'folio-rev-bundle-'));
  try {
    const bundle = join(td, 'renders', 'demo-ep', 'review');
    mkdirSync(join(bundle, 'project', 'episodes'), {recursive: true});
    mkdirSync(join(bundle, 'project', 'components'), {recursive: true});
    makeTestMp4(join(bundle, 'film.mp4'), 4.0);
    write(join(bundle, 'project', 'brand.json'), {name: 'Test Brand'});
    write(join(bundle, 'project', 'episodes', 'demo-ep.json'), {id: 'demo-ep', title: 'Demo Episode'});
    writeFileSync(join(bundle, 'project', 'components', 'atlas.mjs'), 'export default function() {}\n');
    write(join(bundle, 'timeline.json'), {
      fps: 30,
      revision: 'abc123',
      shots: [
        {id: 'shot-a', startFrame: 0, frames: 60, heading: 'Opening Map', component: 'atlas', objects: {pin: {}}},
        {id: 'shot-b', startFrame: 60, frames: 60, heading: 'Close-Up', component: 'atlas', objects: {label: {}}},
      ],
      captions: [
        {start: 0.2, end: 1.8, text: 'First spoken line.'},
        {start: 2.1, end: 3.7, text: 'Second spoken line.'},
      ],
    });

    const parsed = manifestFromFolioBundle(bundle);
    assert.equal(parsed.project_id, 'demo-ep');
    assert.equal(parsed.title, 'Demo Episode');
    assert.equal(parsed.manifest.scenes.length, 2);
    assert.equal(parsed.manifest.scenes[0].t0, 0);
    assert.equal(parsed.manifest.scenes[0].t1, 2);
    assert.equal(parsed.manifest.scenes[1].t0, 2);
    assert.equal(parsed.manifest.scenes[1].t1, 4);
    assert.deepEqual(parsed.manifest.scenes[0].elements, ['pin']);
    assert.match(parsed.manifest.scenes[0].rebuild_cmd, /folio proof demo-ep --shot shot-a/);
    assert.equal(parsed.manifest.transcript.length, 2);

    const store = new ReviewStore(join(td, 'store'));
    const reg = store.registerFolioBundle(bundle, {version: 'v1'});
    assert.equal(reg.project_id, 'demo-ep');
    assert.equal(reg.version, 'v1');
    const st = store.getState('demo-ep');
    assert.ok(st.waveform.peaks.length >= 40, 'waveform peaks extracted');
  } finally {
    rmSync(td, {recursive: true, force: true});
  }
});

test('interactive review HTTP round-trip: multi-comment frame, range strip, audio, global, isolation, duration remap & fresh resume', async () => {
  const td = mkdtempSync(join(tmpdir(), 'folio-rev-e2e-'));
  const storeDir = join(td, 'store');
  const projDir = join(td, 'episode');
  mkdirSync(projDir, {recursive: true});

  const v1Mp4 = join(projDir, 'v1.mp4');
  const v2Mp4 = join(projDir, 'v2.mp4');
  makeTestMp4(v1Mp4, 12.0, '0x16636E', 220);
  makeTestMp4(v2Mp4, 10.0, '0x2D5F5D', 330);
  writeFileSync(join(projDir, 'scene1.py'), '# blender scene 1\n');
  writeFileSync(join(projDir, 'scene2.mjs'), '// skia map scene 2\n');

  const store = new ReviewStore(storeDir);
  store.registerVersion({
    project: 'e2e-film',
    title: 'End-to-End Test Film',
    root: projDir,
    version: 'v1',
    video: v1Mp4,
    manifest: {
      is_proxy: true,
      scenes: [
        {
          scene_id: 's01_blender',
          label: '01 Blender Orbit',
          t0: 0, t1: 6.0, local_t0: 0, local_t1: 6.0,
          renderer: 'blender-eevee',
          sources: ['scene1.py'],
          rebuild_cmd: 'blender -b --python scene1.py',
          transition_out: {type: 'xfade', to_scene: 's02_map', t0: 5.5, t1: 6.0, duration: 0.5},
        },
        {
          scene_id: 's02_map',
          label: '02 Skia Map',
          t0: 5.5, t1: 12.0, local_t0: 0, local_t1: 6.5,
          renderer: 'skia-canvas',
          sources: ['scene2.mjs'],
          rebuild_cmd: 'node scene2.mjs',
          transition_in: {type: 'xfade', from_scene: 's01_blender', t0: 5.5, t1: 6.0, duration: 0.5},
        },
      ],
      transcript: [
        {cue_id: 'c1', t0: 0.5, t1: 4.5, text: 'Opening mountain orbit.'},
        {cue_id: 'c2', t0: 6.0, t1: 11.0, text: 'Tracing the valley route.'},
      ],
    },
  });

  const srv = await startReviewServer({storeDir, port: 0});
  try {
    // 1. UI serves cleanly & CSRF rejects missing token
    const uiRes = await fetch(srv.url);
    assert.equal(uiRes.status, 200);
    assert.match(await uiRes.text(), /Folio · Interactive Review Desk/);

    const badPost = await fetch(`${srv.url}api/review/e2e-film/comment`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({scope: 'global', text: 'blocked'}),
    });
    assert.equal(badPost.status, 403);

    const projs = await (await fetch(`${srv.url}api/review/projects`)).json();
    assert.equal(projs.projects.length, 1);
    const tok = projs.token;

    // 2. Range video streaming returns HTTP 206 Partial Content
    const mediaRes = await fetch(`${srv.url}review-media/e2e-film?path=v1.mp4`, {
      headers: {Range: 'bytes=0-1023'},
    });
    assert.equal(mediaRes.status, 206);
    assert.equal((await mediaRes.arrayBuffer()).byteLength, 1024);
    const media = path => `${srv.url}review-media/e2e-film?path=${encodeURIComponent(path)}`;
    const tail = await fetch(media('v1.mp4'), {headers: {Range: 'bytes=-32'}});
    assert.equal(tail.status, 206);
    assert.deepEqual(Buffer.from(await tail.arrayBuffer()), readFileSync(v1Mp4).subarray(-32));
    assert.equal((await fetch(media('v1.mp4'), {headers: {Range: 'bytes=10-2'}})).status, 416);
    for (const file of ['scene1.py', 'v2.mp4', 'review/project.json', '../store/projects.json']) {
      assert.equal((await fetch(media(file))).status, 404, file);
    }

    const post = async (path, body) => {
      const r = await fetch(`${srv.url}${path}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Folio-Token': tok, Origin: srv.url.slice(0, -1)},
        body: JSON.stringify(body),
      });
      return {status: r.status, json: await r.json()};
    };

    // 3. Two independent spatial comments on the exact same frame (7.20s in Scene 2)
    const c1 = await post('api/review/e2e-film/comment', {
      version: 'v1', scope: 'frame', t: 7.2,
      text: 'Make this pin smaller.',
      shapes: [{type: 'freehand', color: '#EC6749', points: [[0.4, 0.3], [0.5, 0.3], [0.5, 0.4], [0.4, 0.4]]}],
    });
    assert.equal(c1.status, 200);
    const c2 = await post('api/review/e2e-film/comment', {
      version: 'v1', scope: 'frame', t: 7.2,
      text: 'Replace label text.',
      shapes: [{type: 'arrow', color: '#F5B73B', x1: 0.7, y1: 0.2, x2: 0.6, y2: 0.35}],
    });
    assert.equal(c2.status, 200);

    // 4. Range motion comment + Audio transition-spanning comment + Global comment
    const c3 = await post('api/review/e2e-film/comment', {
      version: 'v1', scope: 'range', t: 1.0, t_end: 4.5,
      text: 'Shorten Scene 1 by 2s and slow camera orbit.',
    });
    const c4 = await post('api/review/e2e-film/comment', {
      version: 'v1', scope: 'audio', audio_kind: 'music', t: 5.7, t_end: 9.5,
      text: 'Lower music under voiceover.',
    });
    const c5 = await post('api/review/e2e-film/comment', {
      version: 'v1', scope: 'global',
      text: 'Keep typography consistent throughout.',
    });
    assert.equal(c3.status, 200);
    assert.equal(c4.status, 200);
    assert.equal(c4.json.comment.spans_transition, true);
    assert.equal(c5.status, 200);

    // Verify real @napi-rs/canvas annotated frames & 5-frame motion strip exist
    const framesDir = join(projDir, 'review', 'rounds', 'round-001', 'frames');
    for (const f of ['c001_raw.jpg', 'c001_annotated.jpg', 'c001_overlay.svg', 'c002_raw.jpg', 'c002_annotated.jpg', 'c003_strip.jpg']) {
      assert.ok(existsSync(join(framesDir, f)), `Missing generated artifact: ${f}`);
      const head = await fetch(media('review/rounds/round-001/frames/' + f), {method: 'HEAD'});
      assert.equal(head.status, 200);
      assert.ok(Number(head.headers.get('content-length')) > 0);
    }

    // 5. Submit round-001 & verify concurrent note routes to round-002 draft cleanly
    const stale = await post('api/review/e2e-film/submit', {round_id: 'round-001', expected_updated_at: c1.json.round.updated_at});
    assert.equal(stale.status, 409);
    const sub = await post('api/review/e2e-film/submit', {round_id: 'round-001'});
    assert.equal(sub.status, 200);
    assert.equal(sub.json.round.status, 'submitted');

    const doubleSub = await post('api/review/e2e-film/submit', {round_id: 'round-001'});
    assert.equal(doubleSub.status, 409);

    const concurrent = await post('api/review/e2e-film/comment', {
      version: 'v1', scope: 'global', text: 'Note left while agent works on round-001',
    });
    assert.equal(concurrent.json.round.round_id, 'round-002');
    assert.equal(concurrent.json.round.status, 'draft');

    // 6. CLI watch picks up round-001 immediately!
    const watchOut = execFileSync(process.execPath, [
      join(ROOT, 'src', 'cli.mjs'), 'review', 'watch', '--project', 'e2e-film', '--timeout', '3', '--store', storeDir,
    ], {encoding: 'utf8'});
    const watchEvt = JSON.parse(watchOut);
    assert.equal(watchEvt.event, 'round_submitted');
    assert.equal(watchEvt.round_id, 'round-001');

    // 7. Apply revision: Scene 1 shrinks 6.0s -> 4.0s (-2.0s), Scene 2 shifts 5.5s -> 3.5s
    await post('api/review/e2e-film/start', {round_id: 'round-001', agent: 'TestAgent'});
    store.registerVersion({
      project: 'e2e-film',
      title: 'End-to-End Test Film',
      root: projDir,
      version: 'v2',
      video: v2Mp4,
      manifest: {
        is_proxy: true,
        scenes: [
          {scene_id: 's01_blender', label: '01 Blender Orbit', t0: 0, t1: 4.0, local_t0: 0, local_t1: 4.0, renderer: 'blender-eevee', sources: ['scene1.py']},
          {scene_id: 's02_map', label: '02 Skia Map', t0: 3.5, t1: 10.0, local_t0: 0, local_t1: 6.5, renderer: 'skia-canvas', sources: ['scene2.mjs']},
        ],
      },
    });

    for (const cid of ['c001', 'c002', 'c003', 'c004', 'c005']) {
      const a = await post('api/review/e2e-film/address', {
        round_id: 'round-001', comment_id: cid, version: 'v2', reply: `Addressed ${cid} in v2.`, files_changed: ['scene1.py'],
      });
      assert.equal(a.status, 200);
    }

    // 8. Verify fresh ReviewStore instance reads durable state, exact -2.0s remapping, and portable REVIEW.md
    const freshStore = new ReviewStore(storeDir);
    const freshState = freshStore.getState('e2e-film');
    assert.equal(freshState.version, 'v2');
    const rd1 = freshState.rounds.find(r => r.round_id === 'round-001');
    assert.equal(rd1.status, 'addressed');
    const rc1 = rd1.comments.find(c => c.comment_id === 'c001');
    assert.equal(rc1.t, 7.2);
    assert.equal(rc1.remapped_times.v2.t, 5.2);
    assert.equal(rc1.remapped_times.v2.delta_sec, -2.0);

    // Owner approves c001 and reopens c002
    const dec1 = await post('api/review/e2e-film/decide', {round_id: 'round-001', comment_id: 'c001', decision: 'approved'});
    assert.equal(dec1.json.comment.status, 'approved');
    const dec2 = await post('api/review/e2e-film/decide', {round_id: 'round-001', comment_id: 'c002', decision: 'reopened', note: 'Still slightly small'});
    assert.equal(dec2.json.comment.status, 'reopened');
    assert.equal(dec2.json.round.status, 'submitted');

    const md = readFileSync(join(projDir, 'review', 'rounds', 'round-001', 'REVIEW.md'), 'utf8');
    assert.match(md, /frames\/c001_annotated\.jpg/);
    assert.match(md, /frames\/c003_strip\.jpg/);
    assert.match(md, /requires access to the original source project/);
  } finally {
    await new Promise(r => srv.server.close(r));
    rmSync(td, {recursive: true, force: true});
  }
});
