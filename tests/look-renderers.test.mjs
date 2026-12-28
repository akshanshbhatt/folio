import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,readdirSync,readlinkSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {join} from 'node:path';
import {canonical,digest,ff,json,ROOT,treeHash,write} from '../src/common.mjs';
import {pulseEnvironment} from '../src/skill-pulse.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {readVideo} from '../src/studio.mjs';
import {resolveLook} from '../src/look-preview.mjs';
import {workshop} from './fixtures/identity.mjs';

const remotion = process.env.FOLIO_REMOTION_ROOT && process.env.FOLIO_REMOTION_BROWSER_BIN
  ? false : 'Set FOLIO_REMOTION_ROOT and FOLIO_REMOTION_BROWSER_BIN for the Workshop proof';
const hyperframes = process.env.FOLIO_HYPERFRAMES_BIN && process.env.HYPERFRAMES_BROWSER_PATH
  ? false : 'Set FOLIO_HYPERFRAMES_BIN and HYPERFRAMES_BROWSER_PATH for the Workshop proof';
const renderers = Object.entries({remotion,hyperframes});
const file = id => join(ROOT,'examples/looks',id+'.json');
const host = join(ROOT,'examples/skills/timing-host.json');

function run(root,video,request,{pin,flag='--json',status=0,env,hostFile=host}={}) {
  const preview = resolveLook(root,{video,shot:'axle',request,host:hostFile});
  const before = treeHash(root);
  const result = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','prove-look',root,video,
    '--target','scene/axle','--request',request,'--host',hostFile,'--preview',pin ?? preview.previewDigest,flag],
    {timeout:115000,env:{...process.env,...env},maxBuffer:2*1024*1024});
  assert.ifError(result.error);
  assert.equal(treeHash(root),before);
  assert.equal(result.status,status,result.stderr.toString() || result.stdout.toString().slice(0,360));
  assert.doesNotMatch(result.stderr.toString(),/PRIVATE|folio-identity-|\.ttf|\.jsx|\.html|layout\.json/);
  if (flag === '--sheet') {
    if (status===0) return result.stdout;
    assert.equal(result.stdout.length,0);
    return JSON.parse(result.stderr);
  }
  assert.doesNotMatch(result.stdout.toString(),/PRIVATE|folio-identity-|Workshop palette|\.ttf|\.jsx|\.html|layout\.json/);
  return JSON.parse(status===2 ? result.stderr : result.stdout);
}

function checkWorkshopProof(proof,plan,bounds) {
  const {picture,width,height} = plan;
  assert.equal(proof.picture,picture);
  assert.equal(proof.previewDigest,plan.previewDigest);
  assert.equal(proof.identityDigest,plan.identityDigest);
  const scene = picture==='hyperframes' ? 'workshop.html' : 'workshop.jsx';
  assert.equal(proof.sourceDigest,digest(readFileSync(join(ROOT,'examples/looks',scene))));
  assert.equal(proof.environment.runtimeDigest,pulseEnvironment(picture).runtimeDigest);
  assert.deepEqual(proof.verification,{placement:'passed',finish:'unverified'});
  assert.equal(proof.qualification,'unreviewed');
  const {proofDigest,...result} = proof;
  assert.equal(proofDigest,digest('workshop-proof-v1',canonical(result)));
  const {boundaries,...clock} = proof.observed;
  assert.deepEqual(clock,{width,height,frames:30,fps:30});
  assert.deepEqual(boundaries.map(b=>[b.frame,b.visible]),[[5,false],[6,true],[17,true],[18,false]]);
  for (const row of boundaries.filter(b=>b.visible)) {
    for (const [part,expected] of Object.entries(bounds)) {
      assert.equal(row[part].length,4);
      expected.forEach((edge,i)=>assert.ok(Math.abs(row[part][i]-edge)<=1));
    }
  }
}

for (const [picture,skip] of renderers) test('04-D · decode the wide Workshop plate with '+picture, {skip}, async t => {
  const {root} = await workshop(t);
  const request = join(root,'PRIVATE-wide.json');
  write(request,{...json(file('gears')),picture});
  const plan = resolveLook(root,{video:'gears',shot:'axle',request,host});
  checkWorkshopProof(run(root,'gears',request),plan,{
    box:[874,444,1114,516],marker:[832,462,868,498],leader:[868,479,874,481],
  });
});

