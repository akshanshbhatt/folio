import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, json, write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {wav} from '../src/speech.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {changeStudio, initStudio, studioContext, videoFolder} from '../src/studio.mjs';
import {compileEpisode, renderStudio} from '../src/studio-render.mjs';
import {deliverStudio} from '../src/studio-delivery.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

function workspace(t, video) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-stage-render-')));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const root = join(dir, "Studio's films");
  function command(error, action, ...args) {
    const child = spawnSync(process.execPath, [join(ROOT,'src/cli.mjs'),'studio',action,root,video,...args,'--json'],
      {cwd:dir, encoding:'utf8', timeout:120000});
    assert.ifError(child.error);
    if (error) {
      assert.equal(child.status, 1, child.stdout);
      assert.equal(child.stdout, '');
      const report = JSON.parse(child.stderr);
      assert.match(report.error,error);
      return report;
    } else {
      assert.equal(child.status, 0, child.stderr);
      return JSON.parse(child.stdout);
    }
  }
  return {dir, root, cli:command.bind(null,null), reject:command};
}

async function open(t, root, video) {
  const {server, url, token} = await startStudioServer(root, 0);
  t.after(() => new Promise(done => server.close(done)));
  const read = async path => (await fetch(new URL(path,url))).json();
  async function save(target, base, text, config, status = 'ready') {
    const response = await fetch(new URL('/api/studio',url), {
      method:'POST', headers:{'Content-Type':'application/json','X-Folio-Token':token},
      body:JSON.stringify({action:'save',video,target,base,outputs:{text, config},status,summary:'Test change'}),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  }
  return {url, save, context:async () => (await read('/api/studio?video='+video)).data,
    desk:() => read('/api/review/'+video)};
}

test('Studio edits → registered native master → verified local delivery, with original proof intact', async t => {
  const id = 'rolling-wheel';
  const {root,dir,cli,reject} = workspace(t,id);
  const proof = await createStudioDemo(root);
  const original = stamp(proof.file);
  const {url,save,context,desk} = await open(t,root,id);
  const video = videoFolder(root,id);
  cli('edit-video','--base','1','--format','custom','--width','360','--height','640');
  await save('scene/fixed-axle',1,'Hold the final chalk mark for another second.', {shot:{hold:1.8}});
  const master = ['render','--version','v2','--profile','master','--source-version','v1'];
  const traces = mkdtempSync(join(dir,'Local traces '));
  const trace = ['--trace-dir',traces];
  reject(/Use --trace-browser with --trace-dir/, ...master,'--trace-browser');
  const failed = reject(/stale stage assembly/, ...master,...trace);
  const failures = readdirSync(traces);
  assert.deepEqual(failures,[`folio-${failed.trace.id}.json`]);
  const failure = json(join(traces,failures[0]));
  assert.equal(failure.outcome,'failure');
  assert.doesNotMatch(JSON.stringify(failure),/stale stage|rolling-wheel|fixed-axle/);
  assert.equal((await desk()).project.active_version, 'v1');
  await save('assembly',1,'Allow the extra beat.', {subs:'both'});
  const cut = cli(...master,...trace);
  assert.deepEqual([cut.width,cut.height,cut.fps,cut.captions], [360,640,60,proof.captions]);
  assert.ok(Math.abs(cut.seconds - proof.seconds - 1) < 1/30);
  assert.equal(cut.inputs['scene/fixed-axle'], 2);
  assert.equal(cut.inputs.assembly, 2);
  assert.ok(cut.warnings.some(s => s.includes('shot proof')));
  assert.deepEqual(stamp(proof.file), original);
  const state = await desk();
  assert.equal(state.project.active_version, 'v2');
  assert.equal(state.manifest.scenes[0].scene_id,'fixed-axle');
  assert.equal(state.manifest.video_sha256, stamp(cut.file).sha256);
  assert.equal(state.manifest.studio.receipt, stamp(join(cut.bundle,'receipt.json')).sha256);
  assert.equal((await context()).review.build.stale,false);
  assert.deepEqual(state.project.versions.map(v => v.version),['v1','v2']);
  reject(/already exists/, ...master);

  const output = join(dir,'Final handoff');
  const deliver = ['deliver','--version','v2','--dir',output];
  reject(/active cut/, 'deliver','--version','v1','--dir',output);
  reject(/outside/,'deliver','--version','v2','--dir',join(root,'inside'));
  cli('edit-video','--base','2','--release','2028-02-29');
  const assets = join(video,'assets');
  copyFileSync(join(cut.bundle,'poster.png'), join(assets,'art.png'));
  await save('thumbnail',1,'Selected frame.', {file:'assets/art.png'});
  await save('release',1,'Private notes.', {title:'Chosen title',description:'Copy.',tags:'physics',music:'None'});
  assert.equal((await context()).review.build.stale,false);
  const renamed = join(dir,'outside');
  renameSync(assets,renamed);
  symlinkSync(renamed,assets,'dir');
  reject(/assets/, ...deliver);
  rmSync(assets);
  renameSync(renamed,assets);
  const exported = cli(...deliver,...trace);
  const receipt = json(exported.files['delivery.json']);
  await t.test('07-E · CLI traces describe the verified film without copying project details', () => {
    assert.notEqual(cut.trace.id,exported.trace.id);
    for (const [result,operation,cache,phase] of [[cut,'render','miss','registering'],[exported,'deliver','not-applicable','finalizing']]) {
      const {id,status,saved,browser} = result.trace;
      assert.deepEqual([status,saved,browser],['complete',true,'not-requested']);
      const data = json(join(traces,`folio-${id}.json`));
      assert.deepEqual([data.id,data.operation,data.outcome,data.cache],[id,operation,'success',cache]);
      assert.equal(data.frames,json(exported.files['qc.json']).frames);
      assert.equal(data.bytes,receipt.files['film.mp4'].bytes);
      assert.ok(data.spans.some(span => span.phase === phase));
      assert.doesNotMatch(JSON.stringify(data),/rolling-wheel|fixed-axle|Chosen title|Private notes|film\.mp4|Final handoff/);
    }
    assert.equal('trace' in receipt,false);
    const missing = join(dir,'Missing trace folder');
    const another = cli('deliver','--version','v2','--dir',join(dir,'Another handoff'),'--trace-dir',missing);
    assert.deepEqual([another.trace.status,another.trace.saved],['incomplete',false]);
    assert.equal(existsSync(missing),false);
    assert.deepEqual(stamp(another.files['film.mp4']),receipt.files['film.mp4']);
    reject(/not valid for studio context/, 'context',...trace);
  });
  assert.equal(receipt.metadata.title,'Chosen title');
  assert.equal(receipt.metadata.plannedRelease,'2028-02-29');
  assert.equal(receipt.metadata.rights.music,'None');
  assert.equal(receipt.subtitleMode,'both');
  assert.equal(receipt.inputs.release,2);
  assert.ok(receipt.warnings.some(s => /review needs/.test(s)));
  assert.equal(receipt.thumbnail,'thumbnail.png');
  assert.ok(!JSON.stringify(receipt).includes('Private notes.'));
  for (const name of ['film.mp4','poster.png','thumbnail.png','captions.srt','captions.vtt','qc.json','timeline.json','script.md','direction.md','sources.md']) {
    assert.deepEqual(stamp(join(output,name)), receipt.files[name]);
  }
  assert.deepEqual(stamp(cut.file),receipt.files['film.mp4']);
  assert.match(readFileSync(exported.files['direction.md'],'utf8'),/another second/);
  assert.equal(existsSync(join(output,'project')),false);
  reject(/new export directory/, ...deliver);

  await t.test('07-E · a rejected delivery with a normalized destination keeps traces out of the handoff',()=>{
    const before = readdirSync(output);
    const report = reject(/new export directory/,'deliver','--version','v2',
      '--dir',dir+'/missing/../Final handoff','--trace-dir',output);
    assert.deepEqual(readdirSync(output),before);
    assert.deepEqual([report.trace.status,report.trace.saved],['incomplete',false]);
  });
  await t.test('07-E · a failed metrics observer cannot report a saved handoff as failed',()=>{
    const onMetrics = t.mock.fn(()=>{ throw Error('Observer unavailable'); });
    const result = deliverStudio(root,id,{version:'v2',dir:join(dir,'Local copy'),onMetrics});
    assert.equal(onMetrics.mock.callCount(),1);
    assert.deepEqual(stamp(result.files['film.mp4']),receipt.files['film.mp4']);
  });

  const tamper = join(cut.bundle,'script.md');
  const saved = readFileSync(tamper);
  writeFileSync(tamper,'Changed');
  const retry = ['deliver','--version','v2','--dir',join(dir,'Retry')];
  reject(/SHA-256/, ...retry);
  writeFileSync(tamper,saved);
  const manifest = join(video,'review/versions/v2/manifest.json');
  const originalManifest = readFileSync(manifest);
  const altered = json(manifest);
  altered.studio.inputs.script++;
  write(manifest, altered);
  reject(/production inputs have changed/, ...retry);
  writeFileSync(manifest,originalManifest);
  await t.test('Studio shows actual cut geometry and removes the delivery command on a changed script', async t => {
    let browser;
    try { browser = await launchLocalBrowser(); }
    catch (err) {
      if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(err.message)) {
        return t.skip('No local browser installed');
      }
      throw err;
    }
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    async function stage(name) {
      await page.goto(url+'?video='+id+'&stage='+name);
      await page.locator('#editor').waitFor();
    }
    await stage('assembly');
    await page.locator('.studio-cli summary').click();
    await page.getByLabel('Render profile').selectOption('master');
    const code = page.locator('#studioCommand');
    assert.match(await code.textContent(),/studio render .* --version v3 --profile master --source-version 'v2'/);
    assert.ok((await code.textContent()).includes("Studio'\\''s films"));
    await stage('review');
    assert.match(await page.locator('.cut').textContent(), /Master v2 · 360 × 640 · 60 fps · Saved inputs match/);
    await stage('release');
    assert.match(await code.textContent(),/studio deliver .* --version 'v2' --dir /);
    await stage('script');
    await page.getByLabel('Script text').fill('This narration needs a new take.');
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/studio' && r.request().method() === 'POST');
    await page.locator('#save').click();
    assert.equal((await response).status(),200);
    await page.locator('.stage-bar .pill').filter({hasText:'v2'}).waitFor();
    await stage('release');
    assert.match(await page.locator('.editor').textContent(), /Saved inputs changed/);
    assert.equal(await code.count(),0);
    assert.deepEqual(errors,[]);
  });
  if ((await context()).items.script.current.version === 1) await save('script',1,'This narration needs a new take.');
  assert.equal((await context()).review.build.stale,true);
  reject(/fresh master/, ...retry);
  reject(/transcript/, 'render','--version','v3');
  assert.equal((await desk()).project.active_version,'v2');
  assert.equal(existsSync(join(dir,'Retry')),false);
});

test('first render from Studio stages with two ordered scenes, local components and aligned recordings', async t => {
  const id = 'two-colors';
  const {dir,root,cli,reject} = workspace(t,id);
  initStudio(root);
  await changeStudio(root,{action:'add',data:{id,title:'Two colors',format:'hd'}});
  const channel = join(dir,'Test channel');
  write(join(channel,'brand.json'), json(join(ROOT,'tests/fixtures/studio.json')));
  write(join(channel,'components/block.mjs'), 'export default (c, {params}) => {c.fillStyle=params.color; c.fillRect(200,100,600,600)}');
  const {save,context,desk} = await open(t,root,id);
  const video = videoFolder(root,id);
  const render = ['render','--version','v1','--channel',channel];
  reject(/--channel/, 'render','--version','v1');
  reject(/Script/, ...render);
  await save('idea',0,'What color comes first?');
  await save('story',0,'Show two samples.', {sources:[{id:'test',title:'Samples',support:'Test colors',
    locator:'Fixture',url:'https://example.org/samples'}]});
  await save('script',0,'Red first.\n\nBlue second.');
  await save('visuals',0,'Pale paper.', {theme:{paper:'#ffefef'}});
  await save('scenes',0,'Two blocks.', {order:['red','blue']});
  const audio = Buffer.alloc(48000);
  for (let i=0; i<24000; i++) audio.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*440*i/24000)),2*i);
  for (const [color, text] of [['blue','Blue second.'],['red','Red first.']]) {
    await save('scene/'+color,0,'Show a '+color+' block.', {shot:{
      heading:color,component:'block',params:{color},refs:['test'],motion:0,lead:0,hold:0,
    }});
    const take = join(video,'assets/takes',id,color);
    write(take+'.json',[{text,start:0,end:1}]);
    writeFileSync(take+'.wav',wav(audio));
  }
  await save('audio',0,'Use aligned takes.',{recordings:'../takes'});
  reject(/traversal/, ...render);
  await save('audio',1,'Use the two takes.',{recordings:'assets/takes'});
  await save('assembly',0,'Select sidecars.',{subs:'sidecar'},'failed');
  reject(/failed stage assembly/, ...render);
  assert.equal((await context()).review,null);
  await save('assembly',1,'Select sidecars.',{subs:'sidecar'},'draft');
  const cut = cli(...render);
  assert.equal('trace' in cut,false);
  assert.deepEqual([cut.width,cut.height,cut.fps,cut.captions,cut.seconds],[1280,720,30,2,2]);
  assert.ok(cut.warnings.includes('assembly: draft'));
  const timeline = json(join(cut.bundle,'timeline.json'));
  assert.deepEqual(timeline.shots.map(s => s.id),['red','blue']);
  assert.deepEqual(timeline.captions.map(c => c.text),['Red first.','Blue second.']);
  const episode = json(join(cut.bundle,'project/episodes',id+'.json'));
  assert.equal(episode.title,'Two colors');
  assert.equal(episode.question,'What color comes first?');
  assert.equal(episode.shots[0].params.color,'red');
  assert.equal(json(join(cut.bundle,'project/brand.json')).theme.paper,'#ffefef');
  assert.equal(json(join(cut.bundle,'qc.json')).subtitleMode,'sidecar');
  assert.deepEqual((await desk()).manifest.scenes.map(s => s.scene_id),['red','blue']);
  const {review} = await context();
  assert.deepEqual([review.active,review.build.width,review.build.fps],['v1',1280,30]);
  reject(/Studio master/,'deliver','--version','v1','--dir',join(dir,'unverified'));
  const ctx = studioContext(root,id);
  ctx.items.scenes.current.outputs.config.order = ['blue','blue'];
  assert.throws(() => compileEpisode(ctx,episode),/distinct/);
  ctx.items.scenes.current.outputs.config.order = ['blue'];
  // Single-shot scripts may contain multiple paragraphs. A scene may never override its ID.
  ctx.items['scene/blue'].current.outputs.config.shot.id = 'other';
  assert.throws(() => compileEpisode(ctx,episode),/Unsupported/);

  // A save while the renderer is awaiting a take must not activate the old result.
  const pending = renderStudio(root,id,{version:'v2'});
  await changeStudio(root,{action:'save',video:id,target:'assembly',base:2,
    outputs:{text:'Burn in captions.',config:{subs:'burn'}}});
  await assert.rejects(pending,/inputs changed during render/);
  assert.equal((await desk()).project.active_version,'v1');
  assert.equal((await context()).review.build.stale,true);
});
