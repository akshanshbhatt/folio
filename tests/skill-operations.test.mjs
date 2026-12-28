import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest, json, ROOT, treeHash} from '../src/common.mjs';
import {loadSkillFiles} from '../src/skill-files.mjs';
import {operationSpec} from '../src/skill-operation-specs.mjs';

const skill = 'folio-timed-plate';
const keyed = 'folio-keyed-motion';
const placement = 'folio-label-placement';
const guides = ['hyperframes','remotion'];
const adapters = ['blender','ffmpeg',...guides];
const legacy = join(ROOT,'skills/registry.json');
const pilot = join(ROOT,'skills/operations.json');
const load = (...files) => loadSkillFiles(files,{operations:true});
const invalid = {code:'INVALID_REGISTRY'};
const hash = (directory,names) => digest(names.map(name => [name,digest(readFileSync(join(directory,name)))]));

test('03-E · an ordinary reading registry cannot stand in for operation bindings', () => {
  assert.throws(() => load(legacy),invalid);
  assert.throws(() => loadSkillFiles([pilot]),invalid);
  assert.throws(() => load(pilot,legacy),invalid);
});

test('03-E · adapter contracts are immutable and selected by exact guide ID', () => {
  const {guides} = load(pilot);
  for (const id of adapters) {
    const list = guides.get(id).operations;
    assert.deepEqual(operationSpec(id),list[0]);
    for (const candidate of list) {
      const spec = operationSpec(id,candidate.id);
      assert.deepEqual(spec,candidate);
      assert.ok(Object.isFrozen(spec));
      assert.ok(Object.isFrozen(spec.requirements));
    }
    for (const op of [undefined,null,'unknown','constructor',['timed-plate'],['keyed-slider']]) {
      assert.equal(operationSpec(id,op),undefined);
    }
  }
  for (const id of ['constructor','toString','unknown','Blender','timed-plate',['blender']]) {
    assert.equal(operationSpec(id),undefined);
  }
});

test('03-D/E · only the operation registry pins both guide files and exposes explicit bindings', () => {
  const current = load(pilot), original = loadSkillFiles([legacy]);
  assert.equal(current.operations,true);
  assert.deepEqual([...current.skills.keys()].sort(),['folio-cut-check',keyed,placement,skill]);
  assert.deepEqual([...current.guides.keys()].sort(),adapters);
  const method = current.skills.get(skill);
  assert.deepEqual(method.toolGuides,{picture:guides});
  assert.deepEqual(method.operations,{picture:['timed-plate']});
  assert.equal(method.digest,hash(join(ROOT,'skills',skill),['SKILL.md','references/example.md','skill.json']));
  for (const id of guides) {
    const dir = join(ROOT,'skills/guides',id);
    assert.deepEqual(original.guides.get(id),{id,version:'1.0.0',digest:hash(dir,['GUIDE.md'])});
    assert.deepEqual(current.guides.get(id),{
      id,version:'1.2.0',digest:hash(dir,['GUIDE.md','guide.json']),
      operations:[{id:'timed-plate',capability:'picture',handoff:'direct-adapter',
        requirements:[id,'chromium'],test:'pulse-boundaries'},
        {id:'workshop-callout',capability:'picture',handoff:'direct-adapter',
          requirements:[id,'chromium','ffmpeg','ffprobe'],test:'workshop-placement'}],
    });
  }
});

