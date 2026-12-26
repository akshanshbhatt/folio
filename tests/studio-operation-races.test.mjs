import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempSync, readdirSync, renameSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {run, treeHash, write} from '../src/common.mjs';
import {cliEntry} from './fixtures/runtime-identity.mjs';
import {withLock} from '../src/integrity.mjs';
import {changeStudio, initStudio, revision} from '../src/studio.mjs';

const receipt = replayed => ({version:1, target:'script', revision:2, replayed});

function packet(output) {
  const data = JSON.parse(output);
  assert.equal(output, JSON.stringify(data) + '\n');
  return data;
}

function rejected({status, stdout, stderr}, code) {
  assert.equal(status, 1, stderr);
  assert.equal(stdout, '');
  const error = packet(stderr);
  const {field, action} = error;
  assert.deepEqual(error, {version:1, code, field, action});
  assert.ok(field && action);
}

async function workshop(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-operation-race-'));
  const jobs = [];
  t.after(async () => {
    for (const {child} of jobs) if (child.exitCode === null) child.kill('SIGKILL');
    await Promise.all(jobs.map(job => job.done));
    rmSync(dir, {recursive:true, force:true});
  });
  const {root} = initStudio(join(dir, 'Workshop'));
  await changeStudio(root, {action:'add', data:{id:'gears', title:'Gears', format:'hd'}});
  const save = (target, base, text) => changeStudio(root, {action:'save', video:'gears', target, base, outputs:{text}});
  await save('story', 0, 'Show the axle.');
  await save('script', 0, 'Show the axle.');
  const cli = [...cliEntry, 'studio', 'ops', root];
  const options = {cwd:dir, timeout:12000, killSignal:'SIGKILL', encoding:'utf8'};
  const read = join(dir, 'read.json');
  write(read, run(process.execPath, [...cli, 'read', 'gears', 'script'], options));
  function plan(name) {
    const file = join(dir, name + '.json'), draft = join(dir, name + '.txt');
    const text = 'Watch the ' + name + '.';
    write(draft, text);
    const preview = run(process.execPath, [...cli, 'plan', '--read', read, '--text-file', draft], options);
    write(file, preview);
    const {planDigest, operationId} = packet(preview);
    assert.ok(operationId);
    return {text, operationId, args:[...cli, 'apply', '--plan', file, '--accept', planDigest]};
  }
  // Hold the real writer lock until every child has entered lock acquisition.
  async function race(plans, whileWaiting = () => {}) {
    const state = join(root, '.folio');
    await withLock(join(state, 'studio.lock'), async () => {
      for (const {args} of plans) {
        const {promise:done, resolve} = Promise.withResolvers();
        const child = execFile(process.execPath, args, options, (error, stdout, stderr) =>
          resolve({status:error ? error.code : 0, stdout, stderr}));
        jobs.push({child, done});
      }
      const deadline = Date.now() + 8000;
      const claims = () => readdirSync(state).filter(name => name.startsWith('studio.lock.claim-'));
      while (claims().length < plans.length + 1) {
        assert.ok(Date.now() < deadline, 'Timed out waiting for Studio lock claims');
        for (const {child, done} of jobs) {
          if (child.exitCode !== null || child.signalCode) assert.fail((await done).stderr || 'Apply exited before lock release');
        }
        await wait(10);
      }
      await whileWaiting(jobs);
    });
    return Promise.all(jobs.map(job => job.done));
  }
  function checkDraft({text, operationId}) {
    const draft = revision(root, 'gears', 'script', 2);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.outputs.text, text);
    assert.equal(draft.operation.operationId, operationId);
    assert.deepEqual(draft.inputs, {story:1});
    assert.deepEqual(readdirSync(join(root, 'videos/gears/stages/script')).sort(), ['v1.json', 'v2.json']);
    assert.deepEqual(readdirSync(join(root, '.folio')), []);
  }
  return {root, dir, save, plan, race, checkDraft, apply:(plan, overrides) =>
    run(process.execPath, plan.args, {...options, ...overrides})};
}

test('09-C · apply rechecks Story after another writer finishes under the lock', async t => {
  const {root, dir, save, plan, race} = await workshop(t);
  const pending = plan('axle');
  await save('story', 1, 'Show the teeth.');
  const expected = treeHash(root);
  const file = join(root, 'videos/gears/stages/story/v2.json'), staged = join(dir, 'next.json');
  renameSync(file, staged);
  const [result] = await race([pending], () => renameSync(staged, file));
  rejected(result, 'STALE_INPUT');
  assert.equal(treeHash(root), expected);
});

test('09-E · different plans for the same base save exactly one winner', async t => {
  const {plan, race, checkDraft} = await workshop(t);
  const plans = [plan('axle'), plan('wheel')];
  const results = await race(plans);
  assert.deepEqual(results.map(r => r.status).sort(), [0, 1]);
  const winner = results.findIndex(r => r.status === 0);
  assert.deepEqual(packet(results[winner].stdout), receipt(false));
  rejected(results[1 - winner], 'STALE_TARGET');
  checkDraft(plans[winner]);
});

test('09-E · concurrent copies of one approved plan get one draft and one replay', async t => {
  const {plan, race, checkDraft} = await workshop(t);
  const pending = plan('axle');
  const results = await race([pending, pending]);
  const receipts = results.map(({status, stdout, stderr}) => {
    assert.equal(status, 0, stderr);
    return packet(stdout);
  });
  assert.deepEqual(receipts.sort((a, b) => a.replayed - b.replayed), [receipt(false), receipt(true)]);
  checkDraft(pending);
});

for (const [cause, code] of [['09-E · lock timeout', 'BUSY'], ['09-G · SIGINT while waiting', 'CANCELLED']]) {
  test(cause + ' leaves no draft or claim and permits retry', async t => {
    const {root, plan, race, apply, checkDraft} = await workshop(t);
    const pending = plan('axle'), before = treeHash(root);
    const [result] = await race([pending], async ([{child, done}]) => {
      if (code === 'CANCELLED') child.kill('SIGINT');
      await done;
    });
    rejected(result, code);
    assert.equal(treeHash(root), before);
    assert.deepEqual(packet(apply(pending)), receipt(false));
    checkDraft(pending);
  });
}

test('09-E, 09-G · a lost receipt is recoverable after a later edit without advancing history', async t => {
  const {root, save, plan, apply, checkDraft} = await workshop(t);
  const pending = plan('axle');
  apply(pending, {stdio:['ignore', 'ignore', 'pipe']});
  checkDraft(pending);
  await save('script', 2, 'A later edit.');
  const before = treeHash(root);
  assert.deepEqual(packet(apply(pending)), receipt(true));
  assert.equal(treeHash(root), before);
});
