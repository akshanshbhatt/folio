import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ROOT,canonical,digest,json,treeHash} from '../src/common.mjs';
import {loadSkillFiles} from '../src/skill-files.mjs';
import {qualifications,reviewSelection} from '../src/skill-qualification.mjs';
import {appendReview} from '../src/skill-reviews.mjs';
import {createSkillIndex} from '../src/skill-index.mjs';
import {resolveSkills} from '../src/skill-plan.mjs';

const host = json(join(ROOT,'examples/skills/timing-host.json'));
const method = 'folio-timed-plate', operation = 'timed-plate';
const invalid = {code:'INVALID_REVIEWS'};
const timing = report => report.operations.filter(row => row.operation === operation);
const environment = id => ({
  adapterDigest:digest(id,'adapter'),fixtureDigest:digest(id,'fixture'),runtimeDigest:digest(id,'runtime'),
  platform:'linux',arch:'x64',node:'22.0.0',renderer:'1.2.3',
});

// Synthetic observations exercise the review boundary without running tools.
// The store writes authentic records, including intentionally bad decisions.
// The evaluator must validate their contents again before using them.
function decision(registry,id,change = () => {}) {
  const item = (id === method ? registry.skills : registry.guides).get(id);
  const target = {id,version:item.version,digest:item.digest};
  const proof = id === method ? null : {schemaVersion:1,guide:target,operation,test:'pulse-boundaries',
    result:'pass',observed:{fps:24,frames:24,boundaries:[false,true,true,false]},
    versions:{browser:'145.0.0',ffmpeg:'7.0',ffprobe:'7.0'},environment:environment(id)};
  const row = {target,operation:proof ? operation : null,reviewer:'local-reviewer',decision:'qualified',proof};
  change(row);
  if (row.proof) row.proof.proofDigest = digest('skill-proof-v1',canonical(row.proof));
  return row;
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'folio-evidence-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const dir = join(root,'reviews'), file = name => join(root,'pilot',name);
  mkdirSync(dir,{mode:0o700});
  for (const slot of ['operations.json',method,...host.available.map(id=>'guides/'+id)]) {
    cpSync(join(ROOT,'skills',slot),file(slot),{recursive:true});
  }
  // Keep this synthetic history limited to the two browser guides.
  const list = json(file('operations.json'));
  writeFileSync(file('operations.json'),JSON.stringify({...list,skills:[method],
    guides:list.guides.filter(g=>host.available.includes(g.id))}));
  const load = () => loadSkillFiles([file('operations.json')],{operations:true});
  const registry = load();
  let base = 'empty';
  async function add(id,change) {
    const row = decision(registry,id,change);
    base = (await appendReview(dir,base,row,() => {},() => {})).digest;
  }
  const status = (live = environment,inventory = host) => qualifications(load(),inventory,dir,live);
  return {dir,file,load,add,status};
}

test('03-E · a resident host must reload changed packages before reporting coverage or issuing a plan', async t => {
  const {dir,file,load,add} = fixture(t);
  await add(method);
  const registry = load(), index = createSkillIndex(registry,host);
  const request = {...json(join(ROOT,'examples/skills/timed-plate.json')),available:host.available};
  const stripped = {skills:registry.skills,guides:registry.guides};
  assert.throws(() => resolveSkills(stripped,request),{code:'INVALID_REGISTRY'});
  const stale = {code:'STALE_PIN'};
  for (const slot of ['guides/remotion/GUIDE.md',method+'/SKILL.md']) {
    const before = readFileSync(file(slot));
    writeFileSync(file(slot),before+'\nChanged.');
    assert.throws(() => qualifications(registry,host,dir),stale);
    assert.throws(() => index.coverage(dir),stale);
    assert.throws(() => resolveSkills(registry,request,{reviews:dir}),stale);
    writeFileSync(file(slot),before);
  }
  registry.skills.get(method).operations.picture = [];
  assert.throws(() => resolveSkills(registry,request,{reviews:dir}),stale);
});

test('03-E · coverage reads current host records and rejects a supplied status report', async t => {
  const {dir,load,add,status} = fixture(t);
  await add(method);
  await add('remotion');
  const index = createSkillIndex(load(),host);
  const fabricated = status();
  fabricated.operations.find(row => row.id === 'remotion').operation = 'unrelated';
  assert.throws(() => index.coverage(fabricated),invalid);
  const before = index.coverage(dir);
  await add(method,row => { row.decision = 'retired'; });
  assert.deepEqual(index.coverage(dir).counts,{gap:9,draft:1,covered:0});
  assert.ok(before.stages.find(s=>s.id==='scenes').skills.some(s=>s.id===method && !s.pending.includes('method-review')));
});

