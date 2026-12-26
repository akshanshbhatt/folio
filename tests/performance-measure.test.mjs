import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ROOT} from '../src/common.mjs';

test('07-E · a failed measurement leaves no partial report, private diagnostic or disposable project', t => {
  const dir = mkdtempSync(join(tmpdir(),'folio-probe-test-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const result = spawnSync(process.execPath,[join(ROOT,'docs/specs/07-measure.mjs')],{
    cwd:dir,encoding:'utf8',timeout:15000,
    env:{...process.env,TMPDIR:dir,TMP:dir,TEMP:dir,FOLIO_BROWSER:join(dir,'PRIVATE')},
  });
  assert.ifError(result.error);
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/measurement failed/i);
  assert.doesNotMatch(result.stderr,/PRIVATE|file:\/\//);
  assert.ok(!result.stderr.includes(dir));
  assert.deepEqual(readdirSync(dir),[]);
});

test('07-A · a count match cannot hide the wrong video, title or search target', async () => {
  const {checkVideos,checkSearch} = await import('../docs/specs/07-measure.mjs');
  const card = {id:'video-1',title:'Workshop 1'};
  const row = {video:card.id,title:card.title,target:'script',version:1,excerpt:'Name the axle.'};
  checkVideos([card],1);
  checkSearch([row],1);
  assert.throws(() => checkVideos([card,card],2));
  assert.throws(() => checkVideos([{...card,title:'Other'}],1));
  assert.throws(() => checkSearch([{...row,video:'video-2'}],1));
  assert.throws(() => checkSearch([{...row,target:'story'}],1));
});

test('07-D · replacing the scratch folder blocks publication and preserves its new owner', async t => {
  const {withFixture} = await import('../docs/specs/07-measure.mjs');
  let original;
  await assert.rejects(withFixture(async dir => {
    original = dir;
    renameSync(dir,dir+'-moved');
    t.after(() => {
      for (const path of [dir,dir+'-moved']) rmSync(path,{recursive:true,force:true});
    });
    mkdirSync(dir);
    writeFileSync(join(dir,'keep'),'unrelated');
    return 'partial result';
  }));
  assert.deepEqual(readdirSync(original),['keep']);
});
