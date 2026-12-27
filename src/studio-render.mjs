// Render from trusted native components. Speech programs are CLI-only.
// Never interpret prompts, sketch strokes or rebuild commands as code.
import {lstatSync, mkdirSync, readdirSync, realpathSync} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {exists, json, safeId} from './common.mjs';
import {watchOutputFiles} from './export-files.mjs';
import {inspectBundle, withLock} from './integrity.mjs';
import {inputFiles} from './input-files.mjs';
import {localPath, realFile, stamp} from './project-file.mjs';
import {render, verifyMovie} from './render.mjs';
import {productionInputs, studioContext} from './studio.mjs';
import {registerStudioCut, watchStudioFolders} from './studio-cuts.mjs';

const need = (ok, msg) => { if (!ok) throw Error(msg); };
const normalized = value => value.trim().replace(/\s+/gu, ' ');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const output = (ctx, key) => ctx.items[key]?.current?.outputs ?? {};
const config = (ctx, key) => output(ctx,key).config ?? {};

function directory(root, path, create = false) {
  let dir = root;
  for (const part of localPath(path,'Studio folder').split('/')) {
    dir = join(dir, part);
    if (create && !exists(dir)) mkdirSync(dir, {recursive:true});
    need(lstatSync(dir, {throwIfNoEntry:false})?.isDirectory(), 'Expected a local folder: ' + dir);
  }
  return dir;
}

// Follow the registered version, never latest.json or an old Assembly note.
// Imported standalone MP4s do not constitute a native source project.
export function nativeCut(ctx, version) {
  const cut = ctx.review?.versions.find(v => v.version === version);
  need(cut && /^v\d+[\w.-]*$/.test(version), 'Choose a registered cut version.');
  const film = realFile(ctx.directory, localPath(cut.video_rel, 'Registered cut'));
  const bundle = dirname(film);
  need(basename(film) === 'film.mp4' && exists(join(bundle,'receipt.json')),
    'This cut has no local Folio render bundle. Supply a trusted --channel to render.');
  const manifest = json(realFile(ctx.directory, `review/versions/${version}/manifest.json`));
  const qc = inspectBundle(bundle);
  const receipt = json(join(bundle,'receipt.json'));
  need(manifest.version === version && manifest.video_rel === cut.video_rel &&
    manifest.video_sha256 === receipt.files['film.mp4'].sha256, 'Cut differs from the registered version.');
  const receiptHash = stamp(join(bundle,'receipt.json')).sha256;
  const channel = join(bundle, 'project');
  const name = readdirSync(join(channel,'episodes')).find(f => f.endsWith('.json'));
  const definition = join(channel,'episodes',name);
  const episode = json(definition);
  need(name === episode.id+'.json' && safeId(episode.id), 'Invalid packaged episode ID.');
  if (manifest.studio) {
    const {receipt, revision, profile, warnings, ...pins} = manifest.studio;
    need(receipt === receiptHash && revision === qc.revision && profile === qc.profile &&
      isDeepStrictEqual(pins, episode.studio), 'Registered render receipt or production inputs have changed.');
    need(Array.isArray(warnings), 'Missing render warnings.');
  }
  return {bundle, film, qc, receipt, receiptHash, channel, episode, definition};
}

function sourceFor(ctx, options) {
  if (options.channel) {
    need(!options['source-version'], 'Choose either --channel or --source-version.');
    const channel = realpathSync(options.channel);
    const id = options.episode ?? ctx.video.id;
    need(safeId(id), 'Invalid native episode ID.');
    const file = join(channel,'episodes',id+'.json');
    const episode = options.episode || exists(file) ? json(file) : {id, shots:[]};
    need(episode.id === id, 'Episode ID differs from its filename.');
    return {channel, episode, definition:exists(file) ? file : null};
  }
  need(!options.episode, '--episode requires --channel.');
  const version = options['source-version'] ?? ctx.review?.active;
  need(version, 'Supply --channel for a first render or choose a native --source-version.');
  return nativeCut(ctx, version);
}

// A scene can amend a template shot or define it from scratch. The stage
// owns direction, Script owns narration, and shot IDs are folder IDs.
const shotKeys = new Set(['heading','component','params','refs','objects','actions','motion','motionAt',
  'motionStart','curve','camera','lead','hold','speaker','spoken','audioAfter','transition','section','continuous',
  'renderer','renderers']);
