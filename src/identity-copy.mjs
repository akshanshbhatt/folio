// Copy into an owner-created, private staging directory. Unlike workflow
// bundles, identity snapshots expose no source paths in their filenames.
import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {localPath, stamp} from './project-file.mjs';

function check(condition) {
  if (!condition) throw Error('Check local identity files and their selected byte counts and digests.');
}

function sameFile(path,expected) {
  const actual = lstatSync(path,{bigint:true});
  check(actual.isFile() && actual.dev === expected.dev && actual.ino === expected.ino &&
    actual.birthtimeNs === expected.birthtimeNs && realpathSync(path) === path);
}

export function copyIdentityFile(root,dest,{path,bytes,sha256},duplicate) {
  check(Number.isSafeInteger(bytes) && bytes >= 0 && typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256));
  const source = join(root,localPath(path,'series asset')), target = join(dest,sha256);
  const original = lstatSync(source,{bigint:true});
  check(original.isFile() && realpathSync(source) === source && original.size === BigInt(bytes));
  const input = openSync(source,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    // O_NOFOLLOW protects the leaf only. A swapped ancestor can still open
    // another file, even when the original directory is back after open.
    const pinned = fstatSync(input,{bigint:true});
    check(pinned.isFile() && pinned.dev === original.dev && pinned.ino === original.ino);
    sameFile(source,pinned);
    check(realpathSync(dest) === dest);
    const output = duplicate ? undefined : openSync(target,'wx',0o600);
    try {
      if (!duplicate) sameFile(target,fstatSync(output,{bigint:true}));
      const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(128 * 1024);
      for (let left = bytes; left > 0;) {
        const count = readSync(input,buffer,0,Math.min(left,buffer.length),null);
        check(count > 0);
        const chunk = buffer.subarray(0,count);
        hash.update(chunk);
        if (!duplicate) writeFileSync(output,chunk);
        left -= count;
      }
      check(hash.digest('hex') === sha256 && fstatSync(input).size === bytes);
      sameFile(source,pinned);
    } finally { if (!duplicate) closeSync(output); }
  } finally { closeSync(input); }
  if (!duplicate) {
    const copy = stamp(target);
    check(copy.sha256 === sha256 && copy.bytes === bytes);
  }
}
