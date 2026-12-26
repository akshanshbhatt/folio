import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {json, treeHash, write} from '../src/common.mjs';
import {IdentityError, resolveIdentity} from '../src/studio-identity.mjs';
import {workshop} from './fixtures/identity.mjs';

const inspect = root => resolveIdentity(root,{video:'gears',shot:'axle'});
function refuse(root) {
  const before = treeHash(root);
  assert.throws(() => inspect(root), error => {
    assert.ok(error instanceof IdentityError);
    assert.doesNotMatch(error.message,/PRIVATE|folio-identity-|Workshop palette|DMSans/);
    return true;
  });
  assert.equal(treeHash(root),before);
}

test('02-A · an unmapped video skips the series even if the mapped video cannot open it', async t => {
  const {root,library} = await workshop(t);
  const file = join(library,'identity.json');
  write(file,{...json(file),episodes:{pulleys:'pulleys'}});
  write(join(library,'series.json'),'PRIVATE broken manifest');
  const before = treeHash(root);
  assert.equal(inspect(root),null);
  assert.equal(treeHash(root),before);
  assert.throws(() => resolveIdentity(root,{video:'pulleys',shot:'axle'}),IdentityError);
});

for (const [name,patch] of [
  ['unknown version',{version:2}], ['extra field',{role:'PRIVATE'}],
  ['invalid ID',{episodes:{gears:'../PRIVATE'}}], ['duplicate destination',{episodes:{gears:'gears',pulleys:'gears'}}],
  ['wrong series',{series:'elsewhere'}], ['missing episode',{episodes:{gears:'unknown'}}],
  ['traversal',{file:'../library/series.json'}],
]) {
  test('02-A · refuse '+name+' in a project binding', async t => {
    const {root,library} = await workshop(t);
    const file = join(library,'identity.json');
    write(file,{...json(file),...patch});
    refuse(root);
  });
}

test('02-B · reject ambiguous keys, invalid UTF-8 and rounded numbers before trusting a library', async t => {
  const {root,library} = await workshop(t);
  const file = join(library,'series.json'), original = JSON.stringify(json(file));
  const invalid = Buffer.from(original);
  invalid[invalid.indexOf('Workshop palette')] = 0xff;
  for (const source of [invalid, original.replace('{','{"\\u0069d":"PRIVATE",'),
    original.replace('"version":1','"version":1.00000000000000001')]) {
    fs.writeFileSync(file,source);
    refuse(root);
  }
  fs.writeFileSync(file,original);
  const episode = join(library,'gears.json');
  write(episode,JSON.stringify(json(episode)).replace('{"asset":','{"asset":"PRIVATE","asset":'));
  refuse(root);
});

test('02-B · require an explicit designer role and one matching shot across the episode', async t => {
  const {root,library} = await workshop(t);
  const manifest = join(library,'series.json'), series = json(manifest);
  write(manifest,{...series,roles:['writer']});
  refuse(root);
  write(manifest,series);
  const file = join(library,'gears.json'), episode = json(file);
  episode.scenes.push({id:'closing',shots:[{id:'axle'}]});
  write(file,episode);
  refuse(root);
});

test('02-B · a nested manifest resolves its own files and cannot be redirected', async t => {
  const {root,library} = await workshop(t);
  const expected = inspect(root), file = join(library,'identity.json'), binding = json(file);
  const nested = join(library,'catalog');
  fs.mkdirSync(nested);
  for (const name of fs.readdirSync(library)) {
    if (name !== 'identity.json' && name !== 'catalog') fs.renameSync(join(library,name),join(nested,name));
  }
  write(file,{...binding,file:'catalog/series.json'});
  assert.deepEqual(inspect(root),expected);
  fs.renameSync(nested,join(library,'PRIVATE'));
  fs.symlinkSync('PRIVATE',nested,'dir');
  refuse(root);
});

for (const [file,outside] of [['identity.json',false],['series.json',false],['gears.json',false],
  ['marker.svg',false],['marker.svg',true],['DMSans-LICENSE.txt',true]]) {
  test('02-B · reject a redirected '+file+(outside ? ' outside' : ' inside')+' the library', async t => {
    const {root,library} = await workshop(t);
    const source = join(library,file), target = join(outside ? root : library,'PRIVATE-'+file);
    fs.renameSync(source,target);
    fs.symlinkSync(target,source);
    refuse(root);
    assert.equal(fs.readlinkSync(source),target);
  });
}

test('02-B · never substitute a variant, omit a required control or widen a font dependency grant', async t => {
  const {root,library} = await workshop(t);
  const file = join(library,'gears.json'), episode = json(file);
  const marker = episode.scenes[0].shots[0].uses[0];
  for (const patch of [{variant:'PRIVATE'},{requires:['PRIVATE']}]) {
    episode.scenes[0].shots[0].uses[0] = {...marker,...patch};
    write(file,episode);
    refuse(root);
  }
  episode.scenes[0].shots[0].uses[0] = marker;
  write(file,episode);
  const manifest = join(library,'series.json'), series = json(manifest);
  const svg = series.assets['axle-marker'].variants.standard.revisions.v2.representations.svg;
  svg.controls = ['PRIVATE/path'];
  write(manifest,series);
  refuse(root);
  delete svg.controls;
  const font = series.assets['drawing-face'].variants.regular.revisions.v1.representations.ttf;
  font.dependencies = [{file:'DMSans-LICENSE.txt',roles:['writer']}];
  write(manifest,series);
  refuse(root);
});

test('02-B · refuse a preview if selected bytes change between inspection and recheck', async t => {
  const {root,library} = await workshop(t);
  const marker = join(library,'marker.svg'), {openSync,closeSync} = fs;
  let first,changed = false;
  t.mock.method(fs,'openSync',(file,...args) => {
    const fd = openSync(file,...args);
    if (file === marker && !changed) first = fd;
    return fd;
  });
  t.mock.method(fs,'closeSync',fd => {
    closeSync(fd);
    if (fd === first && !changed) {
      changed = true;
      fs.appendFileSync(marker,'\n');
    }
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.throws(() => inspect(root),{statusCode:409});
  assert.equal(changed,true);
});

test('02-B · an explicit null cannot default a design or drop controls and dependencies',async t => {
  const {root,library} = await workshop(t);
  const file = join(library,'series.json'), episode = join(library,'gears.json');
  const series = json(file), data = json(episode), shot = data.scenes[0].shots[0];
  const ttf = series.assets['drawing-face'].variants.regular.revisions.v1.representations.ttf;
  for (const [object,key] of [[shot.uses[0],'revision'],[shot.uses[0],'requires'],[ttf,'controls'],[ttf,'dependencies']]) {
    const previous = object[key];
    object[key] = null;
    write(file,series);
    write(episode,data);
    refuse(root);
    object[key] = previous;
  }
  delete shot.uses[0].revision;
  write(file,series);
  write(episode,data);
  assert.equal(inspect(root).assets[0].revision,'v2');
  series.defaults = [];
  shot.uses = null;
  write(file,series);
  write(episode,data);
  refuse(root);
});
