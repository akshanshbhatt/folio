import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ff} from '../src/common.mjs';
import {initStudio, changeStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {startReviewServer} from '../src/review-server.mjs';

test('Studio shares the desk token guard, exposes only its local cut choices and stays off standalone servers', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'folio-studio-local-'));
  t.after(() => rmSync(tmp, {recursive:true, force:true}));
  const {root} = initStudio(tmp);
  await changeStudio(root, {action:'add', data:{id:'clip', title:'Clip'}});
  const {url, server, store} = await startStudioServer(root, 0);
  const desk = await startReviewServer({storeDir:join(root,'.folio','standalone'),port:0});
  for (const instance of [server, desk.server]) t.after(() => new Promise(resolve => instance.close(resolve)));
  const endpoint = new URL('/api/studio',url);
  const {token} = await (await fetch(endpoint)).json();
  const req = (body, headers = {}) => fetch(endpoint, {
    method:'POST', body:JSON.stringify(body), headers:{'Content-Type':'application/json', 'X-Folio-Token':token, ...headers},
  });
  const cut = {action:'cut', video:'clip', name:'v1.mp4', version:'v1'};
  assert.equal((await req(cut, {'X-Folio-Token':''})).status, 403);
  assert.equal((await req(cut, {origin:'https://example.com'})).status, 403);
  assert.equal((await req({...cut, name:'../outside.mp4'})).status, 400);
  assert.equal((await req({action:'worker',video:'clip',command:['echo']})).status, 400);
  assert.equal((await fetch(desk.url + 'api/studio')).status, 404);
  assert.equal((await fetch(desk.url + 'studio/')).status, 404);
  ff(['-f','lavfi','-i','color=blue:s=160x90:r=24:d=1','-c:v','libx264',join(root,'videos','clip','cuts','v1.mp4')]);
  assert.equal((await req(cut)).status, 200);
  const {data} = await (await fetch(endpoint + '?video=clip')).json();
  assert.deepEqual(data.candidates, []);
  assert.equal(data.review.active, 'v1');
  assert.equal(store.getState('clip').manifest.video_rel, 'cuts/v1.mp4');
  assert.deepEqual(desk.store.listProjects(), []);
});
