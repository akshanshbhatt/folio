import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, spawnSync} from 'node:child_process';
import {appendFileSync, existsSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ROOT, json, run} from '../src/common.mjs';
import {withLock} from '../src/integrity.mjs';
import {workshop} from './fixtures/identity.mjs';

const options = {encoding:'utf8', timeout:12000, killSignal:'SIGKILL'};
const accept = plan => ['--accept', plan.approvalDigest, '--base', String(plan.base)];

async function setup(t) {
  const {root, library} = await workshop(t);
  const cli = [join(ROOT, 'src/cli.mjs'), 'studio', 'identity', root, 'gears', '--target', 'scene/axle'];
  const call = (...args) => JSON.parse(run(process.execPath, [...cli, ...args], options));
  const folder = join(root, '.folio/identity/gears/axle');
  const versions = () => readdirSync(folder).filter(name => /^v\d+\.json$/.test(name)).sort();
  return {root, library, cli, call, folder, versions};
}

for (const phase of ['before', 'after']) {
  test('08-G · kill a writer immediately ' + phase + ' publishing an identity revision', async t => {
    const {root, library, call, folder, versions} = await setup(t);
    const first = call('--plan');
    assert.equal(call(...accept(first)).revision, 1);
    const prior = readFileSync(join(folder, 'v1.json'));
    // Require new copies of both a primary file and a dependency.
    for (const name of ['marker.svg', 'DMSans-LICENSE.txt']) appendFileSync(join(library, name), '\n');
    const next = call('--plan');
    assert.notEqual(next.selection.identityDigest, first.selection.identityDigest);
    const writer = join(import.meta.dirname, 'fixtures/interrupt-identity.mjs');
    const stopped = spawnSync(process.execPath, [writer, root, phase, ...accept(next)], options);
    assert.ifError(stopped.error);
    assert.equal(stopped.signal, 'SIGKILL', stopped.stderr);
    const locks = [join(root, '.folio/studio.lock'), join(library, '.folio/series-edit.lock')];
    for (const lock of locks) assert.equal(json(lock).pid, stopped.pid);

    const published = phase === 'after', saved = join(folder, 'v2.json');
    assert.deepEqual(versions(), published ? ['v1.json', 'v2.json'] : ['v1.json']);
    const original = published && readFileSync(saved);
    const priorView = {revision:1, selection:first.selection}, nextView = {revision:2, selection:next.selection};
    assert.deepEqual(call('--saved', 'latest'), published ? nextView : priorView);
    const receipt = {revision:2, identityDigest:next.selection.identityDigest, replayed:published};
    assert.deepEqual(call(...accept(next)), receipt);
    for (const lock of locks) assert.equal(existsSync(lock), false);
    if (published) assert.deepEqual(readFileSync(saved), original);
    assert.deepEqual(call(...accept(next)), {...receipt, replayed:true});
    assert.deepEqual(versions(), ['v1.json', 'v2.json']);
    assert.deepEqual(call('--saved', '1'), priorView);
    assert.deepEqual(call('--saved', 'latest'), nextView);
    assert.deepEqual(readFileSync(join(folder, 'v1.json')), prior);
  });
}

test('08-G · two processes accepting one plan get one save and one replay', async t => {
  const {root, cli, call, versions} = await setup(t);
  const plan = call('--plan'), state = join(root, '.folio');
  const jobs = [];
  try {
    await withLock(join(state, 'studio.lock'), async () => {
      for (let i = 0; i < 2; i++) {
        const {promise, resolve} = Promise.withResolvers();
        const child = execFile(process.execPath, [...cli, ...accept(plan)], options,
          (error, stdout, stderr) => resolve({error, stdout, stderr}));
        jobs.push({child, promise});
      }
      // Wait for both real contenders and the parent lock holder.
      const deadline = Date.now() + 8000;
      while (readdirSync(state).filter(name => name.startsWith('studio.lock.claim-')).length < 3) {
        assert.ok(Date.now() < deadline, 'Expected both writers to wait for Studio');
        for (const {child, promise} of jobs) {
          if (child.exitCode !== null || child.signalCode) assert.fail((await promise).stderr || 'Writer exited early');
        }
        await wait(10);
      }
    });
    const replies = [];
    for (const {promise} of jobs) {
      const {error, stdout, stderr} = await promise;
      assert.ifError(error);
      assert.equal(stderr, '');
      replies.push(JSON.parse(stdout));
    }
    assert.deepEqual(replies.sort((a,b) => a.replayed - b.replayed),
      [false,true].map(replayed => ({revision:1, identityDigest:plan.selection.identityDigest, replayed})));
    assert.deepEqual(versions(), ['v1.json']);
    assert.deepEqual(call('--saved', 'latest'), {revision:1, selection:plan.selection});
  } finally {
    for (const {child} of jobs) if (child.exitCode === null) child.kill('SIGKILL');
    await Promise.all(jobs.map(job => job.promise));
  }
});
