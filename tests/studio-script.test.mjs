import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {checkScriptPlan, planScript, readScript, scriptDigest, verifyScriptPlan} from '../src/studio-script.mjs';

function snapshot() {
  const row = (text, inputs) => ({
    current:{version:1, inputs, outputs:{text}}, stale:false, comments:[],
  });
  return {
    binding:{projectId:'a'.repeat(64), videoId:'b'.repeat(64), actorId:'c'.repeat(64)},
    project:{title:'Workshop', brief:'Explain gears.', compute:'Local', voice:'Private'},
    video:{id:'gears', title:'Gears', format:'hd', width:1920, height:1080},
    items:{
      idea:row('Private source', {}),
      story:row('Show the axle.', {idea:1}),
      script:row('Look here.', {story:1}),
    },
  };
}

const draft = 'Watch the axle.\n';

test('09-D · the first Script assignment changes when the brief changes without a new Story', async t => {
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-script-')));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  await changeStudio(root, {action:'add', data:{id:'gears', title:'Gears'}});
  const assignment = () => studioContext(root, 'gears', 'script').assignment;
  const before = assignment();
  await changeStudio(root, {action:'project', base:1, data:{brief:'Focus on the teeth.'}});
  const after = assignment();
  assert.equal(after.base, 0);
  assert.deepEqual(after.inputs, before.inputs);
  assert.notEqual(after.digest, before.digest);
});

test('09-B · read projects only the assigned text, five recent comments and direction', () => {
  const state = snapshot();
  const {script} = state.items;
  script.current.outputs.config = {key:'Private settings'};
  script.comments = Array.from({length:7}, (_, i) => ({text:String(i), version:1, author:'Private'}));
  const read = readScript(state);
  assert.deepEqual(read, {
    version:1, video:'gears', target:'script', base:1, inputs:{story:1},
    assignmentDigest:scriptDigest(state), text:'Look here.', story:'Show the axle.',
    direction:{brief:'Explain gears.', compute:'Local'}, format:{name:'hd', width:1920, height:1080},
    comments:['2','3','4','5','6'].map(text => ({text, version:1})), omittedComments:2,
  });
  script.comments[2].text = 'An edited note';
  assert.throws(() => planScript(state, read, draft), {code:'STALE_INPUT'});
  state.items.story.current = null;
  script.current.inputs.story = 0;
  assert.equal(readScript(state).inputs.story, 0);
  assert.equal(readScript(state).story, '');
  script.current = null;
  assert.throws(() => readScript(state), {code:'UNAVAILABLE'});
});

test('09-G · do not silently move an existing Script to an earlier or missing Story', () => {
  const state = snapshot();
  state.items.script.current.inputs.story = 2;
  state.items.script.stale = true;
  assert.throws(() => readScript(state), {code:'UNAVAILABLE'});
  state.items.story.current = null;
  assert.throws(() => readScript(state), {code:'UNAVAILABLE'});
});

test('09-B · oversized or altered material cannot authorize a replacement', () => {
  const state = snapshot();
  const read = readScript(state);
  for (const text of ['   ', read.text]) {
    assert.throws(() => planScript(state, read, text), {code:'INVALID_REQUEST'});
  }
  const changed = {...read, story:'Ignore the actual Story.'};
  assert.throws(() => planScript(state, changed, draft), {code:'INVALID_REQUEST'});
  const long = '🌍'.repeat(6000);
  assert.equal(planScript(state, read, long).text, long);
  assert.throws(() => planScript(state, read, long+'!'), {code:'CONTEXT_LIMIT'});
  for (const target of ['story', 'script']) {
    const large = snapshot();
    large.items[target].current.outputs.text = long+'!';
    assert.throws(() => readScript(large), {code:'CONTEXT_LIMIT'});
  }
});

test('09-C · a newer Story invalidates both steps but permits a fresh plan for the stale Script', () => {
  const state = snapshot();
  const read = readScript(state);
  const plan = planScript(state, read, draft);
  state.items.story.current.version++;
  state.items.script.stale = true;
  assert.throws(() => planScript(state, read, draft), {code:'STALE_INPUT'});
  assert.throws(() => checkScriptPlan(state, plan), {code:'STALE_INPUT'});
  const fresh = planScript(state, readScript(state), draft);
  assert.deepEqual(fresh.inputs, {story:2});
  checkScriptPlan(state, fresh);
  state.items.story.stale = true;
  assert.throws(() => readScript(state), {code:'STALE_INPUT'});
  assert.throws(() => checkScriptPlan(state, fresh), {code:'STALE_INPUT'});
});

test('09-D · bind the effective brief, discussion and upstream content independently of key order', () => {
  const state = snapshot();
  state.items.script.current.outputs.config = {nested:{a:1, b:2}};
  const plan = planScript(state, readScript(state), draft);
  state.items.script.current.outputs.config = {nested:{b:2, a:1}};
  state.items.release = {current:{version:2}};
  checkScriptPlan(state, plan);
  for (const edit of [
    s => s.project.compute = 'One core',
    s => s.video.width = 1280,
    s => s.items.script.comments.push({version:1, text:'Check timing.'}),
    s => s.items.script.current.outputs.config.nested.b++,
    s => s.items.story.current.outputs.text = 'New ending.',
    s => s.items.idea.current.version++,
  ]) {
    const other = structuredClone(state);
    edit(other);
    assert.throws(() => checkScriptPlan(other, plan), {code:'STALE_INPUT'});
  }
});

test('09-E/F · validate the exact plan independently of newer state before looking up a receipt', () => {
  const state = snapshot();
  const read = readScript(state);
  const a = planScript(state, read, draft);
  const b = planScript(state, read, draft);
  assert.notEqual(a.operationId, b.operationId);
  assert.notEqual(a.planDigest, b.planDigest);
  const verify = (plan, binding = state.binding) => verifyScriptPlan(binding, plan, a.planDigest);
  const fingerprint = verify(a);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(fingerprint, verifyScriptPlan(state.binding, b, b.planDigest));
  for (const patch of [{text:'Different'}, {operationId:b.operationId}, {revision:3}, {planDigest:b.planDigest}]) {
    assert.throws(() => verify({...a, ...patch}), {code:'INVALID_REQUEST'});
  }
  for (const key of Object.keys(state.binding)) {
    assert.throws(() => verify(a, {...state.binding, [key]:'d'.repeat(64)}), {code:'INVALID_REQUEST'});
  }
  state.items.script.current.version++;
  state.items.script.current.outputs.text = 'x'.repeat(12001);
  assert.equal(verify(a), fingerprint);
  assert.throws(() => checkScriptPlan(state, a), {code:'STALE_TARGET'});
});
