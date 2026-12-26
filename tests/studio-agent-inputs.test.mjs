import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {treeHash} from '../src/common.mjs';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {draftKey, draftStage} from '../src/studio-agent-tasks.mjs';

async function workshop(t, {story = {text:'Show the axle.'}, brief, compute, comment} = {}) {
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-script-job-')), {title:'Workshop', brief, compute});
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const video = 'gears', target = 'script';
  const change = op => changeStudio(root, {video, target, ...op});
  await change({action:'add', data:{id:video, title:'Gears', format:'hd'}});
  if (story) await change({action:'save', target:'story', base:0, outputs:story});
  await change({action:'save', base:0, outputs:{text:'An axle.', config:{private:'PRIVATE'}}});
  const note = text => change({action:'comment', base:1, author:'Editor', text});
  if (comment) await note(comment);
  const ctx = () => studioContext(root, video, target);
  const calls = [];
  async function request({input = draftKey(ctx()), text = 'Watch the axle.', summary = 'Shorter', instruction = 'Shorten.'} = {}) {
    const job = {input, target, instruction, assignments:[{profile:{agent:'codex', model:'fake'}}]};
    return draftStage({root, video, job, progress:async () => {}, signal:new AbortController().signal,
      ask:async (_, prompt) => { calls.push(prompt); return {text, summary}; }});
  }
  return {root, ctx, calls, note, request};
}

test('09-D · a sixth identical comment invalidates a queued Script before dispatch', async t => {
  const {root, ctx, calls, note, request} = await workshop(t);
  for (let i = 0; i < 5; i++) await note('Check timing.');
  const input = draftKey(ctx());
  await note('Check timing.');
  const before = treeHash(root);
  await assert.rejects(request({input}), /changed/);
  assert.equal(calls.length, 0);
  assert.equal(treeHash(root), before);
  assert.equal(await request(), 'v2');
  assert.equal(calls.length, 1);
});

for (const [field, options] of [
  ['configuration-only Story', {story:{config:{private:'PRIVATE'}}}],
  ['long Story', {story:{text:'a'.repeat(12001)}}],
  ['long brief', {brief:'a'.repeat(6001)}],
  ['long constraints', {compute:'a'.repeat(2001)}],
  ['long comment', {comment:'a'.repeat(1501)}],
  ['malformed Story', {story:{text:'\ud800'}}],
  ['malformed direction', {brief:'\ud800'}],
  ['malformed instruction', {instruction:'\ud800'}],
]) {
  test('09-B · no Script provider call or write with ' + field, async t => {
    const {root, request, calls} = await workshop(t, options);
    const before = treeHash(root);
    await assert.rejects(request({instruction:options.instruction}), /Story|manual handoff|instruction/i);
    assert.equal(calls.length, 0);
    assert.equal(treeHash(root), before);
  });
}

test('09-B · the Script writer gets the full supported context without configuration', async t => {
  const story = {text:'a'.repeat(11999)+'Z', config:{private:'PRIVATE'}};
  const {ctx, request, calls} = await workshop(t, {story, brief:'b'.repeat(6000), compute:'c'.repeat(2000), comment:'d'.repeat(1500)});
  const text = '😀'.repeat(6000);
  assert.equal(await request({text}), 'v2');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes(story.text));
  assert.doesNotMatch(calls[0], /PRIVATE/);
  assert.deepEqual(ctx().items.script.current.outputs, {text, config:{private:'PRIVATE'}});
});

test('09-B · an absent Story still permits a Script draft', async t => {
  const {request, ctx} = await workshop(t, {story:null});
  assert.equal(await request(), 'v2');
  assert.deepEqual(ctx().items.script.current.inputs, {story:0});
});

for (const [field, response] of [
  ['oversized text', {text:'a'.repeat(12001)}],
  ['malformed text', {text:'\ud800'}],
  ['malformed summary', {summary:'\udfff'}],
]) {
  test('09-B · a Script provider returning ' + field + ' leaves the original unchanged', async t => {
    const {root, request, calls} = await workshop(t);
    const before = treeHash(root);
    await assert.rejects(request(response), /draft|Script/);
    assert.equal(calls.length, 1);
    assert.equal(treeHash(root), before);
  });
}
