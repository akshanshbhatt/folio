import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {canonical, digest, json, ROOT, treeHash, write} from '../src/common.mjs';
import {identityOperation} from '../src/identity-snapshots.mjs';
import {workshop} from './fixtures/identity.mjs';

const request = {video:'gears',shot:'axle'};
const give = (root,handoff) => identityOperation(root,request,{saved:'1',handoff});
async function setup(t) {
  const {root,library} = await workshop(t);
  const file = join(library,'series.json'), series = json(file);
  series.defaults[0].source = 'PRIVATE references/example.md';
  series.defaults[0].revision = 'PRIVATE revision';
  const svg = series.assets['axle-marker'].variants.standard.revisions.v2.representations.svg;
  Object.assign(svg,{controls:['ring.color'],source:'PRIVATE drawing',credit:'PRIVATE studio'});
  const episode = join(library,'gears.json'), script = json(episode);
  script.scenes[0].shots[0].uses[0].requires = ['ring.color'];
  script.scenes[0].shots[0].uses.push({roles:['writer'],asset:'hidden-use'});
  write(episode,script);
  write(file,series);
  const {selection,approvalDigest} = await identityOperation(root,request,{plan:true});
  await identityOperation(root,request,{accept:approvalDigest,base:'0'});
  return {root,library,file,series,svg,selection};
}

test('02-H · an agent receives decisions and logical IDs, only the host renderer receives stamps',async t => {
  const {root,selection} = await setup(t);
  const before = treeHash(root);
  const agent = await give(root,'agent');
  const decisions = Object.fromEntries(Object.entries(selection.decisions).map(([key,{value,locked}]) => [key,{value,locked}]));
  assert.deepEqual(agent,{decisions,assets:selection.assets.map(({asset,variant,revision,representation}) =>
    ({asset,variant,revision,representation}))});
  assert.equal(agent.decisions['theme.accent'].locked,true);
  assert.doesNotMatch(JSON.stringify(agent),/sha256|bytes|history|Digest|scope|controls/);
  const renderer = await give(root,'renderer');
  const {inputDigest,...inputs} = renderer;
  assert.deepEqual(inputs,{version:1,decisions,assets:selection.assets});
  assert.equal(inputDigest,digest(canonical(inputs)));
  assert.notEqual(inputDigest,selection.identityDigest);
  for (const [recipient,packet] of [['agent',agent],['renderer',renderer]]) {
    const result = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','identity',root,'gears',
      '--target','scene/axle','--saved','1','--handoff',recipient,'--json'],{encoding:'utf8',timeout:10000});
    assert.equal(result.status,0,result.stderr);
    assert.deepEqual(JSON.parse(result.stdout),packet);
    assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE|folio-identity-|references|DMSans|marker\.svg|hidden-use|Workshop/);
  }
  assert.equal(treeHash(root),before);
});

test('02-H · changed sources, revoked access and unbinding prevent new handoffs but preserve owner history',async t => {
  const {root,library,file,series,svg,selection} = await setup(t);
  const deny = async () => {
    const before = treeHash(root);
    for (const recipient of ['agent','renderer']) {
      await assert.rejects(give(root,recipient),e => !/PRIVATE|folio-identity-|DMSans/.test(e.message));
    }
    assert.deepEqual((await identityOperation(root,request,{saved:'1'})).selection,selection);
    assert.equal(treeHash(root),before);
  };
  svg.roles = ['writer'];
  write(file,series);
  await deny();
  svg.roles = ['designer'];
  write(file,series);
  fs.appendFileSync(join(library,'marker.svg'),'\n');
  await deny();
  fs.rmSync(join(library,'identity.json'));
  await deny();
});

test('02-H · deny missing or corrupt private copies and reject ambiguous recipient options',async t => {
  const {root,selection} = await setup(t);
  const before = treeHash(root);
  for (const options of [{handoff:'agent'},{saved:'latest',handoff:'agent'},{saved:'1',handoff:'writer'},
    {saved:'1',handoff:'agent',edition:root},{saved:'1',approve:'a'.repeat(64)},{saved:'2',handoff:'renderer'}]) {
    await assert.rejects(identityOperation(root,request,options));
  }
  assert.equal(treeHash(root),before);
  const path = join(root,'.folio/identity/gears/axle/files',selection.assets[1].dependencies[0].sha256);
  fs.appendFileSync(path,'damaged');
  await assert.rejects(give(root,'agent'));
  fs.rmSync(path);
  await assert.rejects(give(root,'renderer'),/--relink 1/);
});

test('02-H · withdrawing permission during edition staging prevents publication',async t => {
  const {root,file,series,svg} = await setup(t);
  svg.redistribute = true;
  write(file,series);
  const dir = root+'-edition';
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const options = {saved:'1',edition:dir};
  const {approvalDigest} = await identityOperation(root,request,options);
  const {writeFileSync} = fs;
  let changed = false;
  t.mock.method(fs,'writeFileSync',(path,...args) => {
    writeFileSync(path,...args);
    if (typeof path === 'string' && path.endsWith('/edition.json')) {
      changed = true;
      svg.redistribute = false;
      writeFileSync(file,JSON.stringify(series));
    }
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(identityOperation(root,request,{...options,approve:approvalDigest}));
  assert.ok(changed);
  assert.equal(fs.existsSync(dir),false);
  assert.deepEqual(fs.readdirSync(join(root,'.folio')).sort(),['identity']);
});
