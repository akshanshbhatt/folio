import {constants, copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync} from 'node:fs';
import {dirname, extname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {exists, json} from './common.mjs';
import {watchOutputFiles} from './export-files.mjs';
import {withLock} from './integrity.mjs';
import {watchBundle, ReviewConflict, ReviewStore} from './review-engine.mjs';
import {readVideo, videoFolder} from './studio.mjs';

const stat = path => lstatSync(path, {throwIfNoEntry: false});

// Check every existing component before making directories or writing into them.
function studioPath(root, ...parts) {
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    if (stat(path)?.isSymbolicLink()) throw Error('Symbolic link in studio path: ' + path);
  }
  return path;
}

function inputPath(root, name, directory = false) {
  const path = resolve(name);
  for (const base of new Set([root, realpathSync(root)])) {
    const rel = relative(base, path);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) studioPath(base, ...rel.split(sep));
  }
  const info = stat(path);
  if (directory ? !info?.isDirectory() : !info?.isFile()) throw Error('Invalid input path: ' + path);
  return realpathSync(path);
}

// Only the cut is imported. Source and asset references still point to the
// original production, relative to the video folder used by the review desk.
function rebaseManifest(manifest, from, to) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || (manifest.scenes != null && !Array.isArray(manifest.scenes))) {
    throw Error('Expected a JSON manifest object with an optional scenes array.');
  }
  const rebase = path => typeof path === 'string' && !/^[a-z]+:\/\//i.test(path)
    ? (relative(to, resolve(from, path)) || '.').split(sep).join('/') : path;
  if (manifest.source_project_rel) manifest.source_project_rel = rebase(manifest.source_project_rel);
  if (Array.isArray(manifest.global_sources)) manifest.global_sources = manifest.global_sources.map(rebase);
  for (const scene of manifest.scenes ?? []) {
    for (const key of ['sources', 'assets', 'dependencies']) {
      if (Array.isArray(scene?.[key])) scene[key] = scene[key].map(rebase);
    }
  }
  return manifest;
}

function directoryId(path) {
  const info = lstatSync(path, {bigint:true,throwIfNoEntry:false});
  if (info?.isDirectory()) return [info.dev,info.ino,info.birthtimeNs].join(':');
}

// A matching path and even an identical copy of the metadata cannot transfer
// a pending render or review command to a different project.
export function watchStudioFolders(...paths) {
  const original = paths.map(directoryId);
  if (!original.every(Boolean)) throw new ReviewConflict('Missing Studio folder.');
  return () => {
    try { return paths.every((path,index) => directoryId(path) === original[index]); }
    catch { return false; }
  };
}

