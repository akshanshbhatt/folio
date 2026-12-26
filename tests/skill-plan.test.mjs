import test from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../src/common.mjs';
import {resolveSkills} from '../src/skill-plan.mjs';

const pin = id => ({id, version:'1.0.0', digest:digest(id)});
const skill = (id, fields = {}) => ({
  ...pin(id), schemaVersion:1, description:'PRIVATE', stages:['scenes'], requires:[], suggests:[],
  related:[], inputs:[], outputs:[], toolGuides:{}, ...fields,
});
const index = (skills, guides = []) => ({
  skills:new Map(skills.map(row => [row.id, row])),
  guides:new Map(guides.map(id => [id, pin(id)])),
});
const request = (requested, overrides = {}) => ({stage:'scenes', requested, inputs:[], tools:{}, available:[], ...overrides});

test('01-D the host planner validates graph references before issuing pins', () => {
  const plan = records => resolveSkills(index(records), request(['root']));
  const root = skill('root',{requires:['base']});
  assert.throws(()=>plan([root,skill('base',{stages:['audio']})]),{code:'INCOMPATIBLE_STAGE'});
  for (const field of ['requires','suggests','related']) {
    assert.throws(()=>plan([skill('root',{[field]:['absent']})]),{code:'UNKNOWN_SKILL'});
  }
  assert.throws(()=>plan([root,skill('base',{requires:['root']})]),
    {code:'REQUIRED_CYCLE',message:/base -> root -> base/});
  assert.throws(()=>plan([skill('root',{toolGuides:{picture:['absent']}})]),{code:'UNKNOWN_TOOL'});
});

test('01-C shared requirements, input sets and multiple bindings have one stable plan across 100 shuffles', () => {
  let seed = 42;
  const shuffle = values => {
    const out = [...values];
    for (let i = out.length - 1; i > 0; i--) {
      seed = (1664525 * seed + 1013904223) >>> 0;
      const j = Math.floor((seed / 2**32) * (i + 1));
      [out[i],out[j]] = [out[j],out[i]];
    }
    return out;
  };
  let first;
  for (let i = 0; i < 100; i++) {
    const ids = ['ink','native','ffmpeg','other'];
    const registry = index(shuffle([
      skill('paper',{outputs:['box'], suggests:['guide']}),
      skill('inked',{requires:['paper'], outputs:['layout'], toolGuides:{picture:shuffle(['ink','native'])}}),
      skill('caption',{requires:shuffle(['inked','paper']), inputs:['layout'], suggests:shuffle(['guide','legend']),
        toolGuides:{picture:['native']}}),
      skill('label',{requires:['inked'], inputs:shuffle(['text','box','marker']), related:['guide'],
        toolGuides:Object.fromEntries(shuffle([['probe',['ffmpeg']],['draw',['native']]]))}),
      skill('stamp',{outputs:['plate']}),
      skill('guide'), skill('legend'),
    ]),shuffle(ids));
    const input = request(shuffle(['caption','label','stamp','inked']),{
      inputs:shuffle(['text','marker']), available:shuffle(ids),
      tools:Object.fromEntries(shuffle([['probe','ffmpeg'],['draw','native']])),
    });
    const plan = resolveSkills(registry,input);
    first ??= plan;
    assert.equal(JSON.stringify(plan),JSON.stringify(first));
  }
  // A newly ready skill can precede a skill that was ready from the start.
  assert.deepEqual(first.skills,['paper','inked','caption','label','stamp'].map(pin));
  assert.deepEqual(first.guides,['ffmpeg','native'].map(pin));
  assert.deepEqual(first.reasons.find(r=>r.skill==='inked'),
    {skill:'inked',requested:true,requiredBy:['caption','label']});
  assert.deepEqual(first.reasons.find(r=>r.skill==='paper'),
    {skill:'paper',requested:false,requiredBy:['caption','inked']});
  assert.deepEqual(first.reasons.filter(r=>r.capability),[
    {capability:'draw',guide:'native',explicit:true},
    {capability:'picture',guide:'native',explicit:false},
    {capability:'probe',guide:'ffmpeg',explicit:true},
  ]);
  assert.deepEqual(first.suggestions,['guide','legend']);
  assert.deepEqual(first.blockers,[]);
  assert.match(first.planDigest,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(first),/PRIVATE/);
});

test('01-D independent roots cannot feed each other and competing writers block even with supplied input', () => {
  const registry = index([
    skill('a',{outputs:['box']}),skill('b',{outputs:['box']}),skill('c',{inputs:['box']}),
  ]);
  const missing = resolveSkills(registry,request(['a','c']));
  assert.equal(missing.planDigest,null);
  assert.deepEqual(missing.blockers.map(b=>[b.code,b.skill,b.input]),[['MISSING_INPUT','c','box']]);
  const conflict = resolveSkills(registry,request(['c','b','a'],{inputs:['box']}));
  assert.equal(conflict.planDigest,null);
  assert.deepEqual(conflict.blockers.map(b=>[b.code,b.output,b.skills]),[['MULTIPLE_WRITERS','box',['a','b']]]);
  for (const plan of [missing,conflict]) assert.ok(plan.blockers.every(b=>b.action?.trim()));
});

