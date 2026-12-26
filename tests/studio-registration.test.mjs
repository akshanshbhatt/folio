import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ff, treeHash, write} from '../src/common.mjs';
import {withLock} from '../src/integrity.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {createReviewServer} from '../src/review-server.mjs';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {renderStudio} from '../src/studio-render.mjs';
import {runReviewWorker} from '../src/studio-worker.mjs';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-register-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  return dir;
}

async function fixture(t) {
  const dir = workspace(t);
  const {root} = initStudio(join(dir,'Workshop'));
  const video = await changeStudio(root,{action:'add',data:{id:'gears',title:'Gears'}});
  const folder = join(root,'videos',video.id), cuts = join(folder,'cuts');
  const file = join(cuts,'first.mp4');
  ff(['-f','lavfi','-i','color=s=160x90:r=24:d=1','-c:v','libx264',file]);
  const store = new ReviewStore(join(root,'.folio/review'));
  const register = (options, hooks) => registerStudioCut(root, video, {version:'v2',...options}, hooks);
  await register({file,version:'v1'});
  const state = () => store.getState(video.id);
  return {root,dir,video,folder,cuts,file,store,register,state};
}

// Interleave the edit after the worker finishes but before taking writer locks.
// No wall clock thresholds, provider calls or mock media checks.
function interleave(t, action) {
  const original = ReviewStore.prototype.registerCut;
  t.mock.method(ReviewStore.prototype,'registerCut',function(candidate,hooks) {
    return original.call(this,candidate,{...hooks,async withCommit(publish) {
      await action();
      return hooks.withCommit ? hooks.withCommit(publish) : publish();
    }});
  }, {times:1});
}

test('07-C · a candidate replaced while waiting for the Studio cut lock is refused', async t => {
  const {folder,cuts,file,register,state} = await fixture(t);
  const candidate = join(cuts,'next.mp4');
  copyFileSync(file,candidate);
  let pending;
  await withLock(join(folder,'.studio-cut.lock'), () => {
    pending = register({file:candidate});
    renameSync(candidate,join(cuts,'old.mp4'));
    copyFileSync(file,candidate);
  });
  await assert.rejects(pending,/changed/i);
  assert.equal(state().version,'v1');
});

test('07-C · replacing the project around the same video folder invalidates the cut', async t => {
  const {root,file,register,state} = await fixture(t);
  interleave(t, () => {
    renameSync(root,root+'-old');
    mkdirSync(root);
    for (const name of ['videos','.folio','studio.json']) renameSync(join(root+'-old',name),join(root,name));
  });
  await assert.rejects(register({file}),/folder changed/i);
  assert.equal(state().version,'v1');
});

test('07-C · a rename during registration cannot publish the old Studio title', async t => {
  const {root,video,file,register,store,state} = await fixture(t);
  interleave(t, () => changeStudio(root,{action:'spec',video:video.id,base:video.revision,
    data:{title:'Inside the gears'}}));
  await assert.rejects(register({file}), /video title changed/i);
  assert.equal(state().version,'v1');
  assert.equal(store.listProjects()[0].latest_version,'v1');
  await assert.rejects(register({file}), /video title changed/i);
  const fresh = studioContext(root,video.id).video;
  await registerStudioCut(root,fresh,{version:'v2',file});
  assert.equal(state().manifest.title,'Inside the gears');
  assert.equal(store.listProjects()[0].title,'Inside the gears');
});

test('07-C · a changed external source or manifest cancels only the unpublished copy', async t => {
  const {dir,cuts,file,register,state} = await fixture(t);
  const source = join(dir,'other.mp4'), manifest = join(dir,'manifest.json');
  copyFileSync(file,source);
  write(manifest,{scenes:[{scene_id:'intro'}]});
  for (const input of [source,manifest]) {
    interleave(t, () => {
      renameSync(input,input+'.old');
      copyFileSync(input+'.old',input);
    });
    await assert.rejects(register({file:source,manifest}), /changed/i);
    assert.deepEqual(readdirSync(cuts), ['first.mp4']);
    assert.equal(state().version,'v1');
  }
});

