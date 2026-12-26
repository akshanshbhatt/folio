import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {basename, join} from 'node:path';
import {revision} from '../src/studio.mjs';
import {studioOperation} from '../src/studio-operations.mjs';
import {workshop} from './fixtures/storage.mjs';

test('08-C · a failed temporary unlink leaves a committed draft safe to replay', async t => {
  const {root, folder, apply} = await workshop(t);
  const unlink = fs.unlinkSync;
  let orphan;
  const mock = t.mock.method(fs, 'unlinkSync', file => {
    if (file.startsWith(join(folder,'v2.json.')) && file.endsWith('.tmp')) {
      orphan = file;
      throw Object.assign(Error('Simulated cleanup failure'), {code:'EIO'});
    }
    return unlink(file);
  });
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  await assert.rejects(studioOperation(root,apply), {code:'UNKNOWN_RESULT'});
  const saved = fs.readFileSync(join(folder,'v2.json'));
  assert.deepEqual(fs.readFileSync(orphan),saved);
  assert.deepEqual(await studioOperation(root,apply), {version:1,target:'script',revision:2,replayed:true});
  assert.deepEqual(fs.readFileSync(join(folder,'v2.json')),saved);
  assert.deepEqual(fs.readFileSync(orphan),saved);
  assert.equal(fs.existsSync(join(folder,'v3.json')),false);
});

for (const linked of [true, false]) {
  test(`08-C · cleanup preserves a replacement temporary file after a ${linked ? 'successful' : 'denied'} link`, async t => {
    const {root, folder, apply, config} = await workshop(t);
    const {plan} = apply;
    const first = fs.readFileSync(join(folder, 'v1.json'));
    const save = () => studioOperation(root, apply);
    const receipt = replayed => ({version:1, target:plan.target, revision:2, replayed});

    // Replace the source name with a different inode before cleanup runs.
    const replacement = join(root, 'replacement');
    fs.writeFileSync(replacement, 'Another writer');
    let temporary;
    const link = fs.linkSync;
    const mock = t.mock.method(fs, 'linkSync', (source, destination) => {
      if (temporary || destination !== join(folder, 'v2.json')) return link(source, destination);
      if (linked) link(source, destination);
      fs.renameSync(replacement, source);
      temporary = source;
      if (!linked) throw Object.assign(Error('Link denied'), {code:'EPERM'});
    });
    syncBuiltinESMExports();
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });

    if (linked) assert.deepEqual(await save(), receipt(false));
    else await assert.rejects(save(), {code:'UNKNOWN_RESULT'});
    assert.ok(temporary);
    assert.equal(fs.readFileSync(temporary, 'utf8'), 'Another writer');
    assert.equal(fs.existsSync(join(folder, 'v2.json')), linked);
    assert.deepEqual(await save(), receipt(linked));
    assert.deepEqual(await save(), receipt(true));
    assert.equal(fs.readFileSync(temporary, 'utf8'), 'Another writer');
    assert.deepEqual(fs.readFileSync(join(folder, 'v1.json')), first);
    assert.deepEqual(fs.readdirSync(folder).sort(), ['comments.json', 'v1.json', 'v2.json', basename(temporary)]);
    const saved = revision(root, plan.video, plan.target, 2);
    assert.equal(saved.operation.operationId, plan.operationId);
    assert.deepEqual(saved.outputs, {text:plan.text, config});
  });
}
