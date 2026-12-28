import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {ROOT,canonical,digest,treeHash} from '../src/common.mjs';
import {appendReview} from '../src/skill-reviews.mjs';
import {loadSkillFiles} from '../src/skill-files.mjs';
import {qualifications,reviewSelection} from '../src/skill-qualification.mjs';
import {proveWorkshop,validCurrentWorkshopObservation,validWorkshopObservation,workshopEnvironment} from '../src/workshop-proof.mjs';

function sample() {
  const gear = {box:[874,444,1114,516],marker:[832,462,868,498],leader:[868,479,874,481]};
  const first = {box:[636,764,876,836],marker:[882,782,918,818],leader:[876,799,882,801]};
  const last = {box:[603,786,843,858],marker:[849,804,885,840],leader:[843,821,849,823]};
  const shot = (width,height,a,b,hash) => ({width,height,fps:30,frames:30,plateSha256:hash.repeat(64),
    boundaries:[{frame:5,visible:false},{frame:6,visible:true,inkPixels:935,...a},
      {frame:17,visible:true,inkPixels:935,...b},{frame:18,visible:false}]});
  return {gears:shot(1920,1080,gear,gear,'a'),pulleys:shot(1080,1920,first,last,'b')};
}

function readable() {
  const data = sample();
  for (const [video,shot] of Object.entries(data)) {
    shot.frames=48;
    const [,first,last,off] = shot.boundaries;
    first.inkPixels=last.inkPixels=4520;
    last.frame=41;
    off.frame=42;
    first.box=video==='gears' ? [874,420,1146,540] : [604,740,876,860];
    last.box=video==='gears' ? [874,420,1146,540] : [571,762,843,882];
  }
  return data;
}

test('04-F · the 48-frame pair replaces the earlier proof without invalidating review history',()=>{
  assert.equal(validWorkshopObservation(readable()),true);
  assert.equal(validCurrentWorkshopObservation(readable()),true);
  assert.equal(validCurrentWorkshopObservation(sample()),false);
  assert.equal(validWorkshopObservation(sample()),true);
  for (const mutate of [
    o=>o.pulleys=sample().pulleys, o=>o.pulleys.boundaries[2].frame=17,
    o=>o.gears.boundaries[3].frame=18, o=>o.gears.boundaries[1].box=sample().gears.boundaries[1].box,
    o=>o.pulleys.boundaries[1].inkPixels=935, o=>o.gears.boundaries[1].inkPixels=8000,
    o=>o.pulleys.boundaries[2].box[0]+=2, o=>o.gears.boundaries[2].leader[0]++,
  ]) {
    const observed = readable();
    mutate(observed);
    assert.equal(validWorkshopObservation(observed),false,String(mutate));
    assert.equal(validCurrentWorkshopObservation(observed),false,String(mutate));
  }
});

test('04-F · a recorded 30-frame approval stays stale even if the environment matches',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'folio-legacy-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const registry = loadSkillFiles([join(ROOT,'skills/operations.json')],{operations:true});
  const {id,version,digest:pin} = registry.guides.get('remotion');
  const target = {id,version,digest:pin}, operation = 'workshop-callout';
  const environment = {adapterDigest:digest('adapter'),fixtureDigest:digest('fixture'),runtimeDigest:digest('runtime'),
    platform:'linux',arch:'x64',node:'22.0.0',renderer:'4.0.550'};
  const proof = {schemaVersion:1,guide:target,operation,test:'workshop-placement',result:'pass',
    observed:sample(),versions:{browser:'145.0.0',ffmpeg:'7.0',ffprobe:'7.0'},environment};
  proof.proofDigest = digest('skill-proof-v1',canonical(proof));
  const editorial = {schemaVersion:1,proofDigest:proof.proofDigest,checks:{}};
  for (const [video,{plateSha256}] of Object.entries(proof.observed)) {
    editorial.checks[video] = {plateSha256,phoneSize:true,normalSpeed:true,
      legibility:'pass',timing:'pass',stability:'pass',exceptions:[]};
  }
  // Simulate the historical writer. A fresh read must evaluate the actual evidence.
  const decision = {target,operation,decision:'qualified',reviewer:'editor',proof,editorial};
  const previous = await appendReview(dir,'empty',decision,()=>{},()=>{});
  const before = treeHash(dir);
  const report = qualifications(registry,{available:[id]},dir,()=>environment);
  const row = report.operations.find(o=>o.id===id && o.operation===operation);
  assert.equal(report.base,previous.digest);
  assert.equal(row.proofDigest,proof.proofDigest);
  assert.equal(row.status,'stale');
  assert.equal(row.eligible,false);
  const archived = mkdtempSync(join(tmpdir(),'folio-earlier-proof-'));
  t.after(()=>rmSync(archived,{recursive:true,force:true}));
  const file = join(archived,'proof.json');
  writeFileSync(file,JSON.stringify(proof));
  await assert.rejects(reviewSelection(registry,{id,operation,decision:'qualified',reviewer:'editor',
    reviews:dir,pin,base:previous.digest,proof:file,'proof-digest':proof.proofDigest},()=>registry),
    {code:'STALE_PROOF'});
  assert.equal(treeHash(dir),before);
});

