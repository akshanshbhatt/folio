import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {json, write} from '../src/common.mjs';
import {jobSettings} from '../src/studio-jobs.mjs';
import {changeStudio, getStudio, initStudio, productionInputs, studioContext, videoFolder} from '../src/studio.mjs';

async function project(t) {
  const {root} = initStudio(mkdtempSync(join(tmpdir(), 'folio-performance-')));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  for (const id of ['bridge', 'island']) await changeStudio(root, {action:'add', data:{id, title:id}});
  const file = join(videoFolder(root, 'bridge'), 'standout.json');
  const edit = (base, data) => changeStudio(root, {action:'performance', video:'bridge', base, data});
  return {root, file, edit};
}

test('standout marks and observations persist per video without changing production or queue inputs', async t => {
  const {root, file, edit} = await project(t);
  // Motion scenes may already use performance.json for narration timings.
  const timing = join(videoFolder(root, 'bridge'), 'performance.json');
  write(timing, {words:[{text:'bridge',start:0,end:1}]});
  const original = readFileSync(timing);
  await changeStudio(root, {action:'save', video:'bridge', target:'script', base:0, outputs:{text:'One bridge.'}});
  const before = studioContext(root, 'bridge');
  const catalog = getStudio(root);
  assert.deepEqual(catalog.performance, {});
  assert.equal(before.performance, null);
  assert.equal(existsSync(file), false);

  const mark = await edit(0, {standout:true});
  assert.deepEqual(mark, {schema:1, revision:1, standout:true, tags:[], note:'', updated:mark.updated});
  assert.equal(new Date(mark.updated).toISOString(), mark.updated);
  const details = await edit(1, {
    tags:[' Side   by side ', 'side by SIDE', 'Cold open'], note:'  Above average first-day views.  ',
  });
  assert.deepEqual(details.tags, ['Side by side', 'Cold open']);
  assert.equal(details.note, 'Above average first-day views.');
  assert.equal(details.standout, true);
  assert.deepEqual(json(file), details);
  assert.deepEqual(getStudio(root), {...catalog, performance:{bridge:details}});
  assert.equal(studioContext(root, 'island').performance, null);
  const after = studioContext(root, 'bridge');
  assert.deepEqual(after, {...before, performance:details});
  assert.deepEqual(productionInputs(after), productionInputs(before));
  assert.equal(jobSettings(root, after, {}).base, jobSettings(root, before, {}).base);

  await changeStudio(root, {action:'spec', video:'bridge', base:1, data:{title:'New title'}});
  const unmarked = await edit(2, {standout:false});
  assert.deepEqual(unmarked, {...details, revision:3, standout:false, updated:unmarked.updated});
  assert.deepEqual(getStudio(root).performance, {bridge:unmarked});
  const restored = await edit(3, {standout:true});
  assert.deepEqual(restored, {...details, revision:4, updated:restored.updated});
  const clear = await edit(4, {tags:[], note:''});
  assert.deepEqual(clear, {...mark, revision:5, updated:clear.updated});
  assert.equal(studioContext(root, 'bridge').video.title, 'New title');
  assert.deepEqual(readFileSync(timing), original);
});

test('stale and invalid performance edits never replace the saved observations', async t => {
  const {edit, file} = await project(t);
  const saved = await edit(0, {tags:['Thumbnail'], note:'Try another close-up.'});
  assert.equal(saved.standout, false);
  const before = readFileSync(file);
  await assert.rejects(edit(0, {standout:true}), {statusCode:409});
  for (const data of [null, [], {}, {revision:9}, {standout:true, title:'Extra'}, {standout:1}, {standout:'false'},
    {note:null}, {note:'a'.repeat(2001)}, {tags:'script'}, {tags:['']}, {tags:['  ']}, {tags:[42]},
    {tags:['a,b']}, {tags:['a'.repeat(61)]}, {tags:Array.from({length:13}, (_, i) => String(i))}]) {
    await assert.rejects(edit(1, data), {statusCode:400});
  }
  assert.deepEqual(readFileSync(file), before);
  const concurrent = await Promise.allSettled([edit(1, {standout:true}), edit(1, {note:'Another note'})]);
  assert.deepEqual(concurrent.find(r => r.status === 'fulfilled').value, json(file));
  assert.equal(concurrent.find(r => r.status === 'rejected').reason.statusCode, 409);
});

test('Studio will not read or replace a linked performance record', {skip:process.platform === 'win32'}, async t => {
  const {root, file, edit} = await project(t);
  const other = join(videoFolder(root, 'island'), 'standout.json');
  const record = {schema:1, revision:1, standout:true, note:'Private', tags:[], updated:new Date().toISOString()};
  write(other, record);
  symlinkSync(other, file);
  assert.throws(() => getStudio(root), /local file/);
  assert.throws(() => studioContext(root, 'bridge'), /local file/);
  await assert.rejects(edit(1, {standout:false}), /local file/);
  assert.deepEqual(json(other), record);
});

test('an invalid or unfamiliar performance record is never silently overwritten', async t => {
  const {file, edit} = await project(t);
  const saved = await edit(0, {standout:true});
  for (const fields of [{schema:2}, {revision:0}, {standout:'yes'}, {tags:[{}]}, {other:'unknown'}]) {
    const record = {...saved, ...fields};
    write(file, record);
    await assert.rejects(edit(record.revision, {standout:false}), {statusCode:400});
    assert.deepEqual(json(file), record);
  }
});
