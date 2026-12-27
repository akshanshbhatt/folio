import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {json, treeHash, write} from '../src/common.mjs';
import {identityOperation} from '../src/identity-snapshots.mjs';
import {stamp} from '../src/project-file.mjs';
import {verifyEdition} from '../src/series-assets.mjs';
import {workshop} from './fixtures/identity.mjs';

const privateData = /PRIVATE|folio-identity-|marker\.svg|DMSans|Workshop palette|\.folio\//;
const request = {video:'gears',shot:'axle'};

async function setup(t) {
  const {root,library} = await workshop(t);
  const parent = realpathSync(mkdtempSync(join(tmpdir(),'folio-exports-')));
  t.after(() => rmSync(parent,{recursive:true,force:true}));
  const destination = join(parent,'edition');
  const file = join(library,'series.json'), series = json(file);
  const marker = series.assets['axle-marker'].variants.standard.revisions.v2.representations.svg;
  const font = series.assets['drawing-face'].variants.regular.revisions.v1.representations.ttf;
  marker.source = 'PRIVATE source note';
  marker.credit = 'Workshop artist';
  font.dependencies = [{file:'DMSans-LICENSE.txt',roles:['designer'],rights:'PRIVATE font terms',redistribute:true}];
  const update = () => write(file,series);
  async function pin() {
    update();
    const p = await identityOperation(root,request,{plan:true});
    await identityOperation(root,request,{base:String(p.base),accept:p.approvalDigest});
    return p.selection;
  }
  const preview = (edition = destination) => identityOperation(root,request,{saved:'1',edition});
  const publish = (plan,edition = destination) =>
    identityOperation(root,request,{saved:'1',edition,approve:plan.approvalDigest});
  return {root,library,parent,destination,marker,font,update,pin,preview,publish};
}

test('02-H · an unshared parent keeps even its licensed companion out of the edition',async t => {
  const {root,destination,pin,preview,publish} = await setup(t);
  const selection = await pin(), before = treeHash(root);
  const plan = await preview();
  assert.match(plan.approvalDigest,/^[a-f0-9]{64}$/);
  assert.deepEqual(plan.assets.map(a => a.include),[false,false]);
  assert.equal(plan.assets[1].dependencies[0].include,false);
  assert.equal(existsSync(destination),false);
  const receipt = await publish(plan);
  assert.match(receipt.revision,/^[a-f0-9]{64}$/);
  const edition = verifyEdition(destination,receipt.revision);
  assert.deepEqual(readdirSync(destination),['edition.json']);
  assert.deepEqual(edition.files,{});
  const [marker,font] = edition.shots[0].roles.designer.assets;
  assert.equal(marker.sha256,selection.assets[0].sha256);
  assert.deepEqual(font.dependencies,selection.assets[1].dependencies);
  assert.doesNotMatch(JSON.stringify([plan,receipt,edition]),privateData);
  assert.equal(treeHash(root),before);
});

test('02-H · only approved files and companions carry bytes and public attribution',async t => {
  const {root,library,destination,marker,pin,preview,publish} = await setup(t);
  marker.redistribute = true;
  marker.dependencies = [
    {file:'PRIVATE-color',roles:['designer'],redistribute:true,rights:'Workshop colors',credit:'Colorist',source:'PRIVATE'},
    {file:'PRIVATE-layout',roles:['designer'],rights:'PRIVATE layout terms'},
  ];
  for (const [i,dep] of marker.dependencies.entries()) write(join(library,dep.file),'paint '+i);
  await pin();
  const plan = await preview();
  assert.deepEqual(plan.assets.map(a => a.include),[true,false]);
  assert.deepEqual(plan.assets[0].dependencies.map(d => d.include),[true,false]);
  const receipt = await publish(plan), edition = verifyEdition(destination,receipt.revision);
  assert.doesNotMatch(JSON.stringify([plan,receipt,edition]),privateData);
  const [art] = edition.shots[0].roles.designer.assets;
  const [color,layout] = art.dependencies;
  assert.deepEqual(layout,stamp(join(library,'PRIVATE-layout')));
  for (const [source,item] of [[marker,art],[marker.dependencies[0],color]]) {
    assert.equal(item.path,'sources/'+item.sha256);
    assert.equal(item.credit,source.credit);
    assert.equal(item.rights,source.rights);
    assert.deepEqual(stamp(join(destination,item.path)),stamp(join(library,source.file)));
  }
  assert.deepEqual(readdirSync(join(destination,'sources')).sort(),[art.sha256,color.sha256].sort());
  const before = treeHash(root), path = join(destination,color.path);
  const bytes = readFileSync(path);
  rmSync(path);
  assert.throws(() => verifyEdition(destination,receipt.revision));
  writeFileSync(path,bytes);
  writeFileSync(join(destination,art.path),'changed');
  assert.throws(() => verifyEdition(destination,receipt.revision));
  assert.equal(treeHash(root),before);
});