test('04-D · the Workshop review requires the fixed geometry, movement and exact cue for both shots',()=>{
  const valid = sample();
  valid.gears.boundaries[1].box[2]++;
  assert.equal(validWorkshopObservation(valid),true);
  for (const mutate of [
    o=>delete o.pulleys, o=>o.pulleys.width=1920, o=>o.gears.frames++, o=>o.gears.fps=24,
    o=>o.gears.boundaries[0].visible=true, o=>o.pulleys.boundaries[3].frame--,
    o=>o.pulleys.boundaries[2].box=o.pulleys.boundaries[1].box,
    o=>o.gears.boundaries[1].marker[3]-=2, o=>o.pulleys.boundaries[2].leader[0]+=2,
    o=>o.gears.boundaries[1].leader=[868,480,874,480], o=>o.gears.boundaries[1].leader=[869,478,873,482],
    o=>o.pulleys.boundaries[1].leader[0]++, o=>o.gears.boundaries[1].marker[3]--,
    o=>o.pulleys.boundaries[1].inkPixels=0, o=>o.gears.plateSha256='bad',
    o=>o.gears.plateSha256=o.pulleys.plateSha256, o=>o.pulleys.boundaries[1].path='PRIVATE',
    o=>delete o.gears.boundaries[1].marker[2],
  ]) {
    const observed = sample();
    mutate(observed);
    assert.equal(validWorkshopObservation(observed),false,String(mutate));
  }
});

test('04-E · a cancelled or unknown Workshop operation cannot start a proof',async()=>{
  assert.equal(workshopEnvironment('unlisted'),null);
  await assert.rejects(proveWorkshop('unlisted'),/Workshop/);
  await assert.rejects(proveWorkshop('remotion',{signal:AbortSignal.abort(Error('PRIVATE'))}),
    e=>e.name==='AbortError' && !e.message.includes('PRIVATE'));
});

test('04-D · Remotion returns only the two verified Workshop plates for private review',{
  skip:process.env.FOLIO_REMOTION_ROOT && process.env.FOLIO_REMOTION_BROWSER_BIN
    ? false : 'Set FOLIO_REMOTION_ROOT and FOLIO_REMOTION_BROWSER_BIN for the Workshop pair',
},async()=>{
  const environment = workshopEnvironment('remotion');
  assert.ok(environment);
  const {observed,media,environment:actual} = await proveWorkshop('remotion');
  assert.deepEqual(actual,environment);
  assert.equal(validCurrentWorkshopObservation(observed),true);
  assert.deepEqual(Object.keys(media).sort(),['gears','pulleys']);
  for (const video of Object.keys(media)) {
    assert.ok(Buffer.isBuffer(media[video]));
    assert.equal(createHash('sha256').update(media[video]).digest('hex'),observed[video].plateSha256);
  }
});

test('04-D · readiness follows the actual reading plan and fails closed on a missing manifest',{
  skip:process.env.FOLIO_REMOTION_ROOT && process.env.FOLIO_REMOTION_BROWSER_BIN
    ? false : 'Set FOLIO_REMOTION_ROOT and FOLIO_REMOTION_BROWSER_BIN for Workshop readiness',
},async t=>{
  const root = mkdtempSync(join(tmpdir(),'folio-reading-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for (const path of ['src','skills','adapters','examples/looks','examples/identity','examples/skills','assets/fonts']) {
    cpSync(join(ROOT,path),join(root,path),{recursive:true});
  }
  const modules = join(root,'node_modules'), canvas = join(modules,'@napi-rs/canvas');
  mkdirSync(modules);
  for (const name of ['marked','yaml']) symlinkSync(join(ROOT,'node_modules',name),join(modules,name),'dir');
  cpSync(join(ROOT,'node_modules/@napi-rs/canvas'),canvas,{recursive:true});
  for (const name of readdirSync(join(ROOT,'node_modules/@napi-rs'))) {
    if (name.startsWith('canvas-')) symlinkSync(join(ROOT,'node_modules/@napi-rs',name),join(modules,'@napi-rs',name),'dir');
  }
  const {workshopEnvironment:inspect} = await import(pathToFileURL(join(root,'src/workshop-proof.mjs')));
  const file = join(root,'skills/folio-label-placement/skill.json');
  const manifest = readFileSync(file);
  const original = inspect('remotion');
  assert.ok(original);
  const short = join(root,'examples/looks/pulleys-readable.json');
  const data = readFileSync(short);
  writeFileSync(short,readFileSync(join(root,'examples/looks/pulleys.json')));
  assert.equal(inspect('remotion'),null);
  writeFileSync(short,data);
  assert.deepEqual(inspect('remotion'),original);
  const override = join(canvas,'skia.'+process.platform+'-'+process.arch+'.node');
  writeFileSync(override,'never load');
  assert.equal(inspect('remotion'),null);
  rmSync(override);
  rmSync(file);
  assert.equal(inspect('remotion'),null);
  writeFileSync(file,manifest+'\n');
  assert.notEqual(inspect('remotion').fixtureDigest,original.fixtureDigest);
  writeFileSync(file,manifest);
  assert.deepEqual(inspect('remotion'),original);
  writeFileSync(join(root,'skills/registry.json'),'{"schemaVersion":1,"skills":[],"guides":[]}');
  assert.equal(inspect('remotion'),null);
});
