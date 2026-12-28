import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ROOT,json,treeHash} from '../src/common.mjs';
import {loadSkillFiles} from '../src/skill-files.mjs';
import {resolveSkills} from '../src/skill-plan.mjs';

const method = 'folio-timed-plate';
const byId = (rows,id,operation) => rows.find(row=>row.id===id && row.operation===operation);
const guide = 'remotion', operation = 'timed-plate';
const example = name => join(ROOT,'examples/skills',name+'.json');
function exercise(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-qualify-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const history = join(dir,'reviews');
  mkdirSync(history,{mode:0o700});
  const review = ['--reviews',history];
  const config = [...review,'--host',example('timing-host')];
  const run = (args,expected = 0,env = {}) => {
    const {status,stdout,stderr} = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),...args,'--json'],
      {cwd:dir,encoding:'utf8',env:{...process.env,...env}});
    assert.equal(status,expected,stderr || stdout);
    assert.equal(expected === 2 ? stdout : stderr,'');
    for (const path of [ROOT,dir]) assert.ok(!(stdout+stderr).includes(path));
    return JSON.parse(expected === 2 ? stderr : stdout);
  };
  const report = env => run(['skills','qualifications',...config],0,env);
  const plan = ['skills','resolve','--operations','--request',example('timed-plate'),...config];
  const submit = (row,base,decision = 'qualified') => ['skills','review',row.id,...review,
    '--pin',row.digest,'--base',base,'--decision',decision,'--reviewer','editor',
    ...(row.operation ? ['--operation',row.operation] : [])];
  return {dir,history,review,config,run,report,plan,submit};
}

test('03-E · the documented pilot keeps reviews separate from dry runs and requires a named route', t => {
  const {dir,history,review,config,run,report,plan,submit} = exercise(t);
  const before = treeHash(dir);
  assert.deepEqual(run(['skills','check','--operations']),{skills:4,guides:4});
  const first = report();
  assert.equal(first.base,'empty');
  assert.deepEqual(first.skills.map(s=>s.id),['folio-cut-check','folio-keyed-motion','folio-label-placement',method]);
  assert.deepEqual(first.operations.map(o=>[o.id,o.operation]),[
    ['blender','keyed-slider'],['ffmpeg','plate-check'],['hyperframes',operation],['hyperframes','workshop-callout'],
    ['remotion',operation],['remotion','workshop-callout'],
  ]);
  assert.ok([...first.skills,...first.operations].every(row=>row.status==='candidate'));
  const blocked = run(plan,3);
  assert.equal(blocked.planDigest,null);
  assert.ok(blocked.blockers.some(row=>row.code==='METHOD_REVIEW_REQUIRED'));
  const preview = run(['skills','coverage','--operations',...config]);
  assert.deepEqual(preview.counts,{gap:8,draft:2,covered:0});
  assert.equal(treeHash(dir),before);
  const approve = submit(byId(first.skills,method),first.base);
  const record = run(approve);
  assert.equal(record.revision,1);
  assert.equal(run(approve,2).code,'STALE_BASE');
  const second = report();
  assert.equal(second.base,record.digest);
  assert.equal(byId(second.skills,method).status,'qualified');
  assert.deepEqual(run(['skills','coverage','--operations',...config]).stages.find(s=>s.id==='scenes')
    .skills.find(s=>s.id===method).pending,['operation-proof']);
  const unchanged = treeHash(history);
  const row = byId(second.operations,guide,operation);
  run(submit(row,second.base),2);
  run([...submit(row,second.base),'--proof','missing.json','--proof-digest',row.digest],2);
  run(['skills','prove',guide,'--operation','label-placement'],2);
  run(['skills','prove','other','--operation',operation],2);
  run(['skills','resolve','--request',example('gears'),...review],2);
  run(['skills','resolve','--operations','--request',example('timed-plate')],2);
  const request = join(dir,'untrusted.json');
  writeFileSync(request,JSON.stringify({...json(example('timed-plate')),tools:{}}));
  assert.ok(run(['skills','resolve','--operations','--request',request,...config],3)
    .blockers.some(b=>b.code==='TOOL_CHOICE_REQUIRED'));
  writeFileSync(request,JSON.stringify({...json(example('timed-plate')),reviews:history}));
  run(['skills','resolve','--operations','--request',request,...config],2);
  assert.equal(treeHash(history),unchanged);
  run(submit(byId(first.skills,method),second.base,'retired'));
  assert.equal(byId(report().skills,method).status,'retired');
  assert.equal(run(submit(byId(first.skills,method),report().base),2).code,'RETIRED');
  assert.equal(run(plan,3).planDigest,null);
});