test('03-F · the original HyperFrames Short moves the same marker treatment to the left',{skip:hyperframes},async t => {
  const {root} = await workshop(t);
  const request = file('pulleys');
  const plan = resolveLook(root,{video:'pulleys',shot:'axle',request,host});
  const proof = run(root,'pulleys',request,{env:{FOLIO_REMOTION_ROOT:''}});
  checkWorkshopProof(proof,plan,{
    box:[636,764,876,836],marker:[882,782,918,818],leader:[876,799,882,801],
  });
});

test('04-E · refuse an old preview, unavailable tool or changed renderer without fallback',async t => {
  const {root} = await workshop(t);
  const env = {FOLIO_REMOTION_ROOT:''};
  const old = run(root,'gears',file('gears'),{status:3,pin:'0'.repeat(64),env});
  assert.equal(old.blockers[0].code,'STALE_PREVIEW');
  assert.equal(old.proofDigest,null);
  assert.equal(old.observed,undefined);
  const staleSheet = run(root,'gears',file('gears'),{flag:'--sheet',status:3,pin:'0'.repeat(64),env});
  assert.deepEqual(staleSheet,old);
  assert.equal(run(root,'gears',file('gears'),{pin:'PRIVATE',status:2,env}).code,'INVALID_INPUT');
  for (const missing of [{FOLIO_HYPERFRAMES_BIN:''},{HYPERFRAMES_BROWSER_PATH:''}]) {
    const other = run(root,'pulleys',file('pulleys'),{status:3,env:missing,flag:'--sheet'});
    assert.equal(other.blockers[0].code,'PROOF_UNAVAILABLE');
    assert.equal(other.proofDigest,null);
  }
  const path = join(root,'alternate.json'), hostFile = join(root,'disabled.json');
  const pin = resolveLook(root,{video:'gears',shot:'axle',request:file('gears'),host}).previewDigest;
  write(path,{...json(file('gears')),picture:'hyperframes'});
  assert.equal(run(root,'gears',path,{status:3,pin}).blockers[0].code,'STALE_PREVIEW');
  const current = resolveLook(root,{video:'gears',shot:'axle',request:path,host}).previewDigest;
  write(hostFile,{schemaVersion:1,available:['remotion']});
  assert.equal(run(root,'gears',path,{status:3,pin:current,hostFile}).blockers[0].code,'STALE_PREVIEW');
  write(path,{...json(file('gears')),picture:'blender'});
  assert.equal(run(root,'gears',path,{status:3,pin:current}).blockers[0].code,'STALE_PREVIEW');
  assert.equal(run(root,'gears',file('gears'),{status:3,env}).blockers[0].code,'PROOF_UNAVAILABLE');
});

for (const [picture,skip] of renderers) test('04-D · a moving point and changed clock drive the Short with '+picture,
  {skip}, async t => {
  const {root} = await workshop(t);
  const path = join(root,'PRIVATE-shot.json');
  const request = json(file('pulleys'));
  request.picture = picture;
  const cue = request.labels[0];
  delete cue.anchor;
  Object.assign(cue,{startFrame:2,endFrame:7,anchors:[[900,800],[893,800],[884,811],[873,812],[848,820]]});
  write(path,{...request,fps:24,frames:8});
  const p = run(root,'pulleys',path);
  assert.deepEqual(p.observed.boundaries.map(b=>b.frame),[1,2,6,7]);
  assert.equal(p.observed.width,1080);
  assert.equal(p.observed.height,1920);
  assert.equal(p.observed.fps,24);
  const [,first,last] = p.observed.boundaries;
  for (const [row,box] of [[first,[636,764,876,836]],[last,[584,784,824,856]]]) {
    row.box.forEach((edge,i)=>assert.ok(Math.abs(edge-box[i])<=1));
  }
});

test('04-D · a current preview cannot expand the private Workshop proof to unrelated material', async t => {
  const {root,library} = await workshop(t);
  const path = join(root,'PRIVATE-request.json');
  const request = json(file('gears'));
  const unsupported = () => run(root,'gears',path,{status:3,env:{FOLIO_REMOTION_ROOT:''}});
  for (const changes of [{fps:29.97},{frames:61},{scale:0.5},{labels:[{...request.labels[0],startFrame:0}]},
    {labels:[{...request.labels[0],text:'Test'}]}]) {
    write(path,{...request,...changes});
    assert.equal(unsupported().blockers[0].code,'UNSUPPORTED_PROOF');
  }
  write(path,request);
  writeFileSync(join(library,'DMSans-LICENSE.txt'),'PRIVATE');
  assert.equal(unsupported().blockers[0].code,'UNSUPPORTED_PROOF');
});

