// Remembered browsers are host credentials, never part of a portable project.
// Only one local Studio can own a given port. Updates are synchronous and atomic.
import {createHash, randomBytes} from 'node:crypto';
import {lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {isIPv4} from 'node:net';
import {ReviewError} from './review-engine.mjs';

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

function valid(entry) {
  return entry?.remembered === true && /^[0-9a-f]{64}$/.test(entry.hash) &&
    /^[0-9a-f]{32}$/.test(entry.id) && isIPv4(entry.address) &&
    [entry.hostId,entry.peerId,entry.name,entry.createdAt].every(x => typeof x === 'string' && x.length > 0) &&
    Number.isFinite(Date.parse(entry.createdAt));
}

export function pairingStore(root, port, dir = directory()) {
  // Reusing a port or replacing a project folder must not inherit old grants.
  const scope = digest(JSON.stringify([realpathSync(root),String(statSync(root,{bigint:true}).ino),port]));
  const file = join(dir,scope+'.json');
  return {
    scope,
    read() {
      try {
        if (!privatePath(dir,true) || !privatePath(file,false)) return [];
        const data = JSON.parse(readFileSync(file,'utf8'));
        if (data.schema !== 1 || data.scope !== scope || !Array.isArray(data.browsers) ||
            !data.browsers.every(valid)) throw unavailable();
        return data.browsers;
      } catch { throw unavailable(); }
    },
    write(browsers) {
      const tmp = file+'.'+randomBytes(12).toString('hex')+'.tmp';
      try {
        if (!privatePath(dir,true)) mkdirSync(dir,{recursive:true,mode:0o700});
        if (!privatePath(dir,true) || !browsers.every(valid)) throw unavailable();
        privatePath(file,false);
        if (!browsers.length) return rmSync(file,{force:true});
        writeFileSync(tmp,JSON.stringify({schema:1,scope,browsers})+'\n',{flag:'wx',mode:0o600,flush:true});
        try { renameSync(tmp,file); }
        finally { rmSync(tmp,{force:true}); }
      } catch { throw unavailable(); }
    },
  };
}
