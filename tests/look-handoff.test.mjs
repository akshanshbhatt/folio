import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonical,digest,json,ROOT,treeHash,write} from '../src/common.mjs';
import {changeStudio} from '../src/studio.mjs';
import {workshop} from './fixtures/identity.mjs';

function run(args,expected=0,env={}) {
  const r = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),...args,'--json'],
    {encoding:'utf8',env:{...process.env,...env},timeout:230000});
  assert.ifError(r.error);
  assert.equal(r.status,expected,r.stderr || r.stdout.slice(0,300));
  assert.equal(expected===2 ? r.stdout : r.stderr,'');
  assert.doesNotMatch(r.stdout+r.stderr,/PRIVATE|folio-identity-|\.jsx|\.ttf|\.html|\/Users\/|\/home\//);
  return JSON.parse(expected===2 ? r.stderr : r.stdout);
}

async function example(t) {
  const {root} = await workshop(t);
  const dir = mkdtempSync(join(tmpdir(),'PRIVATE-handoff-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const out = join(dir,'take'), reviews = join(dir,'reviews');
  mkdirSync(reviews,{mode:0o700});
  const host = join(ROOT,'examples/skills/workshop-host.json');
  const request = join(ROOT,'examples/looks/pulleys-readable.json');
  const args = ['studio','handoff-look',root,'pulleys','--target','scene/axle','--request',request,
    '--host',host,'--reviews',reviews,'--out',out];
  const approve = (plan,status=0,env={})=>run([...args,'--approve',plan.approvalDigest],status,env);
  return {root,dir,out,reviews,host,request,args,approve};
}

test('04-D · preflight lists missing picture and finish reviews without touching a project or output',async t=>{
  const {root,dir,out,args,request} = await example(t);
  const before = [treeHash(root),treeHash(dir)];
  const result = run(args,3);
  assert.equal(result.approvalDigest,null);
  assert.deepEqual(result.blockers.filter(b=>b.code==='METHOD_REVIEW_REQUIRED').map(b=>b.skill),
    ['folio-label-placement','folio-cut-check']);
  assert.equal(run([...args,'--approve','bad'],2).code,'INVALID_INPUT');
  assert.equal(run(args.slice(0,-2),2).code,'INVALID_INPUT');
  assert.equal(run(args.map(a=>a===out ? join(root,'PRIVATE') : a),2).code,'INVALID_OUTPUT');
  const original = args.map(a=>a===request ? join(ROOT,'examples/looks/pulleys.json') : a);
  assert.equal(run(original,3).blockers[0].code,'UNSUPPORTED_HANDOFF');
  assert.deepEqual([treeHash(root),treeHash(dir)],before);
});

test('04-E · a handed-off plate cannot silently replace a saved implementation or an unresolved scene',async t=>{
  const {root,args,out} = await example(t);
  for (const [base,shot] of [{renderer:'remotion'},{renderers:{hyperframes:{source:'PRIVATE'}}}].entries()) {
    await changeStudio(root,{action:'save',video:'pulleys',target:'scene/axle',base,status:'ready',
      outputs:{config:{shot}}});
    const before = treeHash(root);
    assert.equal(run(args,3).blockers[0].code,'SCENE_CONFLICT');
    assert.equal(treeHash(root),before);
    assert.equal(existsSync(out),false);
  }
});

test('04-E · a Script change makes a scene stale even when the saved Visual ideas version still matches',async t=>{
  const {root,args,out} = await example(t);
  for (const target of ['visuals','scene/axle','script']) {
    await changeStudio(root,{action:'save',video:'pulleys',target,base:0,status:'ready',outputs:{text:'PRIVATE'}});
  }
  assert.equal(run(args,3).blockers[0].code,'SCENE_NOT_READY');
  assert.equal(existsSync(out),false);
});

test('04-D/E/F · require independent reviews, a current approval and a verified real Workshop encode',{
  skip:process.env.FOLIO_HYPERFRAMES_BIN && process.env.HYPERFRAMES_BROWSER_PATH ? false :
    'Set FOLIO_HYPERFRAMES_BIN and HYPERFRAMES_BROWSER_PATH for a checked Workshop handoff',
},async t=>{
  const {root,dir,out,host,reviews,args,approve,request} = await example(t);
  const pair = join(dir,'pair'), source = join(pair,'proof.json'), editorial = join(pair,'editorial.json');
  const status = ()=>run(['skills','qualifications','--reviews',reviews,'--host',host]);
  function decide(id,operation,proofFile,withdraw=false) {
    const report = status();
    const {digest:pin} = [...report.skills,...report.operations].find(r=>r.id===id && r.operation===operation);
    return run(['skills','review',id,'--pin',pin,'--base',report.base,'--reviews',reviews,'--reviewer','tester',
      '--decision',withdraw?'retired':'qualified',...(operation ? ['--operation',operation] : []),
      ...(proofFile ? ['--proof',proofFile,'--proof-digest',json(proofFile).proofDigest] : []),
      ...(proofFile===source ? ['--editorial',editorial] : [])]);
  }
  run(['skills','prove','hyperframes','--operation','workshop-callout','--out',pair]);
  // Exercise the operator path in an isolated test history. No real editorial verdict.
  const checklist = json(editorial);
  for (const row of Object.values(checklist.checks)) {
    Object.assign(row,{phoneSize:true,normalSpeed:true,legibility:'pass',timing:'pass',stability:'pass'});
  }
  write(editorial,checklist);
  decide('folio-label-placement');
  decide('hyperframes','workshop-callout',source);
  decide('folio-cut-check');
  const blocked = run(args,3);
  assert.ok(blocked.blockers.some(b=>b.capability==='finish' && b.code==='OPERATION_PROOF_REQUIRED'));
  assert.ok(!existsSync(out));
  const proof = join(dir,'finish.json');
  write(proof,run(['skills','prove','ffmpeg','--operation','plate-check']));
  decide('ffmpeg','plate-check',proof);
  const plan = run(args);
  assert.ok(plan.approvalDigest);
  assert.equal(plan.sceneRevision,0);
  assert.equal(plan.placement.operations[0].operation,'workshop-callout');
  assert.equal(plan.finish.operations[0].operation,'plate-check');
  assert.deepEqual(run(args),plan);
  assert.ok(!existsSync(out));
  const other = args.map(a=>a===out ? join(dir,'other') : a);
  const redirected = run(other);
  assert.equal(redirected.renderDigest,plan.renderDigest);
  assert.notEqual(redirected.approvalDigest,plan.approvalDigest);
  assert.equal(approve(redirected,3).blockers[0].code,'STALE_HANDOFF');
  assert.equal(approve(plan,3,{FOLIO_HYPERFRAMES_BIN:''}).approvalDigest,null);
  await changeStudio(root,{action:'save',video:'pulleys',target:'scene/axle',base:0,status:'ready',
    outputs:{text:'PRIVATE instructions'}});
  assert.equal(approve(plan,3).blockers[0].code,'STALE_HANDOFF');
  assert.ok(!existsSync(out));
  const current = run(args);
  assert.equal(current.sceneRevision,1);
  assert.equal(current.renderDigest,plan.renderDigest);
  const before = [treeHash(root),treeHash(reviews)];
  const result = approve(current);
  assert.deepEqual(readdirSync(out).sort(),['plate.mp4','receipt.json']);
  const {receiptDigest,...receipt} = json(join(out,'receipt.json'));
  assert.deepEqual(result,{receiptDigest,...receipt});
  assert.equal(receiptDigest,digest('look-handoff-receipt-v1',canonical(receipt)));
  assert.equal(result.approvalDigest,current.approvalDigest);
  assert.equal(result.plateSha256,createHash('sha256').update(readFileSync(join(out,'plate.mp4'))).digest('hex'));
  assert.deepEqual(result.verification,{placement:'passed',finish:'passed'});
  assert.equal(result.finishEvidence.decodedFrames,48);
  assert.equal(result.finishPlanDigest,current.finish.planDigest);
  assert.deepEqual([treeHash(root),treeHash(reviews)],before);
  const kept = treeHash(out);
  assert.equal(approve(current,2).code,'INVALID_OUTPUT');
  const retry = run(other);
  // Withdraw a review between the final file write and receipt publication.
  const {handoffLook} = await import('../src/look-handoff.mjs');
  const late = join(dir,'late');
  const job = {video:'pulleys',shot:'axle',request,host,reviews,out:late};
  const {signal} = new AbortController();
  const pending = await handoffLook(root,job,{signal,guard(){}});
  let withdrawn = false;
  const interrupted = await handoffLook(root,{...job,approve:pending.approvalDigest},{signal,guard(){
    if (!withdrawn && existsSync(join(late,'plate.mp4'))) {
      withdrawn = true;
      decide('ffmpeg','plate-check',undefined,true);
    }
  }});
  assert.equal(withdrawn,true);
  assert.equal(interrupted.blockers[0].code,'STALE_HANDOFF');
  assert.deepEqual(readdirSync(late),['plate.mp4']);
  assert.ok(run([...other,'--approve',retry.approvalDigest],3).blockers.some(b=>b.code==='RETIRED'));
  assert.ok(!existsSync(join(dir,'other')));
  assert.equal(treeHash(out),kept);
});

test('04-E · never publish a receipt over a competing file or after a last-moment plate swap',async t=>{
  const {planPlateOutput} = await import('../src/workshop-output.mjs');
  const dir = mkdtempSync(join(tmpdir(),'PRIVATE-plate-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const bytes = Buffer.from('checked bytes');
  const row = {plateSha256:createHash('sha256').update(bytes).digest('hex')};
  for (const name of ['plate.mp4','receipt.json']) {
    const out = join(dir,name+'.test'), target = planPlateOutput(out);
    const other = planPlateOutput(out);
    assert.ok(!existsSync(out));
    const publish = target.reserve();
    assert.throws(other.reserve,{code:'INVALID_OUTPUT'});
    const file = join(out,name);
    assert.throws(()=>publish(bytes,row,()=>writeFileSync(file,'PRIVATE')),{code:'INVALID_OUTPUT'});
    assert.equal(readFileSync(file,'utf8'),'PRIVATE');
    if (name==='plate.mp4') assert.ok(!existsSync(join(out,'receipt.json')));
  }
});
