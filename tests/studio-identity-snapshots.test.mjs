import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT, json, treeHash, write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {getStudio} from '../src/studio.mjs';
import {workshop} from './fixtures/identity.mjs';

function command(root,valid,...args) {
  const child = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','identity',root,'gears',
    '--target','scene/axle','--json',...args],{encoding:'utf8',timeout:12000});
  assert.ifError(child.error);
  assert.equal(child.status,valid ? 0 : 1,child.stderr);
  assert.equal(valid ? child.stderr : child.stdout,'');
  assert.doesNotMatch(child.stdout+child.stderr,/PRIVATE|folio-identity-|marker\.svg|DMSans|Workshop palette/);
  return JSON.parse(valid ? child.stdout : child.stderr);
}

const accept = ({approvalDigest,base}) => ['--accept',approvalDigest,'--base',String(base)];
const receipt = ({selection,base},replayed) => ({revision:base+1,identityDigest:selection.identityDigest,replayed});
const store = root => join(root,'.folio/identity/gears/axle');

test('02-D/E · save a private selection once, verify offline and replay after a later edit', async t => {
  const {root,library} = await workshop(t);
  const run = (...args) => command(root,true,...args);
  const before = treeHash(root), catalog = getStudio(root);
  const plan = run('--plan');
  assert.deepEqual(plan.selection,run());
  assert.equal(plan.base,0);
  assert.match(plan.approvalDigest,/^[a-f0-9]{64}$/);
  assert.equal(run('--saved','latest'),null);
  assert.equal(treeHash(root),before);
  assert.equal(command(root,false,'--accept',plan.selection.identityDigest,'--base','0').code,409);
  assert.deepEqual(run(...accept(plan)),receipt(plan,false));
  for (const asset of plan.selection.assets) {
    for (const {sha256,bytes} of [asset,...asset.dependencies]) {
      assert.deepEqual(stamp(join(store(root),'files',sha256)),{sha256,bytes});
    }
  }
  const first = readFileSync(join(store(root),'v1.json'));
  appendFileSync(join(library,'marker.svg'),'\n');
  const second = run('--plan');
  assert.equal(second.base,1);
  assert.notEqual(second.selection.identityDigest,plan.selection.identityDigest);
  assert.deepEqual(run(...accept(second)),receipt(second,false));
  assert.equal(readdirSync(join(store(root),'files')).length,4);
  assert.equal(command(root,false,...accept({...second,base:0})).code,409);
  assert.deepEqual(run(...accept(plan)),receipt(plan,true));
  assert.deepEqual(readFileSync(join(store(root),'v1.json')),first);
  assert.deepEqual(getStudio(root),catalog);
  rmSync(library,{recursive:true});
  const saved = treeHash(root);
  assert.equal(run(),null);
  assert.deepEqual(run('--saved','1'),{revision:1,selection:plan.selection});
  assert.deepEqual(run('--saved','latest'),{revision:2,selection:second.selection});
  assert.equal(treeHash(root),saved);
  command(root,false,'--plan');
  command(root,false,'--relink','1');
});

test('02-E · a copied project needs fresh approval, a moved source can restore only exact missing bytes', async t => {
  const {root,library} = await workshop(t);
  const plan = command(root,true,'--plan');
  const moved = root+'-moved';
  t.after(() => rmSync(moved,{recursive:true,force:true}));
  cpSync(root,moved,{recursive:true});
  const manifest = join(moved,'library/series.json');
  const series = json(manifest);
  write(manifest,Object.fromEntries(Object.entries(series).reverse()));
  const fresh = command(moved,true,'--plan');
  assert.deepEqual(fresh.selection,plan.selection);
  assert.notEqual(fresh.approvalDigest,plan.approvalDigest);
  assert.equal(command(moved,false,...accept(plan)).code,409);
  assert.deepEqual(command(moved,true,...accept(fresh)),receipt(fresh,false));
  const original = join(library,'marker.svg');
  const replacement = join(moved,'library/PRIVATE.svg');
  renameSync(join(moved,'library/marker.svg'),replacement);
  series.assets['axle-marker'].variants.standard.revisions.v2.representations.svg.file = 'PRIVATE.svg';
  write(manifest,series);
  const saved = join(store(moved),'files',plan.selection.assets[0].sha256);
  const record = readFileSync(join(store(moved),'v1.json'));
  rmSync(saved);
  for (const args of [['--saved','latest'],['--plan']]) {
    assert.match(command(moved,false,...args).error,/--relink 1/);
  }
  assert.match(command(moved,false,'--relink','2').error,/no such saved/i);
  appendFileSync(replacement,' ');
  const mismatch = command(moved,false,'--relink','1');
  assert.equal(mismatch.code,409);
  assert.match(mismatch.error,/backup/i);
  assert.doesNotMatch(mismatch.error,/plan/i);
  assert.throws(() => readFileSync(saved),{code:'ENOENT'});
  cpSync(original,replacement);
  assert.deepEqual(command(moved,true,'--relink','1'),{revision:1,selection:plan.selection});
  assert.deepEqual(stamp(saved),stamp(original));
  assert.deepEqual(readFileSync(join(store(moved),'v1.json')),record);
  appendFileSync(saved,'damage');
  const damaged = treeHash(moved);
  for (const args of [['--relink','1'],['--saved','1'],accept(fresh),['--plan']]) command(moved,false,...args);
  assert.equal(treeHash(moved),damaged);
});

test('02-D/F · reject a revoked dependency, missing control or redirected library before publication', async t => {
  const {root,library} = await workshop(t);
  const manifest = join(library,'series.json'), episode = join(library,'gears.json');
  const series = json(manifest), data = json(episode);
  const marker = series.assets['axle-marker'].variants.standard.revisions.v2.representations.svg;
  const face = series.assets['drawing-face'].variants.regular.revisions.v1.representations.ttf;
  marker.controls = ['ring.color'];
  data.scenes[0].shots[0].uses[0].requires = ['ring.color'];
  write(episode,data);
  write(manifest,series);
  const plan = command(root,true,'--plan');
  function rejected() {
    command(root,false,...accept(plan));
    assert.equal(command(root,true,'--saved','latest'),null);
    assert.throws(() => readdirSync(join(root,'.folio/studio-jobs')),{code:'ENOENT'});
  }
  marker.controls = [];
  write(manifest,series);
  rejected();
  marker.controls = ['ring.color'];
  face.dependencies = [{file:'DMSans-LICENSE.txt',roles:['writer']}];
  write(manifest,series);
  rejected();
  face.dependencies = ['DMSans-LICENSE.txt'];
  write(manifest,series);
  const outside = join(root,'PRIVATE');
  mkdirSync(outside);
  rmdirSync(join(library,'.folio'));
  symlinkSync(outside,join(library,'.folio'));
  rejected();
  rmSync(join(library,'.folio'));
  symlinkSync(outside,join(root,'.folio/identity'));
  command(root,false,...accept(plan));
  assert.deepEqual(readdirSync(outside),[]);
});

test('02-D · incomplete and mixed CLI requests have no side effects',async t => {
  const {root} = await workshop(t);
  const p = command(root,true,'--plan');
  const before = treeHash(root);
  for (const args of [['--accept',p.approvalDigest],['--base','0'],['--accept','PRIVATE','--base','0'],
    ['--saved','0'],['--relink','latest'],['--saved','latest',...accept(p)],['--plan','--relink','1'],
    ['--accept',p.approvalDigest,'--base','9007199254740992']]) {
    assert.ok(command(root,false,...args).error);
  }
  assert.equal(treeHash(root),before);
});
