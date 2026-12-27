import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ROOT,canonical,digest,json,treeHash} from '../src/common.mjs';
import {loadSkillFiles} from '../src/skill-files.mjs';
import {qualifications,reviewSelection} from '../src/skill-qualification.mjs';
import {appendReview} from '../src/skill-reviews.mjs';

const host = json(join(ROOT,'examples/skills/timing-host.json'));
const method = 'folio-timed-plate', operation = 'timed-plate';
const invalid = {code:'INVALID_REVIEWS'};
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

test('03-E · a changed guide or runtime input affects only its own proof and exact restoration recovers it', async t => {
  const {dir,file,add,status} = fixture(t);
  for (const id of [method,...host.available]) await add(id);
  const before = status(), saved = treeHash(dir);
  assert.ok(before.operations.every(row => row.eligible && row.status === 'qualified'));
  assert.doesNotMatch(JSON.stringify(before),/local-reviewer|boundaries|runtimeDigest/);
  function check(report,expected) {
    const [other,affected] = report.operations;
    assert.equal(affected.id,'remotion');
    assert.equal(affected.eligible,false);
    assert.equal(affected.status,expected);
    assert.deepEqual(other,before.operations[0]);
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
  assert.equal(missing.operations[1].ready,false);
  const denied = status(environment,{available:['hyperframes']});
  check(denied,'qualified');
  assert.equal(denied.operations[1].approved,false);
  assert.deepEqual(status(),before);
  assert.equal(treeHash(dir),saved);
});

test('03-E · retirement survives replay attempts and conflicting history blocks all selections', async t => {
  const {dir,load,add,status} = fixture(t);
  await add('remotion');
  await add('remotion',row => { row.decision = 'retired'; row.proof = null; });
  const {base,operations} = status();
  const row = operations.find(item => item.id === 'remotion');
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
