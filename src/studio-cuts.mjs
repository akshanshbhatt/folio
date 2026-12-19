import {constants, copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync} from 'node:fs';
import {dirname, extname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {exists, json} from './common.mjs';
import {withLock} from './integrity.mjs';
import {manifestFromFolioBundle, ReviewConflict, ReviewStore} from './review-engine.mjs';
import {videoFolder} from './studio.mjs';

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

export async function registerStudioCut(root, video, {version, file, bundle, manifest, expectedVersion, build}) {
  if (typeof version !== 'string' || !/^v\d+[a-zA-Z0-9._-]*$/.test(version)) throw Error('Supply a version such as v1 or v2.');
  if (!!file === !!bundle || (bundle && manifest)) throw Error('Supply --file MP4 [--manifest JSON] or --bundle DIR.');

  const base = realpathSync(root);
  const dir = videoFolder(base, video?.id);
  const cuts = studioPath(dir, 'cuts');
  if (!stat(cuts)?.isDirectory()) throw Error('Missing studio video folder: ' + cuts);

  return withLock(studioPath(dir, '.studio-cut.lock'), async () => {
    const storeDir = studioPath(base, '.folio', 'review');
    studioPath(storeDir, 'projects.json');
    const project = studioPath(dir, 'review', 'project.json');
    const current = exists(project) ? json(project) : null;
    if (expectedVersion !== undefined && (current?.active_version ?? null) !== expectedVersion) {
      throw new ReviewConflict('The active video version changed before registration.');
    }
    const saved = studioPath(dir, 'review', 'versions', version, 'manifest.json');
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

    const native = bundle && manifestFromFolioBundle(inputPath(root, bundle, true));
    const source = inputPath(root, native ? native.video : file);
    if (extname(source).toLowerCase() !== '.mp4') throw Error('Choose an MP4 cut.');
    let data = null;
    if (native) {
      data = rebaseManifest(native.manifest, realpathSync(native.root), dir);
      if (build) data.studio = build;
      // The studio folder is not the original episode output folder. Keep
      // future renders in this video's renders/ instead of a sibling video.
      data.assembly_cmd = data.assembly_cmd.replace(/ --out \.\.$/, '');
    } else if (manifest) {
      const path = inputPath(root, manifest);
      data = rebaseManifest(json(path), dirname(path), dir);
      // Only a render checked and registered here can carry Studio build pins.
      delete data.studio;
    }

    const register = path => new ReviewStore(storeDir).registerCut({
      project: video.id, title: video.title, root: dir, version, video: path, manifest: data,
    });
    if (source.startsWith(dir + sep)) return register(source);

    const folder = studioPath(cuts, version);
    const target = studioPath(folder, 'film.mp4');
    if (exists(target)) throw new ReviewConflict('Cut already exists: ' + target);
    const createdFolder = mkdirSync(folder, {recursive: true});
    let copied;
    try {
      copyFileSync(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      copied = stat(target);
      return await register(target);
    } catch (err) {
      // Roll back only our own unpublished copy. Never remove an existing
      // cut, a replacement file, or a folder that has acquired other files.
      const now = stat(target);
      if (copied && now && copied.ino === now.ino && copied.dev === now.dev &&
          copied.ctimeMs === now.ctimeMs && !exists(saved)) unlinkSync(target);
      if (createdFolder && stat(folder)?.isDirectory() && !readdirSync(folder).length) rmdirSync(folder);
      throw err;
    }
  });
}
