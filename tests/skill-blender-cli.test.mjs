import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT,canonical,digest,treeHash} from '../src/common.mjs';

const method = 'folio-keyed-motion', operation = 'keyed-slider';
const missing = {FOLIO_BLENDER_BIN:'/absent/folio-blender'};
const example = name => join(ROOT,'examples/skills',name+'.json');
const prove = ['skills','prove','blender','--operation',operation];

function exercise(t) {
  const work = mkdtempSync(join(tmpdir(),'folio-slider-'));
  t.after(() => rmSync(work,{recursive:true,force:true}));
  const dir = join(work,'reviews');
  mkdirSync(dir,{mode:0o700});
  const config = ['--reviews',dir,'--host',example('blender-host')];
  const run = (args,expected = 0,env = {}) => {
    const {status,stdout,stderr} = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),...args,'--json'],
      {cwd:work,encoding:'utf8',env:{...process.env,...env}});
    assert.equal(status,expected,stderr || stdout);
    assert.equal(expected === 2 ? stdout : stderr,'');
    for (const path of [work,ROOT]) assert.ok(!(stdout+stderr).includes(path));
    return JSON.parse(expected === 2 ? stderr : stdout);
  };
  const report = env => run(['skills','qualifications',...config],0,env);
  const catalog = env => {
    const {tools} = run(['motion','tools','blender',operation,...config],0,env);
    assert.deepEqual(tools.map(tool => tool.name),['Blender']);
    assert.equal(tools[0].qualification.operation,operation);
    return tools[0].qualification;
  };
  const request = ['--request',example('keyed-motion')];
  const plan = ['skills','resolve','--operations',...request,...config];
  const approve = (row,base) => ['skills','review',row.id,'--reviews',dir,'--reviewer','editor',
    '--decision','qualified','--base',base,'--pin',row.digest,...(row.operation ? ['--operation',row.operation] : [])];
  return {work,dir,run,report,catalog,request,plan,approve};
}

test('03-D/E · keyed motion needs its own guide, review and Blender installation', t => {
  const {dir,run,report,catalog,request,plan} = exercise(t);
  const before = treeHash(dir);
  assert.equal(run(prove,2,missing).code,'PROOF_FAILED');
  assert.equal(run(['skills','prove','blender','--operation','timed-plate'],2).code,'UNKNOWN_OPERATION');
  assert.equal(run(['skills','prove','remotion','--operation',operation],2).code,'UNKNOWN_OPERATION');
  assert.equal(run(['skills','resolve',...request],2).code,'UNKNOWN_SKILL');
  const skill = run(['skills','show',method,'--operations']);
  assert.deepEqual(skill.inputs.toSorted(),['cues','scene']);
  assert.deepEqual(skill.outputs,['plate']);
  const row = report(missing).operations.find(o => o.id === 'blender');
  assert.equal(row.operation,operation);
  assert.equal(row.version,'1.0.0');
  assert.equal(row.status,'candidate');
  assert.equal(row.ready,false);
  assert.equal(catalog(missing).eligible,false);
  assert.equal(run(plan,3,missing).planDigest,null);
  assert.equal(treeHash(dir),before);
});

test('03-D/E · review the rendered slider and suspend only its route when Blender disappears', {
  skip: !process.env.FOLIO_BLENDER_BIN && 'Set FOLIO_BLENDER_BIN for the live slider review',
},t => {
  const {work,dir,run,report,catalog,plan,approve} = exercise(t);
  const proof = run(prove);
  assert.equal(proof.operation,operation);
  assert.equal(proof.test,'slider-trajectory');
  const {centers,control} = proof.observed;
  assert.equal(centers.length,24);
  assert.equal(control.length,24);
  assert.ok(centers[6] < centers[12] && centers[12] < centers[18]);
  assert.ok(control[7] > control[11] && control[11] > control[15]);
  assert.ok(Math.abs(control[15]-117) <= 5 && Math.abs(control[23]-control[15]) <= 1);

  const first = report(), guide = first.operations.find(row => row.id === 'blender');
  assert.equal(first.base,'empty');
  assert.equal(guide.eligible,false);
  const review = run(approve(first.skills.find(s => s.id === method),first.base));
  assert.equal(run(plan,3).planDigest,null);
  const path = join(work,'proof.json'), before = treeHash(dir);
  const submit = row => {
    writeFileSync(path,JSON.stringify(row));
    return [...approve(guide,review.digest),'--proof',path,'--proof-digest',row.proofDigest];
  };
  // These inputs have consistent digests. Neither demonstrates the keyed motion.
  const {proofDigest,...evidence} = proof;
  for (const bad of [
    {...evidence,observed:{...proof.observed,control:centers}},
    {...evidence,operation:'timed-plate',test:'pulse-boundaries',
      observed:{fps:24,frames:24,boundaries:[false,true,true,false]}},
  ]) {
    const changed = {...bad,proofDigest:digest('skill-proof-v1',canonical(bad))};
    assert.equal(run(submit(changed),2).code,'INVALID_PROOF');
  }
  assert.equal(run(submit(proof),2,missing).code,'STALE_PROOF');
  assert.equal(treeHash(dir),before);
  run(submit(proof));
  const result = run(plan);
  assert.ok(result.planDigest);
  assert.deepEqual(result.guides.map(g => g.id),['blender']);
  assert.deepEqual(result.operations.map(o => [o.operation,o.proofDigest]),[[operation,proofDigest]]);
  assert.equal(catalog().eligible,true);
  const unavailable = run(plan,3,missing);
  assert.equal(unavailable.planDigest,null);
  assert.deepEqual(unavailable.blockers.map(b => b.code),['TOOL_UNAVAILABLE']);
  assert.equal(catalog(missing).eligible,false);
  assert.deepEqual(run(plan),result);
});