test('01-D a long required chain passes the first output to the last skill without changing registry rows', () => {
  const chain = Array.from({length:1000}, (_,i) => skill('s'+i,{
    requires:i ? ['s'+(i-1)] : [], inputs:i ? ['role-0'] : [], outputs:['role-'+i],
  }));
  const registry = index(chain);
  const before = structuredClone(registry);
  const plan = resolveSkills(registry,request(['s999']));
  assert.deepEqual(plan.skills,chain.map(row=>pin(row.id)));
  assert.deepEqual(plan.blockers,[]);
  assert.deepEqual(registry,before);
});

test('01-E a tool requires a compatible, available and unambiguous choice across all selected skills', () => {
  const registry = index([
    skill('place',{toolGuides:{picture:['remotion','native','html']}}),
    skill('crop',{toolGuides:{picture:['html']}}),
    skill('pan',{toolGuides:{picture:['native']}}),
  ],['html','native','remotion']);
  const check = (requested,available,tools,code,options) => {
    const plan = resolveSkills(registry,request(requested,{available,tools}));
    assert.equal(plan.planDigest,null);
    assert.deepEqual(plan.guides,[]);
    assert.equal(plan.blockers.length,1);
    const [b] = plan.blockers;
    assert.equal(b.code,code);
    assert.equal(b.capability,'picture');
    assert.deepEqual(b.skills,[...requested].sort());
    assert.equal(b.guide,tools.picture);
    assert.deepEqual(b.options,options);
    assert.ok(b.action?.trim());
  };
  check(['place'],['html'],{picture:'native'},'TOOL_UNAVAILABLE',['html','native','remotion']);
  check(['place'],[],{},'TOOL_UNAVAILABLE',['html','native','remotion']);
  check(['place'],['native','html'],{},'TOOL_CHOICE_REQUIRED',['html','native']);
  check(['place','crop'],['native','html'],{picture:'native'},'TOOL_CONFLICT',['html']);
  check(['pan','crop'],['native','html'],{},'TOOL_CONFLICT',[]);
});

test('01-F selected pins, choices and normalized request drive the digest without unrelated inventory', () => {
  const registry = index([
    skill('label',{toolGuides:{picture:['native','html']},suggests:['guide'],stages:['scenes','thumbnail']}),
    skill('guide'),
  ],['native','html','other']);
  const plan = (fields = {}) => resolveSkills(registry,request(['label'],{available:['native','html'],
    tools:{picture:'native'}, ...fields}));
  const first = plan();
  registry.skills.get('guide').digest = digest('unrelated change');
  registry.guides.get('other').digest = digest('another change');
  assert.deepEqual(plan({available:['native','other']}),first);
  assert.notEqual(plan({stage:'thumbnail'}).planDigest,first.planDigest);
  assert.notEqual(plan({inputs:['text']}).planDigest,first.planDigest);
  assert.notEqual(plan({tools:{picture:'html'}}).planDigest,first.planDigest);
  assert.notEqual(plan({tools:{},available:['native']}).planDigest,first.planDigest);
  const selected = plan({requested:['guide','label']});
  assert.deepEqual(selected.suggestions,[]);
  registry.skills.get('label').digest = digest('new example');
  const edited = plan().planDigest;
  assert.notEqual(edited,first.planDigest);
  registry.guides.get('native').digest = digest('new guide');
  assert.notEqual(plan().planDigest,edited);
});

test('01-F digest covers the version, normalized request, ordered pins and capability bindings', () => {
  const registry = index([skill('place',{toolGuides:{constructor:['native']}})],['native']);
  const plan = resolveSkills(registry,request(['place'],{inputs:['text','box'],available:['native']}));
  const normalizedPin = id => ({digest:digest(id),id,version:'1.0.0'});
  assert.equal(plan.planDigest,digest({
    bindings:{constructor:'native'}, guides:[normalizedPin('native')],
    request:{inputs:['box','text'],requested:['place'],stage:'scenes',tools:{}},
    schemaVersion:1, skills:[normalizedPin('place')],
  }));
});

test('01-H a manual assignment has no pins, reasons or blockers and no registry side effects', () => {
  const registry = index([]);
  const plan = resolveSkills(registry,request([]));
  assert.match(plan.planDigest,/^[a-f0-9]{64}$/);
  assert.deepEqual(plan,{schemaVersion:1,skills:[],guides:[],suggestions:[],reasons:[],blockers:[],planDigest:plan.planDigest});
  assert.deepEqual(registry,index([]));
});

test('reject invalid stages, IDs, fields, shapes and undeclared capabilities without echoing arbitrary text', () => {
  const registry = index([skill('place',{toolGuides:{picture:['native']}})],['native']);
  const ok = request(['place']);
  const bad = [null, [], ...Object.keys(ok).map(key=>Object.fromEntries(Object.entries(ok).filter(([k])=>k!==key))),
    ...[{stage:'unknown'},{stage:'script'},{extra:'/PRIVATE'},{requested:['place','place']},{requested:['unknown']},
      {inputs:['role','role']},{inputs:'role'},{inputs:['/PRIVATE']},{available:['absent']},{available:['native','native']},
      {tools:[]},{tools:null},{tools:{other:'native'}},{tools:{picture:'absent'}},{tools:{picture:'/PRIVATE'}},
    ].map(fields=>({...ok,...fields}))];
  for (const value of bad) assert.throws(()=>resolveSkills(registry,value),error=>{
    assert.match(error.code,/^[A-Z_]+$/);
    assert.doesNotMatch(error.message,/PRIVATE/);
    return true;
  });
});
