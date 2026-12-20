import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ff} from '../src/common.mjs';
import {changeStudio, initStudio, videoFolder} from '../src/studio.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {startReviewServer} from '../src/review-server.mjs';

async function fixture(t) {
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-studio-assets-')));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const video = await changeStudio(root, {action:'add', data:{id:'clip', title:'Clip'}});
  const dir = videoFolder(root, 'clip');
  const {url, server} = await startStudioServer(root, 0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const save = (target, config, base = 0) => changeStudio(root, {
    action:'save', video:'clip', target, outputs:{config}, base,
  });
  const asset = (path, video = 'clip') => new URL('/studio-asset/' + video + '?path=' + encodeURIComponent(path), url);
  return {root, video, dir, save, asset};
}

test('Studio previews current artwork and serves named downloads and byte ranges for release files', async t => {
  const {dir, save, asset} = await fixture(t);
  const file = 'assets/cover #1.png';
  const release = {
    cover_file:'assets/alt.webp', captions_srt:'assets/subs.srt', captions_vtt:'assets/subs.vtt',
    release_json:'assets/release.json', master_file:'cuts/final.mp4',
  };
  for (const path of [file, ...Object.values(release)]) writeFileSync(join(dir, path), path);
  await save('thumbnail', {file});
  await save('release', release);
  const preview = await fetch(asset(file));
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/png');
  assert.equal(preview.headers.get('content-disposition'), null);
  assert.equal(await preview.text(), file);
  const download = await fetch(asset(file) + '&download=1', {method:'HEAD'});
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="cover__1.png"');
  assert.equal(await download.text(), '');
  for (const path of Object.values(release)) {
    const response = await fetch(asset(path) + '&download=1');
    assert.equal(response.status, 200, path);
    assert.equal(await response.text(), path);
  }
  const part = await fetch(asset(release.master_file), {headers:{Range:'bytes=5-9'}});
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 5-9/' + release.master_file.length);
  assert.equal(await part.text(), 'final');

  writeFileSync(join(dir, 'assets/selected.jpg'), 'new cover');
  await save('thumbnail', {primary_cover:'assets/selected.jpg'}, 1);
  assert.equal((await fetch(asset(file))).status, 404);
  assert.equal(await (await fetch(asset('assets/selected.jpg'))).text(), 'new cover');
});

test('Studio makes a cut available for download after registration without a release revision', async t => {
  const {root, video, dir, asset} = await fixture(t);
  const path = 'cuts/v1.mp4';
  const file = join(dir, path);
  ff(['-f','lavfi','-i','color=blue:s=160x90:r=24:d=1','-c:v','libx264',file]);
  assert.equal((await fetch(asset(path))).status, 404);
  await registerStudioCut(root, video, {version:'v1', file});
  const response = await fetch(asset(path) + '&download=1', {method:'HEAD'});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="v1.mp4"');
});

test('Studio rejects unlisted files, mismatched formats, traversal and symlinks, and standalone Review Desk has no asset route', async t => {
  const {root, dir, save, asset} = await fixture(t);
  const file = 'assets/cover.png';
  for (const path of [file, 'assets/private.jpg', 'assets/page.html', 'assets/data.json', 'cuts/draft.mp4']) {
    writeFileSync(join(dir, path), 'private');
  }
  symlinkSync(join(dir, 'video.json'), join(dir, 'assets/alias.json'));
  symlinkSync(join(root, 'studio.json'), join(dir, 'assets/outside.json'));
  await save('thumbnail', {file, primary_cover:'assets/page.html'});
  await save('release', {
    release_json:'assets/alias.json', captions_srt:'assets/data.json', captions_vtt:'assets/missing.vtt',
    cover_file:'assets/../assets/cover.png', master_file:'cuts/missing.mp4',
  });
  for (const path of ['', 'video.json', 'assets/private.jpg', 'cuts/draft.mp4', 'assets/page.html',
    'assets/alias.json', 'assets/data.json', 'assets/missing.vtt', 'cuts/missing.mp4', 'assets/../assets/cover.png']) {
    assert.equal((await fetch(asset(path) + '&download=1')).status, 404, path);
  }
  await save('release', {release_json:'assets/outside.json'}, 1);
  assert.equal((await fetch(asset('assets/outside.json'))).status, 404);
  await save('release', {release_json:'video.json'}, 2);
  assert.equal((await fetch(asset('video.json'))).status, 404);
  assert.equal((await fetch(asset(file, 'unknown'))).status, 404);
  const desk = await startReviewServer({storeDir:join(root, '.folio', 'standalone'), port:0});
  t.after(() => new Promise(resolve => desk.server.close(resolve)));
  const preview = asset(file);
  assert.equal((await fetch(new URL(preview.pathname + preview.search, desk.url))).status, 404);
});