test('03-D/E · keying motion in Blender has its own method, fixture and guide pin', () => {
  const current = load(pilot), original = loadSkillFiles([legacy]);
  assert.equal(original.guides.has('blender'),false);
  assert.equal(original.skills.has(keyed),false);
  const method = current.skills.get(keyed);
  assert.ok(method);
  assert.equal(method.version,'1.0.0');
  assert.deepEqual(method.stages,['scenes']);
  assert.deepEqual(method.inputs,['scene','cues']);
  assert.deepEqual(method.outputs,['plate']);
  assert.deepEqual(method.toolGuides,{picture:['blender']});
  assert.deepEqual(method.operations,{picture:['keyed-slider']});
  assert.equal(method.digest,hash(join(ROOT,'skills',keyed),['SKILL.md','references/example.md','skill.json']));
  assert.deepEqual(current.guides.get('blender'),{
    id:'blender',version:'1.0.0',digest:hash(join(ROOT,'skills/guides/blender'),['GUIDE.md','guide.json']),
    operations:[{id:'keyed-slider',capability:'picture',handoff:'direct-adapter',
      requirements:['blender','ffmpeg','ffprobe'],test:'slider-trajectory'}],
  });
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'folio-skill-operations-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const file = slot => join(root,slot);
  for (const slot of ['operations.json',skill,keyed,placement,'folio-cut-check',...adapters.map(id => 'guides/'+id)]) {
    cpSync(join(ROOT,'skills',slot),file(slot),{recursive:true});
  }
  const put = (slot,data) => writeFileSync(file(slot),typeof data === 'string' ? data : JSON.stringify(data));
  const read = () => load(file('operations.json'));
  return {root,file,put,read};
}

test('04-D · placement shares its reference while preserving the reading-only package pin', t => {
  const current = load(pilot), reading = loadSkillFiles([legacy]);
  const dir = join(ROOT,'skills',placement);
  const method = current.skills.get(placement);
  assert.equal(method?.version,'2.0.0');
  assert.deepEqual(method.stages,['scenes']);
  assert.deepEqual(method.inputs,['anchor','label','layout']);
  assert.deepEqual(method.outputs,['label-box']);
  assert.deepEqual(method.toolGuides,{picture:guides});
  assert.deepEqual(method.operations,{picture:['workshop-callout']});
  assert.equal(method.digest,hash(dir,['SKILL.md','references/example.md','skill.v2.json']));
  assert.equal(reading.skills.get(placement).digest,hash(dir,['SKILL.md','references/example.md','skill.json']));
  assert.equal(current.readExample(placement),reading.readExample(placement));
  assert.equal(operationSpec('blender','workshop-callout'),undefined);
  const {file,put,read} = fixture(t);
  const loaded = read(), slot = placement+'/skill.v2.json';
  put(placement+'/skill.json','unrelated');
  assert.equal(loaded.readExample(placement),reading.readExample(placement));
  put(slot,readFileSync(file(slot),'utf8')+'\n');
  assert.throws(() => loaded.readExample(placement),{code:'STALE_PIN'});
  renameSync(file(slot),file('removed.json'));
  assert.throws(read,invalid);
  symlinkSync(file('removed.json'),file(slot));
  assert.throws(read,invalid);
});

test('04-D · a browser guide cannot drop, duplicate or mislabel its placement check', t => {
  const {file,put,read} = fixture(t);
  for (const id of guides) {
    const slot = 'guides/'+id+'/guide.json', guide = json(file(slot));
    const [timing,workshop] = guide.operations;
    for (const operations of [[timing],[workshop],[timing,timing],[workshop,workshop],
      [timing,{...workshop,test:timing.test}],[timing,{...workshop,requirements:timing.requirements}],
      [timing,{...workshop,command:'PRIVATE'}]]) {
      put(slot,{...guide,operations});
      assert.throws(read,invalid);
    }
    put(slot,guide);
  }
  assert.doesNotThrow(read);
});

test('03-E · changing either guide file changes that pin only, independent of adjacent files', t => {
  const {root,file,put,read} = fixture(t);
  const before = read();
  put('guides/remotion/extra.json','PRIVATE');
  const snapshot = treeHash(root);
  assert.deepEqual(read().guides,before.guides);
  assert.equal(treeHash(root),snapshot);
  for (const id of adapters) for (const name of ['GUIDE.md','guide.json']) {
    const slot = 'guides/'+id+'/'+name, original = readFileSync(file(slot),'utf8');
    put(slot,original+'\n');
    const after = read();
    assert.notEqual(after.guides.get(id).digest,before.guides.get(id).digest);
    for (const other of adapters) {
      if (other !== id) assert.deepEqual(after.guides.get(other),before.guides.get(other));
    }
    assert.deepEqual(after.skills,before.skills);
    put(slot,original);
  }
});

test('03-D/E · a browser reveal cannot qualify the slider or borrow its setup', t => {
  const {file,put,read} = fixture(t);
  const slot = 'guides/blender/guide.json', guide = json(file(slot)), [operation] = guide.operations;
  const browserSlot = 'guides/remotion/guide.json', browser = json(file(browserSlot));
  for (const candidate of [browser.operations[0],{...operation,test:'pulse-boundaries'},
    {...operation,id:'timed-plate'},{...operation,requirements:['blender','chromium']},
    {...operation,requirements:['blender','ffmpeg']},{...operation,command:'PRIVATE'}]) {
    put(slot,{...guide,operations:[candidate]});
    assert.throws(read,{...invalid,message:/blender\/guide\.json/});
  }
  put(slot,guide);
  put(browserSlot,{...browser,operations:guide.operations});
  assert.throws(read,{...invalid,message:/remotion\/guide\.json/});
  put(browserSlot,browser);
  for (const [id,other] of [[keyed,skill],[skill,keyed]]) {
    const path = id+'/skill.json', method = json(file(path)), alt = json(file(other+'/skill.json'));
    put(path,{...method,operations:alt.operations});
    assert.throws(read,invalid);
    put(path,{...method,toolGuides:{picture:[...method.toolGuides.picture,...alt.toolGuides.picture]}});
    assert.throws(read,invalid);
    put(path,method);
  }
  assert.doesNotThrow(read);
});

test('03-E · resolve bindings across explicit lists and preserve reading pins if the sidecar disappears', t => {
  const {file,put,read} = fixture(t);
  const registry = json(file('operations.json')), baseline = read();
  put('operations.json',{...registry,guides:[]});
  put('guides.json',{...registry,skills:[]});
  assert.throws(read,invalid);
  const combined = load(file('operations.json'),file('guides.json'));
  assert.deepEqual(combined.skills,baseline.skills);
  assert.deepEqual(combined.guides,baseline.guides);
  const original = loadSkillFiles([legacy]);
  put('reading.json',{schemaVersion:1,skills:[],guides:guides.map(id => ({id,version:'1.0.0'}))});
  rmSync(file('guides/remotion/guide.json'));
  assert.throws(() => load(file('guides.json'),file('operations.json')),invalid);
  const reading = loadSkillFiles([file('reading.json')]);
  for (const id of guides) assert.deepEqual(reading.guides.get(id),original.guides.get(id));
});

test('03-E · require a supported operation for every skill capability and every guide option', t => {
  const {file,put,read} = fixture(t);
  const slot = skill+'/skill.json', manifest = json(file(slot));
  assert.doesNotThrow(read);
  for (const operations of [undefined,{},null,[],{picture:[]},{audio:['timed-plate']},
    {picture:['timed-plate'],extra:['timed-plate']},{picture:['timed-plate','timed-plate']},
    {picture:['timed-plate','layout']},{picture:['remotion']}]) {
    put(slot,{...manifest,operations});
    assert.throws(read,invalid);
  }
  for (const change of [{schemaVersion:1},{status:'qualified'},{toolGuides:{picture:['remotion','unknown']}},
    {operations:{audio:['timed-plate']},toolGuides:{audio:guides}}]) {
    put(slot,{...manifest,...change});
    assert.throws(read,invalid);
  }
  put(slot,{...manifest,operations:{},toolGuides:{}});
  assert.doesNotThrow(read);
});

test('03-D/E · refuse unsupported handoffs, arbitrary commands, ambiguous guides and redirected slots', t => {
  const {root,file,put,read} = fixture(t);
  const slot = 'guides/remotion/guide.json', guide = json(file(slot)), [operation] = guide.operations;
  const invalidGuide = error => error.code === 'INVALID_REGISTRY' && error.message.includes(slot)
    && !error.message.includes(root) && !error.message.includes('PRIVATE');
  assert.doesNotThrow(read);
  for (const change of [{schemaVersion:2},{id:'hyperframes'},{version:'1.0.0'},{status:'qualified'},
    {operations:[]},{operations:null},{operations:[operation,operation]}]) {
    put(slot,{...guide,...change});
    assert.throws(read,invalidGuide);
  }
  for (const change of [{id:'layout'},{capability:'audio'},{handoff:'external-output'},{test:'PRIVATE'},
    {command:'PRIVATE'},{requirements:['remotion']},{requirements:['hyperframes','chromium']},
    {requirements:['chromium','remotion']},{requirements:['remotion','chromium','chromium']}]) {
    put(slot,{...guide,operations:[{...operation,...change},guide.operations[1]]});
    assert.throws(read,invalidGuide);
  }
  const raw = JSON.stringify(guide);
  for (const text of [raw.replace('"test":','"test":"PRIVATE","test":'),
    raw.replace('"schemaVersion":1','"schemaVersion":1.00000000000000001')]) {
    put(slot,text);
    assert.throws(read,invalidGuide);
  }
  put(slot,guide);
  renameSync(file(slot),file('PRIVATE'));
  assert.throws(read,invalidGuide);
  symlinkSync(file('PRIVATE'),file(slot));
  assert.throws(read,invalidGuide);
});
