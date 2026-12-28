import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonical,digest,ROOT,treeHash} from '../src/common.mjs';

const operation = 'plate-check', method = 'folio-cut-check';
const clock = {width:160,height:90,fps:30,frames:6};
const expected = {...clock,codec:'h264',pixelFormat:'yuv420p',silent:true,squarePixels:true,decodedFrames:6};
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'PRIVATE-finish-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const history = join(dir,'reviews'), host = join(dir,'host.json');
  mkdirSync(history,{mode:0o700});
  writeFileSync(host,JSON.stringify({schemaVersion:1,available:['ffmpeg']}));
  const run = (args,status=0,env={})=>{
    const r = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),...args,'--json'],
      {env:{...process.env,TMPDIR:dir,...env},encoding:'utf8',timeout:30000});
    assert.ifError(r.error);
    assert.equal(r.status,status,r.stderr || r.stdout);
    assert.doesNotMatch(r.stderr+r.stdout,/PRIVATE|\.mp4|folio-finish-/);
    return JSON.parse(status===2 ? r.stderr : r.stdout);
  };
  return {dir,run,history,config:['--host',host,'--reviews',history]};
}

test('04-D · the finish route needs its own proof, method, installed tools and local reviews',t=>{
  const {dir,run,history,config} = fixture(t);
  const report = env=>run(['skills','qualifications',...config],0,env);
  const state = report();
  const guide = state.operations.find(row=>row.id==='ffmpeg');
  assert.equal(guide?.operation,operation);
  assert.equal(guide.capability,'finish');
  assert.ok(guide.ready && !guide.eligible);
  const skill = state.skills.find(row=>row.id===method);
  const request = join(dir,'request.json');
  writeFileSync(request,JSON.stringify({stage:'scenes',inputs:['plate'],requested:[method],tools:{finish:'ffmpeg'}}));
  const plan = ['skills','resolve','--operations','--request',request,...config];
  assert.deepEqual(run(plan,3).blockers.map(b=>b.code),['METHOD_REVIEW_REQUIRED','OPERATION_PROOF_REQUIRED']);
  const prove = ['skills','prove','ffmpeg','--operation',operation];
  const missing = {PATH:dir};
  assert.equal(report(missing).operations.find(row=>row.id==='ffmpeg').ready,false);
  assert.equal(run(prove,2,missing).code,'PROOF_FAILED');
  const before = treeHash(dir);
  const proof = run(prove);
  assert.equal(treeHash(dir),before);
  assert.deepEqual(proof.observed.plate,expected);
  assert.deepEqual(proof.observed.rejected,['wrong-count','wrong-chroma']);
  assert.deepEqual(Object.keys(proof.versions).sort(),['ffmpeg','ffprobe']);
  const review = (target,base)=>['skills','review',target.id,'--reviews',history,'--base',base,'--pin',target.digest,
    '--reviewer','editor','--decision','qualified',...(target.operation ? ['--operation',operation] : [])];
  const args = review(guide,'empty'), file = join(dir,'proof.json');
  assert.equal(run(args,2).code,'INVALID_PROOF');
  const approve = input=>{
    writeFileSync(file,JSON.stringify(input));
    return [...args,'--proof',file,'--proof-digest',input.proofDigest];
  };
  const {proofDigest,...body} = structuredClone(proof);
  body.observed.plate.decodedFrames--;
  assert.equal(run(approve({...body,proofDigest:digest('skill-proof-v1',canonical(body))}),2).code,'INVALID_PROOF');
  assert.equal(run(approve(proof),2,missing).code,'STALE_PROOF');
  assert.deepEqual(readdirSync(history),[]);
  const first = run(approve(proof));
  assert.equal(run(plan,3).blockers[0].code,'METHOD_REVIEW_REQUIRED');
  const second = run(review(skill,first.digest));
  const result = run(plan);
  assert.ok(result.planDigest);
  assert.deepEqual(result.operations.map(o=>[o.capability,o.guide,o.operation,o.proofDigest]),[['finish','ffmpeg',operation,proofDigest]]);
  assert.equal(run(plan,3,missing).planDigest,null);
  const [tool] = run(['motion','tools','ffmpeg',operation,...config]).tools;
  assert.equal(tool.qualification.eligible,true);
  assert.match(tool.usage,/silent/);
  run(review(guide,second.digest).map(arg=>arg==='qualified' ? 'retired' : arg));
  assert.equal(run(plan,3).blockers[0].code,'RETIRED');
});

test('04-D · validate actual H.264 bytes, clock, chroma, dimensions and stream count before handoff',async t=>{
  const {checkFinish} = await import('../src/skill-finish.mjs');
  const {dir} = fixture(t);
  const env = {PATH:process.env.PATH,HOME:dir,TMPDIR:dir};
  function render(name,settings=[],audio=false) {
    const path = join(dir,name+'.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=30:d=0.2',
      ...(audio ? ['-f','lavfi','-i','anullsrc=d=0.2','-c:a','aac'] : []),
      '-threads','1','-c:v','libx264',...settings,path],{env,timeout:15000});
    return path;
  }
  const good = render('clean');
  assert.deepEqual(checkFinish(good,clock,env),expected);
  const invalid = e=>!e.message.includes('PRIVATE') && /plate/.test(e.message);
  for (const change of [{width:158},{height:92},{fps:15},{frames:5},{fps:0},{frames:6.5}]) {
    assert.throws(()=>checkFinish(good,{...clock,...change},env),invalid);
  }
  for (const path of [render('audio',[],true),render('chroma',['-pix_fmt','yuv444p']),
    render('stretch',['-vf','setsar=2/1']), render('codec',['-c:v','mpeg4']),
    render('irregular',['-vf',"settb=1/60,setpts=2*N+eq(N\\,3)",'-enc_time_base','1:60','-fps_mode','passthrough']),
    join(dir,'absent.mp4')]) {
    assert.throws(()=>checkFinish(path,clock,env),invalid,path);
  }
  writeFileSync(good,'PRIVATE');
  assert.throws(()=>checkFinish(good,clock,env),invalid);
});

test('04-D · a probe crash cannot certify rejection of the chroma control',t=>{
  const {dir,run,history} = fixture(t);
  writeFileSync(join(dir,'ffprobe'),`#!${process.execPath}
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args.some(s=>s.includes('pix_fmt')) && args.some(s=>s.endsWith('yuv444p.mp4'))) process.exit(2);
process.env.PATH = process.env.PATH.split(':').slice(1).join(':');
process.exit(spawnSync('ffprobe',args,{stdio:'inherit'}).status ?? 1);
`,{mode:0o700});
  const proof = ['skills','prove','ffmpeg','--operation',operation];
  assert.equal(run(proof,2,{PATH:dir+':'+process.env.PATH}).code,'PROOF_FAILED');
  assert.deepEqual(readdirSync(history),[]);
});