test('07-C · failed import cleanup does not remove a replacement MP4', async t => {
  const {dir,cuts,file,register,state} = await fixture(t);
  const source = join(dir,'other.mp4'), target = join(cuts,'v2/film.mp4');
  copyFileSync(file,source);
  interleave(t, () => {
    renameSync(target,join(dir,'old-copy.mp4'));
    copyFileSync(file,target);
  });
  await assert.rejects(register({file:source}), /changed/i);
  assert.ok(existsSync(target));
  assert.equal(state().version,'v1');
});

test('07-C · a changed native timeline cannot activate the original candidate', async t => {
  const {dir,cuts,file,register,state} = await fixture(t);
  const bundle = join(dir,'bundle'), timeline = join(bundle,'timeline.json');
  write(timeline,{fps:24,shots:[{id:'intro',startFrame:0,frames:24}]});
  copyFileSync(file,join(bundle,'film.mp4'));
  interleave(t, () => write(timeline,{fps:24,shots:[{id:'outro',startFrame:0,frames:24}]}));
  await assert.rejects(register({bundle}), /changed/i);
  assert.deepEqual(readdirSync(cuts), ['first.mp4']);
  assert.equal(state().version,'v1');
});

test('07-C · a late review path link stops registration without writing outside the video',
  {skip:process.platform === 'win32'}, async t => {
    const {dir,folder,file,register,state} = await fixture(t);
    const link = join(folder,'review/versions/v2');
    interleave(t, () => symlinkSync(dir,link));
    await assert.rejects(register({file}), /link|inside/i);
    assert.equal(existsSync(join(dir,'manifest.json')),false);
    assert.equal(state().version,'v1');
  });

test('07-C · a revoked browser loses authority to publish a pending cut', async t => {
  const {store,file,register,state} = await fixture(t);
  let allowed = true;
  const remote = {host:'127.0.0.1',peers:new Set(['127.0.0.1']),
    auth:{accept:() => ({token}),authorized:() => allowed}};
  const studio = {changed:() => 'change',change:(_op,checkAccess) => register({file},{checkAccess})};
  const {server,token} = createReviewServer({storeDir:store.storeDir,studio,remote});
  await new Promise(resolve => server.listen(0,remote.host,resolve));
  t.after(() => new Promise(done => server.close(done)));
  interleave(t, () => { allowed = false; });
  const origin = 'http://' + remote.host + ':' + server.address().port;
  const response = await fetch(origin + '/api/studio',{method:'POST',
    headers:{origin,'X-Folio-Token':token},body:JSON.stringify({action:'cut'})});
  assert.equal(response.status,401);
  assert.equal(state().version,'v1');
});

for (const reason of ['cancelled worker','concurrent reply']) {
  test('07-C · a ' + reason + ' during registration preserves the active cut', async t => {
    const {root,video,file,cuts,store,state} = await fixture(t);
    const controller = new AbortController();
    await store.upsertComment(video.id,{scope:'global',text:'Shorten the opening.'});
    store.submitRound(video.id,'round-001');
    copyFileSync(file,join(cuts,'new.mp4'));
    interleave(t, () => {
      if (reason === 'cancelled worker') controller.abort();
      else return store.withProjectLock(video.id, () =>
        store.markCommentAddressed(video.id,'round-001','c001','Already done','v1'));
    });
    await assert.rejects(runReviewWorker({
      root,video,submittedRound:'round-001',signal:controller.signal,
      getContext:() => studioContext(root,video.id),
      execute:() => ({version:'v2',file:'cuts/new.mp4',replies:{c001:'Late answer'}}),
    }), /--resume round-001/);
    assert.equal(state().version,'v1');
    assert.deepEqual(state().rounds[0].comments[0].replies.map(r => r.text),
      reason === 'cancelled worker' ? [] : ['Already done']);
  });
}

