import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stamp } from '../src/project-file.mjs';
import { exportVerifiedFiles } from '../src/export-files.mjs';

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'folio-export-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const exclude = join(root, 'project'), destination = join(root, 'delivery');
  mkdirSync(exclude);
  const path = join(exclude, 'cut.mp4');
  writeFileSync(path, Buffer.alloc(150000, 0xab));
  const source = { path, sha256: stamp(path).sha256 };
  const files = { 'video/film.mp4': source, 'notes.txt': { content: 'Review — approved\n' } };
  const deliver = options => exportVerifiedFiles({ destination, exclude, files, checkFresh() {}, ...options });
  return { root, exclude, destination, source, files, deliver };
}

test('exports verified media and UTF-8 text together into a new nested directory', t => {
  const { root, source, files, deliver } = fixture(t);
  const destination = join(root, 'new', 'delivery');
  let checks = 0;
  const result = deliver({ destination, checkFresh() {
    checks++;
    assert.equal(existsSync(join(root, 'new')), false);
  } });
  assert.equal(checks, 1);
  assert.deepEqual(result, { directory: destination, files: {
    'video/film.mp4': join(destination, 'video/film.mp4'), 'notes.txt': join(destination, 'notes.txt'),
  } });
  assert.equal(readFileSync(result.files['notes.txt'], 'utf8'), files['notes.txt'].content);
  const film = result.files['video/film.mp4'];
  assert.equal(stamp(film).sha256, source.sha256);
  writeFileSync(film, 'edited independently');
  assert.equal(stamp(source.path).sha256, source.sha256);
  assert.deepEqual(readdirSync(root).sort(), ['new', 'project']);
});

test('a checksum mismatch or stale approval leaves no staging or destination folders', t => {
  const { root, source, deliver } = fixture(t);
  const destination = join(root, 'missing', 'delivery');
  assert.throws(() => deliver({ destination, checkFresh() { throw Error('Approval revoked'); } }), /Approval revoked/);
  writeFileSync(source.path, 'changed since approval');
  assert.throws(() => deliver({ destination, checkFresh() { assert.fail('Copy was never verified'); } }), /changed during export/);
  assert.deepEqual(readdirSync(root), ['project']);
});

test('refuses existing files and directories before copying and preserves a concurrent delivery', t => {
  const { root, destination, source, deliver } = fixture(t);
  const checkFresh = () => assert.fail('Destination was already occupied');
  assert.throws(() => deliver({ destination: source.path, checkFresh }), /new export directory/);
  mkdirSync(destination);
  assert.throws(() => deliver({ checkFresh }), /new export directory/);
  assert.deepEqual(readdirSync(destination), []);
  const other = join(root, 'other');
  assert.throws(() => deliver({ destination: other, checkFresh() {
    mkdirSync(other);
    writeFileSync(join(other, 'their.txt'), 'keep');
  } }), { code: 'EEXIST' });
  assert.equal(readFileSync(join(other, 'their.txt'), 'utf8'), 'keep');
  assert.deepEqual(readdirSync(root).sort(), ['delivery', 'other', 'project']);
});

test('rejects invalid inputs and overlapping or escaping file names before staging', t => {
  const { root, exclude, source, deliver } = fixture(t);
  const item = { content: 'test' };
  for (const name of ['', '../outside', join(root, 'outside'), 'x/../y', 'x//y', 'x/./y', 'x\\y']) {
    assert.throws(() => deliver({ files: { [name]: item } }), /relative path/);
  }
  for (const files of [{}, { Note: item, note: item }, { a: item, 'a/child': item }, { bad: { ...source, ...item } },
    { bad: { content: 123 } }, { bad: { path: source.path } }, { bad: { ...source, path: exclude } }]) {
    assert.throws(() => deliver({ files }));
  }
  assert.throws(() => deliver({ destination: join(exclude, 'nested', 'out') }), /outside/);
  const alias = join(root, 'PROJECT');
  if (existsSync(alias)) assert.throws(() => deliver({ destination: join(alias, 'out') }), /outside/);
  assert.deepEqual(readdirSync(exclude), ['cut.mp4']);
  assert.deepEqual(readdirSync(root), ['project']);
});

test('a replacement directory cannot be published or removed as our temporary copy', t => {
  const { root, destination, deliver } = fixture(t);
  let staging;
  assert.throws(() => deliver({ checkFresh() {
    staging = join(root, readdirSync(root).find(name => name.startsWith('.folio-export-')));
    renameSync(staging, join(root, 'moved'));
    mkdirSync(staging);
    writeFileSync(join(staging, 'other.txt'), 'preserve');
  } }), /changed during export/);
  assert.equal(existsSync(destination), false);
  assert.equal(readFileSync(join(staging, 'other.txt'), 'utf8'), 'preserve');
});

test('links cannot redirect a delivery into the excluded folder or replace a dangling target',
  { skip: process.platform === 'win32' }, t => {
    const { root, exclude, source, destination, deliver } = fixture(t);
    const alias = join(root, 'link');
    symlinkSync(exclude, alias);
    assert.throws(() => deliver({ destination: join(alias, 'nested', 'out') }), /outside/);
    symlinkSync('missing', destination);
    assert.throws(() => deliver(), /new export directory/);
    assert.equal(readlinkSync(destination), 'missing');
    const linkedSource = join(root, 'source-link');
    symlinkSync(source.path, linkedSource);
    assert.throws(() => deliver({ destination: join(root, 'new'), files: {
      film: { ...source, path: linkedSource },
    } }), /regular file/);

    unlinkSync(alias);
    symlinkSync(root, alias);
    assert.throws(() => deliver({ destination: join(alias, 'out'), checkFresh() {
      unlinkSync(alias);
      symlinkSync(exclude, alias);
    } }), /parent changed/);
    assert.deepEqual(readdirSync(exclude), ['cut.mp4']);
    assert.deepEqual(readdirSync(root).sort(), ['delivery', 'link', 'project', 'source-link']);
  });
