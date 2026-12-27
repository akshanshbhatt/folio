import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, relative, resolve} from 'node:path';
import {ROOT, ff, write} from '../src/common.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {changeStudio, initStudio} from '../src/studio.mjs';

const video = {id: 'demo', title: 'Studio video'};
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'folio-studio-cut-')));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const root = join(dir, 'studio');
  const folder = join(root, 'videos', video.id);
  const cuts = join(folder, 'cuts');
  const storeDir = join(root, '.folio', 'review');
  mkdirSync(cuts, {recursive: true});
  const register = options => registerStudioCut(root, video, options);
  return {dir, root, folder, cuts, storeDir, register};
}

function movie(folder, name = 'film.mp4') {
  mkdirSync(folder, {recursive: true});
  const file = join(folder, name);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', file]);
  return file;
}

test('studio imports an independent MP4, keeps source references and isolates review data by project', async t => {
  const {dir, root, folder, storeDir, register} = setup(t);
  const file = movie(dir, 'cut one.MP4');
  const source = join(dir, 'original', 'art.js');
  const manifest = join(dir, 'original', 'manifest.json');
  write(source, 'export default {}');
  write(manifest, {
    scenes: [{scene_id: 'opening', t0: 0, t1: 1, sources: ['art.js'], assets: ['https://example.org/media']}],
    transcript: [{t0: 0.2, t1: 0.75, text: 'First line.'}],
  });
  const imported = await register({version: 'v1', file: relative(process.cwd(), file), manifest: relative(process.cwd(), manifest)});
  assert.equal(imported.project_id, video.id);
  assert.equal(imported.version, 'v1');
  assert.equal(imported.manifest.title, video.title);
  assert.equal(imported.manifest.video_rel, 'cuts/v1/film.mp4');
  assert.equal(resolve(folder, imported.manifest.scenes[0].sources[0]), source);
  assert.equal(imported.manifest.scenes[0].assets[0], 'https://example.org/media');
  assert.equal(imported.manifest.transcript[0].text, 'First line.');
  const store = new ReviewStore(storeDir);
  const cut = store.resolveMediaPath(video.id, imported.manifest.video_rel);
  const bytes = readFileSync(file);
  assert.deepEqual(readFileSync(cut), bytes);
  await store.upsertComment(video.id, {scope: 'frame', t: 0.25, text: 'Change the label.'});
  assert.ok(existsSync(join(folder, 'review/rounds/round-001/frames/c001_annotated.jpg')));
  // 07-A · A fresh CLI process must still open the cut importer on demand.
  const {root:other} = initStudio(join(dir, 'second studio'));
  await changeStudio(other, {action:'add', data:video});
  const cli = (action, ...args) => JSON.parse(execFileSync(process.execPath, [
    join(ROOT, 'src/cli.mjs'), 'studio', action, other, video.id, ...args, '--json',
  ], {cwd:dir, encoding:'utf8'}));
  assert.deepEqual(cli('register', '--version', 'v1', '--file', file), {project_id:video.id, version:'v1'});
  assert.equal(cli('context', '--target', 'script').review.active, 'v1');
  assert.equal(new ReviewStore(join(other, '.folio/review')).getState(video.id).rounds.length, 0);
  assert.equal(store.getState(video.id).rounds.length, 1);
  assert.equal(existsSync(join(root, 'review')), false);
  write(file, 'a later export');
  assert.deepEqual(readFileSync(cut), bytes);
  await assert.rejects(register({version: 'v1', file}), /already exists/);
  assert.deepEqual(readFileSync(cut), bytes);
});

