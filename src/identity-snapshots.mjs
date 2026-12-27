// Local owner CLI only. Studio serializes the target. The series lock protects
// its sources. A single exclusive revision link commits the selection.
import {randomUUID} from 'node:crypto';
import {accessSync, constants, linkSync, lstatSync, mkdtempSync, readFileSync, rmdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {digest, removeOwnedFile, writeExclusive} from './common.mjs';
import {checksum, directory, entry, history, revisionRecord, shotFolder, verifyFiles} from './identity-history.mjs';
import {identityHandoff} from './identity-handoff.mjs';
import {withLock} from './integrity.mjs';
import {snapshotSeriesFiles} from './series.mjs';
import {identityBinding, IdentityError, identitySource, resolveIdentity, validateIdentityTarget} from './studio-identity.mjs';
import {openStudio, readVideo, studioBinding, videoFolder} from './studio.mjs';

const conflict = () => new IdentityError('The project, base or selection changed. Review a fresh plan.',409);
const previous = rows => rows.at(-1)?.receiptDigest ?? null;
const view = ({revision,selection}) => ({revision,selection});
const verifySaved = (host,row) => verifyFiles(host,row.selection,{revision:row.revision});
const receipt = ({revision,selection},replayed) => ({revision,identityDigest:selection.identityDigest,replayed});

function parse(options) {
  const {plan,saved,relink,accept,base,handoff,edition,approve} = options, count = Object.keys(options).length;
  const integer = value => typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(+value);
  if (count === 1) {
    if (plan === true) return {plan};
    if (saved === 'latest' || (integer(saved) && +saved > 0)) return {saved};
    if (integer(relink) && +relink > 0) return {relink:+relink};
  }
  if (integer(saved) && +saved > 0) {
    if (count === 2 && ['agent','renderer'].includes(handoff)) return {saved:+saved,handoff};
    if (typeof edition === 'string' && edition.trim() &&
        (count === 2 || (count === 3 && checksum(approve)))) return {saved:+saved,edition,approve};
  }
  if (count === 2 && checksum(accept) && integer(base) && +base < Number.MAX_SAFE_INTEGER) return {accept,base:+base};
  throw new IdentityError('Choose one identity action. Handoff and edition require a numbered --saved N.');
}

function checkHost({root,video,owner},writing = false) {
  if (openStudio(root,{checkPins:true}).root !== root) throw conflict();
  const dir = videoFolder(root,video);
  readVideo(root,video,{checkPins:true});
  if (writing) accessSync(dir,constants.R_OK | constants.W_OK | constants.X_OK);
  if (!isDeepStrictEqual(studioBinding(root,dir),owner)) throw conflict();
}

function approval(host,base,parent,selection) {
  return digest('studio-identity-v1',host.owner,host.video,host.shot,base,parent,selection.identityDigest);
}

function review(host,action) {
  const rows = history(host);
  const row = action.saved && action.saved !== 'latest' ? rows[+action.saved-1] : rows.at(-1);
  if (row) verifySaved(host,row);
  let result;
  if (action.plan) {
    const selection = resolveIdentity(host.root,{video:host.video,shot:host.shot});
    if (!selection) throw new IdentityError('Map this video to a private series before planning a save.');
    result = {base:rows.length,selection,approvalDigest:approval(host,rows.length,previous(rows),selection)};
  } else {
    if (!row && action.saved !== 'latest') throw new IdentityError('No such saved identity revision.');
    result = row ? view(row) : null;
  }
  checkHost(host);
  if (previous(history(host)) !== previous(rows)) throw conflict();
  return result;
}

function prepare(host,source,guard) {
  const folder = shotFolder(host,true), dest = directory(folder,['files'],true);
  const missing = verifyFiles(host,source.selection,{allowMissing:true});
  if (!missing.size) return;
  const stage = mkdtempSync(join(folder,'.prepare-'));
  const prepared = studioBinding(stage);
  // Reuse verified files. A missing texture must not require staging the
  // entire library again. Both full selections are still checked under lock.
  const assets = source.assets.flatMap(asset => [asset,...asset.dependencies])
    .filter(file => missing.has(file.sha256)).map(file => ({...file,dependencies:[]}));
  const report = {shots:[{roles:{designer:{assets}}}]};
  snapshotSeriesFiles(report,dirname(source.manifest),stage,{byDigest:true});
  guard();
  directory(shotFolder(host),['files']);
  function checkStage() {
    if (!entry(stage)?.isDirectory() || !isDeepStrictEqual(studioBinding(stage),prepared)) throw conflict();
  }
  checkStage();
  const copies = [];
  for (const hash of missing) {
    const from = join(stage,hash), to = join(dest,hash);
    const original = lstatSync(from,{bigint:true});
    if (!original.isFile()) throw conflict();
    copies.push({from,original});
    linkSync(from,to);
  }
  verifyFiles(host,source.selection);
  checkStage();
  for (const {from,original} of copies) removeOwnedFile(from,original);
  rmdirSync(stage);
}

function save(host,action,guard) {
  const {root,video,shot} = host;
  const {base,accept,relink} = action;
  const rows = history(host);
  if (relink && !rows[relink-1]) throw new IdentityError('No such saved identity revision.');
  const source = identitySource(root,video,shot);
  if (!source || source.manifest !== host.manifest) throw conflict();
  const {selection} = source;
  if (relink) {
    if (rows[relink-1].selection.identityDigest !== selection.identityDigest) {
      throw new IdentityError('The current inputs differ from revision '+relink+
        '. Restore the matching project and library from a verified backup before relinking.',409);
    }
  } else {
    const target = rows[base];
    const parent = rows[base-1]?.receiptDigest ?? null;
    if (base > rows.length || approval(host,base,parent,target?.selection ?? selection) !== accept) throw conflict();
    if (target) {
      if (target.approvalDigest !== accept) throw conflict();
      verifySaved(host,target);
      guard();
      if (previous(history(host)) !== previous(rows)) throw conflict();
      return receipt(target,true);
    }
    if (base) verifySaved(host,rows[base-1]);
  }

  function unchanged() {
    guard();
    if (previous(history(host)) !== previous(rows)) throw conflict();
    const current = identitySource(root,video,shot);
    if (current?.manifest !== source.manifest || current.selection.identityDigest !== selection.identityDigest) throw conflict();
  }
  prepare(host,source,unchanged);
  if (relink) {
    unchanged();
    return view(rows[relink-1]);
  }
  const row = revisionRecord(base+1,previous(rows),selection,accept);
  const folder = shotFolder(host), file = join(folder,'v'+row.revision+'.json');
  const tmp = join(folder,'.revision-'+randomUUID()+'.tmp');
  const contents = JSON.stringify(row,null,2)+'\n';
  const original = writeExclusive(tmp,contents);
  try {
    verifyFiles(host,selection);
    unchanged();
    const current = lstatSync(tmp,{bigint:true});
    if (!current.isFile() || current.dev !== original.dev || current.ino !== original.ino ||
        current.birthtimeNs !== original.birthtimeNs || readFileSync(tmp,'utf8') !== contents) throw conflict();
    linkSync(tmp,file);
  } finally { removeOwnedFile(tmp,original); }
  return receipt(row,false);
}

async function publish(host,action,signal) {
  const {root,video} = host;
  const binding = identityBinding(root,video);
  if (!binding) throw new IdentityError('Map this video to a private series before saving or relinking.');
  host.manifest = binding.manifest;
  const series = dirname(host.manifest), owner = studioBinding(series);
  function guard() {
    signal?.throwIfAborted();
    checkHost(host,true);
    if (!isDeepStrictEqual(binding,identityBinding(root,video)) ||
      !isDeepStrictEqual(owner,studioBinding(series))) throw conflict();
    directory(series,['.folio']);
  }
  guard();
  const wait = {signal,deadline:Date.now()+3000,checkpoint:guard};
  return withLock(join(root,'.folio/studio.lock'),() => {
    guard();
    return withLock(join(series,'.folio/series-edit.lock'),() => {
      guard();
      return action.approve ? identityHandoff(host,action,guard) : save(host,action,guard);
    },wait);
  },wait);
}

export async function identityOperation(folder,request,options,{signal} = {}) {
  validateIdentityTarget(request);
  const {video,shot} = request, action = parse(options);
  try {
    const {root} = openStudio(folder,{checkPins:true});
    const host = {root,video,shot,owner:studioBinding(root,videoFolder(root,video))};
    checkHost(host);
    if (action.approve) return await publish(host,action,signal);
    if (action.handoff || action.edition) return identityHandoff(host,action,() => checkHost(host));
    if (action.plan || action.saved) return review(host,action);
    return await publish(host,action,signal);
  } catch (error) {
    if (error instanceof IdentityError) throw error;
    if (error.code === 'LOCK_TIMEOUT') throw new IdentityError('Another writer is busy. Wait and retry the same request.',409);
    if (action.edition) throw new IdentityError('Cannot confirm this edition. Inspect the destination and verify any existing edition before retrying.',503);
    if (action.plan || action.saved) throw new IdentityError('Cannot verify this identity. Check the project and saved history.');
    throw new IdentityError('Identity update unconfirmed. Check --saved latest and the library before retrying.',503);
  }
}
