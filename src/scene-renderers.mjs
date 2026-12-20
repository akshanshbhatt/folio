// A scene may have several implementations. Only the selected one executes.
// Paths refer to files in the trusted channel, never to programs on the host.
import {readFileSync, realpathSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT, digest, exists, json, run, safeId, write} from './common.mjs';
import {localPath, realFile} from './project-file.mjs';
import {remotionVersions,validCompositionId} from '../adapters/remotion.mjs';

const extensions = {remotion:/\.[jt]sx?$/, hyperframes:/\.html?$/i, blender:/\.(py|blend)$/i};
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const adapter = join(ROOT, 'adapters/visual.mjs');

// The editor needs only the declared alternatives, never the source file
// contents. Builds still load the trusted episode and check its full receipt.
export function rendererChoices(shots) {
  return Object.fromEntries(shots.filter(s => s.renderers).map(s => [s.id, {
    native:Boolean(s.component), renderer:s.rendererDefault ?? s.renderer ?? 'folio', renderers:s.renderers,
  }]));
}

export function channelChoices(channel, id) {
  if (!safeId(id)) throw Error('Invalid channel episode ID');
  const path = 'episodes/'+id+'.json';
  if (!exists(join(channel,path))) return {};
  return rendererChoices(json(realFile(channel,path)).shots);
}

export function validateRenderers(shot, channel) {
  const fail = message => { throw Error(shot.id + ': ' + message); };
  const selected = shot.renderer === undefined ? 'folio' : shot.renderer;
  const implementations = shot.renderers === undefined ? {} : shot.renderers;
  if (!record(implementations)) fail('Expected a renderers object');
  if (typeof selected !== 'string' || (selected !== 'folio' && !Object.hasOwn(implementations, selected)))
    fail('No implementation declared for renderer ' + selected);
  if (!Object.keys(implementations).length) return;
  const base = realpathSync(channel);
  const checkFile = name => {
    const path = localPath(name, 'Renderer source');
    if (realFile(base, path) !== join(base, path)) fail('No links in renderer source paths');
  };
  for (const [name, entry] of Object.entries(implementations)) {
    if (!Object.hasOwn(extensions, name) || !record(entry)) fail('Invalid scene renderer ' + name);
    const keys = name === 'remotion' ? ['file','compositionId','props','assets'] : ['file','assets'];
    for (const key of Object.keys(entry)) if (!keys.includes(key)) fail('Unsupported ' + name + ' setting ' + key);
    if (typeof entry.file !== 'string' || !extensions[name].test(entry.file)) fail('Invalid ' + name + ' source');
    checkFile(entry.file);
    if (name === 'remotion') {
      if (!validCompositionId(entry.compositionId)) fail('Remotion needs a valid compositionId');
      if (entry.props !== undefined) checkFile(entry.props);
    }
    if (entry.assets !== undefined && !record(entry.assets)) fail('Expected an asset map');
    for (const [staged, path] of Object.entries(entry.assets ?? {})) {
      localPath(staged, 'Staged asset');
      checkFile(path);
    }
  }
}

export function rendererFiles(entry) {
  return [entry.file, ...(entry.props ? [entry.props] : []), ...Object.values(entry.assets ?? {})];
}

// Archive all choices so a cut can become the source for a later switch.
// Editing an unused implementation must not invalidate the selected picture.
export function pictureSource(shot, channel, inputs) {
  const name = shot.renderer ?? 'folio';
  const entry = shot.renderers?.[name];
  let files;
  for (const [key, choice] of Object.entries(shot.renderers ?? {})) {
    const hash = inputs.digestFiles(rendererFiles(choice).map(file => join(channel, file)));
    if (name === key) files = hash;
  }
  if (name === 'folio') return null;
  const code = name === 'remotion' ? 'remotion.mjs' : name === 'blender' ? 'blender-export.py' : null;
  const versions = name === 'remotion' ? remotionVersions() : undefined;
  const key = digest(name, entry, files, versions ?? {}, readFileSync(import.meta.filename),
    readFileSync(adapter), code ? readFileSync(join(ROOT,'adapters',code)) : '');
  return {name, entry, key, versions};
}

export function renderPlate(source, options, tmp, size) {
  const {name, entry} = source;
  const {channel, shot, fps, frames, profile, checkpoint} = options;
  const cues = join(tmp, 'plate-cues.json'), video = join(tmp, 'plate.mp4');
  const inputs = {cues, [name === 'blender' ? 'scene' : 'composition']:join(channel, entry.file)};
  const settings = {shot:shot.id, assets:{}};
  if (name === 'remotion') {
    Object.assign(settings, {compositionId:entry.compositionId, ...size});
    if (entry.props) inputs.props = join(channel, entry.props);
  }
  for (const [idx, [dest, path]] of Object.entries(entry.assets ?? {}).entries()) {
    inputs['asset'+idx] = join(channel, path);
    settings.assets['asset'+idx] = dest;
  }
  write(cues, {fps, shots:[{id:shot.id, frames, objects:shot.objects, actions:shot.resolvedActions,
    motionStart:shot.motionStart ?? 0, motion:shot.motion ?? 2}]});
  try {
    checkpoint?.();
    run(process.execPath, [adapter, name], {
      stdio:['pipe','pipe','pipe'], input:JSON.stringify({inputs,settings,outputs:{video}}),
      env:profile === 'review' ? {...process.env, FOLIO_REMOTION_TEST:'1'} : process.env,
    });
    checkpoint?.();
    return video;
  } finally {
    rmSync(cues, {force:true});
  }
}
