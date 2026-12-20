import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {ROOT, json, write} from '../src/common.mjs';
import {inspectBundle} from '../src/integrity.mjs';
import {stamp} from '../src/project-file.mjs';
import {validateRenderers} from '../src/scene-renderers.mjs';
import {wav} from '../src/speech.mjs';
import {changeStudio, initStudio, studioContext, videoFolder} from '../src/studio.mjs';
import {renderStudio} from '../src/studio-render.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

const id = 'signals', target = 'scene/light';
const remotion = {file:'art/pulse.jsx',compositionId:'FolioPulse',props:'art/colors.json'};

function workspace(t) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(),'folio-scene-')));
  t.after(() => rmSync(folder,{recursive:true,force:true}));
  const channel = join(folder,'Test channel');
  write(join(channel,'brand.json'),json(join(ROOT,'tests/fixtures/studio.json')));
  write(join(channel,'components/block.mjs'),'export default (c,{params})=>{c.fillStyle=params.color;c.fillRect(0,0,1000,820)}');
  write(join(channel,'art/colors.json'),{accent:'#00ff00'});
  copyFileSync(join(ROOT,'examples/renderers/pulse.jsx'),join(channel,remotion.file));
  return {channel,folder};
}

test('renderer choices allow only declared engines, trusted source files and fixed settings', t => {
  const {channel,folder} = workspace(t);
  const scene = (entry,renderer='remotion') => ({id:'light',renderer,renderers:{remotion:entry}});
  validateRenderers(scene(remotion),channel);
  assert.throws(()=>validateRenderers(scene(remotion,'blender'),channel),/No implementation/);
  assert.throws(()=>validateRenderers(scene({...remotion,executable:'other'}),channel),/Unsupported/);
  assert.throws(()=>validateRenderers(scene({...remotion,file:'../other.jsx'}),channel),/traversal/);
  assert.throws(()=>validateRenderers(scene({...remotion,assets:{'../index.js':'art/colors.json'}}),channel),/traversal/);
  write(join(folder,'outside.jsx'),'outside');
  symlinkSync(join(folder,'outside.jsx'),join(channel,'art/linked.jsx'));
  assert.throws(()=>validateRenderers(scene({...remotion,file:'art/linked.jsx'}),channel),/outside/);
});

async function project(t) {
  const {channel,folder} = workspace(t);
  const {root} = initStudio(join(folder,'Two shots'));
  await changeStudio(root,{action:'add',data:{id,title:'Signals',format:'hd'}});
  const dir = videoFolder(root,id);
  const save = (key,text,config) => changeStudio(root,{action:'save',video:id,target:key,base:0,status:'ready',outputs:{text,config}});
  await save('idea','Which signal lit up?');
  await save('story','Two signals.',{sources:[{id:'sample',title:'A signal',support:'Original art',locator:'Demo',url:'https://example.org/'}]});
  await save('script','First.\n\nSecond.');
  await save('visuals','Two shapes.');
  await save('scenes','Play both.',{order:['opening','light']});
  const tone = Buffer.alloc(48000);
  for(let i=0;i<24000;i++)tone.writeInt16LE(Math.round(4000*Math.sin(i*2*Math.PI*440/24000)),2*i);
  for(const [key,voice,color] of [['opening','First.','red'],['light','Second.','blue']]){
    await save('scene/'+key,'Draw a '+color+' square.',{identity:'original',shot:{
      component:'block',heading:key,refs:['sample'],lead:0,hold:0,params:{color},
      ...(key==='light'?{renderers:{remotion}}:{}),
    }});
    const take = join(channel,'takes',id,key);
    write(take+'.json',[{text:voice,start:0,end:1}]);
    writeFileSync(take+'.wav',wav(tone));
  }
  await save('audio','Original takes.');
  await save('assembly','Sidecars.',{subs:'sidecar'});
  const original = await renderStudio(root,id,{channel,version:'v1'});
  const first = stamp(original.file);
  const cli = (...args) => spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','renderer',root,id,
    '--target',target,'--json',...args],{encoding:'utf8'});
  const pictures = () => readdirSync(join(dir,'.folio/render-cache/shots')).filter(s=>s.endsWith('.mp4'));
  return {root,channel,dir,original,first,cli,pictures};
}

test('CLI switches just one revision, rejects conflicts and leaves the active cut intact on failure',async t=>{
  const {root,dir,original,first,cli} = await project(t);
  assert.match(cli('--base','1','--use','blender').stderr,/declared scene renderer/);
  const result = cli('--base','1','--use','remotion');
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(result.stdout).version,2);
  assert.equal(JSON.parse(cli('--base','1','--use','folio').stderr).code,409);
  const ctx = studioContext(root,id);
  assert.equal(ctx.items['scene/opening'].current.version,1);
  const {outputs} = ctx.items[target].current;
  assert.equal(outputs.config.identity,'original');
  assert.equal(outputs.config.shot.renderer,'remotion');
  outputs.config.shot.renderers.remotion.file = 'art/absent.jsx';
  await changeStudio(root,{action:'save',video:id,target,base:2,outputs});
  await assert.rejects(renderStudio(root,id,{version:'v2'}),/absent\.jsx/);
  assert.equal(studioContext(root,id).review.active,'v1');
  assert.deepEqual(stamp(original.file),first);
  assert.deepEqual(readdirSync(join(dir,'review/versions')),['v1']);
});

// Compare the encoded movie rather than the editor labels. The first
// scene must be identical, and the second scene must use the new artwork.
function sample(movie,at) {
  return execFileSync('ffmpeg',['-v','error','-ss',String(at),'-i',movie,'-frames:v','1',
    '-vf','scale=64:36','-pix_fmt','rgb24','-f','rawvideo','-']);
}

