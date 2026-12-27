// A host owner supplies a dedicated private directory. Only the exclusive
// link to vN.json publishes a decision. Never promote a staged record on read.
import {randomUUID} from 'node:crypto';
import {constants, linkSync, lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {canonical, digest, removeOwnedFile, writeExclusive} from './common.mjs';

const error = (code,message) => Object.assign(new Error(message),{code});
const invalid = () => error('INVALID_REVIEWS','Check the private review directory, permissions and complete history before retrying.');
const stale = () => error('STALE_BASE','Review the latest decisions and supply their current base.');
const stat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
const same = (a,b) => a && b && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
const owned = info => !process.getuid || info.uid === BigInt(process.getuid());
const maxRecord = 1024 * 1024, maxHistory = 32 * maxRecord;
const staging = /^\.review-[a-f0-9-]{36}\.tmp$/;
const lock = /^\.review\.lock(?:\.reap-[a-f0-9-]{36})*(?:\.claim-[a-f0-9-]{36})?$/;

function openDirectory(dir) {
  if (typeof dir !== 'string' || !dir.trim()) throw invalid();
  const path = resolve(dir), root = realpathSync(path);
  // macOS exposes its system temporary directories through these aliases.
  if (root !== path && !(process.platform === 'darwin' && /^\/(tmp|var)\//.test(path) &&
      root === '/private'+path)) throw invalid();
  const owner = stat(root);
  function guard() {
    const info = stat(root);
    if (!info?.isDirectory() || !same(info,owner) || !owned(info) || (info.mode & 0o777n) !== 0o700n ||
        realpathSync(path) !== root) throw invalid();
    for (let folder = dirname(root); folder !== dirname(folder); folder = dirname(folder)) {
      if (['.git','studio.json','series.json','SKILL.md','skill.json','guide.json'].some(name =>
        stat(join(folder,name)))) throw invalid();
    }
  }
  guard();
  return {root,guard};
}

function record(revision,previous,decision) {
  const data = {revision,previous,decision:canonical(decision)};
  return {...data,digest:digest('skill-review-v1',data)};
}
const bytes = row => Buffer.from(JSON.stringify(row)+'\n');
const read = file => readFileSync(file,{flag:constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK});

function inventory(root) {
  const entries = readdirSync(root,{withFileTypes:true}), temps = [];
  let count = 0;
  for (const entry of entries) {
    if (!entry.isFile()) throw invalid();
    if (/^v[1-9]\d*\.json$/.test(entry.name)) count++;
    else if (staging.test(entry.name)) temps.push(join(root,entry.name));
    else if (!lock.test(entry.name)) throw invalid();
  }
  return {count,temps};
}

function history({root,guard},validate) {
  guard();
  const {count,temps} = inventory(root);
  let base = 'empty', remaining = maxHistory;
  const records = [];
  for (let revision = 1; revision <= count; revision++) {
    const file = join(root,'v'+revision+'.json'), info = stat(file);
    // A kill immediately after link can leave the second name in this directory.
    if (!info?.isFile() || !owned(info) || info.size > maxRecord || info.size > remaining ||
        !(info.nlink === 1n || (info.nlink === 2n && temps.some(tmp => same(stat(tmp),info))))) throw invalid();
    const raw = read(file);
    remaining -= raw.length;
    const {decision} = JSON.parse(raw.toString('utf8'));
    const row = record(revision,base,decision);
    // Exact bytes also reject duplicate keys, rounded numbers, extra fields
    // and malformed UTF-8, even where JSON.parse would preserve the digest.
    if (!raw.equals(bytes(row))) throw invalid();
    validate(row.decision);
    records.push(row);
    base = row.digest;
  }
  guard();
  if (stat(join(root,'v'+(count+1)+'.json'))) throw invalid();
  return {base,records,remaining};
}

export function readReviews(dir,validate) {
  try {
    const {base,records} = history(openDirectory(dir),validate);
    return {base,records};
  } catch { throw invalid(); }
}

export async function appendReview(dir,base,decision,validate,recheck) {
  try {
    // Bind both the intent and the chosen directory before the first await.
    const host = openDirectory(dir), {root,guard} = host;
    const intent = canonical(decision);
    const {withLock} = await import('./integrity.mjs');
    guard();
    inventory(root);
    return await withLock(join(root,'.review.lock'),() => {
      const current = history(host,validate);
      if (base !== current.base) throw stale();
      const row = record(current.records.length+1,base,intent);
      validate(row.decision);
      const raw = bytes(row);
      if (raw.length > maxRecord || raw.length > current.remaining) throw invalid();
      const tmp = join(root,'.review-'+randomUUID()+'.tmp');
      const original = writeExclusive(tmp,raw);
      try {
        recheck();
        if (history(host,validate).base !== base) throw stale();
        const info = stat(tmp);
        if (!same(info,original) || info.nlink !== 1n || !read(tmp).equals(raw)) throw invalid();
        linkSync(tmp,join(root,'v'+row.revision+'.json'));
      } finally { removeOwnedFile(tmp,original); }
      return row;
    },{deadline:Date.now()+3000,checkpoint:guard});
  } catch (err) {
    if (err.code === 'STALE_BASE') throw stale();
    if (err.code === 'STALE_PIN') throw error('STALE_PIN','Reload the changed package before deciding.');
    if (err.code === 'STALE_PROOF') throw error('STALE_PROOF','Check the current setup and run a fresh proof.');
    if (err.code === 'LOCK_TIMEOUT') throw error('LOCK_TIMEOUT','Another reviewer is writing. Check the current base and retry.');
    throw invalid();
  }
}