function compileShot(ctx, id, template, voice) {
  const scene = output(ctx, 'scene/'+id);
  const patch = scene.config?.shot ?? {};
  need(object(patch), `Expected scene/${id} config.shot to be an object.`);
  for (const key of Object.keys(patch)) need(shotKeys.has(key), `Unsupported scene/${id} shot field: ${key}`);
  const shot = {...template, ...patch, id, voice};
  // A packaged cut may itself contain a scene override. Preserve the
  // original default so restoring an older revision undoes that override.
  if (patch.renderer !== undefined || template?.rendererDefault !== undefined) {
    shot.rendererDefault = template?.rendererDefault ?? template?.renderer ?? 'folio';
    shot.renderer = patch.renderer ?? shot.rendererDefault;
  }
  if (scene.text?.trim()) shot.direction = scene.text.trim();
  if (template?.voice !== voice && patch.spoken === undefined) delete shot.spoken;
  need(shot.component || shot.renderers?.[shot.renderer], `Supply scene/${id} config.shot or a matching native template.`);
  return shot;
}

export function compileEpisode(ctx, template) {
  const {video} = ctx;
  const script = output(ctx,'script').text?.trim();
  need(script, 'Save a nonempty Script stage before rendering.');
  need(Array.isArray(template.shots) && template.shots.every(shot => safeId(shot?.id)), 'Invalid native shots.');
  const shots = new Map(template.shots.map(shot => [shot.id, shot]));
  need(shots.size === template.shots.length, 'Duplicate native shot ID.');
  const saved = Object.keys(ctx.items).filter(k => k.startsWith('scene/') && ctx.items[k].current).map(k => k.slice(6));
  const order = config(ctx,'scenes').order ?? (shots.size ? [...shots.keys()] : saved);
  need(Array.isArray(order) && order.length > 0 && order.every(safeId) && new Set(order).size === order.length,
    'Provide distinct shot IDs in scenes config.order or a native episode.');
  if (config(ctx,'scenes').order == null) {
    need(saved.every(id => order.includes(id)), 'Set scenes config.order to include or omit new scenes explicitly.');
    need(shots.size || order.length === 1, 'Set scenes config.order for multiple new scenes.');
  }
  const lines = order.length === 1 ? [script] : script.split(/\r?\n[ \t]*\r?\n+/);
  need(lines.length === order.length && lines.every(line => line.trim()),
    `Expected ${order.length} narration paragraphs in Script, one per scene in order.`);
  const format = video.width ? (video.height > video.width ? 'short' : 'long') : template.format ?? 'long';
  return {
    ...template, title:video.title, format,
    question:output(ctx,'idea').text?.trim() || template.question,
    sources:config(ctx,'story').sources ?? template.sources,
    shots:order.map((id,i) => compileShot(ctx, id, shots.get(id), normalized(lines[i]))),
    studio:productionInputs(ctx),
  };
}

function recordingSource(ctx, options, channel, episode) {
  const worker = options['voice-worker'];
  need(worker || options['approve-voice']===undefined, 'Use --approve-voice with --voice-worker.');
  need(!(worker && options.recordings), 'Choose either --recordings or --voice-worker.');
  if (worker) return {voiceWorker:resolve(worker)};
  const saved = config(ctx,'audio').recordings;
  const recordings = options.recordings ? realpathSync(options.recordings)
    : saved != null ? directory(ctx.directory, saved) : join(channel, 'takes');
  need(exists(recordings), 'Supply aligned --recordings or an explicit --voice-worker configuration.');
  const takes = inputFiles(realpathSync(recordings));
  checkTranscripts(recordings, episode, options.checkpoint, takes);
  return {recordings, takes};
}

function checkTranscripts(recordings, episode, checkpoint, takes) {
  for (const shot of episode.shots) {
    checkpoint?.();
    const audio = realFile(recordings, `${episode.id}/${shot.id}.wav`);
    const file = realFile(recordings, `${episode.id}/${shot.id}.json`);
    takes?.digestFiles([audio, file]);
    const data = json(file);
    const spans = Array.isArray(data) ? data : data?.spans;
    need(Array.isArray(spans) && normalized(spans.map(s => s?.text).join(' ')) === shot.voice,
      `Recording transcript for ${shot.id} differs from Script. Supply a matching take and timings.`);
  }
}

// A queued job may have waited behind another render or a round of editing.
// Check the snapshot before opening production sources or creating outputs.
export function studioJobContext(root, videoId, expected) {
  const ctx = studioContext(root, videoId);
  if (expected !== undefined) {
    need(expected?.active === (ctx.review?.active ?? null), 'The active cut changed while this job was queued.');
    need(expected.signature === productionInputs(ctx).signature, 'Studio inputs changed while this job was queued.');
  }
  return ctx;
}

// Publication is final. Diagnostics cannot turn a saved cut or handoff
// into a reported failure, or hold up the result waiting for an observer.
export function reportFilmMetrics(observer,frames,files) {
  if (!observer) return;
  try {
    Promise.resolve(observer({frames,bytes:files['film.mp4']?.bytes})).catch(()=>{});
  } catch { /* The trace records missing measurements separately. */ }
}

