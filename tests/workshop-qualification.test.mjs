import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {canonical,digest,json,ROOT,treeHash} from '../src/common.mjs';

const operation = 'workshop-callout';
const host = join(ROOT,'examples/skills/timing-host.json');
function run(args,status=0,env=process.env) {
  const r = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),...(args[0]==='motion' ? [] : ['skills']),...args,'--json'],
    {env,encoding:'utf8',timeout:215000});
  assert.ifError(r.error);
  assert.equal(r.status,status,r.stderr || r.stdout.slice(0,450));
  assert.doesNotMatch(r.stderr+r.stdout,/PRIVATE|folio-workshop-|\.mp4|\.ttf|\.jsx|\.html/);
  return JSON.parse(status===2 ? r.stderr : r.stdout);
}

test('04-D · Workshop routes have independent evidence and never inherit timing approval',t=>{
  const dir = mkdtempSync(join(tmpdir(),'folio-workshop-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const report = run(['qualifications','--reviews',dir]);
  const choices = report.operations.filter(o=>o.operation==='workshop-callout');
  assert.deepEqual(choices.map(o=>o.id),['hyperframes','remotion']);
  assert.ok(choices.every(o=>!o.eligible && o.status==='candidate'));
  const overridden = run(['qualifications','--reviews',dir],0,
    {...process.env,NAPI_RS_NATIVE_LIBRARY_PATH:join(dir,'PRIVATE')});
  assert.ok(overridden.operations.filter(o=>o.operation===operation).every(o=>!o.ready));
  assert.deepEqual(overridden.operations.filter(o=>o.operation!==operation),
    report.operations.filter(o=>o.operation!==operation));
});

test('04-E · refuse a missing, reused or misplaced private output before rendering',t=>{
  const dir = mkdtempSync(join(tmpdir(),'folio-workshop-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const out = join(dir,'PRIVATE');
  const args = ['prove','remotion','--operation',operation];
  const missing = {...process.env,FOLIO_REMOTION_ROOT:''};
  assert.equal(run(args,2,missing).code,'INVALID_INPUT');
  assert.equal(run(['prove','remotion','--operation','timed-plate','--out',out],2,missing).code,'INVALID_INPUT');
  assert.equal(run(['prove','blender','--operation',operation,'--out',out],2,missing).code,'UNKNOWN_OPERATION');
  assert.ok(!existsSync(out));
  mkdirSync(out);
  writeFileSync(join(out,'prior'),'keep');
  const before = treeHash(dir);
  assert.equal(run([...args,'--out',out],2).code,'INVALID_OUTPUT');
  assert.equal(treeHash(dir),before);
  const failed = join(dir,'absent');
  assert.equal(run([...args,'--out',failed],2,missing).code,'PROOF_FAILED');
  assert.deepEqual(readdirSync(failed),[]);
});

test('04-E · interrupt the real Workshop adapter before the pair becomes reviewable',{
  skip:process.env.FOLIO_HYPERFRAMES_BIN && process.env.HYPERFRAMES_BROWSER_PATH
    ? false : 'Set FOLIO_HYPERFRAMES_BIN and HYPERFRAMES_BROWSER_PATH to interrupt Workshop',
  timeout:45000,
},async t=>{
  const dir = mkdtempSync(join(tmpdir(),'folio-interrupt-')), out = join(dir,'PRIVATE');
  const child = spawn(process.execPath,[join(ROOT,'src/cli.mjs'),'skills','prove','hyperframes',
    '--operation',operation,'--out',out,'--json'],{env:{...process.env,TMPDIR:dir},stdio:['ignore','pipe','pipe']});
  const closed = once(child,'close');
  t.after(async()=>{
    if (child.exitCode===null && child.signalCode===null) child.kill('SIGTERM');
    await closed;
    rmSync(dir,{recursive:true,force:true});
  });
  let stdout='', stderr='', started=false;
  child.stdout.on('data',data=>{stdout+=data;});
  child.stderr.on('data',data=>{stderr+=data;});
  for (let i=0;i<1500 && child.exitCode===null;i++) {
    const name = readdirSync(dir).find(n=>n.startsWith('folio-look-'));
    if (name && readdirSync(join(dir,name)).some(s=>s.startsWith('.visual-'))) {
      started=true;
      break;
    }
    await wait(10);
  }
  assert.ok(started,stdout+stderr);
  child.kill('SIGTERM');
  assert.deepEqual(await closed,[2,null],stdout+stderr);
  assert.equal(stdout,'');
  assert.equal(JSON.parse(stderr).code,'PROOF_CANCELLED');
  assert.deepEqual(readdirSync(out),[]);
  assert.deepEqual(readdirSync(dir),['PRIVATE']);
});

for (const [tool,bin,browser] of [
  ['hyperframes','FOLIO_HYPERFRAMES_BIN','HYPERFRAMES_BROWSER_PATH'],
  ['remotion','FOLIO_REMOTION_ROOT','FOLIO_REMOTION_BROWSER_BIN'],
]) test('04-D/E/F · bind editorial review of both real plates to '+tool+' alone',
  {skip:process.env[bin] && process.env[browser] ? false : 'Set '+bin+' and '+browser+' for Workshop qualification'},t=>{
    const dir = mkdtempSync(join(tmpdir(),'folio-workshop-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const out = join(dir,'PRIVATE'), history = join(dir,'reviews');
    mkdirSync(history,{mode:0o700});
    const config = ['--host',host,'--reviews',history];
    const report = (env)=>run(['qualifications',...config],0,env);
    const proof = run(['prove',tool,'--operation',operation,'--out',out]);
    const source = join(out,'proof.json'), checklist = join(out,'editorial.json');
    assert.deepEqual(json(source),proof);
    assert.equal(proof.operation,operation);
    assert.equal(proof.guide.id,tool);
    assert.deepEqual(Object.keys(proof.observed).sort(),['gears','pulleys']);
    const editorial = json(checklist);
    for (const id of ['gears','pulleys']) {
      const shot = proof.observed[id];
      assert.equal(shot.frames,48);
      assert.equal(shot.fps,30);
      assert.deepEqual(shot.boundaries.map(r=>[r.frame,r.visible]),[[5,false],[6,true],[41,true],[42,false]]);
      for (const row of shot.boundaries.filter(r=>r.visible)) {
        assert.ok(row.inkPixels>3800 && row.inkPixels<5100);
        assert.ok(Math.abs(row.box[2]-row.box[0]-272)<=2);
        assert.ok(Math.abs(row.box[3]-row.box[1]-120)<=2);
      }
      assert.equal(editorial.checks[id].plateSha256,shot.plateSha256);
      assert.equal(editorial.checks[id].legibility,'pending');
    }
    assert.notDeepEqual(proof.observed.pulleys.boundaries[1].box,proof.observed.pulleys.boundaries[2].box);
    const first = report();
    assert.equal(first.base,'empty');
    const method = first.skills.find(s=>s.id==='folio-label-placement');
    const common = ['--reviews',history,'--decision','qualified','--reviewer','editor'];
    const methodArgs = ['review',method.id,...common,'--pin',method.digest];
    const toolArgs = ['review',tool,...common,'--pin',proof.guide.digest,'--base','empty','--operation',operation,
      '--proof',source,'--proof-digest',proof.proofDigest];
    const review = [...toolArgs,'--editorial',checklist];
    assert.equal(run(toolArgs,2).code,'EDITORIAL_REQUIRED');
    assert.equal(run(review,2).code,'EDITORIAL_REQUIRED');
    const save = () => writeFileSync(checklist,JSON.stringify(editorial));
    // Simulated reviewer input belongs exclusively to this disposable history.
    for (const row of Object.values(editorial.checks)) {
      Object.assign(row,{phoneSize:true,normalSpeed:true,legibility:'pass',timing:'pass',stability:'pass'});
    }
    const short = editorial.checks.pulleys;
    for (const change of [{timing:'fail'},{stability:'pending'},{legibility:'fail'},{phoneSize:false},
      {normalSpeed:false},{plateSha256:'f'.repeat(64)},{exceptions:['PRIVATE']}]) {
      const original = {...short};
      Object.assign(short,change);
      save();
      assert.equal(run(review,2).code,'EDITORIAL_REQUIRED');
      Object.assign(short,original);
    }
    save();
    const plate = join(out,'gears.mp4'), bytes = readFileSync(plate);
    writeFileSync(plate,'bad');
    assert.equal(run(review,2).code,'EDITORIAL_REQUIRED');
    writeFileSync(plate,bytes);
    const wrong = structuredClone(proof);
    wrong.observed.gears.boundaries[1].box[0]+=10;
    const {proofDigest,...body} = wrong;
    wrong.proofDigest = digest('skill-proof-v1',canonical(body));
    writeFileSync(source,JSON.stringify(wrong));
    assert.equal(run(review.map(arg=>arg===proofDigest ? wrong.proofDigest : arg),2).code,'INVALID_PROOF');
    writeFileSync(source,JSON.stringify(proof));
    assert.equal(run(toolArgs.map(arg=>arg===operation ? 'timed-plate' : arg),2).code,'INVALID_PROOF');
    const missing = {...process.env,[bin]:''};
    assert.equal(run(review,2,missing).code,'STALE_PROOF');
    assert.equal(report().base,'empty');
    const record = run(review);
    assert.equal(run(review,2).code,'STALE_BASE');
    const request = join(dir,'request.json');
    writeFileSync(request,JSON.stringify({stage:'scenes',requested:[method.id],
      inputs:['anchor','label','layout'],tools:{picture:tool}}));
    const plan = ['resolve','--operations','--request',request,...config];
    assert.equal(run(plan,3).blockers[0].code,'METHOD_REVIEW_REQUIRED');
    run([...methodArgs,'--base',record.digest]);
    const approved = run(plan);
    assert.ok(approved.planDigest);
    assert.deepEqual(approved.operations.map(o=>[o.guide,o.operation,o.proofDigest]),[[tool,operation,proofDigest]]);
    assert.deepEqual(report().operations.filter(o=>o.eligible).map(o=>o.operation),[operation]);
    assert.equal(run(plan,3,missing).planDigest,null);
    const catalog = run(['motion','tools',tool,operation,...config]);
    assert.equal(catalog.tools[0].qualification.operation,operation);
    assert.equal(catalog.tools[0].qualification.eligible,true);
    assert.equal(run(['motion','tools',tool,'timed-plate',...config]).tools[0].qualification.eligible,false);
    const before = report().base;
    rmSync(out,{recursive:true});
    assert.deepEqual(run(plan),approved);
    run(['review',tool,'--decision','retired','--operation',operation,'--pin',proof.guide.digest,
      '--base',before,'--reviews',history,'--reviewer','editor']);
    assert.equal(run(plan,3).blockers[0].code,'RETIRED');
  });
