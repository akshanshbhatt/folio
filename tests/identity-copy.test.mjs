import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stamp} from '../src/project-file.mjs';
import {snapshotSeriesFiles} from '../src/series.mjs';

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'folio-copy-')));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const root = join(dir,'library'), dest = join(dir,'stage'), source = join(root,'art');
  fs.mkdirSync(source,{recursive:true});
  fs.mkdirSync(dest);
  function file(path,data) {
    fs.writeFileSync(join(root,path),data);
    return {path,...stamp(join(root,path))};
  }
  function copy(asset,...dependencies) {
    const assets = [{...asset,dependencies}];
    snapshotSeriesFiles({shots:[{roles:{designer:{assets}}}]},root,dest,{byDigest:true});
  }
  return {dir,root,dest,source,file,copy};
}

test('02-F · stage private files by digest, checking every source even when bytes are shared', t => {
  const {root,dest,file,copy} = fixture(t);
  const data = Buffer.alloc(256 * 1024 + 1,23);
  const asset = file('art/label',data), texture = file('texture',data), empty = file('empty','');
  copy(asset,texture,empty);
  assert.deepEqual(fs.readdirSync(dest).sort(),[asset.sha256,empty.sha256].sort());
  const saved = join(dest,asset.sha256);
  assert.equal(fs.statSync(saved).mode & 0o777,0o600);
  assert.notEqual(fs.statSync(saved).ino,fs.statSync(join(root,asset.path)).ino);
  assert.deepEqual(fs.readFileSync(saved),data);
  assert.throws(() => copy(asset));
  assert.deepEqual(fs.readFileSync(saved),data);
  fs.rmSync(saved);
  fs.writeFileSync(join(root,texture.path),Buffer.alloc(data.length,42));
  assert.throws(() => copy(asset,texture));
});

test('02-F · reject unsafe digest names, changed sizes and redirected sources before copying', t => {
  const {dest,file,copy,root} = fixture(t);
  const asset = file('art/label','mark');
  fs.symlinkSync(join(root,asset.path),join(root,'alias'));
  for (const change of [{sha256:'../escape'},{bytes:5},{path:'../library/art/label'},{path:'alias'}]) {
    assert.throws(() => copy({...asset,...change}));
    assert.deepEqual(fs.readdirSync(dest),[]);
  }
});

test('02-F · a swapped directory at open cannot send outside bytes into staging', t => {
  const {dir,source,dest,file,copy} = fixture(t);
  const asset = file('art/label','mark'), outside = join(dir,'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(join(outside,'label'),'else');
  const {openSync,readSync} = fs;
  let redirected, reads = 0;
  t.mock.method(fs,'openSync',(path,...args) => {
    if (path !== join(source,'label')) return openSync(path,...args);
    fs.renameSync(source,source+'-held');
    fs.symlinkSync(outside,source);
    try { return redirected = openSync(path,...args); }
    finally {
      fs.unlinkSync(source);
      fs.renameSync(source+'-held',source);
    }
  });
  t.mock.method(fs,'readSync',(fd,...args) => {
    if (fd === redirected) ++reads;
    return readSync(fd,...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.throws(() => copy(asset));
  assert.ok(Number.isInteger(redirected));
  assert.equal(reads,0);
  assert.deepEqual(fs.readdirSync(dest),[]);
});

test('02-F · verify staged bytes independently of the input fingerprint', t => {
  const {file,copy} = fixture(t);
  const asset = file('art/label','mark');
  const {writeFileSync} = fs;
  t.mock.method(fs,'writeFileSync',(fd,chunk) => writeFileSync(fd,Buffer.alloc(chunk.length)));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.throws(() => copy(asset));
});
