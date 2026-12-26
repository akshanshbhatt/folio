import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {json, treeHash, write} from '../src/common.mjs';
import {identityOperation} from '../src/identity-snapshots.mjs';
import {resolveIdentity} from '../src/studio-identity.mjs';
import {withLock} from '../src/integrity.mjs';
import {workshop} from './fixtures/identity.mjs';

const request = {video:'gears',shot:'axle'};
const store = root => join(root,'.folio/identity/gears/axle');
const plan = root => identityOperation(root,request,{plan:true});
const saved = (root,n='latest') => identityOperation(root,request,{saved:n});
const accept = (root,p,options) => identityOperation(root,request,{accept:p.approvalDigest,base:String(p.base)},options);
const conflict = {statusCode:409};
function intercept(t,method,callback) {
  const original = fs[method];
  t.mock.method(fs,method,(...args) => callback(original,...args));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('02-E · only shots using the modified texture need a new approval',async t => {
  const {root,library} = await workshop(t);
  const file = join(library,'series.json'), series = json(file);
  const v2 = series.assets['axle-marker'].variants.standard.revisions.v2;
  const texture = join(library,'texture.dat');
  write(texture,'first');
  v2.representations.ink = {...v2.representations.svg,dependencies:['texture.dat']};
  write(file,series);
  const episode = join(library,'gears.json'), data = json(episode);
  data.scenes[0].shots[0].uses[0].representation = 'ink';
  write(episode,data);
  const first = await plan(root);
  const other = () => resolveIdentity(root,{...request,video:'pulleys'});
  const short = other();
  write(texture,'other');
  assert.deepEqual(other(),short);
  const second = await plan(root);
  assert.notEqual(second.selection.identityDigest,first.selection.identityDigest);
  await assert.rejects(accept(root,first),conflict);
  assert.equal(await saved(root),null);
  await accept(root,second);
  assert.deepEqual((await saved(root)).selection,second.selection);
});

test('08-G · a different project’s matching selection cannot stand in for this approval',async t => {
  const {root} = await workshop(t);
  const copy = root+'-copy';
  t.after(() => fs.rmSync(copy,{recursive:true,force:true}));
  fs.cpSync(root,copy,{recursive:true});
  const a = await plan(root), b = await plan(copy);
  await accept(root,a);
  fs.cpSync(store(root),store(copy),{recursive:true});
  assert.deepEqual(await saved(root),await saved(copy));
  for (const p of [a,b]) await assert.rejects(accept(copy,p),conflict);
});

test('02-F · a dependency changed after staging cannot publish',async t => {
  const {root,library} = await workshop(t);
  const p = await plan(root);
  let touched = false;
  intercept(t,'linkSync',(link,from,to) => {
    link(from,to);
    if (to.startsWith(join(store(root),'files')) && !touched) {
      fs.appendFileSync(join(library,'DMSans-LICENSE.txt'),'changed');
      touched = true;
    }
  });
  await assert.rejects(accept(root,p),conflict);
  assert.ok(touched);
  assert.equal(await saved(root),null);
});

test('08-G · refuse a replaced temporary record and leave the replacement untouched',async t => {
  const {root} = await workshop(t);
  const p = await plan(root);
  let temp;
  intercept(t,'lstatSync',(stat,path,options) => {
    const actual = stat(path,options);
    if (!temp && path.startsWith(join(store(root),'.revision-')) && path.endsWith('.tmp') && actual) {
      temp = path;
      fs.renameSync(path,path+'.prior');
      fs.writeFileSync(path,'PRIVATE');
    }
    return actual;
  });
  await assert.rejects(accept(root,p));
  assert.equal(fs.readFileSync(temp,'utf8'),'PRIVATE');
  assert.equal(await saved(root),null);
});

for (const phase of ['copy','link','reply']) {
  test('08-G · storage failure at '+phase+' leaves one verifiable result on retry',async t => {
    const {root,library} = await workshop(t);
    const first = await plan(root);
    await accept(root,first);
    const v1 = fs.readFileSync(join(store(root),'v1.json'));
    fs.appendFileSync(join(library,'marker.svg'),'\n');
    const p = await plan(root);
    let failed = false;
    intercept(t,'linkSync',(link,from,to) => {
      const atFault = phase === 'copy' ? to.startsWith(join(store(root),'files')) : to === join(store(root),'v2.json');
      if (failed || !atFault) return link(from,to);
      failed = true;
      if (phase === 'reply') link(from,to);
      throw Object.assign(Error('PRIVATE'),{code:'ENOSPC'});
    });
    await assert.rejects(accept(root,p),error => error.statusCode === 503 && !error.message.includes('PRIVATE'));
    assert.ok(failed);
    assert.equal((await saved(root)).revision,phase === 'reply' ? 2 : 1);
    assert.equal((await accept(root,p)).replayed,phase === 'reply');
    assert.deepEqual(await saved(root),{revision:2,selection:p.selection});
    assert.deepEqual(fs.readFileSync(join(store(root),'v1.json')),v1);
  });
}

test('08-G · stop on damaged, redirected, ambiguous or incomplete history even for a replay',async t => {
  const {root,library} = await workshop(t);
  const p = await plan(root);
  await accept(root,p);
  fs.appendFileSync(join(library,'marker.svg'),'\n');
  await accept(root,await plan(root));
  const file = join(store(root),'v1.json'), before = fs.readFileSync(file,'utf8');
  const blocked = async () => {
    const tree = treeHash(root);
    for (const run of [() => plan(root), () => saved(root), () => accept(root,p)]) {
      await assert.rejects(run(),error => !error.message.includes('PRIVATE'));
    }
    assert.equal(treeHash(root),tree);
  };
  fs.rmSync(file);
  await blocked();
  for (const text of [before.replace('"version": 1','"version":1,"version":1'),before.replace('"revision": 1','"revision": 1.0'),
    before.replace('technical-drawing','PRIVATE')]) {
    assert.notEqual(text,before);
    fs.writeFileSync(file,text);
    await blocked();
  }
  fs.rmSync(file);
  write(join(root,'PRIVATE'),before);
  fs.symlinkSync(join(root,'PRIVATE'),file);
  await blocked();
});

test('02-F · lock the manifest directory after Studio and cancel without stealing the series lock',async t => {
  const {root,library} = await workshop(t);
  const nested = join(library,'collection');
  fs.mkdirSync(nested);
  for (const name of fs.readdirSync(library)) if (!['identity.json','collection'].includes(name)) {
    fs.renameSync(join(library,name),join(nested,name));
  }
  const file = join(library,'identity.json');
  write(file,{...json(file),file:'collection/series.json'});
  const p = await plan(root), lock = join(nested,'.folio/series-edit.lock');
  const signal = new AbortController();
  await withLock(lock,async () => {
    const original = fs.readFileSync(lock);
    const pending = accept(root,p,{signal:signal.signal});
    assert.equal(json(join(root,'.folio/studio.lock')).pid,process.pid);
    signal.abort();
    await assert.rejects(pending);
    assert.deepEqual(fs.readFileSync(lock),original);
    assert.equal(await saved(root),null);
  });
  assert.equal((await accept(root,p)).revision,1);
});

test('02-F · a changed mapping while waiting for Studio invalidates the operation',async t => {
  const {root,library} = await workshop(t);
  const p = await plan(root);
  let pending;
  await withLock(join(root,'.folio/studio.lock'),() => {
    pending = accept(root,p);
    fs.cpSync(join(library,'series.json'),join(library,'other.json'));
    const file = join(library,'identity.json');
    write(file,{...json(file),file:'other.json'});
  });
  await assert.rejects(pending,conflict);
  assert.equal(await saved(root),null);
  assert.equal((await plan(root)).selection.identityDigest,p.selection.identityDigest);
});

test('02-E · relink only the missing file and keep the receipt and verified copies intact',async t => {
  const {root} = await workshop(t);
  const p = await plan(root);
  await accept(root,p);
  const hash = p.selection.assets[1].dependencies[0].sha256;
  fs.rmSync(join(store(root),'files',hash));
  const opened = [];
  intercept(t,'openSync',(open,path,flags,mode) => {
    if (path.includes('.prepare-') && flags === 'wx') opened.push(path);
    return open(path,flags,mode);
  });
  const before = fs.readFileSync(join(store(root),'v1.json'));
  await identityOperation(root,request,{relink:'1'});
  assert.deepEqual(opened.map(path => path.split('/').at(-1)),[hash]);
  assert.deepEqual(fs.readFileSync(join(store(root),'v1.json')),before);
  assert.deepEqual((await saved(root)).selection,p.selection);
});
