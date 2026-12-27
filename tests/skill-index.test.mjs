import test from 'node:test';
import assert from 'node:assert/strict';
import {createSkillIndex} from '../src/skill-index.mjs';
import {stages} from '../src/studio-stages.mjs';

const skill = (id, fields = {}) => ({
  schemaVersion:1, id, version:'1.0.0', description:id, digest:'a'.repeat(64),
  stages:['scenes'], inputs:[], outputs:[], requires:[], suggests:[], related:[], toolGuides:{}, ...fields,
});
function index(records, host) {
  const guides = new Map(['remotion','hyperframes','ffmpeg'].map(id =>
    [id,{id, version:'1.0.0', digest:'b'.repeat(64)}]));
  return createSkillIndex({skills:new Map(records.map(s => [s.id,s])), guides}, host);
}
const ids = rows => rows.map(s => s.id);

test('03-A coverage follows Studio order, even for a new stage, and counts each stage once', t => {
  stages.push({id:'translation',label:'Translation',needs:[],guide:'private'});
  t.after(() => stages.pop());
  const report = index([
    skill('manual',{suggests:['paint'],status:'covered'}),
    skill('paint',{toolGuides:{picture:['remotion']}}),
    skill('finish',{requires:['paint']}),
    skill('check',{requires:['finish']}),
  ],{available:['remotion']}).coverage();
  assert.deepEqual(report.stages.map(s => s.id),ids(stages));
  assert.deepEqual(report.stages.at(-1),{id:'translation',label:'Translation',status:'gap',skills:[]});
  assert.deepEqual(report.counts,{gap:stages.length-1,draft:1,covered:0});
  assert.deepEqual(report.stages.find(s => s.id === 'scenes').skills,
    ['check','finish','manual','paint'].map(id => ({
      id,version:'1.0.0',status:'draft',
      pending:id === 'manual' ? ['method-review'] : ['method-review','operation-proof'],
    })));
});

test('01-B two stages reach the same skill, with reciprocal optional links outside the required graph', () => {
  const placement = skill('folio-label-placement', {
    stages:['scenes','thumbnail'], related:['review'], suggests:['proof'],
  });
  const tree = index([skill('review',{related:[placement.id]}), placement, skill('proof',{suggests:[placement.id]})]);
  assert.deepEqual(ids(tree.list({stage:'scenes'})),[placement.id,'proof','review']);
  assert.deepEqual(tree.list({stage:'thumbnail'}),[{
    id:placement.id, version:placement.version, description:placement.description, stages:placement.stages, blockers:[],
  }]);
  assert.deepEqual(tree.show(placement.id),{...placement,requiredBy:[]});
  assert.deepEqual(tree.show('review').related,[placement.id]);
});

test('01-D reject broken references and report the complete required cycle', () => {
  for (const field of ['requires','related','suggests']) {
    assert.throws(() => index([skill('a',{[field]:['missing']})]),{code:'UNKNOWN_SKILL',message:/missing/});
  }
  assert.throws(() => index([skill('a',{toolGuides:{picture:['unknown']}})]),{code:'UNKNOWN_TOOL'});
  assert.throws(() => index([skill('a',{stages:['scene']})]),{code:'UNKNOWN_STAGE'});
  assert.throws(() => index([skill('a',{stages:['audio','scenes'],requires:['b']}),skill('b')]),
    {code:'INCOMPATIBLE_STAGE', message:/audio/});
  const loop = [skill('a',{requires:['b']}),skill('b',{requires:['c']}),skill('c',{requires:['a']})];
  assert.throws(() => index(loop),{code:'REQUIRED_CYCLE',message:/a -> b -> c -> a/});
});

test('01-A a shared package cannot expand into unbounded inherited guide choices', () => {
  const toolGuides = Object.fromEntries(Array.from({length:256},(_,i)=>['cap-'+i,['remotion']]));
  const rows = [skill('base',{toolGuides})];
  for (let i=1; i<256; i++) rows.push(skill('s'+i,{requires:['base']}));
  assert.doesNotThrow(()=>index(rows));
  assert.throws(()=>index([...rows,skill('extra',{requires:['base']})]),
    {code:'INVALID_REGISTRY',message:/65,536/});
});

