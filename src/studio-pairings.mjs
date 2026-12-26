// Remembered browsers are host credentials, never part of a portable project.
// Only one local Studio can own a given port. Updates are synchronous and atomic.
import {createHash, randomBytes} from 'node:crypto';
import {lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {isIPv4} from 'node:net';
import {ReviewError} from './review-engine.mjs';
import {duplicateJsonKey} from './common.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const directory = () => join(homedir(), '.local', 'share', 'folio', 'studio-pairings');
const unavailable = () => new ReviewError('Cannot access saved pairings. Check the host’s private Studio pairing folder and permissions.', 500);

function privatePath(path, folder) {
  const stat = lstatSync(path,{throwIfNoEntry:false});
  if (!stat) return false;
  if (!(folder ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) ||
      (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) throw unavailable();
  return true;
}

function unambiguous(entries) {
  return Array.isArray(entries) && entries.length <= 16 && entries.every(valid) &&
    new Set(entries.map(e=>e.id)).size === entries.length &&
    new Set(entries.map(e=>e.hash)).size === entries.length;
}

function valid(entry) {
  return entry?.remembered === true && typeof entry.hash === 'string' && typeof entry.id === 'string' && /^[0-9a-f]{64}$/.test(entry.hash) &&
    /^[0-9a-f]{32}$/.test(entry.id) && isIPv4(entry.address) &&
    (entry.project === undefined || (typeof entry.project === 'string' && /^[0-9a-f]{64}$/.test(entry.project))) &&
    [entry.hostId,entry.peerId,entry.name,entry.createdAt].every(x => typeof x === 'string' && x.length > 0) &&
    Number.isFinite(Date.parse(entry.createdAt));
}

export function pairingStore(root, port, dir = directory()) {
  // Reusing a port or replacing a project folder must not inherit old grants.
  const path = realpathSync(root), opened = statSync(path,{bigint:true});
  // Keep the original credential location so owners can still revoke
  // earlier grants. Its key alone cannot authorize a replacement folder.
  const key = digest(JSON.stringify([path,String(opened.ino),port]));
  const scope = digest(JSON.stringify([key,String(opened.dev),String(opened.birthtimeNs)]));
  const file = join(dir,key+'.json');
  return {
    key, scope,
    current() {
      try {
        const now = lstatSync(path,{bigint:true});
        return now.isDirectory() && now.dev === opened.dev && now.ino === opened.ino && now.birthtimeNs === opened.birthtimeNs;
      } catch { return false; }
    },
    read() {
      try {
        if (!privatePath(dir,true) || !privatePath(file,false)) return [];
        const text = readFileSync(file,'utf8'), data = JSON.parse(text);
        if (duplicateJsonKey(text) !== undefined || data.schema !== 1 || data.scope !== key ||
            !unambiguous(data.browsers)) throw unavailable();
        return data.browsers;
      } catch { throw unavailable(); }
    },
    write(browsers) {
      const tmp = file+'.'+randomBytes(12).toString('hex')+'.tmp';
      try {
        if (!privatePath(dir,true)) mkdirSync(dir,{recursive:true,mode:0o700});
        if (!privatePath(dir,true) || !unambiguous(browsers)) throw unavailable();
        privatePath(file,false);
        if (!browsers.length) return rmSync(file,{force:true});
        writeFileSync(tmp,JSON.stringify({schema:1,scope:key,browsers})+'\n',{flag:'wx',mode:0o600,flush:true});
        try { renameSync(tmp,file); }
        finally { rmSync(tmp,{force:true}); }
      } catch { throw unavailable(); }
    },
  };
}