test('03-E · missing runtime or unreviewed catalog entry never becomes a qualified route', t => {
  const {config,report,run,plan} = exercise(t);
  const env = {FOLIO_REMOTION_ROOT:'/absent/folio-proof-runtime'};
  const row = byId(report(env).operations,guide,operation);
  assert.equal(row.ready,false);
  assert.equal(row.eligible,false);
  assert.equal(run(plan,3,env).planDigest,null);
  const tool = run(['motion','tools','remotion',...config],0,env).tools.find(x=>x.name==='Remotion');
  assert.equal(tool.handoff,'renderer-output');
  assert.equal(tool.qualification.eligible,false);
  assert.equal(tool.qualification.conflict,true);
});

test('03-D/E · prove and review a real plate before catalog or plan use', {
  skip: !process.env.FOLIO_REMOTION_ROOT || !process.env.FOLIO_REMOTION_BROWSER_BIN
    ? 'Set the Remotion runtime and browser for the live review walkthrough' : false,
},t => {
  const {dir,history,report,run,config,plan,submit} = exercise(t);
  const proof = run(['skills','prove',guide,'--operation',operation]);
  assert.deepEqual(proof.observed.boundaries,[false,true,true,false]);
  const first = report();
  assert.equal(first.base,'empty');
  const row = byId(first.operations,guide,operation), path = join(dir,'proof.json');
  run(submit(byId(first.skills,method),first.base));
  const args = [...submit(row,report().base),'--proof',path,'--proof-digest',proof.proofDigest];
  writeFileSync(path,JSON.stringify({...proof,result:'fail'}));
  run(args,2);
  writeFileSync(path,JSON.stringify(proof).replace('"fps":24','"fps":24.0000000000000001'));
  assert.equal(run(args,2).code,'INVALID_PROOF');
  writeFileSync(path,JSON.stringify(proof));
  run([...args.slice(0,-1),row.digest],2);
  run(args,2,{FOLIO_REMOTION_ROOT:'/absent/runtime'});
  run(args);
  const workshop = byId(report().operations,guide,'workshop-callout');
  assert.equal(workshop.status,'candidate');
  assert.equal(workshop.eligible,false);
  const result = run(plan);
  assert.equal(result.schemaVersion,2);
  assert.ok(result.planDigest);
  assert.equal(result.operations[0].proofDigest,proof.proofDigest);
  assert.deepEqual(run(['skills','coverage','--operations',...config]).counts,{gap:8,draft:1,covered:1});
  const search = run(['motion','tools','remotion','direct-adapter',...config]);
  assert.equal(search.tools[0].handoff,'direct-adapter');
  assert.equal(search.tools[0].catalogHandoff,'renderer-output');
  assert.equal(search.tools[0].qualification.conflict,true);
  const missing = {FOLIO_REMOTION_BROWSER_BIN:'/absent/browser'};
  assert.equal(byId(report(missing).operations,guide,operation).status,'qualified');
  assert.equal(run(plan,3,missing).planDigest,null);
  assert.deepEqual(run(plan),result);
  // Exercise a real guide edit without touching the installed registry.
  const root = join(dir,'pilot');
  for (const slot of ['operations.json',method,'folio-cut-check','folio-keyed-motion','folio-label-placement','guides']) {
    cpSync(join(ROOT,'skills',slot),join(root,slot),{recursive:true});
  }
  const local = () => loadSkillFiles([join(root,'operations.json')],{operations:true});
  const request = {...json(example('timed-plate')),available:['hyperframes','remotion']};
  assert.deepEqual(resolveSkills(local(),request,{reviews:history}),result);
  writeFileSync(join(root,'guides/remotion/GUIDE.md'),'Changed instructions.');
  const stale = resolveSkills(local(),request,{reviews:history});
  assert.equal(stale.planDigest,null);
  assert.deepEqual(stale.blockers.map(b => b.code),['STALE_PROOF']);
  assert.deepEqual(stale.guides.map(g => g.id),[guide]);
  run(submit(byId(first.operations,'hyperframes',operation),report().base,'retired'));
  assert.deepEqual(run(plan),result);
  run(submit(row,report().base,'retired'));
  assert.equal(run(plan,3).planDigest,null);
});
