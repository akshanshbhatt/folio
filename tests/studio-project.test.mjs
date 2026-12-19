import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ROOT, run, write} from '../src/common.mjs';
import {changeStudio, getStudio, initStudio, readVideo, revision, studioContext, videoFolder} from '../src/studio.mjs';
import {executeWorkflow} from '../src/workflow.mjs';

function workspace(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'folio-studio-project-')));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const root = join(dir, 'My studio');
  const cli = (action, ...args) => JSON.parse(run(process.execPath,
    [join(ROOT, 'src/cli.mjs'), 'studio', action, root, ...args], {cwd: dir}));
  return {dir, root, cli};
}

async function project(t) {
  const {dir, root, cli} = workspace(t);
  initStudio(root, {agent: 'Editor'});
  const change = op => changeStudio(root, {video: 'film', ...op});
  await change({action: 'add', data: {id: 'film', title: 'First film'}});
  const save = (target, base, outputs, options = {}) => change({action: 'save', target, base, outputs, ...options});
  const context = target => studioContext(root, 'film', target);
  return {dir, root, cli, change, save, context};
}

test('studio CLI reopens a project with independent video settings and editable text', async t => {
  const {root, dir, cli} = workspace(t);
  const {project: created} = cli('init', '--title', 'Travel films', '--brief', 'Trace the route.',
    '--compute', 'Render locally', '--agent', 'Project editor', '--voice', 'Recorded');
  const short = cli('add', 'city', '--title', 'City', '--format', 'short', '--finish', '2028-02-29', '--release', '2028-03-01');
  const wide = cli('add', 'coast', '--title', 'Coast', '--format', 'custom', '--width', '1920', '--height', '800',
    '--agent', 'Coast editor', '--voice', 'Narrator');
  const blank = cli('add', 'archive', '--title', 'Archive');
  assert.deepEqual(cli('list').videos, [blank, short, wide]);
  assert.deepEqual([short.width, short.height, short.finish, short.release], [1080, 1920, '2028-02-29', '2028-03-01']);
  assert.deepEqual([wide.width, wide.height, wide.voice], [1920, 800, 'Narrator']);
  assert.deepEqual([blank.width, blank.height], [null, null]);
  assert.throws(() => initStudio(root), /empty/);
  assert.equal(studioContext(root, 'coast', 'script').assignment.agent, 'Coast editor');
  const text = 'Follow the river.\nAt the last bridge, turn left.\n';
  write(join(dir, 'script.txt'), text);
  cli('save', 'city', '--target', 'script', '--base', '0', '--file', 'script.txt', '--status', 'ready');
  const ctx = cli('context', 'city', '--target', 'script', '--agent', 'New writer');
  assert.deepEqual(ctx.project, created);
  assert.equal(ctx.items.script.current.outputs.text, text);
  assert.equal(ctx.items.script.current.agent, 'Project editor');
  assert.equal(ctx.items.script.current.status, 'ready');
  assert.equal(ctx.assignment.agent, 'New writer');
  assert.equal(ctx.assignment.base, 1);
  assert.equal(studioContext(root, 'coast').items.script.current, null);

  const updated = await changeStudio(root, {action: 'project', base: 1, data: {compute: 'One CPU job'}});
  assert.equal(updated.revision, 2);
  await assert.rejects(changeStudio(root, {action: 'project', base: 1, data: {title: 'Stale'}}), {statusCode: 409});
  await changeStudio(root, {action: 'spec', video: 'city', base: 1, data: {format: 'uhd'}});
  assert.equal(readVideo(root, 'city').width, 3840);
  assert.deepEqual(readVideo(root, 'coast'), wide);
  assert.equal(getStudio(root).project.compute, 'One CPU job');
});

