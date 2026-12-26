import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, json, treeHash, write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {changeStudio, getStudio, productionInputs, studioContext} from '../src/studio.mjs';
import {workshop} from './fixtures/identity.mjs';

function inspect(root, video = 'gears', fail = false) {
  const before = treeHash(root);
  const result = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','identity',root,video,
    '--target','scene/axle','--json'],{cwd:root,encoding:'utf8',timeout:12000});
  assert.ifError(result.error);
  assert.equal(result.status,fail ? 1 : 0,result.stderr);
  assert.equal(fail ? result.stdout : result.stderr,'');
  assert.doesNotMatch(result.stdout + result.stderr,/PRIVATE|marker\.svg|DMSans|Workshop palette|folio-identity-/);
  assert.equal(treeHash(root),before);
  return JSON.parse(fail ? result.stderr : result.stdout);
}

test('02-A/B · Workshop videos share verified artwork and defaults without changing Studio inputs', async t => {
  const {root,library} = await workshop(t);
  function studio() {
    const ctx = studioContext(root,'gears','script');
    return {catalog:getStudio(root),assignment:ctx.assignment,production:productionInputs(ctx)};
  }
  const before = studio();
  assert.doesNotMatch(JSON.stringify(before),/axle-marker|technical-drawing|series.json/);
  const wide = inspect(root), short = inspect(root,'pulleys');
  for (const [report,id] of [[wide,'gears'],[short,'pulleys']]) {
    assert.deepEqual([report.version,report.video,report.series,report.episode,report.scene,report.shot,report.role],
      [1,id,'workshop',id,'opening','axle','designer']);
    assert.match(report.identityDigest,/^[a-f0-9]{64}$/);
    assert.equal(report.decisions['look.id'].value,'technical-drawing');
    assert.deepEqual(report.decisions['callout.order'].value,['right','left','above']);
    assert.equal(report.decisions['theme.accent'].locked,true);
    assert.deepEqual(report.assets.map(({asset,variant,revision,representation}) => [asset,variant,revision,representation]),
      [['axle-marker','standard','v2','svg'],['drawing-face','regular','v1','ttf']]);
    for (const [i,name] of ['marker.svg','DMSans.ttf'].entries()) {
      const {bytes,sha256} = report.assets[i];
      assert.deepEqual({bytes,sha256},stamp(join(library,name)));
    }
    assert.deepEqual(report.assets[1].dependencies,[stamp(join(library,'DMSans-LICENSE.txt'))]);
  }
  assert.notEqual(wide.identityDigest,short.identityDigest);
  assert.deepEqual(wide.assets,short.assets);
  assert.deepEqual(studio(),before);
});

test('02-B · role filtering, stable order, moving a library and changing one asset', async t => {
  const {root,library} = await workshop(t);
  const first = inspect(root);
  const episode = join(library,'gears.json'), data = json(episode);
  data.scenes[0].shots[0].uses.unshift({roles:['writer'],asset:'private-source'});
  data.defaults = [{key:'dialogue',source:'PRIVATE',value:'PRIVATE',roles:['designer']}];
  data.beats = [{text:'PRIVATE'}];
  write(episode,data);
  const file = join(library,'series.json'), series = json(file);
  series.board = [{note:'PRIVATE'}];
  series.defaults[0].source = 'PRIVATE';
  write(file,Object.fromEntries(Object.entries(series).reverse()));
  const moved = mkdtempSync(join(tmpdir(),'folio-moved-'));
  t.after(() => rmSync(moved,{recursive:true,force:true}));
  cpSync(root,moved,{recursive:true});
  assert.deepEqual(inspect(moved),first);
  const art = join(library,'marker.svg');
  writeFileSync(art,readFileSync(art,'utf8')+'\n');
  const second = inspect(root);
  assert.notEqual(first.identityDigest,second.identityDigest);
  assert.notEqual(first.assets[0].sha256,second.assets[0].sha256);
});

test('02-B · label.face must identify exactly one designer font representation', async t => {
  const {root,library} = await workshop(t);
  const file = join(library,'gears.json'), data = json(file);
  const uses = data.scenes[0].shots[0].uses, font = uses.pop();
  for (const replacements of [[],[font,font]]) {
    uses.splice(1,2,...replacements);
    write(file,data);
    assert.match(inspect(root,'gears',true).error,/label\.face/);
  }
});

test('02-C · a conflicting Studio accent stops inspection for just the selected video', async t => {
  const {root} = await workshop(t);
  const save = (base,accent) => changeStudio(root,{action:'save',video:'gears',target:'visuals',base,
    outputs:{config:{theme:{accent}}}});
  await save(0,'#bb3344');
  const {error} = inspect(root,'gears',true);
  for (const text of ['theme.accent','series','Visual ideas']) assert.ok(error.includes(text),error);
  assert.equal(inspect(root,'pulleys').decisions['theme.accent'].value,'#126b68');
  await save(1,'#126b68');
  const accent = inspect(root).decisions['theme.accent'];
  assert.equal(accent.locked,true);
  assert.equal(accent.visualsRevision,2);
});

test('02-B · distinguish a missing shot from a missing file without disclosing private paths', async t => {
  const {root,library} = await workshop(t);
  const file = join(library,'gears.json'), row = json(file);
  const shot = row.scenes[0].shots[0];
  shot.id = 'different';
  write(file,row);
  const missingShot = inspect(root,'gears',true).error;
  shot.id = 'axle';
  write(file,row);
  rmSync(join(library,'marker.svg'));
  const missingAsset = inspect(root,'gears',true).error;
  assert.notEqual(missingShot,missingAsset);
  assert.match(missingShot,/shot/i);
  assert.match(missingAsset,/asset/i);
});