test('local cuts stay in place and competing worker outputs cannot both replace the same active version', async t => {
  const {cuts, folder, storeDir, register} = setup(t);
  const original = movie(cuts, 'first.mp4');
  assert.equal((await register({version: 'v1', file: original})).manifest.video_rel, 'cuts/first.mp4');
  const entries = ['v2', 'v3'].map(version => ({
    version, file: movie(join(folder, 'renders'), version + '.mp4'), expectedVersion: 'v1',
  }));
  const results = await Promise.allSettled(entries.map(register));
  const success = results.find(r => r.status === 'fulfilled').value;
  assert.match(results.find(r => r.status === 'rejected').reason.message, /active video version changed/);
  assert.equal(success.manifest.video_rel, 'renders/' + success.version + '.mp4');
  assert.deepEqual(readdirSync(cuts), ['first.mp4']);
  assert.deepEqual(new ReviewStore(storeDir).getState(video.id).project.versions.map(v => v.version), ['v1', success.version]);
});

test('native profile import keeps the revision and recipe sources outside studio review files', async t => {
  const {dir, folder, register} = setup(t);
  const bundle = join(dir, 'original', 'review');
  const revision = '1234567890abcdef1234';
  const source = join(bundle, revision);
  const project = join(source, 'project');
  movie(source);
  write(join(bundle, 'latest.json'), {revision});
  write(join(source, 'timeline.json'), {revision, fps: 30, shots: [{id: 'lamp', component: 'lamp', startFrame: 0, frames: 30}]});
  write(join(project, 'brand.json'), {modules: ['components']});
  write(join(project, 'components/lamp.mjs'), 'export default function draw() {}');
  write(join(project, 'episodes/original.json'), {id: 'original', title: 'Original title'});
  const before = readdirSync(source);
  const {manifest} = await register({version: 'v1', bundle});
  assert.equal(manifest.video_rel, 'cuts/v1/film.mp4');
  assert.equal(manifest.folio_revision, revision);
  assert.equal(resolve(folder, manifest.source_project_rel), project);
  assert.equal(resolve(folder, manifest.global_sources[0]), join(project, 'brand.json'));
  assert.ok(manifest.scenes[0].sources.every(name => existsSync(resolve(folder, name))));
  assert.match(manifest.scenes[0].rebuild_cmd, /folio proof original --shot lamp .*--channel .review-edit/);
  assert.match(manifest.assembly_cmd, /folio render original/);
  assert.doesNotMatch(manifest.assembly_cmd, /--out \.\./);
  assert.deepEqual(readdirSync(source), before);
  assert.deepEqual(readdirSync(bundle).sort(), [revision, 'latest.json']);
});

test('a failed import leaves no orphan cut and never replaces a file supplied by the user', async t => {
  const {dir, root, cuts, register} = setup(t);
  const file = movie(dir);
  const manifest = join(dir, 'manifest.json');
  write(manifest, {scenes: [{t0: 2, t1: 1}]});
  await assert.rejects(register({version: 'v1', file, manifest}), /time interval/);
  assert.deepEqual(readdirSync(cuts), []);
  const target = join(cuts, 'v1/film.mp4');
  write(target, 'existing file');
  await assert.rejects(register({version: 'v1', file}), /already exists/);
  await assert.rejects(register({version: 'v1', file: target}));
  assert.equal(readFileSync(target, 'utf8'), 'existing file');
  await assert.rejects(register({version: 'v1', file, bundle: dir}), /--bundle/);
  await assert.rejects(register({version: '../v2', file}), /version/);
  await assert.rejects(registerStudioCut(root, {id: '../other'}, {version: 'v1', file}), /ID/);
  assert.equal((await register({version: 'v2', file})).version, 'v2');
});

test('studio rejects linked destinations, registry directories and media paths', {skip: process.platform === 'win32'}, async t => {
  const {dir, root, cuts, register} = setup(t);
  const outside = join(dir, 'outside');
  const file = movie(outside, 'source.mp4');
  symlinkSync(outside, join(cuts, 'v1'));
  await assert.rejects(register({version: 'v1', file}), /Symbolic link/);
  await assert.rejects(register({version: 'v2', file: join(cuts, 'v1/source.mp4')}), /Symbolic link/);
  symlinkSync(outside, join(root, '.folio'));
  await assert.rejects(register({version: 'v2', file}), /Symbolic link/);
  assert.deepEqual(readdirSync(outside), ['source.mp4']);
});