test('scene handoffs and restoration preserve the earlier author, recipe, feedback and other scenes', async t => {
  const {dir, root, cli, save, context} = await project(t);
  const target = 'scene/route';
  const outputs = {text: 'Start on the coast.', config: {renderer: 'native', elements: ['ferry', 'wake']}};
  write(join(dir, 'recipe.json'), outputs);
  cli('save', 'film', '--target', target, '--base', '0', '--outputs', 'recipe.json', '--agent', 'Artist', '--status', 'ready');
  const first = revision(root, 'film', target, 1);
  const other = await save('scene/arrival', 0, {text: 'Hold on the pier.'}, {agent: 'Director'});
  const note = cli('note', 'film', '--target', target, '--base', '1', '--author', 'Producer', '--text', 'Keep the ferry visible.');
  assert.deepEqual([note.author, note.version], ['Producer', 1]);
  const next = await save(target, 1, {text: 'Start above the pier.'}, {agent: 'Animator'});
  assert.equal(context(target).assignment.agent, 'Animator');
  assert.equal(context(target).assignment.base, 2);
  assert.throws(() => cli('note', 'film', '--target', target, '--base', '1', '--author', 'Producer', '--text', 'Late note.'));
  cli('restore', 'film', '--target', target, '--base', '2', '--from', '1');
  const {items, assignment} = context(target);
  const {current, comments} = items[target];
  assert.deepEqual([current.version, current.parent, current.restoredFrom, current.status], [3, 2, 1, 'draft']);
  assert.equal(current.agent, 'Artist');
  assert.equal(assignment.agent, 'Artist');
  assert.deepEqual(current.outputs, outputs);
  assert.deepEqual(comments, [note]);
  assert.deepEqual(revision(root, 'film', target, 1), first);
  assert.deepEqual(revision(root, 'film', target, 2), next);
  assert.deepEqual(items['scene/arrival'].current, other);
});

test('studio save imports only approved, current, checksum-verified workflow text and records its source', async t => {
  const {dir, cli, context} = await project(t);
  const file = join(dir, 'workflow.json');
  const text = 'A ferry crosses the bay.\n';
  write(join(dir, 'brief.txt'), 'First brief');
  write(join(dir, 'prose.txt'), text);
  write(file, {version: 1, id: 'writer', stages: [{
    id: 'copy', owner: {type: 'manual'}, approval: true, inputs: {brief: 'brief.txt'},
    outputs: {prose: {path: 'script.txt', validate: 'text'}},
  }]});
  const pull = base => cli('save', 'film', '--target', 'script', '--base', String(base),
    '--workflow', 'workflow.json', '--stage', 'copy', '--role', 'prose');
  const {stages: [pending]} = await executeWorkflow('override', file, {stage: 'copy', file: join(dir, 'prose.txt')});
  assert.throws(() => pull(0), /completed text/);
  const {stages: [accepted]} = await executeWorkflow('approve', file, {stage: 'copy', revision: pending.revision});
  assert.equal(pull(0).version, 1);
  const saved = context('script').items.script.current;
  assert.equal(saved.outputs.text, text);
  assert.deepEqual(saved.outputs.config.source, {
    workflow: 'writer', stage: 'copy', role: 'prose', revision: accepted.revision, sha256: accepted.artifacts.prose.sha256,
  });
  write(join(dir, 'brief.txt'), 'New direction');
  assert.throws(() => pull(1), /completed text/);
  write(join(dir, 'brief.txt'), 'First brief');
  write(accepted.artifacts.prose.path, 'Unexpected edit.');
  assert.throws(() => pull(1), /completed text/);
  assert.deepEqual(context('script').items.script.current, saved);
});

test('a changed shot flags only dependent work and restoring a sketch retains its old input versions', async t => {
  const {save, context, change} = await project(t);
  const sketch = {board: {strokes: [{color: '#167B90', points: [[0, 0], [0.5, 0.1], [1, 1]]}]}};
  await save('script', 0, {text: 'One route.'});
  await save('visuals', 0, sketch);
  for (const target of ['scenes', 'scene/bay', 'audio', 'assembly', 'review', 'thumbnail', 'release']) {
    await save(target, 0, {text: 'Initial ' + target});
  }
  const stale = () => Object.entries(context().items).filter(([, item]) => item.stale).map(([id]) => id).sort();
  assert.deepEqual(stale(), []);
  assert.deepEqual(context().items.visuals.current.outputs.board, sketch.board);
  await save('scene/bay', 1, {text: 'Slower camera move.'});
  assert.deepEqual(stale(), ['assembly', 'release', 'review']);
  await save('assembly', 1, {text: 'Use the slower move.'});
  assert.equal(context('assembly').assignment.inputs['scene/bay'], 2);
  assert.deepEqual(stale(), ['release', 'review']);
  await save('scene/ferry', 0, {text: 'Insert ferry close-up.'});
  assert.equal(context().items.assembly.stale, true);
  await save('script', 1, {text: 'Two routes.'});
  assert.ok(['visuals', 'audio', 'scene/bay', 'thumbnail'].every(id => context().items[id].stale));
  await save('visuals', 1, {text: 'Redrawn coast.'});
  assert.equal(context().items.visuals.stale, false);
  await change({action: 'save', target: 'visuals', base: 2, restore: 1});
  const restored = context().items.visuals;
  assert.equal(restored.stale, true);
  assert.equal(restored.current.inputs.script, 1);
  assert.deepEqual(restored.current.outputs.board, sketch.board);
});