test('Studio saves Remotion for one shot, runs the queue, compares both cuts and switches back from the bundle',
  {skip:!process.env.FOLIO_REMOTION_ROOT && 'Set FOLIO_REMOTION_ROOT to test Studio with Remotion'},async t=>{
    const {root,dir,original,first,cli,pictures} = await project(t);
    const browser = await launchLocalBrowser();
    const studio = await startStudioServer(root,0);
    t.after(async()=>{await browser.close();await new Promise(done=>studio.server.close(done));});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    const url = studio.url+'?video='+id+'&stage='+target;
    assert.equal(pictures().length,2);
    await page.goto(url);
    assert.equal(await page.inputValue('#sceneRenderer'),'folio');
    await page.selectOption('#sceneRenderer','remotion');
    await page.locator('#sceneRenderer').press('Control+Enter');
    await page.locator('.stage-bar .pill').filter({hasText:'v2'}).waitFor();
    const {items} = studioContext(root,id);
    assert.equal(items[target].current.outputs.config.shot.renderer,'remotion');
    assert.equal(items[target].current.outputs.config.identity,'original');
    assert.equal(items['scene/opening'].current.version,1);
    await page.click('#sceneAssembly');
    await page.check('#trustRender');
    await page.click('#startJob');
    const job = page.locator('#jobStatus[data-status=failed], #jobStatus[data-status=succeeded]');
    await job.waitFor({timeout:120000});
    assert.equal(await job.getAttribute('data-status'),'succeeded',await job.textContent());
    const review = studioContext(root,id).review;
    assert.equal(review.active,'v2');
    assert.equal(pictures().length,3);
    const manifest = json(join(dir,'review/versions/v2/manifest.json'));
    const [opening,light] = manifest.scenes;
    assert.deepEqual([opening.renderer,light.renderer],['folio-block','remotion']);
    assert.ok(light.sources.some(f=>f.endsWith('art/pulse.jsx')));
    const movie = join(dir,manifest.video_rel);
    const bundle = dirname(movie);
    inspectBundle(bundle);
    const timeline = json(join(bundle,'timeline.json'));
    assert.ok(timeline.shots[1].rendererVersions.remotion);
    assert.deepEqual(timeline.captions,json(join(original.bundle,'timeline.json')).captions);
    assert.deepEqual(stamp(join(bundle,'narration.wav')),stamp(join(original.bundle,'narration.wav')));
    assert.deepEqual(stamp(original.file),first);
    assert.deepEqual(sample(original.file,.5),sample(movie,.5));
    assert.ok(!sample(original.file,1.5).equals(sample(movie,1.5)));
    await page.goto(url);
    await page.click('#compareRenders');
    await page.waitForSelector('#sceneFrame:enabled');
    assert.equal(await page.textContent('#rendererB'),'Remotion');
    await page.locator('#sceneFrame').press('End');
    await page.waitForFunction(()=>[...document.querySelectorAll('.render-side video')].every(v=>!v.seeking && v.currentTime>1.95));
    assert.deepEqual(errors,[]);
    const back = cli('--base','2','--use','folio');
    assert.equal(back.status,0,back.stderr);
    const restored = await renderStudio(root,id,{version:'v3'});
    assert.equal(pictures().length,3);
    assert.deepEqual(sample(restored.file,1.5),sample(original.file,1.5));
    assert.deepEqual(stamp(original.file),first);
    assert.deepEqual(json(join(restored.bundle,'project/art/colors.json')),{accent:'#00ff00'});
  });

test('two external alternatives reuse the same shot cues and survive a packaged renderer change',
  {skip:(!process.env.FOLIO_HYPERFRAMES_BIN || !process.env.FOLIO_BLENDER_BIN) && 'Set both external renderer binaries'},async t=>{
    const {root,dir,channel,cli,original} = await project(t);
    for(const file of ['pulse.html','slider.py'])copyFileSync(join(ROOT,'examples/renderers',file),join(channel,'art',file));
    const outputs = studioContext(root,id).items[target].current.outputs;
    Object.assign(outputs.config.shot,{
      renderer:'hyperframes',renderers:{hyperframes:{file:'art/pulse.html'},blender:{file:'art/slider.py'}},
      objects:{receiver:{anchor:[235,90],opacity:0}},
      actions:[{id:'pulse',type:'reveal',target:'receiver',at:{quote:'Second.',offset:.2},duration:.5}],
    });
    await changeStudio(root,{action:'save',video:id,target,base:1,outputs});
    const html = await renderStudio(root,id,{version:'v2',channel});
    const choice = cli('--base','2','--use','blender');
    assert.equal(choice.status,0,choice.stderr);
    const slider = await renderStudio(root,id,{version:'v3'});
    const [a,b] = [html,slider].map(cut=>json(join(cut.bundle,'timeline.json')).shots[1]);
    assert.equal(a.renderer,'hyperframes');
    assert.equal(b.renderer,'blender');
    assert.deepEqual(a.actions,b.actions);
    assert.deepEqual([a.actions[0].startFrame,a.actions[0].endFrame],[6,21]);
    assert.deepEqual(sample(original.file,.5),sample(slider.file,.5));
    assert.ok(!sample(html.file,1.5).equals(sample(slider.file,1.5)));
    assert.ok(json(join(dir,'review/versions/v3/manifest.json')).scenes[1].sources.some(path=>path.endsWith('art/slider.py')));
  });