for (const [picture,skip] of renderers) test('04-E · font drift and cancellation protect the prior cut with '+picture,
  {skip,timeout:120000},async t => {
    const {root,library} = await workshop(t);
    const tmp = mkdtempSync(join(tmpdir(),'folio-proof-run-'));
    t.after(()=>rmSync(tmp,{recursive:true,force:true}));
    const request = join(root,'shot.json'), face = join(library,'DMSans.ttf'), original = readFileSync(face);
    write(request,{...json(file('gears')),picture});
    const prior = join(root,'prior.mp4');
    ff(['-f','lavfi','-i','testsrc2=s=160x90:r=30:d=1','-c:v','libx264','-preset','ultrafast',prior]);
    await registerStudioCut(root,readVideo(root,'gears'),{version:'v1',file:prior});
    const preview = resolveLook(root,{video:'gears',shot:'axle',request,host});
    const before = treeHash(root);
    for (const reason of ['PROOF_CANCELLED','STALE_PREVIEW']) {
      const child = spawn(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','prove-look',root,'gears',
        '--target','scene/axle','--request',request,'--host',host,'--preview',preview.previewDigest,'--json'],
        {env:{...process.env,TMPDIR:tmp},stdio:['ignore','pipe','pipe']});
      const closed = once(child,'close');
      let stdout='', stderr='';
      child.stdout.on('data',data=>{stdout+=data;});
      child.stderr.on('data',data=>{stderr+=data;});
      try {
        // Wait for the actual adapter to create its render project.
        let started = false;
        for (let i=0;i<1000 && child.exitCode===null;i++) {
          const name = readdirSync(tmp).find(n => n.startsWith('folio-look-'));
          if (name && existsSync(join(tmp,name)) && readdirSync(join(tmp,name)).some(f=>f.startsWith('.visual-'))) {
            started = true;
            break;
          }
          await wait(10);
        }
        assert.ok(started,stdout+stderr);
        if (reason==='PROOF_CANCELLED') child.kill('SIGTERM');
        else writeFileSync(face,'PRIVATE edit');
        assert.deepEqual(await closed,[3,null],stdout+stderr);
        const result = JSON.parse(stdout);
        assert.equal(result.blockers[0].code,reason);
        assert.equal(result.proofDigest,null);
        assert.equal(result.observed,undefined);
        assert.equal(stderr,'');
        assert.deepEqual(readdirSync(tmp),[]);
        if (reason==='STALE_PREVIEW') assert.equal(readFileSync(face,'utf8'),'PRIVATE edit');
      } finally {
        if (child.exitCode===null && child.signalCode===null) child.kill('SIGTERM');
        writeFileSync(face,original);
      }
      assert.equal(treeHash(root),before);
    }
  });

test('04-E · replacing a project before dispatch reports a proof blocker without printing a sheet',async t => {
  const {root} = await workshop(t);
  const source = `
    import {cpSync,renameSync} from 'node:fs';
    import {studioCli} from './src/studio-cli.mjs';
    const [root,...args] = process.argv.slice(1);
    const result = studioCli(['prove-look',root,...args]);
    renameSync(root,root+'-prior');
    cpSync(root+'-prior',root,{recursive:true});
    await result;`;
  t.after(()=>rmSync(root+'-prior',{recursive:true,force:true}));
  const result = spawnSync(process.execPath,['--input-type=module','-e',source,root,'gears','--target','scene/axle',
    '--request',file('gears'),'--host',host,'--preview','0'.repeat(64),'--sheet'],{cwd:ROOT,encoding:'utf8',timeout:12000});
  assert.equal(result.status,3);
  assert.equal(result.stdout,'');
  const blocked = JSON.parse(result.stderr);
  assert.equal(blocked.proofDigest,null);
  assert.equal(blocked.blockers[0].code,'STALE_PREVIEW');
});

