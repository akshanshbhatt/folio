// A scene may have several implementations. Only the selected one executes.
// Paths refer to files in the trusted channel, never to programs on the host.
import {spawn} from 'node:child_process';
import {addAbortListener} from 'node:events';
import {linkSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT, digest, exists, json, safeId, write} from './common.mjs';
import {watchOutputFiles} from './export-files.mjs';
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

// The adapter may launch a browser, renderer and encoder. Drain both pipes
// without retaining tool logs or returning them in the public job history.
export function runAdapter(name, profile, request,
    {timeoutMs = 3_600_000, maxOutputBytes = 32*1024*1024, env = process.env, signal} = {}) {
  const issue = reason => Error(name+' scene renderer '+reason+'. Check the local tool and scene before retrying.');
  if (signal !== undefined && !(signal instanceof AbortSignal)) return Promise.reject(issue('failed to start'));
  if (signal?.aborted) return Promise.reject(issue('cancelled'));
  const input = JSON.stringify(request);
  const detached = process.platform !== 'win32';
  if (profile === 'review') env = {...env, FOLIO_REMOTION_TEST:'1'};
  let cancellation;
  return new Promise((resolve,reject) => {
    if (signal?.aborted) return reject(issue('cancelled'));
    const deadline = performance.now()+timeoutMs;
    const child = spawn(process.execPath,[adapter,name],{detached,env,stdio:'pipe'});
    let bytes = 0, failure, closed = false, awaitingTerm = false;
    let timer = setTimeout(() => stop('timed out'),timeoutMs);
    function terminate(signal) {
      // A failed adapter may already have exited while its tool is still
      // running. Signal only the group created for this invocation.
      if (child.pid) {
        try {
          if (detached) process.kill(-child.pid,signal);
          else child.kill(signal);
        } catch (error) {
          // The group may be exiting as the last pipes close. Keep the
          // original timeout or cancellation visible alongside any warning.
          if (error.code !== 'ESRCH' && !failure.cleanupUncertain) {
            failure.cleanupUncertain = true;
            failure.message += ' Renderer cleanup uncertain. Check local processes.';
          }
        }
      }
    }
    function forceStop() {
      awaitingTerm = false;
      terminate('SIGKILL');
      timer = setTimeout(() => {
        child.unref();
        failure.cleanupUncertain = true;
        failure.message += ' Renderer did not stop. Check local processes and temporary files.';
        reject(failure);
      },2000);
      for (const stream of child.stdio) stream?.destroy();
    }
    function stop(reason) {
      if (failure || closed) return;
      failure = issue(reason);
      clearTimeout(timer);
      // Both browser renderers can start Chromium in a separate process
      // group. Give the tool time to close it and flush its private profile.
      if (detached && (name === 'remotion' || name === 'hyperframes') &&
          (reason === 'cancelled' || reason === 'timed out')) {
        awaitingTerm = true;
        terminate('SIGTERM');
        timer = setTimeout(forceStop,3000);
      } else forceStop();
    }
    child.on('error',() => stop('failed to start'));
    child.once('exit',code => { if (code !== 0) stop('failed'); });
    child.once('close',code => {
      if (code !== 0) stop('failed');
      else if (performance.now() >= deadline) stop('timed out');
      closed = true;
      clearTimeout(timer);
      // Closing the adapter's pipes only confirms its own exit. Finish
      // stopping any same-group helpers that ignored the graceful signal.
      if (awaitingTerm) terminate('SIGKILL');
      if (failure) reject(failure);
      else resolve();
    });
    for (const stream of child.stdio) stream?.on('error',() => stop('failed to communicate'));
    for (const pipe of [child.stdout,child.stderr]) pipe?.on('data',chunk => {
      bytes += chunk.length;
      if (bytes > maxOutputBytes) stop('exceeded its output limit');
    });
    // A failed launch must leave no listener. Once started, stop the whole
    // group without disclosing the caller's private cancellation reason.
    if (signal?.aborted) return stop('cancelled');
    if (signal) cancellation = addAbortListener(signal,() => stop('cancelled'));
    child.stdin?.end(input);
  }).finally(() => cancellation?.[Symbol.dispose]());
}

export async function renderPlate(source, options, tmp, size, limits) {
  const {name, entry} = source;
  const {channel, shot, fps, frames, profile, checkpoint} = options;
  const inputs = {[name === 'blender' ? 'scene' : 'composition']:join(channel, entry.file)};
  const settings = {shot:shot.id, assets:{}};
  if (name === 'remotion') {
    Object.assign(settings, {compositionId:entry.compositionId, ...size});
    if (entry.props) inputs.props = join(channel, entry.props);
  }
  for (const [idx, [dest, path]] of Object.entries(entry.assets ?? {}).entries()) {
    inputs['asset'+idx] = join(channel, path);
    settings.assets['asset'+idx] = dest;
  }
  checkpoint?.();
  const scratch = mkdtempSync(join(tmp,'.scene-'));
  const original = lstatSync(scratch,{bigint:true});
  const owns = () => {
    const now = lstatSync(scratch,{bigint:true,throwIfNoEntry:false});
    return now?.isDirectory() && now.dev === original.dev && now.ino === original.ino && now.birthtimeNs === original.birthtimeNs;
  };
  let cleanup = true;
  try {
    inputs.cues = join(scratch,'plate-cues.json');
    write(inputs.cues,{fps,shots:[{id:shot.id,frames,objects:shot.objects,actions:shot.resolvedActions,
      motionStart:shot.motionStart ?? 0,motion:shot.motion ?? 2}]});
    const video = join(scratch,'plate.mp4');
    await runAdapter(name,profile,{inputs,settings,outputs:{video}},limits);
    // A pause may outlive this exact file. Check even on cancellation
    // before deleting anything that might now belong to another writer.
    const checked = watchOutputFiles('scene rendering');
    cleanup = false;
    checked.add(video);
    try { checkpoint?.(); }
    finally {
      if (!owns()) throw Error('Scene folder changed during render.');
      checked.check();
      cleanup = true;
    }
    const plate = join(tmp,'plate.mp4');
    linkSync(video,plate);
    return plate;
  } finally {
    if (cleanup && owns()) rmSync(scratch,{recursive:true,force:true});
  }
}