test('rejected feedback cannot create a scene or invalidate the existing assembly', async t => {
  const {save, context, change} = await project(t);
  await save('assembly', 0, {text: 'Hold the final shot.'});
  const feedback = {action: 'comment', target: 'scene/new', author: 'Director', text: 'Try a closer view.'};
  await assert.rejects(change({...feedback, base: 1}), {statusCode: 409});
  const {items} = context();
  assert.equal(Object.hasOwn(items, feedback.target), false);
  assert.equal(items.assembly.stale, false);
  const note = await change({...feedback, base: 0});
  assert.equal(note.version, 0);
  assert.deepEqual(context().items[feedback.target].comments, [note]);
});

test('simultaneous saves preserve one complete revision, and invalid requests and drawings cannot replace it', async t => {
  const {save, context} = await project(t);
  const writes = await Promise.allSettled(['Blue', 'Green'].map(text => save('visuals', 0, {text})));
  const [accepted] = writes.filter(r => r.status === 'fulfilled');
  const [rejected] = writes.filter(r => r.status === 'rejected');
  assert.equal(rejected.reason.statusCode, 409);
  const stroke = {color: '#0055AA', points: [[0, 1]]};
  for (const strokes of [[null], [{...stroke, points: [[-0.1, 0]]}], [{...stroke, points: [[0, 1.1]]}],
    [{...stroke, color: 'invalid'}], Array(401).fill(stroke), [{...stroke, points: Array(20001).fill([0, 0])}]]) {
    await assert.rejects(save('visuals', 1, {board: {strokes}}), {statusCode: 400});
  }
  await assert.rejects(save('script', 0, {board: {strokes: [stroke]}}), {statusCode: 400});
  await assert.rejects(save('visuals', 1, {text: 'Needs work.'}, {status: 'requested'}), {statusCode: 400});
  assert.deepEqual(context().items.visuals.current, accepted.value);
});

test('studio rejects invalid IDs, stage paths, dates and dimensions', async t => {
  const {root, change, save} = await project(t);
  for (const data of [{id: '../outside'}, {id: 'projects'}, {id: 'film'}, {id: 'bad-date', finish: '2027-02-29'},
    {id: 'bad-size', format: 'custom', width: 0, height: 1080}]) {
    await assert.rejects(change({action: 'add', data: {title: 'Other', ...data}}), {statusCode: 400});
  }
  for (const target of ['scene/../outside', 'scene/', '../stages/story', 'unknown']) {
    await assert.rejects(save(target, 0, {text: 'Invalid'}), {statusCode: 400});
  }
  assert.deepEqual(getStudio(root).videos.map(v => v.id), ['film']);
});

test('studio refuses linked scenes, stages and saved revisions', {skip: process.platform === 'win32'}, async t => {
  const {dir, root, save, context} = await project(t);
  const folder = videoFolder(root, 'film');
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(folder, 'scenes/linked'));
  await assert.rejects(save('scene/linked', 0, {text: 'Keep local.'}), {statusCode: 400});
  mkdirSync(join(folder, 'stages/story'));
  write(join(outside, 'v1.json'), {schema: 1, version: 1, outputs: {text: 'External'}});
  symlinkSync(join(outside, 'v1.json'), join(folder, 'stages/story/v1.json'));
  assert.throws(() => revision(root, 'film', 'story', 1), {statusCode: 400});
  assert.throws(() => context(), {statusCode: 400});
  symlinkSync(outside, join(folder, 'stages/idea'));
  await assert.rejects(save('idea', 0, {text: 'No external writes.'}), {statusCode: 400});
  assert.deepEqual(readdirSync(outside), ['v1.json']);
});

test('Studio rejects a stale handoff and keeps failed work visible until the next revision', async t => {
  const {save, context} = await project(t);
  await save('story', 0, {text:'One opening.'});
  const {inputs} = context('script').assignment;
  await save('story', 1, {text:'A different opening.'});
  await assert.rejects(save('script', 0, {text:'Stale.'}, {inputs}), {statusCode:409});
  assert.equal(context().items.script.current, null);
  await save('script', 0, {text:'Try again.'}, {status:'failed', summary:'Missing source.'});
  const retry = context('script');
  assert.equal(retry.items.script.current.status, 'failed');
  assert.equal(retry.items.script.current.summary, 'Missing source.');
  await save('script', retry.assignment.base, {text:'Verified copy.'}, {status:'ready', inputs:retry.assignment.inputs});
  assert.equal(context().items.script.current.parent, 1);
});