test('03-E · two required writers cannot count as a covered route after both reviews', async t => {
  const {dir,file,load} = fixture(t);
  const manifest = json(file('operations.json'));
  const root = 'second-writer';
  const parent = file(root);
  cpSync(file(method),parent,{recursive:true});
  writeFileSync(join(parent,'SKILL.md'),readFileSync(join(parent,'SKILL.md'),'utf8').replace(method,root));
  const skill = {...json(file(method+'/skill.json')),operations:{},toolGuides:{}};
  writeFileSync(file(method+'/skill.json'),JSON.stringify(skill));
  writeFileSync(join(parent,'skill.json'),JSON.stringify({...skill,id:root,requires:[method]}));
  writeFileSync(file('operations.json'),JSON.stringify({...manifest,skills:[root,method]}));
  const registry = load();
  let base = 'empty';
  for (const id of [method,root]) {
    const row = await reviewSelection(registry,{id,pin:registry.skills.get(id).digest,decision:'qualified',
      base,reviews:dir,reviewer:'editor'},load);
    base = row.digest;
  }
  const report = createSkillIndex(registry,host).coverage(dir);
  const scene = report.stages.find(s=>s.id==='scenes');
  assert.equal(scene.skills.find(s=>s.id===method).status,'covered');
  assert.equal(scene.skills.find(s=>s.id===root).status,'draft');
});

test('03-E · a changed guide or runtime input affects only its own proof and exact restoration recovers it', async t => {
  const {dir,file,add,status} = fixture(t);
  for (const id of [method,...host.available]) await add(id);
  const before = status(), saved = treeHash(dir);
  assert.deepEqual(timing(before).map(row => row.id),host.available.toSorted());
  assert.ok(timing(before).every(row => row.eligible && row.status === 'qualified'));
  const pending = before.operations.filter(row => row.operation === 'workshop-callout');
  assert.deepEqual(pending.map(row => row.id),host.available.toSorted());
  assert.ok(pending.every(row => !row.eligible && row.status === 'candidate'));
  assert.doesNotMatch(JSON.stringify(before),/local-reviewer|boundaries|runtimeDigest/);
  function check(report,expected) {
    const [other,affected] = timing(report);
    assert.equal(affected.id,'remotion');
    assert.equal(affected.eligible,false);
    assert.equal(affected.status,expected);
    assert.deepEqual(other,timing(before)[0]);
    assert.deepEqual(report.skills,before.skills);
  }
  const guide = file('guides/remotion/GUIDE.md'), original = readFileSync(guide);
  writeFileSync(guide,original+'\nUpdated guidance.\n');
  check(status(),'stale');
  writeFileSync(guide,original);
  const skill = file(method+'/SKILL.md'), text = readFileSync(skill);
  writeFileSync(skill,text+'\nUpdated method.\n');
  const changed = status();
  assert.equal(changed.skills[0].status,'stale');
  assert.deepEqual(changed.operations,before.operations);
  writeFileSync(skill,text);
  for (const key of ['adapterDigest','fixtureDigest','runtimeDigest']) {
    check(status(id => id === 'remotion' ? {...environment(id),[key]:digest('changed')} : environment(id)),'stale');
  }
  const missing = status(id => id === 'remotion' ? null : environment(id));
  check(missing,'qualified');
  assert.equal(timing(missing)[1].ready,false);
  const denied = status(environment,{available:['hyperframes']});
  check(denied,'qualified');
  assert.equal(timing(denied)[1].approved,false);
  assert.deepEqual(status(),before);
  assert.equal(treeHash(dir),saved);
});

test('04-D · a historical timing decision stays readable after a shared guide version change', async t => {
  const {dir,add,status} = fixture(t);
  await add('remotion',row => {
    row.target.version = '1.1.0';
    row.target.digest = digest('prior guide');
  });
  const before = treeHash(dir);
  const rows = status().operations.filter(row => row.id === 'remotion');
  assert.deepEqual(rows.map(row => [row.operation,row.status,row.eligible]),[
    ['timed-plate','stale',false],['workshop-callout','candidate',false],
  ]);
  assert.equal(treeHash(dir),before);
});

test('03-E · retirement survives replay attempts and conflicting history blocks all selections', async t => {
  const {dir,load,add,status} = fixture(t);
  await add('remotion');
  await add('remotion',row => { row.decision = 'retired'; row.proof = null; });
  const report = status(), {base} = report;
  const row = timing(report).find(item => item.id === 'remotion');
  assert.equal(row.status,'retired');
  assert.equal(row.eligible,false);
  await assert.rejects(reviewSelection(load(),{id:row.id,pin:row.digest,operation,decision:'qualified',
    base,reviews:dir,reviewer:'local-reviewer'},load),{code:'RETIRED'});
  assert.equal(status().base,base);
  await add('remotion');
  assert.throws(() => status(),invalid);
});

test('03-E · internal consistency cannot excuse a failing result, incorrect boundaries or mismatched target', async t => {
  for (const change of [
    row => { row.operation = 'workshop-callout'; },
    row => { row.proof.operation = 'workshop-callout'; },
    row => { row.proof.result = 'fail'; },
    row => { row.proof.observed.boundaries[1] = false; },
    row => { row.proof.guide = {...row.target,id:'hyperframes'}; },
    row => { row.proof.environment.runtimeDigest = 'missing'; },
  ]) {
    const {add,status} = fixture(t);
    await add('remotion',change);
    assert.throws(() => status(),invalid);
  }
});

test('03-E · an operation cannot qualify a different package version with the same digest', async t => {
  const {add,status} = fixture(t);
  await add('remotion',row => { row.target.version = '0.0.1'; });
  assert.throws(() => status(),invalid);
  // A later, well-formed observation cannot hide a conflicting old pin.
  await add('remotion');
  assert.throws(() => status(),invalid);
});