export async function registerStudioCut(root, video, {version, file, bundle, manifest, expectedVersion, build},
  {signal, checkAccess, checkCurrent, withCommit} = {}) {
  if (typeof version !== 'string' || !/^v\d+[a-zA-Z0-9._-]*$/.test(version)) throw Error('Supply a version such as v1 or v2.');
  if (!!file === !!bundle || (bundle && manifest)) throw Error('Supply --file MP4 [--manifest JSON] or --bundle DIR.');

  // Pin the selected input before waiting for another writer. A different
  // project, video or movie can replace the original at an identical path.
  signal?.throwIfAborted();
  checkAccess?.();
  const base = realpathSync(root);
  const dir = videoFolder(base, video?.id);
  const {id, title} = video;
  const metadata = join(dir, 'video.json');
  const hasMetadata = !!stat(metadata);
  const cuts = studioPath(dir, 'cuts');
  if (!stat(cuts)?.isDirectory()) throw Error('Missing studio video folder: ' + cuts);
  const folders = watchStudioFolders(base, dir, cuts);
  function bound() {
    try {
      return realpathSync(root) === base && videoFolder(base,id) === dir && folders();
    } catch { return false; }
  }
  const storeDir = studioPath(base, '.folio', 'review');
  const saved = studioPath(dir, 'review', 'versions', version, 'manifest.json');
  const project = studioPath(dir, 'review', 'project.json');
  if (expectedVersion === undefined) expectedVersion = exists(project) ? json(project).active_version : null;
  const files = watchOutputFiles('registration');
  const sources = new Map();
  function pin(name) {
    const path = inputPath(root, name);
    files.add(path);
    sources.set(name,path);
    return path;
  }
  const bundleDir = bundle && inputPath(root, bundle, true);
  if (bundleDir) studioPath(bundleDir, 'latest.json');
  const native = bundleDir && watchBundle(bundleDir);
  const source = pin(native ? native.built.video : file);
  if (extname(source).toLowerCase() !== '.mp4') throw Error('Choose an MP4 cut.');
  let data = null;
  if (native) {
    data = rebaseManifest(native.built.manifest, realpathSync(native.built.root), dir);
    if (build) data.studio = structuredClone(build);
    // Future renders stay in this video's renders/ folder.
    data.assembly_cmd = data.assembly_cmd.replace(/ --out \.\.$/, '');
  } else if (manifest) {
    const path = pin(manifest);
    data = rebaseManifest(json(path), dirname(path), dir);
    // Only a render checked and registered here can carry Studio build pins.
    delete data.studio;
  }

  // Check path ownership before taking a lock, including after an editor
  // lock wait. Full input and review checks happen at entry and publication.
  function checkPaths() {
    signal?.throwIfAborted();
    if (!bound()) throw new ReviewConflict('The Studio folder changed before registration.');
    studioPath(base, '.folio', 'review', 'projects.json');
  }
  function checkFiles() {
    try {
      for (const [name,path] of sources) if (inputPath(root,name) !== path) throw Error();
      files.check();
    } catch {
      throw new ReviewConflict('The cut or manifest changed before registration.');
    }
  }
  function check() {
    checkPaths();
    studioPath(dir, 'review', 'versions', version, 'manifest.json');
    studioPath(dir, 'review', 'project.json');
    const current = exists(project) ? json(project) : null;
    if ((current?.active_version ?? null) !== expectedVersion) throw new ReviewConflict('The active video version changed before registration.');
    if (exists(saved) || current?.versions.some(entry => entry.version === version)) {
      throw new ReviewConflict(`Version ${version} already exists. Choose a new version.`);
    }
    // Registration remaps existing rounds and rewrites their review briefs.
    const rounds = studioPath(dir, 'review', 'rounds');
    if (exists(rounds)) {
      for (const name of readdirSync(rounds)) {
        const round = studioPath(rounds, name);
        for (const file of ['round.json', 'manifest-snapshot.json', 'REVIEW.md']) studioPath(round, file);
      }
    }
    checkCurrent?.();
    // A video rename changes the review title. Scheduling and other
    // unrelated settings can still change while the movie is checked.
    if (!!stat(metadata) !== hasMetadata || (hasMetadata && readVideo(base,id).title !== title)) {
      throw new ReviewConflict('The Studio video title changed. Refresh before registering the cut.');
    }
    checkFiles();
    if (native) {
      if (inputPath(root,bundle,true) !== bundleDir) throw new ReviewConflict('The bundle changed before registration.');
      studioPath(bundleDir, 'latest.json');
      native.check();
    }
  }
  const locked = task => {
    checkPaths();
    return withLock(studioPath(dir, '.studio-cut.lock'), () => {
      checkAccess?.();
      checkPaths();
      return task();
    }, {signal,checkpoint:checkAccess});
  };
  const register = (path, commit) => new ReviewStore(storeDir).registerCut({
    project:id, title, root:dir, version, video:path, manifest:data,
  }, {signal, checkAccess, checkCurrent:check, withCommit:commit});

  if (source.startsWith(dir + sep)) {
    // Native renders take the Studio editor lock before the cut lock. Neither
    // is needed to read the movie and build the waveform.
    return register(source, publish => {
      if (!withCommit) return locked(publish);
      checkPaths();
      return withCommit(() => locked(publish));
    });
  }
  // External imports reserve the cut path while making a private copy.
  return locked(async () => {
    checkFiles();
    const folder = studioPath(cuts, version);
    const target = studioPath(folder, 'film.mp4');
    if (exists(target)) throw new ReviewConflict('Cut already exists: ' + target);
    const createdFolder = mkdirSync(folder, {recursive: true});
    const folderId = directoryId(folder);
    let copied;
    try {
      copyFileSync(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      copied = stat(target);
      pin(target);
      return await register(target);
    } catch (err) {
      // Roll back only our own unpublished copy, never a replacement path.
      if (bound() && folderId && directoryId(folder) === folderId) {
        const now = stat(target);
        if (copied && now && copied.ino === now.ino && copied.dev === now.dev &&
            copied.ctimeMs === now.ctimeMs && !exists(saved)) unlinkSync(target);
        if (createdFolder && !readdirSync(folder).length) rmdirSync(folder);
      }
      throw err;
    }
  });
}
