import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {studioOperation} from '../src/studio-operations.mjs';
import {workshop} from './fixtures/storage.mjs';

for (const phase of ['before', 'after']) {
  test('08-C · recover a writer killed immediately ' + phase + ' the Script link', async t => {
    const {root, folder, apply, config} = await workshop(t);
    const state = join(root, '.folio');
    const read = name => readFileSync(join(folder, name), 'utf8');
    const prior = read('v1.json');
    const writer = join(import.meta.dirname, 'fixtures/interrupt-script.mjs');
    const stopped = spawnSync(process.execPath, [writer, root, phase], {
      input:JSON.stringify(apply), encoding:'utf8', timeout:10000, killSignal:'SIGKILL',
    });
    assert.ifError(stopped.error);
    assert.equal(stopped.signal, 'SIGKILL', stopped.stderr);
    const lock = readFileSync(join(state, 'studio.lock'), 'utf8');
    const {id, pid} = JSON.parse(lock);
    assert.equal(pid, stopped.pid);
    const claim = 'studio.lock.claim-' + id;
    const temp = readdirSync(folder).find(name => name.endsWith('.tmp'));
    assert.ok(temp);
    const prepared = read(temp);
    const published = phase === 'after';
    assert.equal(read('v1.json'), prior);
    assert.equal(existsSync(join(folder, 'v2.json')), published);
    if (published) assert.equal(read('v2.json'), prepared);

    const receipt = {version:1, target:'script', revision:2, replayed:published};
    assert.deepEqual(await studioOperation(root, apply), receipt);
    const saved = read('v2.json');
    if (published) assert.equal(saved, prepared);
    const draft = JSON.parse(saved);
    assert.equal(draft.operation.operationId, apply.plan.operationId);
    assert.deepEqual(draft.outputs, {text:apply.plan.text, config});
    assert.deepEqual(await studioOperation(root, apply), {...receipt, replayed:true});
    assert.equal(read('v1.json'), prior);
    assert.equal(read('v2.json'), saved);
    assert.deepEqual(readdirSync(folder).sort(), ['comments.json', 'v1.json', 'v2.json', temp].sort());
    assert.equal(read(temp), prepared);
    assert.deepEqual(readdirSync(state), [claim]);
    assert.equal(readFileSync(join(state, claim), 'utf8'), lock);
  });
}