test('01-G browsing only returns public metadata and cannot change the index', () => {
  const record = skill('a',{toolGuides:{picture:['remotion']}});
  const tree = index([{...record, directory:'private', example:'sentinel'}]);
  assert.deepEqual(tree.show('a'),{...record,requiredBy:[]});
  tree.show('a').requires.push('unknown');
  const [row] = tree.list();
  row.stages.length = 0;
  row.blockers[0].options.length = 0;
  assert.deepEqual(tree.show('a'),{...record,requiredBy:[]});
  assert.equal(tree.list({stage:'scenes',tool:'remotion'}).length,1);
  assert.throws(() => tree.show('/private/path'),error => !error.message.includes('private'));
});

test('01-I tool conflicts and unresolved choices stay visible in the stage browser', () => {
  const tree = index([
    skill('choose',{toolGuides:{picture:['remotion','hyperframes']}}),
    skill('react',{toolGuides:{picture:['remotion']}}),
    skill('conflict',{toolGuides:{picture:['hyperframes']},requires:['react']}),
  ],{available:['hyperframes','remotion']});
  const [choose,conflict] = tree.list({stage:'scenes'});
  assert.equal(choose.blockers[0].code,'TOOL_CHOICE_REQUIRED');
  assert.deepEqual(choose.blockers[0].options,['hyperframes','remotion']);
  assert.equal(conflict.blockers[0].code,'TOOL_CONFLICT');
  assert.deepEqual(ids(tree.list({tool:'hyperframes'})),['choose']);
});

test('01-I reverse search includes each consumer once with a deterministic shortest path', () => {
  const records = [skill('top',{requires:['z','b']}),skill('z',{requires:['base']}),
    skill('b',{requires:['base']}),skill('base'),skill('optional',{suggests:['base']}),
    skill('direct',{requires:['top','base']})];
  for (const order of [records,records.toReversed()]) {
    assert.deepEqual(index(order).show('base').requiredBy,[
      {id:'b',path:['b','base']}, {id:'direct',path:['direct','base']},
      {id:'top',path:['top','b','base']}, {id:'z',path:['z','base']},
    ]);
  }
});

test('01-I stage, look and tool filters intersect with all prerequisites, including offline choices', () => {
  const tree = index([
    skill('plate',{toolGuides:{picture:['remotion','hyperframes']}}),
    skill('finish',{requires:['plate'],toolGuides:{finish:['ffmpeg']}}),
    skill('react',{requires:['plate'],toolGuides:{picture:['remotion']}}),
    skill('other',{toolGuides:{picture:['hyperframes']}}),
  ],{available:['remotion'],looks:{drawing:['finish','react']}});
  const query = {stage:'scenes',look:'drawing',tool:'hyperframes'};
  const rows = tree.list(query);
  assert.deepEqual(ids(rows),['finish','plate']);
  assert.deepEqual(rows.map(row => row.blockers.map(b => b.capability)),[['finish','picture'],['picture']]);
  assert.match(rows[1].blockers[0].action,/hyperframes/);
  assert.deepEqual(tree.list({...query,stage:'audio'}),[]);
  assert.deepEqual(ids(tree.list({tool:'ffmpeg'})),['finish']);
  assert.deepEqual(tree.list({tool:'remotion'}).find(s => s.id==='react').blockers,[]);
});

test('01-I reject unknown filters, unavailable catalogs and unresolved host references', () => {
  const tree = index([skill('a')]);
  assert.throws(() => tree.show('unknown'),{code:'UNKNOWN_SKILL'});
  assert.throws(() => tree.list({stage:'unknown'}),{code:'UNKNOWN_STAGE'});
  assert.throws(() => tree.list({tool:'unknown'}),{code:'UNKNOWN_TOOL'});
  assert.throws(() => tree.list({look:'unknown'}),{code:'MISSING_LOOK_CATALOG'});
  assert.throws(() => index([],{looks:{}}).list({look:'constructor'}),{code:'UNKNOWN_LOOK'});
  assert.throws(() => index([],{looks:{drawing:['missing']}}),{code:'UNKNOWN_SKILL'});
  assert.throws(() => index([],{available:['missing']}),{code:'UNKNOWN_TOOL'});
});
