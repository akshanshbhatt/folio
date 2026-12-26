// Only the local host sees source paths. No provider or renderer is invoked.
import {realpathSync} from 'node:fs';
import {basename, dirname, join, resolve, sep} from 'node:path';
import {canonical, digest} from './common.mjs';
import {entry, history, shotFolder, verifyFiles} from './identity-history.mjs';
import {pinEdition} from './series-assets.mjs';
import {IdentityError, identitySource} from './studio-identity.mjs';
import {studioBinding} from './studio.mjs';

const identifiers = ({asset,variant,revision,representation}) => ({asset,variant,revision,representation});
const changed = () => new IdentityError('The selection, access or destination changed. Review the handoff again.',409);

function instructions({decisions,assets},recipient) {
  const values = Object.fromEntries(Object.entries(decisions).map(([key,{value,locked}]) => [key,{value,locked}]));
  if (recipient === 'agent') return {decisions:values,assets:assets.map(identifiers)};
  const inputs = {version:1,decisions:values,assets};
  return {...inputs,inputDigest:digest(canonical(inputs))};
}

function destination(root,dir) {
  const requested = resolve(dir), parent = realpathSync.native(dirname(requested));
  const path = join(parent,basename(requested)), project = realpathSync.native(root);
  if (!entry(parent)?.isDirectory() || entry(path) ||
      path.startsWith(project+sep) || requested.startsWith(root+sep)) {
    throw new IdentityError('Choose a new edition in a trusted folder outside the project.');
  }
  return {path,parentId:studioBinding(parent).projectId};
}

function distribution(assets) {
  // A digest can appear as both a primary source and a companion. Do not let
  // a different filename, hard link or parent widen its effective grant.
  const grants = new Map();
  function file({sha256,bytes,redistribute,rights,credit},allowed) {
    const include = allowed && redistribute === true;
    if (grants.has(sha256) && grants.get(sha256) !== include) {
      throw new IdentityError('Resolve conflicting redistribution decisions for identical bytes.');
    }
    grants.set(sha256,include);
    const result = {sha256,bytes,include};
    if (!include) return result;
    for (const value of [rights,credit]) {
      if (value !== undefined && /[\/\\\x00-\x1f]/.test(value)) {
        throw new IdentityError('Use public single-line rights and credit text without paths for this edition.');
      }
    }
    return {...result,rights,...(credit ? {credit} : {})};
  }
  return assets.map(asset => ({
    ...identifiers(asset),...file(asset,true),
    dependencies:asset.dependencies.map(dep => file(dep,asset.redistribute)),
  }));
}

function inspect(host,action) {
  const {root,video,shot} = host;
  const row = history(host)[action.saved-1];
  if (!row) throw new IdentityError('No such saved identity revision.');
  const {selection,revision} = row;
  verifyFiles(host,selection,{revision});
  // The original selection pins bytes. It cannot authorize disclosure today.
  const current = identitySource(root,video,shot);
  if (current?.selection.identityDigest !== selection.identityDigest ||
      (host.manifest && current.manifest !== host.manifest)) throw changed();
  if (action.handoff) return {key:row.receiptDigest,result:instructions(selection,action.handoff)};

  const target = destination(root,action.edition);
  const {series,episode,scene,identityDigest} = selection;
  const plan = {series,episode,scene,shot,revision,identityDigest,assets:distribution(current.assets)};
  const key = digest('studio-identity-edition-v1',host.owner,row.receiptDigest,target,canonical(plan));
  return {key,target,result:{...plan,approvalDigest:key}};
}

function archiveFile({include,sha256,...rest}) {
  return {...rest,sha256,path:sha256,redistribute:include};
}

export function identityHandoff(host,action,guard) {
  const {key,target,result} = inspect(host,action);
  function recheck() {
    guard();
    if (inspect(host,action).key !== key) throw changed();
    guard();
  }
  if (!action.approve) {
    recheck();
    return result;
  }
  if (action.approve !== key) throw changed();
  const {series,episode,scene,shot,identityDigest} = result;
  const assets = result.assets.map(({dependencies,...primary}) => ({
    ...archiveFile(primary),dependencies:dependencies.map(archiveFile),
  }));
  const roles = {designer:{identityDigest,assets}};
  const report = {series,episode,shots:[{id:shot,scene,roles}]};
  // Use only verified, digest-named private copies. Check the live grants and
  // destination again after staging but before any edition becomes visible.
  const files = join(shotFolder(host),'files');
  const {revision} = pinEdition(target.path,report,{},files,undefined,{beforePublish:recheck,byDigest:true});
  return {revision};
}
