import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, treeHash, write} from '../src/common.mjs';
import * as studio from '../src/studio.mjs';

const target = ['--target','scene/axle'];
const guard = join(ROOT,'tests/fixtures/cli-import-guard.mjs');
const blocked = ['./render.mjs','./studio-render.mjs','./studio-server.mjs','./skills-cli.mjs',
  './skill-files.mjs','@napi-rs/canvas','playwright-core'].join(',');

async function workshop(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-identity-cli-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const {root} = studio.initStudio(join(dir,'PRIVATE-workshop'));
  await studio.changeStudio(root,{action:'add',data:{id:'gears',title:'Gears',format:'hd'}});
  function run(status,...args) {
    const before = treeHash(root);
    const child = spawnSync(process.execPath,['--import',guard,join(ROOT,'src/cli.mjs'),'studio','identity',root,...args],
      {cwd:dir,encoding:'utf8',timeout:15000,env:{...process.env,FOLIO_TEST_BLOCK_IMPORTS:blocked}});
    assert.equal(child.status,status,child.error?.message ?? child.stderr);
    assert.equal(status ? child.stdout : child.stderr,'');
    assert.doesNotMatch(child.stdout+child.stderr,/PRIVATE|folio-identity-cli-/);
    assert.equal(treeHash(root),before);
    return status ? child.stderr : child.stdout;
  }
  return {root,run};
}

test('02-A · unbound inspection is headless, read-only and needs no saved scene',async t => {
  const {root,run} = await workshop(t);
  assert.equal(run(0,'gears',...target),'null\n');
  write(join(root,'library/identity.json'),{version:1,file:'PRIVATE-missing.json',series:'workshop',episodes:{}});
  assert.equal(run(0,'gears',...target,'--json'),'null\n');
  assert.match(run(0,'--help'),/studio identity DIR VIDEO --target scene\//);
});

test('02-A · require an existing video and one valid scene selector with no role override',async t => {
  const {run} = await workshop(t);
  for (const args of [[], ['missing',...target], ['gears'], ['gears','--target','visuals'],
    ['gears','--target','scene/../axle'], ['gears',...target,...target], ['gears',...target,'--role','writer'],
    ['gears',...target,'--channel','PRIVATE']]) {
    assert.ok(JSON.parse(run(1,...args,'--json')).error);
  }
});

test('02-A · private paths, parser snippets and rejected library names stay off both streams',async t => {
  const {root,run} = await workshop(t);
  const select = () => run(1,'gears',...target,'--json');
  write(join(root,'library/identity.json'),{version:1,file:'PRIVATE-missing.json',series:'workshop',episodes:{gears:'gears'}});
  assert.ok(JSON.parse(select()).error);
  write(join(root,'library/identity.json'),'{"PRIVATE"');
  assert.ok(JSON.parse(select()).error);
  write(join(root,'studio.json'),'{"PRIVATE"');
  assert.ok(JSON.parse(select()).error);
  assert.ok(run(1,'gears',...target).trim());
});

test('02-A · a replacement Studio directory cannot inherit inspection during module loading',async t => {
  const {root} = await workshop(t);
  const script = `
    import {cpSync,renameSync} from 'node:fs';
    import {studioCli} from './src/studio-cli.mjs';
    const root = process.argv[1];
    const reading = studioCli(['identity',root,'gears','--target','scene/axle','--json']);
    renameSync(root,root+'-prior');
    cpSync(root+'-prior',root,{recursive:true});
    await reading;
  `;
  const result = spawnSync(process.execPath,['--input-type=module','-e',script,root],{cwd:ROOT,encoding:'utf8',timeout:15000});
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.equal(JSON.parse(result.stderr).code,409);
  assert.doesNotMatch(result.stderr,/PRIVATE/);
});

test('02-C · read only the latest Visual ideas draft and reject malformed or redirected inputs',async t => {
  const {root} = await workshop(t);
  const read = () => studio.visualRevision(root,'gears');
  assert.equal(read(),null);
  const save = (base,accent) => studio.changeStudio(root,{action:'save',video:'gears',target:'visuals',base,
    outputs:{config:{theme:{accent}}}});
  await save(0,'#112233');
  const latest = await save(1,'#445566');
  const stages = join(root,'videos/gears/stages'), folder = join(stages,'visuals'), file = join(folder,'v2.json');
  for (const name of ['visuals/v1.json','visuals/comments.json','script/v1.json']) write(join(stages,name),'PRIVATE');
  assert.deepEqual(read(),latest);
  const source = readFileSync(file,'utf8');
  for (const data of [source.replace('"version": 2','"version": 2.0000000000000001'),
      source.replace('"script": 0','"script": 0.0'), source.replace('"theme":','"theme":{}, "theme":'),
      JSON.stringify({...latest,outputs:{text:'PRIVATE',config:null}})]) {
    assert.notEqual(data,source);
    writeFileSync(file,data);
    assert.throws(read);
  }
  rmSync(file);
  const outside = join(root,'other.json');
  write(outside,latest);
  symlinkSync(outside,file);
  assert.throws(read);
});
