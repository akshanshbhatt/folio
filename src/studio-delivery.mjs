import {lstatSync} from 'node:fs';
import {extname, join} from 'node:path';
import {digest, probe} from './common.mjs';
import {localPath, realFile, stamp} from './project-file.mjs';
import {verifyMovie} from './render.mjs';
import {studioContext} from './studio.mjs';
import {nativeCut, reportFilmMetrics, studioJobContext} from './studio-render.mjs';
import {exportVerifiedFiles} from './export-files.mjs';

const need = (ok, msg) => { if (!ok) throw Error(msg); };
const serialize = data => JSON.stringify(data, null, 2) + '\n';

// Only the delivery stage can change metadata and artwork without a new film.
// Omit private discussion, working paths and agent instructions from the copy.
function packaging(ctx) {
  const {video, items, review} = ctx;
  const release = items.release.current?.outputs.config ?? {};
  const {title, description, tags, assets, music, voices} = release;
  const metadata = {title:title || video.title, description, tags,
    productionDue:video.finish, plannedRelease:video.release, rights:{assets, music, voices}};
  const artwork = items.thumbnail.current?.outputs.config?.file;
  let thumbnail;
  if (artwork != null) {
    const name = localPath(artwork,'Thumbnail');
    const assets = join(ctx.directory,'assets');
    need(name.startsWith('assets/') && lstatSync(assets, {throwIfNoEntry:false})?.isDirectory(),
      'Choose thumbnail artwork under this video’s assets/ folder.');
    const path = realFile(assets, name.slice('assets/'.length));
    const extension = extname(name).toLowerCase();
    const codec = {'.png':'png', '.jpg':'mjpeg', '.jpeg':'mjpeg', '.webp':'webp'}[extension];
    need(codec && probe(path).streams[0]?.codec_name === codec, 'Supply a PNG, JPEG or WebP thumbnail.');
    thumbnail = {path, name:'thumbnail'+extension, ...stamp(path)};
  }
  const stages = ['review','thumbnail','release'].map(key => [key, items[key].current]);
  return {metadata, thumbnail, stages, signature:digest(video,review.active,review.build,review.rounds,stages,thumbnail ?? null)};
}

export function deliverStudio(root, videoId, {version, dir, expected, onProgress, onMetrics, checkpoint, beforeCommit}) {
  need(version && dir, 'Supply --version and --dir for local delivery.');
  checkpoint?.();
  const ctx = studioJobContext(root, videoId, expected);
  need(ctx.review?.active === version, 'Choose the active cut version for delivery.');
  const build = ctx.review.build;
  need(build?.profile === 'master', 'Render a Studio master before delivery.');
  need(!build.stale, 'Production inputs changed. Render a fresh master before delivery.');
  onProgress?.({phase:'verifying', message:'Checking the registered master and its files'});
  const {bundle, film, qc, receipt, receiptHash} = nativeCut(ctx, version);
  need(qc.profile === 'master' && qc.revision === build.revision &&
    build.width === qc.width && build.height === qc.height && build.fps === qc.fps,
    'Master settings disagree with the registered cut.');
  onProgress?.({phase:'verifying', message:'Checking video and audio playback'});
  const verified = verifyMovie(film, qc, checkpoint);
  onProgress?.({phase:'packaging', message:'Preparing the artwork and delivery notes'});
  const {metadata, thumbnail, stages, signature} = packaging(ctx);
  const files = {}, inventory = {};
  for (const name of ['film.mp4','poster.png','captions.srt','captions.vtt','script.md',
    'direction.md','sources.md','timeline.json','qc.json']) {
    const entry = receipt.files[name];
    if (!entry) continue;
    files[name] = {path:join(bundle, name), sha256:entry.sha256};
    inventory[name] = entry;
  }
  if (thumbnail) {
    const {name, path, sha256, bytes} = thumbnail;
    files[name] = {path, sha256};
    inventory[name] = {sha256, bytes};
  }

  const warnings = [...build.warnings];
  for (const [key, stage] of stages) {
    if (!stage || stage.status !== 'ready' || ctx.items[key].stale) warnings.push(key + ' needs a human check');
  }
  if (!thumbnail) warnings.push('No thumbnail supplied. The poster is a frame from the film.');
  const unresolved = ctx.review.rounds.filter(r => r.notes.some(n => n.status !== 'approved')).map(r => r.id);
  if (unresolved.length) warnings.push('Unresolved review rounds: ' + unresolved.join(', '));
  const facts = {
    schema:1, video:videoId, version, revision:qc.revision, receipt:receiptHash, purpose:'local handoff',
    width:qc.width, height:qc.height, fps:qc.fps, seconds:verified.seconds, subtitleMode:qc.subtitleMode,
    inputs:{...build.inputs, ...Object.fromEntries(stages.map(([key,stage]) => [key, stage?.version ?? 0]))},
    metadata, thumbnail:thumbnail?.name ?? null, files:inventory, warnings,
  };
  files['delivery.json'] = {content:serialize(facts)};
  const result = exportVerifiedFiles({destination:dir, exclude:root, files, onProgress, checkpoint, beforeCommit, checkFresh() {
    const latest = studioContext(root,videoId);
    need(latest.review?.active === version && !latest.review.build?.stale &&
      packaging(latest).signature === signature && stamp(join(bundle,'receipt.json')).sha256 === receiptHash,
    'Studio data changed during delivery. Check the cut and try again.');
  }});
  reportFilmMetrics(onMetrics,verified.frames,receipt.files);
  return {...result, video:videoId, version, revision:qc.revision, warnings};
}