export async function renderStudio(root, videoId, options) {
  const {version, profile = 'review', onProgress, checkpoint, beforeCommit} = options;
  need(typeof version === 'string' && /^v\d+[\w.-]*$/.test(version), 'Supply a new --version such as v2.');
  need(['review','master'].includes(profile), 'Choose --profile review or master.');
  checkpoint?.();
  root = realpathSync(root);
  const ctx = studioJobContext(root, videoId, options.expected);
  const folders = watchStudioFolders(root,ctx.directory,...(ctx.review
    ? [join(root,'.folio','review'),join(ctx.directory,'review')] : []));
  need(!ctx.review?.versions.some(v => v.version === version), `Version ${version} already exists.`);
  onProgress?.({phase:'preparing', message:'Checking the source and saved stages'});
  const {channel, episode, definition} = sourceFor(ctx, options);
  // The renderer packages the compiled episode and palette, so watch the
  // original template and brand separately from those derived documents.
  const source = inputFiles(channel);
  const brandFile = join(channel,'brand.json');
  const brand = json(brandFile);
  source.watchJSON(brandFile, brand);
  if (definition) source.watchJSON(definition, episode);
  const e = compileEpisode(ctx, episode);
  const warnings = [];
  for (const target of Object.keys(e.studio.inputs)) {
    const {current, stale} = ctx.items[target];
    need(current.status !== 'failed', `Resolve failed stage ${target} before rendering.`);
    if (stale) {
      need(profile !== 'master', `Check and save stale stage ${target} before mastering.`);
      warnings.push(target + ': inputs changed');
    }
    if (current.status !== 'ready') warnings.push(target + ': ' + current.status);
  }
  if (e.proofOf) warnings.push('Source is a shot proof. Its proof label is preserved.');
  const subs = options.subs ?? config(ctx,'assembly').subs ?? 'both';
  const {recordings, takes, voiceWorker} = recordingSource(ctx, options, channel, e);
  const theme = config(ctx,'visuals').theme;
  if (theme !== undefined) {
    need(object(theme) && Object.entries(theme).every(([key,value]) =>
      ['paper','ink','accent','second','muted','line'].includes(key) && typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)),
    'Use six-digit hex colors in the Visual ideas theme.');
    brand.theme = {...brand.theme, ...theme};
  }
  const out = directory(ctx.directory, 'renders/studio', true);
  directory(out, e.id+'/'+profile, true);
  const cache = directory(ctx.directory, '.folio/render-cache', true);
  const bundle = await render({channel, e, brand, profile, subs, cache, out, quiet:true,
    onProgress, checkpoint, recordings, voiceWorker, approveVoice:options['approve-voice'], inputs:source});
  checkpoint?.();
  onProgress?.({phase:'verifying', message:'Checking the render files and transcript'});
  const qc = inspectBundle(bundle, {profile, subtitleMode:subs});
  const verified = watchOutputFiles('render'), receipt = join(bundle,'receipt.json');
  verified.add(receipt);
  const {files} = json(receipt);
  for (const name of Object.keys(files)) verified.add(join(bundle, localPath(name,'Bundle file')));
  checkTranscripts(join(bundle,'project/takes'), e, checkpoint);
  const file = join(bundle,'film.mp4');
  onProgress?.({phase:'verifying', message:'Checking the finished video and audio'});
  verifyMovie(file, qc, checkpoint);
  const build = {...e.studio, profile, revision:qc.revision, receipt:stamp(receipt).sha256, warnings};
  // Allow edits during media preparation. Check the original inputs again
  // under the writer locks before advancing the active cut.
  onProgress?.({phase:'registering', message:'Checking for edits and registering the cut'});
  checkpoint?.();
  need(folders(), 'The Studio folder changed during render. Check the original project.');
  const checkCurrent = () => {
    source.check();
    takes?.check();
    verified.check();
    const current = studioContext(root,videoId);
    need(productionInputs(current).signature === build.signature, 'Studio inputs changed during render. Render again.');
  };
  await registerStudioCut(root, ctx.video, {version, bundle, build, expectedVersion:ctx.review?.active ?? null}, {
    checkCurrent,
    withCommit(publish) {
      beforeCommit?.();
      return withLock(join(root,'.folio/studio.lock'), publish);
    },
  });
  reportFilmMetrics(options.onMetrics,qc.frames,files);
  return {video:videoId, version, profile, revision:qc.revision, bundle, file, inputs:build.inputs, warnings,
    width:qc.width, height:qc.height, fps:qc.fps, seconds:qc.seconds, captions:json(join(bundle,'timeline.json')).captions.length};
}
