import { createHash } from 'node:crypto';
import {
  constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { localPath, stamp } from './project-file.mjs';

const need = (ok, message) => { if (!ok) throw Error(message); };
const info = path => lstatSync(path, { throwIfNoEntry: false });

function validateFiles(files) {
  const entries = files && typeof files === 'object' && !Array.isArray(files) ? Object.entries(files) : [];
  need(entries.length, 'Supply files to export');
  const names = [];
  for (const [name, file] of entries) {
    const key = localPath(name, 'Export file').normalize().toLowerCase();
    need(names.every(n => n !== key && !n.startsWith(key + '/') && !key.startsWith(n + '/')), 'Overlapping export files: ' + name);
    names.push(key);
    need(file && typeof file === 'object', 'Invalid export file: ' + name);
    if (Object.hasOwn(file, 'content')) {
      need(typeof file.content === 'string' && !('path' in file || 'sha256' in file), 'Expected text for ' + name);
    } else {
      need(typeof file.path === 'string' && isAbsolute(file.path) && info(file.path)?.isFile(), 'Expected a regular file for ' + name);
      need(typeof file.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(file.sha256), 'Expected a SHA-256 digest for ' + name);
    }
  }
  return entries;
}

// A pause can span an edit to either an already copied source or its verified
// copy. Retain file identity and change times until the final freshness check.
function signature(path) {
  const file = lstatSync(path, { bigint: true });
  need(file.isFile(), 'Expected a regular file: ' + path);
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':');
}

export function watchOutputFiles(operation) {
  const pinned = new Map();
  return {
    add(path) { pinned.set(path, signature(path)); },
    check() {
      for (const [path, original] of pinned) need(signature(path) === original, 'File changed during ' + operation + ': ' + path);
    },
  };
}

function writeVerified(dest, file, name, checkpoint) {
  mkdirSync(dirname(dest), { recursive: true });
  let expected;
  if (Object.hasOwn(file, 'content')) {
    writeFileSync(dest, file.content, { flag: 'wx', mode: 0o600 });
    expected = createHash('sha256').update(file.content).digest('hex');
  } else {
    copyFileSync(file.path, dest, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    expected = file.sha256.toLowerCase();
  }
  checkpoint?.();
  need(stamp(dest).sha256 === expected, 'Output changed during export: ' + name);
}

// Stage the whole missing subtree beside its first missing directory. Even
// nested destinations leave no partial tree if a copy or freshness check fails.
export function exportVerifiedFiles({ destination, exclude, files, checkFresh, onProgress, checkpoint, beforeCommit }) {
  need(typeof destination === 'string' && destination.trim(), 'Choose a new export directory');
  const directory = resolve(destination);
  need(!info(directory), 'Choose a new export directory: ' + directory);
  need(typeof checkFresh === 'function', 'Supply a freshness check');
  const entries = validateFiles(files);

  let ancestor = dirname(directory);
  while (!info(ancestor)) {
    need(ancestor !== dirname(ancestor), 'Missing export volume: ' + ancestor);
    ancestor = dirname(ancestor);
  }
  // Native resolution also canonicalizes case on case-insensitive macOS volumes.
  const parent = realpathSync.native(ancestor), excluded = realpathSync.native(exclude);
  need(info(excluded)?.isDirectory(), 'Expected an excluded folder');
  const rel = relative(excluded, parent);
  need(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel), 'Choose an export directory outside ' + exclude);
  const [first, ...rest] = relative(ancestor, directory).split(sep);
  const target = join(parent, first);
  const temp = mkdtempSync(join(parent, '.folio-export-'));
  const original = lstatSync(temp);
  const ownsTemp = () => {
    const current = info(temp);
    return current?.dev === original.dev && current.ino === original.ino;
  };
  let reserved = false, published = false;
  try {
    const output = join(temp, ...rest);
    mkdirSync(output, { recursive: true, mode: 0o700 });
    const copied = completed => onProgress?.({ phase: 'copying', unit: 'files', completed, total: entries.length,
      message: completed === entries.length ? 'All files verified' : 'Copying and verifying files' });
    const pinned = watchOutputFiles('export');
    copied(0);
    for (const [index, [name, file]] of entries.entries()) {
      checkpoint?.();
      const dest = join(output, name);
      if (file.path) pinned.add(file.path);
      writeVerified(dest, file, name, checkpoint);
      pinned.add(dest);
      copied(index + 1);
    }
    onProgress?.({ phase: 'finalizing', message: 'Checking for changes and saving the export' });
    checkpoint?.();
    beforeCommit?.();
    need(!checkFresh()?.then, 'The export freshness check must be synchronous');
    need(realpathSync.native(ancestor) === parent && ownsTemp(), 'Export parent changed during export');
    pinned.check();
    // A bare rename could replace an existing empty directory. Reserve the
    // exact name exclusively, then swap the complete tree into place.
    mkdirSync(target, { mode: 0o700 });
    reserved = true;
    renameSync(temp, target);
    published = true;
    return { directory, files: Object.fromEntries(entries.map(([name]) => [name, join(directory, name)])) };
  } finally {
    if (!published) {
      if (ownsTemp()) rmSync(temp, { recursive: true, force: true });
      if (reserved) {
        try { rmdirSync(target); } catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
      }
    }
  }
}
