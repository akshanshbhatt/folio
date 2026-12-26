// A revision references content by digest only. No filename from a record is
// ever used as a path, and only the checked designer projection can leave here.
import {lstatSync, mkdirSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {canonical, digest, safeId} from './common.mjs';
import {validIdentityValue} from './identity-decisions.mjs';
import {IdentityError, validControl} from './studio-identity.mjs';
import {stamp} from './project-file.mjs';
import {studioRecord} from './studio.mjs';

export const checksum = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export const entry = path => lstatSync(path,{throwIfNoEntry:false});
const fields = (obj,names) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(key => names.includes(key));

function check(ok) {
  if (!ok) throw new IdentityError('Check the saved identity history and backup before continuing.');
}

export function directory(root,parts,create = false) {
  let path = root;
  for (const part of parts) {
    path = join(path,part);
    const stat = entry(path);
    if (stat) check(stat.isDirectory());
    else if (create) mkdirSync(path,{mode:0o700});
  }
  return path;
}

export function shotFolder({root,video,shot},create = false) {
  return directory(root,['.folio','identity',video,shot],create);
}

function checkDecisions(decisions) {
  const scopes = ['channel','series','season','episode','scene','shot'];
  check(decisions && typeof decisions === 'object' && !Array.isArray(decisions));
  for (const [key,winner] of Object.entries(decisions)) {
    check(Array.isArray(winner?.history));
    const {history,...last} = winner;
    let prior = -1;
    for (const choice of [...history,last]) {
      check(fields(choice,['scope','scopeId','value','locked','revisionDigest','visualsRevision','episodeDefault']));
      const scope = scopes.indexOf(choice.scope);
      check(scope > prior && safeId(choice.scopeId) && typeof choice.locked === 'boolean' &&
        validIdentityValue(key,choice.value));
      if ('revisionDigest' in choice) check(checksum(choice.revisionDigest));
      if ('visualsRevision' in choice) check(choice.scope === 'episode' &&
        Number.isSafeInteger(choice.visualsRevision) && choice.visualsRevision > 0);
      if ('episodeDefault' in choice) check(choice.episodeDefault === true && 'visualsRevision' in choice);
      prior = scope;
    }
  }
}

export function filesOf(selection) {
  const files = new Map();
  check(Array.isArray(selection.assets));
  for (const asset of selection.assets) {
    const {asset:id,variant,revision,representation,controls,requires,dependencies,...primary} = asset;
    check([id,variant,revision,representation].every(safeId) &&
      [controls,requires].every(list => Array.isArray(list) && list.every(validControl)) &&
      requires.every(name => controls.includes(name)) && Array.isArray(dependencies));
    for (const file of [primary,...dependencies]) {
      check(fields(file,['sha256','bytes']) && checksum(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes >= 0);
      check(!files.has(file.sha256) || files.get(file.sha256) === file.bytes);
      files.set(file.sha256,file.bytes);
    }
  }
  return files;
}

export function verifyFiles(host,selection,{allowMissing = false,revision} = {}) {
  const folder = directory(shotFolder(host),['files']);
  const missing = new Set();
  for (const [sha256,bytes] of filesOf(selection)) {
    const path = join(folder,sha256), stat = entry(path);
    if (!stat && allowMissing) {
      missing.add(sha256);
      continue;
    }
    if (!stat && revision) throw new IdentityError(
      'A saved file is missing. Check the matching project and library, then run --relink '+revision+'.');
    if (!stat) throw new IdentityError('A prepared file is missing. Check storage and verify the last saved revision.');
    check(stat.isFile() && stat.size === bytes && stamp(path).sha256 === sha256);
  }
  return missing;
}

export function revisionRecord(revision,parent,selection,approvalDigest) {
  const data = {version:1,revision,parent,selection,approvalDigest};
  return {...data,receiptDigest:digest(canonical(data))};
}

export function history(host) {
  const folder = shotFolder(host);
  if (!entry(folder)) return [];
  // Only committed names start with v. Leave interrupted .revision-* files for inspection.
  const names = readdirSync(folder).filter(name => /^v/i.test(name));
  check(names.every(name => /^v[1-9]\d*\.json$/.test(name)));
  const rows = [];
  for (let revision = 1; revision <= names.length; ++revision) {
    const path = join(folder,'v'+revision+'.json');
    check(entry(path)?.isFile());
    const row = studioRecord(path,true,{exactNumbers:true});
    check(fields(row,['version','revision','parent','selection','approvalDigest','receiptDigest']) && checksum(row.approvalDigest));
    const {selection} = row;
    const expected = revisionRecord(revision,rows.at(-1)?.receiptDigest ?? null,selection,row.approvalDigest);
    check(row.version === 1 && row.revision === revision && row.parent === expected.parent &&
      row.receiptDigest === expected.receiptDigest);
    check(fields(selection,['version','video','series','episode','scene','shot','role','decisions','assets','identityDigest']));
    const {identityDigest,...data} = selection;
    check(data.version === 1 && data.video === host.video && data.shot === host.shot && data.role === 'designer' &&
      [data.series,data.episode,data.scene].every(safeId) && identityDigest === digest(canonical(data)));
    checkDecisions(data.decisions);
    filesOf(data);
    rows.push(row);
  }
  return rows;
}
