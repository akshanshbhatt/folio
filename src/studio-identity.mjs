// Owner-only preview. Never publish the series report or use this digest
// to authorize a write, a render, or an agent handoff.
import {lstatSync} from 'node:fs';
import {join} from 'node:path';
import {canonical, digest, safeId} from './common.mjs';
import {identityContext} from './identity-decisions.mjs';
import {IdentityError} from './identity-error.mjs';
import {localPath, realFile} from './project-file.mjs';
import {getEpisode, openSeries} from './series.mjs';
import {resolveAssets} from './series-assets.mjs';
import {openStudio, readVideo, studioBinding, studioRecord, videoFolder, visualRevision} from './studio.mjs';

export {IdentityError};
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const studioId = id => safeId(id) && id.length <= 80 && id !== 'projects';
const read = file => studioRecord(file,true,{exactNumbers:true});
const bindingError = 'Check library/identity.json, the series ID and the one-to-one video mapping.';

// Native errors can contain filenames, parser snippets and private source notes.
function checked(message, inspect) {
  try { return inspect(); }
  catch (error) {
    if (error instanceof IdentityError) throw error;
    throw new IdentityError(message);
  }
}

// Even a link back into the library can silently change the selected design.
function resolveFile(root, path) {
  const expected = join(root,localPath(path,'Library file'));
  const file = realFile(root,path);
  if (file !== expected) throw new IdentityError('Use local library files without redirected paths.');
  return file;
}

export function identityBinding(root,video) {
  const library = join(root,'library');
  const dir = lstatSync(library,{throwIfNoEntry:false});
  if (!dir) return null;
  if (!dir.isDirectory()) throw new IdentityError('Check the local library directory.');
  const file = join(library,'identity.json');
  const info = lstatSync(file,{throwIfNoEntry:false});
  if (!info) return null;
  if (!info.isFile()) throw new IdentityError(bindingError);
  const data = read(file);
  if (data?.version !== 1 || !safeId(data.series) || !record(data.episodes) ||
      Object.keys(data).some(key => !['version','series','file','episodes'].includes(key))) {
    throw new IdentityError(bindingError);
  }
  localPath(data.file,'Manifest');
  const mapped = new Set();
  for (const [id,episode] of Object.entries(data.episodes)) {
    if (!studioId(id) || !safeId(episode) || mapped.has(episode)) throw new IdentityError(bindingError);
    mapped.add(episode);
  }
  if (!Object.hasOwn(data.episodes,video)) return null;
  return {series:data.series,episode:data.episodes[video],manifest:resolveFile(library,data.file)};
}

export const validControl = key => typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]*$/.test(key);
const stamp = ({bytes,sha256}) => ({bytes,sha256});
function projectAsset({asset,variant,revision,representation,controls,requires,dependencies,...source}) {
  // Controls travel as identifiers. Reject paths and free-form instructions.
  if (![...controls,...requires].every(validControl)) {
    throw new IdentityError('Use simple control names such as handle.turn in selected assets.');
  }
  return {asset,variant,revision,representation,controls,requires,...stamp(source),dependencies:dependencies.map(stamp)};
}

// Host only. Never return the raw files or binding through a public response.
export function identitySource(root,video,shot) {
  readVideo(root,video,{checkPins:true});
  const link = checked(bindingError, () => identityBinding(root,video));
  if (!link) return null;
  const project = checked('Check the series manifest and registered episode files.',
    () => openSeries(link.manifest,{read,resolveFile}));
  const {series} = project;
  if (series.id !== link.series || !project.episodes.has(link.episode)) throw new IdentityError(bindingError);
  if (!Array.isArray(series.roles) || !series.roles.every(safeId) || !series.roles.includes('designer')) {
    throw new IdentityError('Declare the designer role in the selected series.');
  }
  const episode = getEpisode(project,link.episode).data;
  const visuals = checked('Check the latest Visual ideas revision.', () => visualRevision(root,video));
  const {context,decisions} = checked('Check the shot ID, scene IDs and designer decisions in the mapped episode.',
    () => identityContext(series,episode,shot,visuals));
  const scene = episode.scenes.find(row => row.id === context.scene);
  const selected = scene.shots.find(row => row.id === shot);
  const assets = checked('Check asset versions, controls, files and designer access to each dependency.',
    () => resolveAssets(project.root,series,selected,context,'designer',{resolveFile,strict:true}));
  const face = decisions['label.face']?.value;
  if (face) {
    const matches = assets.filter(item => item.asset === face);
    if (matches.length !== 1 || matches[0].representation !== 'ttf' || !/\.ttf$/i.test(matches[0].path)) {
      throw new IdentityError('Choose one designer TTF use for label.face on this shot.');
    }
  }
  const result = {version:1,video,series:series.id,episode:episode.id,scene:scene.id,shot,
    role:'designer',decisions,assets:assets.map(projectAsset)};
  return {selection:{...result,identityDigest:digest(canonical(result))},assets,manifest:project.manifest};
}

export function validateIdentityTarget(request) {
  if (!record(request) || !studioId(request.video) || !studioId(request.shot) ||
      Object.keys(request).some(key => key !== 'video' && key !== 'shot')) {
    throw new IdentityError('Choose one Studio video and one scene/ID target.');
  }
}

export function resolveIdentity(folder, request) {
  validateIdentityTarget(request);
  const {video,shot} = request;
  return checked('Check the Studio project and selected video.', () => {
    const {root} = openStudio(folder,{checkPins:true});
    const owner = () => studioBinding(root,videoFolder(root,video));
    const opened = owner();
    const result = identitySource(root,video,shot)?.selection ?? null;
    const checked = identitySource(root,video,shot)?.selection ?? null;
    const current = owner();
    if (opened.projectId !== current.projectId || opened.videoId !== current.videoId ||
        result?.identityDigest !== checked?.identityDigest) {
      throw new IdentityError('The project or selection changed. Inspect the shot again.',409);
    }
    return result;
  });
}