for (const when of ['command', 'registration']) {
  test('07-C · a replacement project during the '+when+' keeps its own cut, progress and worker lock', async t => {
    const {root,video,file,cuts,store,state} = await fixture(t);
    await store.upsertComment(video.id,{scope:'global',text:'Shorten the opening.'});
    store.submitRound(video.id,'round-001');
    copyFileSync(file,join(cuts,'new.mp4'));
    let before;
    const replace = () => {
      renameSync(root,root+'-old');
      cpSync(root+'-old',root,{recursive:true});
      before = treeHash(root);
    };
    if (when === 'registration') interleave(t,replace);
    await assert.rejects(runReviewWorker({
      root,video,submittedRound:'round-001',
      getContext:() => studioContext(root,video.id),
      execute() {
        if (when === 'command') replace();
        return {version:'v2',file:'cuts/new.mp4',replies:{c001:'Late answer'}};
      },
    }), /changed/i);
    assert.equal(state().version,'v1');
    assert.equal(treeHash(root),before);
  });
}

for (const change of ['missing video','copied video','copied review','copied round']) {
  test('07-C · a '+change+' stops the worker and releases its own lock', async t => {
    const {root,video,folder,file,cuts,store} = await fixture(t);
    await store.upsertComment(video.id,{scope:'global',text:'Shorten the opening.'});
    store.submitRound(video.id,'round-001');
    copyFileSync(file,join(cuts,'new.mp4'));
    const review = join(folder,'review');
    const path = change === 'copied round' ? join(review,'rounds/round-001')
      : change === 'copied review' ? review : folder;
    let calls = 0, before;
    await assert.rejects(runReviewWorker({
      root,video,submittedRound:'round-001',
      getContext:() => studioContext(root,video.id),
      execute() {
        calls++;
        renameSync(path,path+'-old');
        if (change !== 'missing video') cpSync(path+'-old',path,{recursive:true});
        before = treeHash(join(root,'videos'));
        return {version:'v2',file:'cuts/new.mp4',replies:{c001:'Late answer'}};
      },
    }), /changed/i);
    assert.equal(calls,1);
    assert.equal(treeHash(join(root,'videos')),before);
    assert.equal(existsSync(join(store.storeDir,'worker-'+video.id+'.lock')),false);
  });
}

for (const target of ['project','review']) {
  test('07-C · replacing the '+target+' before the rendered cut handoff invalidates the job', async t => {
    const {root,video} = await createStudioDemo(join(workspace(t),'Workshop'));
    await assert.rejects(renderStudio(root,video,{version:'v2',onProgress({phase}) {
      if (phase !== 'registering') return;
      if (target === 'review') {
        const dir = join(root,'videos',video,'review');
        renameSync(dir,dir+'-old');
        cpSync(dir+'-old',dir,{recursive:true});
      } else {
        renameSync(root,root+'-old');
        mkdirSync(root);
        for (const name of ['videos','.folio','studio.json']) renameSync(join(root+'-old',name),join(root,name));
      }
    }}), /folder changed/i);
    assert.equal(studioContext(root,video).review.active,'v1');
  });
}

test('07-C · editing during rendered cut preparation prevents stale publication', async t => {
  const {root,video} = await createStudioDemo(workspace(t));
  interleave(t, async () => {
    assert.equal(existsSync(join(root,'.folio/studio.lock')),false,'editor must remain available during preparation');
    await changeStudio(root,{action:'save',video,target:'script',base:1,outputs:{text:'New opening.'}});
  });
  await assert.rejects(renderStudio(root,video,{version:'v2'}), /inputs changed during render/);
  const updated = studioContext(root,video);
  assert.equal(updated.review.active,'v1');
  assert.equal(updated.items.script.current.version,2);
});