test('02-H · widening, revoking or editing the reviewed grant requires fresh approval',async t => {
  const {marker,destination,pin,preview,publish,update} = await setup(t);
  await pin();
  const privatePlan = await preview();
  marker.redistribute = true;
  update();
  await assert.rejects(publish(privatePlan));
  const sharedPlan = await preview();
  assert.notEqual(sharedPlan.approvalDigest,privatePlan.approvalDigest);
  marker.credit = 'Another artist';
  update();
  await assert.rejects(publish(sharedPlan));
  marker.credit = 'Workshop artist';
  marker.redistribute = false;
  update();
  await assert.rejects(publish(sharedPlan));
  assert.equal(existsSync(destination),false);
});

test('02-H · the designer must still have access to every selected dependency',async t => {
  const {font,destination,pin,preview,publish,update} = await setup(t);
  await pin();
  const plan = await preview();
  font.dependencies[0].roles = ['writer'];
  update();
  for (const run of [preview,() => publish(plan)]) {
    await assert.rejects(run(),error => !privateData.test(error.message));
  }
  assert.equal(existsSync(destination),false);
});

test('02-H · a second filename cannot grant distribution of the same private bytes',async t => {
  const {marker,library,pin,preview,destination,update} = await setup(t);
  linkSync(join(library,'marker.svg'),join(library,'PRIVATE-alias'));
  marker.dependencies = [{file:'PRIVATE-alias',roles:['designer'],redistribute:false}];
  await pin();
  assert.equal((await preview()).assets[0].include,false);
  marker.redistribute = true;
  update();
  await assert.rejects(preview(),error => !privateData.test(error.message));
  assert.equal(existsSync(destination),false);
});

test('02-H · approve a new external location only and preserve existing contents',async t => {
  const {root,parent,destination,pin,preview,publish} = await setup(t);
  await pin();
  const plan = await preview();
  const other = join(parent,'other'), internal = join(root,'inside');
  const alias = join(parent,'alias');
  symlinkSync(root,alias);
  for (const path of [internal,join(alias,'inside')]) await assert.rejects(preview(path));
  await assert.rejects(publish(plan,other));
  assert.equal(existsSync(other),false);
  assert.equal(existsSync(internal),false);
  mkdirSync(destination);
  write(join(destination,'sentinel'),'preserve');
  const before = treeHash(destination);
  await assert.rejects(preview());
  await assert.rejects(publish(plan));
  assert.equal(treeHash(destination),before);
  renameSync(destination,other);
  const fresh = await preview();
  renameSync(parent,parent+'-original');
  t.after(() => rmSync(parent+'-original',{recursive:true,force:true}));
  mkdirSync(parent);
  await assert.rejects(publish(fresh));
  assert.equal(existsSync(destination),false);
});

test('02-H · a case alias of the project cannot turn an internal destination into an external one',async t => {
  const {root,pin} = await setup(t);
  const alias = root.toUpperCase();
  if (!existsSync(alias) || realpathSync.native(alias) !== realpathSync.native(root)) {
    return t.skip('The project volume distinguishes filename case.');
  }
  await pin();
  await assert.rejects(identityOperation(alias,request,{saved:'1',edition:join(root,'edition')}),/outside/);
});

test('02-H · never copy a filename in a rights statement into public metadata',async t => {
  const {pin,marker,preview} = await setup(t);
  marker.redistribute = true;
  marker.rights = 'See /PRIVATE/terms.txt';
  await pin();
  await assert.rejects(preview(),error => !privateData.test(error.message));
});
