import {createHash, randomUUID} from 'node:crypto';
import {closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, statSync,
  mkdirSync, writeFileSync, renameSync, unlinkSync} from 'node:fs';
import {dirname, join, resolve, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const json = file => JSON.parse(readFileSync(file, 'utf8'));
export function duplicateJsonKey(source) {
  // JSON.parse silently accepts repeated keys. Scan the already-valid JSON so
  // an earlier binding or owner cannot disappear during review.
  const stack = [], tokens = /"(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|[{}\[\]]/g;
  for (const [token] of source.matchAll(tokens)) {
    if (token === '{' || token === '[') stack.push(token === '{' ? new Set() : null);
    else if (token === '}' || token === ']') stack.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0,-1));
      const keys = stack.at(-1);
      if (keys.has(key)) return key;
      keys.add(key);
    }
  }
}
// Canonicalize structured inputs without reordering lists or changing file hashes.
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
export const digest = (...values) => {
  const hash = createHash('sha256');
  for (const value of values) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    hash.update(String(bytes.length) + ':').update(bytes);
  }
  return hash.digest('hex');
};
export const treeHash = dir => digest(...readdirSync(dir).sort().map(name => {
  const file = join(dir, name);
  return [name, statSync(file).isDirectory() ? treeHash(file) : digest(readFileSync(file))];
}));
// A short write or a failed close can leave a file behind. Only remove the
// file we opened, even if another writer has since reused the same name.
function ownedFile(path, original) {
  if (!original) return;
  const current = lstatSync(path,{bigint:true,throwIfNoEntry:false});
  if (current?.isFile() && current.dev === original.dev && current.ino === original.ino &&
      current.birthtimeNs === original.birthtimeNs) return current;
}
export function removeOwnedFile(path, original) {
  if (ownedFile(path, original)) unlinkSync(path);
}
export function writeExclusive(path, contents, destination) {
  const fd = openSync(path,'wx');
  let original;
  try {
    try {
      original = fstatSync(fd,{bigint:true});
      writeFileSync(fd,contents);
    } catch (error) {
      // The dispatcher needs the original storage code to stop later work.
      try { closeSync(fd); } catch { /* The write already failed. */ }
      throw error;
    }
    closeSync(fd);
    const written = ownedFile(path, original);
    if (!written) throw Error('Temporary file changed before publication.');
    if (destination !== undefined) renameSync(path,destination);
    return written;
  } catch (error) {
    try { removeOwnedFile(path, original); } catch { /* Preserve the original storage error. */ }
    throw error;
  }
}
export function write(file, value) {
  mkdirSync(dirname(file), {recursive:true});
  writeExclusive(file + '.' + randomUUID() + '.tmp',
    typeof value === 'string' ? value : JSON.stringify(value,null,2) + '\n',file);
}
export function inside(base, name) {
  const path = resolve(base, name);
  const rel = relative(base,path);
  if (rel === '..' || rel.startsWith('..' + sep)) throw Error('Asset outside channel: ' + name);
  return path;
}
// Worker termination alone cannot interrupt a synchronous native wait.
export const mediaLimits = {timeout:3_600_000,killSignal:'SIGKILL'};
export function run(cmd,args,options={}) {
  const media = cmd === 'ffmpeg' || cmd === 'ffprobe';
  try {return execFileSync(cmd,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024,...(media && mediaLimits),...options});}
  catch(e){
    if(media && e.code==='ETIMEDOUT')throw Error(cmd+' timed out.');
    throw Error(cmd + ' failed: ' + String(e.stderr || e.message).slice(-2200));
  }
}
export const ff = args => run('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-y',...args]);
export const probe = file => JSON.parse(run('ffprobe',['-v','error','-show_format','-show_streams','-of','json',file]));
export const safeId = value => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
export const exists = existsSync;