test('04-E · replacing a staged input or changing its license blocks before dispatch',{skip:remotion},async t => {
  const {proveLook} = await import('../src/look-proof.mjs');
  const {root} = await workshop(t);
  const parent = mkdtempSync(join(tmpdir(),'folio-staging-')), previous = process.env.TMPDIR;
  t.after(()=>{
    if (previous===undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    rmSync(parent,{recursive:true,force:true});
  });
  process.env.TMPDIR = parent;
  const options = {video:'gears',shot:'axle',request:file('gears'),host};
  const plan = resolveLook(root,options);
  for (const item of ['layout.json',plan.assets.face.dependencies[0].sha256]) {
    let changed = false;
    function guard() {
      const dir = readdirSync(parent).find(name=>name.startsWith('folio-look-'));
      if (!dir || changed) return;
      const path = join(parent,dir,item);
      if (item==='layout.json') {
        renameSync(path,path+'.old');
        symlinkSync(path+'.old',path);
      } else writeFileSync(path,'PRIVATE');
      changed = true;
    }
    const {report,sheet} = await proveLook(root,options,plan.previewDigest,{guard,signal:new AbortController().signal});
    assert.ok(changed);
    assert.equal(report.blockers[0]?.code,'STALE_PREVIEW');
    assert.equal(sheet,undefined);
    assert.deepEqual(readdirSync(parent),[]);
  }
});

test('04-D · even a silent H.264 plate with the exact clock fails when the callout is missing',async t => {
  const {decodeLookPlate} = await import('../src/look-decode.mjs');
  const {inspectLookFrame} = await import('../src/look-pixels.mjs');
  const {root} = await workshop(t);
  const request = json(file('gears'));
  const path = join(root,'cue.json'), movie = join(root,'empty.mp4');
  write(path,{...request,frames:6,obstacles:[],labels:[{...request.labels[0],startFrame:1,endFrame:3}]});
  const plan = resolveLook(root,{video:'gears',shot:'axle',request:path,host});
  ff(['-f','lavfi','-i','color=c=0xfaf8ee:s=1920x1080:r=30','-frames:v','6','-c:v','libx264',movie]);
  await assert.rejects(decodeLookPlate(movie,plan,{inspect:inspectLookFrame}),error=>error.frame===1);
});

test('04-E · preserve a replaced plate and suppress the result after verification',{skip:remotion},async t => {
  const {proveLook} = await import('../src/look-proof.mjs');
  const {root} = await workshop(t);
  const parent = mkdtempSync(join(tmpdir(),'folio-replacement-')), previous = process.env.TMPDIR;
  t.after(()=>{
    if (previous===undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    rmSync(parent,{recursive:true,force:true});
  });
  process.env.TMPDIR = parent;
  const options = {video:'gears',shot:'axle',request:file('gears'),host};
  const plan = resolveLook(root,options);
  let replacement, seen = 0;
  function guard() {
    const dir = readdirSync(parent).find(name=>name.startsWith('folio-look-'));
    const file = join(parent,dir,'plate.mp4');
    if (existsSync(file) && ++seen === 2) {
      renameSync(file,file+'.old');
      writeFileSync(file,'other writer');
      replacement = file;
    }
  }
  const {report,sheet} = await proveLook(root,options,plan.previewDigest,{guard,signal:new AbortController().signal});
  assert.ok(replacement);
  assert.equal(report.proofDigest,null);
  assert.equal(sheet,undefined);
  assert.equal(report.blockers[0]?.code,'CLEANUP_FAILED');
  assert.equal(readFileSync(replacement,'utf8'),'other writer');
});

test('04-E · preserve an unexpected output even when the adapter never returned a plate',
  {skip:hyperframes},async t => {
    const {proveLook} = await import('../src/look-proof.mjs');
    const {root} = await workshop(t);
    const options = {video:'pulleys',shot:'axle',request:file('pulleys'),host};
    const plan = resolveLook(root,options);
    const previous = process.env.TMPDIR;
    t.after(()=>{
      if (previous===undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    });
    for (const link of [false,true]) {
      const parent = mkdtempSync(join(previous ?? tmpdir(),'folio-conflict-'));
      t.after(()=>rmSync(parent,{recursive:true,force:true}));
      process.env.TMPDIR = parent;
      let file;
      function guard() {
        if (file) return;
        const dir = readdirSync(parent).find(name=>name.startsWith('folio-look-'));
        file = join(parent,dir,'plate.mp4');
        if (link) symlinkSync('missing',file);
        else writeFileSync(file,'other writer');
      }
      const {report,sheet} = await proveLook(root,options,plan.previewDigest,{guard,signal:new AbortController().signal});
      assert.equal(report.proofDigest,null);
      assert.equal(sheet,undefined);
      assert.equal(report.blockers[0]?.code,'CLEANUP_FAILED');
      if (link) assert.equal(readlinkSync(file),'missing');
      else assert.equal(readFileSync(file,'utf8'),'other writer');
    }
  });
