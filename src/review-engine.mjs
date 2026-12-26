/**
 * Folio Interactive Video Review Engine (Node 22 ESM + @napi-rs/canvas + ffmpeg/ffprobe).
 *
 * Connects assembled review cuts back to their source recipes (native Folio bundles,
 * Blender, HyperFrames, Skia, Three.js, or custom scripts), stores durable file-based
 * review rounds with normalized annotations, renders crisp annotated frames & 5-frame
 * motion filmstrips via @napi-rs/canvas, remaps timestamps across scene duration edits,
 * and exports portable agent-agnostic Markdown + JSON review packages.
 */
import {frameAtTime, framePosition} from './review-ui/frames.js';
import {watchOutputFiles} from './export-files.mjs';
import {stamp} from './project-file.mjs';
import {rendererChoices} from './scene-renderers.mjs';
import {execFile, execFileSync} from 'node:child_process';
import {isDeepStrictEqual, promisify} from 'node:util';
import {
  linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync,
  rmSync, statSync, writeFileSync, renameSync,
} from 'node:fs';
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {createRequire} from 'node:module';
import {json, write, probe, ff, exists, inside, safeId} from './common.mjs';
import {withLock} from './integrity.mjs';

const execAsync = promisify(execFile);
const require = createRequire(import.meta.url);

// Geometry validation is synchronous. Keep the native binding off text-only
// paths, including Studio context for projects with existing review rounds.
function reviewCanvas() {
  try {
    const canvas = require('@napi-rs/canvas');
    if (typeof canvas.createCanvas === 'function' && typeof canvas.loadImage === 'function' &&
        typeof canvas.Path2D === 'function' && typeof canvas.FillType?.EvenOdd === 'number') return canvas;
  } catch { /* Do not expose local installation paths or native loader errors. */ }
  throw new ReviewError('Review capture needs @napi-rs/canvas. Check the local installation.', 503);
}

function captureFiles(scope, cid) {
  if (scope === 'frame') return {
    raw_frame_rel: `frames/${cid}_raw.jpg`,
    annotated_frame_rel: `frames/${cid}_annotated.jpg`,
    overlay_svg_rel: `frames/${cid}_overlay.svg`,
  };
  if (scope === 'range') return {motion_strip_rel: `frames/${cid}_strip.jpg`};
  return {};
}

const PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;
const VERSION_ID_RE = /^v\d+[a-zA-Z0-9._-]*$/;
const COMMENT_SCOPES = new Set(['frame', 'range', 'audio', 'global']);
const AUDIO_KINDS = new Set(['narration', 'music', 'sfx', 'mix', '']);

export class ReviewError extends Error {
  constructor(message, code = 400) {
    super(message);
    this.statusCode = code;
  }
}

export class ReviewNotFound extends ReviewError {
  constructor(message) { super(message, 404); }
}

export class ReviewConflict extends ReviewError {
  constructor(message) { super(message, 409); }
}

const utcNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const need = (cond, msg, code = 400) => { if (!cond) throw new ReviewError(msg, code); };
const toPosix = p => p.split(sep).join('/');

function atomicBytes(file, buf) {
  mkdirSync(dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  writeFileSync(tmp, buf);
  renameSync(tmp, file);
}

export function fmtTc(sec) {
  if (sec === null || sec === undefined || Number.isNaN(Number(sec))) return 'Global';
  const ticks = Math.round(Math.max(0, Number(sec)) * 100);
  const m = Math.floor(ticks / 6000);
  const rem = ((ticks % 6000) / 100).toFixed(2).padStart(5, '0');
  return `${m}:${rem}`;
}

export function probeVideo(videoPath, info = probe(videoPath)) {
  const streams = info.streams || [];
  const v = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  need(v?.width && v.height, 'The review cut must include a video track.');
  const a = streams.find(s => s.codec_type === 'audio') || null;
  const rfr = String(v.r_frame_rate || '30/1');
  const [num, den = '1'] = rfr.split('/');
  const fps = Number(den) > 0 && Number(num) > 0 ? Number(num) / Number(den) : 30;
  const dur = Number(Number(info.format?.duration || v.duration || 0).toFixed(4));
  need(Number.isFinite(dur) && dur > 0, 'The review cut needs a finite, positive duration.');
  const rotation = v.side_data_list?.find(s => s.rotation != null)?.rotation ?? v.tags?.rotate ?? 0;
  const rotated = Math.abs(Number(rotation)) % 180 === 90;
  return {
    width: rotated ? v.height : v.width,
    height: rotated ? v.width : v.height,
    fps,
    // Frame numbers follow the player's nominal grid. On variable-rate clips
    // nb_frames may be much smaller, which would make later times unreachable.
    frame_count: Math.max(1, Math.round((Number(v.duration) || dur) * fps)),
    r_frame_rate: rfr,
    video_codec: v.codec_name || '',
    has_audio: Boolean(a),
    duration_sec: dur,
    bytes: Number(info.format?.size || statSync(videoPath).size),
  };
}

export function waveformArgs(videoPath, bars, info) {
  const dur = info.duration_sec;

  // Measure one peak per timeline bin in FFmpeg. Preserve gaps and the start
  // offset of the audio track, and send only the peak values back to Node.
  const samples = Math.max(1, Math.round(48000 * dur / bars));
  const rate = Math.round(samples * bars / dur);
  const filter = [
    `aresample=${rate}:async=1:first_pts=0`,
    `asetnsamples=n=${samples}`,
    'astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level',
    'ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-',
  ].join(',');
  return ['-nostdin', '-hide_banner', '-loglevel', 'error',
    '-i', videoPath, '-map', '0:a:0', '-af', filter, '-f', 'null', '-'];
}

export function waveformPeaks(output, bars, info) {
  const peaks = new Array(bars).fill(0);
  let i = 0, max = 0;
  for (const [, db] of output.matchAll(/Peak_level=(\S+)/g)) {
    if (i === bars) break;
    const amp = 10 ** (Number(db) / 20) || 0;
    peaks[i++] = amp;
    max = Math.max(max, amp);
  }
  return {bars, duration_sec:info.duration_sec, peaks:max > 0 ? peaks.map(p => Number((p / max).toFixed(3))) : peaks};
}

export function extractWaveform(videoPath, bars = 800, info = probeVideo(videoPath)) {
  let output = '';
  if (info.has_audio && info.duration_sec > 0) {
    try {
      output = execFileSync('ffmpeg', waveformArgs(videoPath,bars,info),
        {encoding:'utf8', maxBuffer:Math.max(1024 * 1024, bars * 256)});
    } catch { /* A cut with undecodable audio can still be reviewed. */ }
  }
  return waveformPeaks(output,bars,info);
}

function frameArgs(videoPath, frame, fps, tileWidth = null) {
  // Normal seeking drops frames before -ss, including a frame still visible
  // at that time. Retain preroll and sample at the seek point. The tiny
  // offset absorbs timestamp rounding without skipping to the next frame.
  const seek = (frame / fps + 0.0001).toFixed(6);
  const filter = `fps=${fps}:start_time=0:round=up:eof_action=pass` + (tileWidth ? `,scale=${tileWidth}:-1` : '');
  return ['-abort_on', 'empty_output', '-noaccurate_seek', '-ss', seek, '-i', videoPath,
    '-map', '0:V:0', '-vf', filter, '-frames:v', '1', '-q:v', '2'];
}

export function extractFrameJpg(videoPath, tSec, outPath, info = null) {
  mkdirSync(dirname(outPath), {recursive: true});
  try {
    info ??= probeVideo(videoPath);
    ff([...frameArgs(videoPath, frameAtTime(info, tSec), info.fps), outPath]);
    return exists(outPath) && statSync(outPath).size > 0;
  } catch {
    return false;
  }
}

function annotationPath(shape, width, height) {
  const {Path2D, FillType} = reviewCanvas();
  const path = new Path2D();
  shape.points.forEach(([x, y], i) => {
    if (i === 0) path.moveTo(x * width, y * height);
    else path.lineTo(x * width, y * height);
  });
  if (shape.type === 'lasso') {
    path.closePath();
    path.setFillType(FillType.EvenOdd);
  }
  return path;
}

function paintShapesOnCtx(ctx, shapes, w, h, badge = '') {
  const sw = Math.max(2.5, w * 0.0036);
  shapes.forEach((sh, idx) => {
    const col = sh.color || '#EC6749';
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = sw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (sh.type === 'pin') {
      const x = Number(sh.x ?? 0.5) * w;
      const y = Number(sh.y ?? 0.5) * h;
      const r = Math.max(11, w * 0.013);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.round(r * 1.1)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge || String(idx + 1), x, y + 0.5);
    } else if (sh.type === 'rect') {
      let x = Number(sh.x ?? 0) * w;
      let y = Number(sh.y ?? 0) * h;
      let rw = Number(sh.w ?? 0) * w;
      let rh = Number(sh.h ?? 0) * h;
      if (rw < 0) { x += rw; rw = -rw; }
      if (rh < 0) { y += rh; rh = -rh; }
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillRect(x, y, rw, rh);
      ctx.restore();
      ctx.strokeRect(x, y, rw, rh);
    } else if (sh.type === 'arrow') {
      const x1 = Number(sh.x1 ?? 0) * w;
      const y1 = Number(sh.y1 ?? 0) * h;
      const x2 = Number(sh.x2 ?? 0) * w;
      const y2 = Number(sh.y2 ?? 0) * h;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const hl = Math.max(14, w * 0.017);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - hl * Math.cos(ang - 0.45), y2 - hl * Math.sin(ang - 0.45));
      ctx.lineTo(x2 - hl * Math.cos(ang + 0.45), y2 - hl * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
    } else if (sh.type === 'freehand' || sh.type === 'lasso') {
      const path = annotationPath(sh, w, h);
      if (sh.type === 'lasso') {
        ctx.save();
        ctx.globalAlpha = 0.16;
        ctx.fill(path, 'evenodd');
        ctx.restore();
      }
      ctx.stroke(path);
    }
    ctx.restore();
  });
}

export async function renderAnnotatedFrame(rawJpg, shapes, outJpg, badge = '') {
  const {createCanvas, loadImage} = reviewCanvas();
  const img = await loadImage(rawJpg);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  if (shapes?.length) paintShapesOnCtx(ctx, shapes, img.width, img.height, badge);
  atomicBytes(outJpg, c.toBuffer('image/jpeg', 88));
  return true;
}

export async function renderMotionStrip(videoPath, tStart, tEnd, outJpg, count = 5, info = probeVideo(videoPath)) {
  const {createCanvas, loadImage} = reviewCanvas();
  const first = frameAtTime(info, tStart);
  // The out point is exclusive. A strip ending at a cut must not include
  // the next shot. Repeat frames on selections shorter than five frames.
  const end = Math.ceil(framePosition(tEnd, info.fps)) - 1;
  const last = Math.max(first, Math.min(frameAtTime(info, tEnd), end));
  const tileW = 420;
  const imgs = [];
  try {
    for (let i = 0; i < count; i++) {
      const frame = first + Math.round((last - first) * i / Math.max(1, count - 1));
      if (imgs.at(-1)?.frame === frame) {
        imgs.push(imgs.at(-1));
        continue;
      }
      // Scale before decoding into the canvas and let playback requests
      // continue while FFmpeg seeks through the cut.
      const {stdout} = await execAsync('ffmpeg', [
        '-nostdin', '-hide_banner', '-loglevel', 'error',
        ...frameArgs(videoPath, frame, info.fps, tileW),
        '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1',
      ], {encoding: 'buffer', maxBuffer: 8 * 1024 * 1024});
      imgs.push({frame, img: await loadImage(stdout), ts: frame / info.fps});
    }
  } catch {
    return false;
  }
  if (!imgs.length) return false;
  const tileH = imgs[0].img.height;
  const barH = 26;
  const c = createCanvas(tileW * imgs.length, tileH + barH);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0A1316';
  ctx.fillRect(0, 0, c.width, c.height);
  imgs.forEach(({img, ts}, i) => {
    const ox = i * tileW;
    ctx.drawImage(img, ox, 0, tileW, tileH);
    ctx.fillStyle = '#111E23';
    ctx.fillRect(ox, tileH, tileW, barH);
    ctx.fillStyle = '#EC6749';
    ctx.fillRect(ox, tileH, tileW, 2);
    ctx.fillStyle = '#EAF4F1';
    ctx.font = '700 13px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${i + 1}  ${fmtTc(ts)}`, ox + 10, tileH + barH / 2 + 1);
    if (i > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ox + 0.5, 0);
      ctx.lineTo(ox + 0.5, c.height);
      ctx.stroke();
    }
  });
  atomicBytes(outJpg, c.toBuffer('image/jpeg', 85));
  return true;
}

export function buildSvgOverlay(shapes, width, height, badge = '') {
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`];
  const sw = Math.max(2.5, Number((width * 0.0036).toFixed(1)));
  shapes.forEach((sh, idx) => {
    const col = sh.color || '#EC6749';
    if (sh.type === 'pin') {
      const x = Number(sh.x ?? 0.5) * width;
      const y = Number(sh.y ?? 0.5) * height;
      const r = Math.max(11, width * 0.013);
      const lbl = badge || String(idx + 1);
      parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${col}" stroke="#FFFFFF" stroke-width="2.5"/>`);
      parts.push(`<text x="${x.toFixed(1)}" y="${(y + r * 0.36).toFixed(1)}" text-anchor="middle" fill="#FFFFFF" font-family="sans-serif" font-weight="700" font-size="${Math.round(r * 1.1)}">${lbl}</text>`);
    } else if (sh.type === 'rect') {
      let x = Number(sh.x ?? 0) * width, y = Number(sh.y ?? 0) * height;
      let rw = Number(sh.w ?? 0) * width, rh = Number(sh.h ?? 0) * height;
      if (rw < 0) { x += rw; rw = -rw; }
      if (rh < 0) { y += rh; rh = -rh; }
      parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${col}" fill-opacity="0.16" stroke="${col}" stroke-width="${sw}" stroke-linejoin="round"/>`);
    } else if (sh.type === 'arrow') {
      const x1 = Number(sh.x1 ?? 0) * width, y1 = Number(sh.y1 ?? 0) * height;
      const x2 = Number(sh.x2 ?? 0) * width, y2 = Number(sh.y2 ?? 0) * height;
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const hl = Math.max(14, width * 0.017);
      const ax1 = x2 - hl * Math.cos(ang - 0.45), ay1 = y2 - hl * Math.sin(ang - 0.45);
      const ax2 = x2 - hl * Math.cos(ang + 0.45), ay2 = y2 - hl * Math.sin(ang + 0.45);
      parts.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${col}" stroke-width="${sw}" stroke-linecap="round"/>`);
      parts.push(`<polygon points="${x2.toFixed(1)},${y2.toFixed(1)} ${ax1.toFixed(1)},${ay1.toFixed(1)} ${ax2.toFixed(1)},${ay2.toFixed(1)}" fill="${col}"/>`);
    } else if (sh.type === 'freehand' || sh.type === 'lasso') {
      const d = sh.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(Number(p[0]) * width).toFixed(1)},${(Number(p[1]) * height).toFixed(1)}`).join(' ');
      const closed = sh.type === 'lasso';
      const fill = closed ? `fill="${col}" fill-opacity="0.16" fill-rule="evenodd"` : 'fill="none"';
      parts.push(`<path d="${d}${closed ? ' Z' : ''}" ${fill} stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
  });
  parts.push('</svg>\n');
  return parts.join('\n');
}

/**
 * Convert a native Folio render bundle (film.mp4 + timeline.json + qc.json + project/)
 * directly into an interactive Review manifest.
 */
export function manifestFromFolioBundle(bundleDir, opts = {}) {
  let dir = resolve(bundleDir);
  // A profile folder is a pointer. Pin the resolved revision so an older
  // review continues to play its own cut when the next render is published.
  if (!exists(join(dir, 'film.mp4')) && exists(join(dir, 'latest.json'))) {
    const {revision} = json(join(dir, 'latest.json'));
    need(/^[0-9a-f]{20}$/.test(revision), 'Invalid Folio revision in latest.json.');
    dir = join(dir, revision);
  }
  const film = join(dir, 'film.mp4');
  const tlPath = join(dir, 'timeline.json');
  need(exists(film), `No film.mp4 found in Folio bundle: ${dir}`);
  need(exists(tlPath), `No timeline.json found in Folio bundle: ${dir}`);

  const tl = json(tlPath);
  const qc = exists(join(dir, 'qc.json')) ? json(join(dir, 'qc.json')) : {};
  const fps = Number(tl.fps ?? qc.fps ?? 30);
  need(Number.isFinite(fps) && fps > 0, 'Invalid frame rate in Folio bundle.');
  const parent = basename(dirname(dir));
  const isRevision = ['review', 'master'].includes(parent) && /^[0-9a-f]{20}$/.test(basename(dir));
  const profile = qc.profile || ((isRevision ? parent : basename(dir)) === 'master' ? 'master' : 'review');
  need(['review', 'master'].includes(profile), 'Unknown Folio render profile.');
  // Sealed bundles are verified by exact inventory. Adding a review/ folder
  // inside the revision would invalidate its receipt and break cache reuse.
  const sealed = exists(join(dir, 'receipt.json'));
  const root = isRevision ? dirname(dirname(dir)) : sealed ? dirname(dir) : dir;
  need(!sealed || join(root, 'review') !== dir, 'Place this sealed review bundle in its own revision directory first.');
  const projectDir = join(dir, 'project');
  const episodesDir = join(projectDir, 'episodes');
  const projectRel = toPosix(relative(root, projectDir));
  const brandPath = join(projectDir, 'brand.json');
  const brand = exists(brandPath) ? json(brandPath) : null;

  const epFile = exists(episodesDir) && readdirSync(episodesDir).find(f => f.endsWith('.json'));
  const episode = epFile ? json(join(episodesDir, epFile)) : null;
  const episodeId = episode?.id || basename(isRevision ? root : dirname(dir));
  const projectId = opts.project || episodeId;
  const title = opts.title || episode?.title || projectId;
  const hasTakes = exists(join(projectDir, 'takes'));
  const subtitles = ['both', 'none', 'burn', 'sidecar'].includes(qc.subtitleMode) ? ` --subs ${qc.subtitleMode}` : '';
  const flags = `--profile ${profile} --channel .review-edit${hasTakes ? ' --recordings .review-edit/takes' : ''}${subtitles}`;
  const canRebuild = epFile && safeId(episodeId);

  const scenes = (tl.shots || []).map((sh, idx) => {
    const t0 = Number((sh.startFrame / fps).toFixed(4));
    const dur = Number((sh.frames / fps).toFixed(4));
    const t1 = Number(((Number(sh.startFrame) + Number(sh.frames)) / fps).toFixed(4));
    const shot = episode?.shots?.find(s => s.id === sh.id);
    const sources = [];
    if (epFile) sources.push(`${projectRel}/episodes/${epFile}`);
    if (brand) sources.push(`${projectRel}/brand.json`);
    const module = (brand?.modules || ['components']).map(d => `${d}/${sh.component}.mjs`)
      .find(f => exists(inside(projectDir, f)));
    const entry = shot?.renderers?.[sh.renderer];
    if (entry) {
      sources.push(`${projectRel}/${entry.file}`);
      if (entry.props) sources.push(`${projectRel}/${entry.props}`);
    } else if (module) sources.push(`${projectRel}/${module}`);
    const assets = [entry ? null : shot?.params?.file, ...Object.values(entry?.assets ?? {}), shot?.audioAfter?.file].filter(Boolean);
    if (hasTakes) assets.push(`takes/${episodeId}/${sh.id}.wav`, `takes/${episodeId}/${sh.id}.json`);
    return {
      scene_id: sh.id || `shot-${String(idx + 1).padStart(2, '0')}`,
      label: `${String(idx + 1).padStart(2, '0')} ${sh.heading || sh.id}`,
      t0,
      t1,
      local_t0: 0,
      local_t1: dur,
      renderer: sh.renderer || `folio-${sh.component || 'component'}`,
      sources,
      assets: assets.map(f => `${projectRel}/${f}`),
      audio_cues: [sh.id],
      dependencies: [...(brand ? ['brand.json'] : []), ...(shot?.params?.dependencies || [])].map(f => `${projectRel}/${f}`),
      elements: Object.keys(sh.objects || shot?.objects || {}),
      transition_in: shot?.transition === 'fade' ? {type: 'fade', t0, t1: Math.min(t1, t0 + 0.35)} : null,
      transition_out: null,
      rebuild_cmd: canRebuild && safeId(sh.id) ? `folio proof ${episodeId} --shot ${sh.id} ${flags}` : '',
    };
  });

  const transcript = (tl.captions || []).map((cap, idx) => ({
    cue_id: `cap-${String(idx + 1).padStart(3, '0')}`,
    t0: Number(Number(cap.start || 0).toFixed(3)),
    t1: Number(Number(cap.end || 0).toFixed(3)),
    text: String(cap.text || ''),
  }));

  return {
    project_id: projectId,
    title,
    root,
    video: film,
    manifest: {
      is_proxy: profile === 'review',
      master_time_offset_sec: 0,
      master_time_scale: 1,
      folio_revision: tl.revision || qc.revision || null,
      source_project_rel: epFile ? projectRel : null,
      scene_renderers: rendererChoices(episode?.shots ?? []),
      assembly_cmd: canRebuild ? `folio render ${episodeId} ${flags}${isRevision && basename(root) === episodeId ? ' --out ..' : ''}` : '',
      global_sources: brand ? [`${projectRel}/brand.json`] : [],
      scenes,
      transcript,
    },
  };
}

function underRoot(root, file) {
  const rel = relative(root, realpathSync(file));
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

function changedRegistration() {
  return new ReviewConflict('Registration inputs changed. Check the project, active cut and source files before retrying.');
}

// Studio may rebase its copy of the manifest. Retain the original projection
// and re-resolve a profile's latest pointer before accepting the result.
export function watchBundle(bundleDir, opts = {}) {
  const built = manifestFromFolioBundle(bundleDir, opts);
  const original = structuredClone(built);
  const files = watchOutputFiles('registration');
  const dir = dirname(built.video);
  const inputs = () => {
    const {files} = localInputs(realpathSync(built.root),original.manifest);
    for (const name of ['film.mp4','timeline.json','qc.json','receipt.json']) {
      const path = join(dir,name);
      if (exists(path)) files.set(path,path);
    }
    return files;
  };
  const pinned = inputs();
  for (const path of new Set(pinned.values())) files.add(path);
  return {built, check() {
    try {
      files.check();
      if (isDeepStrictEqual(pinned,inputs()) && isDeepStrictEqual(original,manifestFromFolioBundle(bundleDir,opts))) return;
    } catch { /* A missing or unreadable source also invalidates this attempt. */ }
    throw changedRegistration();
  }};
}

function nativeCut(bundle, {version = 'v1', project, title, notes} = {}, built = manifestFromFolioBundle(bundle, {project, title})) {
  return {project: built.project_id, title: built.title, root: built.root,
    version, video: built.video, manifest: built.manifest, notes};
}

function directoryIdentity(path) {
  const {dev,ino,birthtimeNs} = lstatSync(path,{bigint:true});
  return [dev,ino,birthtimeNs];
}

// Publishing a version replaces project.json inside the same review folder.
function reviewIdentity(dir) {
  return [directoryIdentity(dir), directoryIdentity(join(dir, 'project.json'))];
}

// Watch every local manifest input, including paths that appear during
// preparation. Only scene sources need fingerprints in the saved version.
function localInputs(projectRoot, manifest) {
  const sources = new Map(), files = new Map();
  function add(names, fingerprint = false) {
    for (const name of Array.isArray(names) ? names : []) {
      if (typeof name !== 'string') continue;
      const path = resolve(projectRoot,name);
      if (!files.has(path) && exists(path) && statSync(path).isFile() && underRoot(projectRoot,path)) {
        files.set(path,realpathSync(path));
      }
      if (fingerprint && files.has(path)) sources.set(path,files.get(path));
    }
  }
  add(manifest?.global_sources);
  for (const scene of Array.isArray(manifest?.scenes) ? manifest.scenes : []) {
    add(scene?.sources,true);
    add(scene?.assets);
    add(scene?.dependencies);
  }
  return {sources,files};
}

// Stage all three documents on the same volume. Exclusive links cannot
// overwrite unrelated files. The project pointer changes last.
function publishVersion(vdir,projPath,project,manifest,waveform) {
  mkdirSync(vdir,{recursive:true});
  const scratch = mkdtempSync(join(vdir,'.register-'));
  const initial = directoryIdentity(scratch);
  function ownsScratch() {
    try { return isDeepStrictEqual(initial,directoryIdentity(scratch)); }
    catch { return false; }
  }
  const linked = [];
  try {
    for (const [name,value] of Object.entries({manifest,waveform,project})) {
      if (!ownsScratch()) throw changedRegistration();
      write(join(scratch,name+'.json'),value);
    }
    for (const name of ['manifest.json','waveform.json']) {
      if (!ownsScratch()) throw changedRegistration();
      const from = join(scratch,name), to = join(vdir,name);
      const owner = lstatSync(from,{bigint:true});
      linkSync(from,to);
      linked.push({owner,to});
    }
    if (!ownsScratch()) throw changedRegistration();
    renameSync(join(scratch,'project.json'),projPath);
  } catch (error) {
    for (const {owner,to} of linked) {
      const now = lstatSync(to,{bigint:true,throwIfNoEntry:false});
      if (owner.dev === now?.dev && owner.ino === now?.ino) rmSync(to);
    }
    throw error;
  } finally {
    if (ownsScratch()) rmSync(scratch,{force:true,recursive:true});
  }
}

export class ReviewStore {
  constructor(storeDir = null, allowProject = null) {
    // A Studio registry can also contain standalone Review Desk projects.
    this.allowProject = allowProject;
    const chosen = storeDir || process.env.FOLIO_REVIEW_STORE || resolve(process.cwd(), '.folio', 'review');
    this.storeDir = resolve(chosen);
    mkdirSync(this.storeDir, {recursive: true});
    this.registryPath = join(this.storeDir, 'projects.json');
    this.watchersDir = join(this.storeDir, 'watchers');
  }

  _loadRegistry() {
    return exists(this.registryPath) ? json(this.registryPath) : {projects: {}};
  }

  _rememberProject(root, proj) {
    const reg = this._loadRegistry();
    reg.projects[proj.project_id] = {
      project_id: proj.project_id,
      title: proj.title,
      project_root: root,
      latest_version: proj.active_version,
      updated_at: proj.updated_at,
    };
    write(this.registryPath, reg);
  }

  _projectEntry(projectId) {
    const reg = this._loadRegistry();
    if (!Object.hasOwn(reg.projects, projectId)) throw new ReviewNotFound(`Unknown review project: ${projectId}`);
    return reg.projects[projectId];
  }

  _projectRoot(projectId) {
    const root = resolve(this._projectEntry(projectId).project_root);
    if (this.allowProject && !this.allowProject(projectId,root)) throw new ReviewNotFound('Unknown Studio video.');
    return root;
  }

  // A CLI and a running desk can both be updating the same round. Keep the
  // lock with the project, even when they use different registry locations.
  withProjectLock(projectId, task, checkAccess) {
    return withLock(join(this._projectRoot(projectId), '.review-write.lock'), () => {
      checkAccess?.();
      return task();
    }, {checkpoint:checkAccess});
  }

  async registerCut(request, {signal, checkAccess, checkCurrent, withCommit = publish => publish()} = {}) {
    signal?.throwIfAborted();
    checkAccess?.();
    checkCurrent?.();
    // Only the cheap session check is safe to repeat while a writer waits.
    // checkCurrent may validate every input, source file and review round.
    const lockOptions = {signal,checkpoint:checkAccess};
    const snapshot = structuredClone(request);
    const native = snapshot.bundle && watchBundle(snapshot.bundle,snapshot);
    const options = native ? nativeCut(snapshot.bundle,snapshot,native.built) : snapshot;
    const initial = this.#registration(options);
    const {projectRoot,videoPath,sources} = initial;
    const files = watchOutputFiles('registration');
    for (const path of new Set([videoPath,...initial.files.values()])) files.add(path);
    const folders = [initial.rdir,dirname(initial.vdir),initial.vdir].filter(exists)
      .map(path => [path,directoryIdentity(path)]);
    const checkOwner = () => {
      signal?.throwIfAborted();
      checkAccess?.();
      try {
        const identity = [directoryIdentity(projectRoot),directoryIdentity(this.storeDir)];
        if (isDeepStrictEqual(identity,initial.identity) &&
            folders.every(([path,id]) => isDeepStrictEqual(directoryIdentity(path),id))) return;
      } catch { /* The selected directory disappeared. */ }
      throw changedRegistration();
    };
    const current = () => {
      checkOwner();
      try { files.check(); } catch { throw changedRegistration(); }
      const context = this.#registration(options);
      if (context.projectRoot !== projectRoot || context.videoPath !== videoPath ||
          !isDeepStrictEqual(context.identity,initial.identity) || !isDeepStrictEqual(context.files,initial.files)) {
        throw changedRegistration();
      }
      return context;
    };

    // One preparation at a time per store. Save/submit, registry updates and
    // other edits do not acquire this lock. Workers never publish a version.
    const media = await withLock(join(this.storeDir,'preparation.lock'), async () => {
      checkAccess?.();
      const {prepareMedia} = await import('./review-preparation.mjs');
      // Import yields even when cached. current() rechecks access here.
      current();
      return prepareMedia(videoPath,[...new Set(sources.values())],signal);
    }, lockOptions);
    const commit = () => {
      checkOwner();
      checkCurrent?.();
      const context = current();
      const retry = context.proj.versions.some(entry => entry.version === options.version);
      if (!retry && (context.proj.active_version !== initial.proj.active_version ||
          !isDeepStrictEqual(context.proj.versions,initial.proj.versions))) throw changedRegistration();
      native?.check();
      return this.#publish(options,context,media);
    };
    checkOwner();
    return withCommit(() => {
      checkOwner();
      return withLock(join(this.storeDir,'registry.lock'), () => {
        checkOwner();
        return withLock(join(projectRoot,'.review-write.lock'),commit,lockOptions);
      }, lockOptions);
    });
  }

  watcherStatus(projectId = null) {
    for (const name of exists(this.watchersDir) ? readdirSync(this.watchersDir) : []) {
      if (!/^\d+\.json$/.test(name)) continue;
      try {
        const hb = json(join(this.watchersDir, name));
        if (projectId && hb.project_id && hb.project_id !== projectId) continue;
        const age = Date.now() - Date.parse(hb.updated_at);
        if (age > Math.max(5000, 3 * hb.interval_ms)) continue;
        process.kill(hb.pid, 0); // A crashed watcher must not light up the desk.
        return {active: true, last_seen: hb.updated_at, age_sec: Number((age / 1000).toFixed(1)), pid: hb.pid};
      } catch {
        // The watcher can exit and remove its heartbeat during this read.
      }
    }
    return {active: false, last_seen: null, pid: null};
  }

  touchWatcherHeartbeat(pid = process.pid, projectId = null, intervalMs = 1500) {
    write(join(this.watchersDir, `${pid}.json`), {pid, project_id: projectId, updated_at: utcNow(), interval_ms: intervalMs});
  }

  clearWatcherHeartbeat(pid = process.pid) {
    rmSync(join(this.watchersDir, `${pid}.json`), {force: true});
  }

  // ------------------------------------------------------------------
  // Register Version (Universal or Folio Bundle)
  // ------------------------------------------------------------------
  registerVersion(options) {
    return this.#publish(options,this.#registration(options));
  }

  #registration({project, title, root, version, video, manifest = null}) {
    need(typeof project === 'string' && PROJECT_ID_RE.test(project) && project !== 'projects', `Invalid or reserved project ID: ${project}`);
    need(typeof version === 'string' && VERSION_ID_RE.test(version), `version must look like v1, v2, v2-draft (got ${version})`);

    need(manifest === null || (typeof manifest === 'object' && !Array.isArray(manifest)), 'Expected a manifest object.');
    const projectRoot = realpathSync(root);
    if (this.allowProject && !this.allowProject(project,projectRoot)) throw new ReviewNotFound('Unknown Studio video.');
    const input = resolve(projectRoot, video);
    need(exists(input) && statSync(input).isFile(), `Video file not found: ${input}`);
    need(underRoot(projectRoot, input), 'Video must be inside the project root.');
    const videoPath = realpathSync(input);

    const rdir = join(projectRoot, 'review');
    const vdir = join(rdir, 'versions', version);
    for (const dir of [rdir, dirname(vdir), vdir]) {
      need(!exists(dir) || underRoot(projectRoot, dir), 'Review data must stay inside the project root.');
    }
    const projPath = join(rdir, 'project.json');
    const existingRoot = this._loadRegistry().projects[project]?.project_root;
    if (existingRoot && (exists(existingRoot) ? realpathSync(existingRoot) !== projectRoot : !exists(projPath))) {
      throw new ReviewConflict(`Project ${project} is registered at ${existingRoot}. Use that root or a new project ID.`);
    }
    const proj = exists(projPath) ? json(projPath) : {
      project_id: project,
      title: title || project,
      created_at: utcNow(),
      versions: [],
      active_version: version,
    };
    if (proj.project_id !== project) throw new ReviewConflict(`This root already belongs to project ${proj.project_id}.`);

    return {projectRoot,videoPath,rdir,vdir,projPath,proj,...localInputs(projectRoot,manifest),
      identity:[directoryIdentity(projectRoot),directoryIdentity(this.storeDir)]};
  }

  #publish({project, title, version, manifest, transcript, notes = ''}, context, media) {
    const {projectRoot,videoPath,rdir,vdir,projPath,proj,sources:local} = context;
    const vinfo = media ? media.info : probeVideo(videoPath);
    const baseMan = manifest ? structuredClone(manifest) : {is_proxy: false};
    baseMan.scenes ??= [{scene_id: 'scene-01', label: '01 Full Cut', renderer: 'video'}];

    const videoRel = toPosix(relative(projectRoot, videoPath));
    baseMan.project_id = project;
    baseMan.title = title || proj.title;
    baseMan.version = version;
    baseMan.registered_at = utcNow();
    baseMan.video_rel = videoRel;
    baseMan.video_sha256 = media ? media.sha256 : stamp(videoPath).sha256;
    baseMan.render = {
      ...vinfo,
      is_proxy: Boolean(baseMan.is_proxy),
      master_time_offset_sec: Number(baseMan.master_time_offset_sec ?? 0),
      master_time_scale: Number(baseMan.master_time_scale ?? 1),
    };
    need(Number.isFinite(baseMan.render.master_time_offset_sec) && Number.isFinite(baseMan.render.master_time_scale)
      && baseMan.render.master_time_scale > 0, 'Invalid master time offset or scale.');

    const sceneIds = new Set();
    const fingerprints = media ? media.fingerprints : new Map();
    const validInterval = (a, b) => Number.isFinite(a) && Number.isFinite(b)
      && a >= 0 && a < vinfo.duration_sec && a < b && b <= vinfo.duration_sec + 1 / vinfo.fps;
    need(Array.isArray(baseMan.scenes) && baseMan.scenes.length, 'The manifest needs at least one scene.');
    const scenes = baseMan.scenes.map((sc, idx) => {
      const sceneId = sc?.scene_id ?? `scene-${String(idx + 1).padStart(2, '0')}`;
      need(sc && typeof sc === 'object' && !Array.isArray(sc) && typeof sceneId === 'string' && sceneId.trim() && !sceneIds.has(sceneId),
        `Invalid or duplicate scene ID at scene ${idx + 1}.`);
      sceneIds.add(sceneId);
      const t0 = Number(Number(sc.t0 ?? 0).toFixed(4));
      const end = Number(Number(sc.t1 ?? vinfo.duration_sec).toFixed(4));
      const t1 = Math.min(end, vinfo.duration_sec);
      const localT0 = Number(Number(sc.local_t0 ?? 0).toFixed(4));
      const localT1 = Number(Number(sc.local_t1 ?? (localT0 + t1 - t0)).toFixed(4));
      need(validInterval(t0, end) && Number.isFinite(localT0) && Number.isFinite(localT1) && localT1 > localT0,
        `Invalid time interval for scene ${sceneId}.`);
      const sources = Array.isArray(sc.sources) ? sc.sources : [];
      const fpsMap = {};
      for (const s of sources) {
        need(typeof s === 'string', `Invalid source for scene ${sceneId}.`);
        const sp = local.get(resolve(projectRoot,s));
        if (!sp) continue;
        if (!media && !fingerprints.has(sp)) fingerprints.set(sp,stamp(sp).sha256.slice(0,16));
        need(fingerprints.has(sp),'Missing source fingerprint.');
        fpsMap[s] = fingerprints.get(sp);
      }
      return {
        scene_id: sceneId,
        label: sc.label || sc.scene_id || `Scene ${idx + 1}`,
        t0,
        t1,
        local_t0: localT0,
        local_t1: localT1,
        renderer: sc.renderer || 'unknown',
        sources,
        assets: Array.isArray(sc.assets) ? sc.assets : [],
        audio_cues: Array.isArray(sc.audio_cues) ? sc.audio_cues : [],
        dependencies: Array.isArray(sc.dependencies) ? sc.dependencies : [],
        elements: Array.isArray(sc.elements) ? sc.elements : [],
        rebuild_cmd: sc.rebuild_cmd || '',
        transition_in: sc.transition_in ?? null,
        transition_out: sc.transition_out ?? null,
        source_fingerprints: fpsMap,
      };
    });
    baseMan.scenes = scenes.sort((a, b) => a.t0 - b.t0);
    baseMan.transcript = transcript ?? baseMan.transcript ?? [];
    need(Array.isArray(baseMan.transcript), 'Expected a transcript array.');
    baseMan.transcript = baseMan.transcript.map((cue, idx) => {
      need(cue && validInterval(cue.t0, cue.t1) && typeof cue.text === 'string', `Invalid transcript cue ${idx + 1}.`);
      // A caption rounded to milliseconds can end just past the final frame.
      return {...cue, t1: Math.min(cue.t1, vinfo.duration_sec)};
    });

    // An identical command can be retried or used to re-index an existing
    // project. Never move the active version back or replace a reviewed cut.
    const previous = proj.versions.find(v => v.version === version);
    if (previous) {
      const saved = json(join(vdir, 'manifest.json'));
      if (JSON.stringify(saved) !== JSON.stringify({...baseMan, registered_at: saved.registered_at}) || previous.notes !== notes) {
        throw new ReviewConflict(`Version ${version} already exists. Register changes under a new version.`);
      }
      this._rememberProject(projectRoot, proj);
      return {project_id: project, version, manifest: saved};
    }
    if (exists(join(vdir, 'manifest.json'))) throw new ReviewConflict(`Version directory already in use: ${vdir}`);
    const sharedPath = proj.versions.find(v => v.video_rel === videoRel);
    if (sharedPath) {
      const prior = json(join(rdir, 'versions', sharedPath.version, 'manifest.json'));
      if (prior.video_sha256 !== baseMan.video_sha256) {
        throw new ReviewConflict(`The video for ${sharedPath.version} changed on disk. Restore it and register the new cut at a separate path.`);
      }
    }
    const wf = media ? media.waveform : extractWaveform(videoPath, 800, vinfo);

    proj.title = title || proj.title;
    proj.updated_at = utcNow();
    const vEntry = {
      version,
      video_rel: videoRel,
      duration_sec: vinfo.duration_sec,
      width: vinfo.width,
      height: vinfo.height,
      fps: vinfo.fps,
      is_proxy: baseMan.render.is_proxy,
      notes,
      registered_at: baseMan.registered_at,
    };
    proj.versions.push(vEntry);
    proj.active_version = version;
    publishVersion(vdir,projPath,proj,baseMan,wf);

    this._updateRemappingsForNewVersion(rdir, version, baseMan);

    this._rememberProject(projectRoot, proj);

    return {project_id: project, version, manifest: baseMan};
  }

  registerFolioBundle(bundleDir, options) {
    return this.registerVersion(nativeCut(bundleDir, options));
  }

  #listedProject(projects, pid, {pinFolder = false} = {}) {
    // Select before checking access or opening files in any project folder.
    if (typeof pid !== 'string' || !Object.hasOwn(projects, pid)) return null;
    const entry = projects[pid];
    if (typeof entry?.project_root !== 'string' || !entry.project_root ||
      (entry.project_id !== undefined && entry.project_id !== pid)) return null;
    if (this.allowProject && !this.allowProject(pid, entry.project_root)) return null;
    const dir = join(entry.project_root, 'review');
    const projPath = join(dir, 'project.json');
    if (!exists(projPath)) return null;
    try {
      const identity = pinFolder ? reviewIdentity(dir) : null;
      const project = json(projPath);
      if (project.project_id !== undefined && project.project_id !== pid) return null;
      const inbox = this._readInbox(dir);
      if (inbox.project_id !== undefined && inbox.project_id !== pid) return null;
      const rounds = Array.isArray(inbox.pending_rounds) ? inbox.pending_rounds : [];
      return {
        project, dir, identity, rounds,
        summary: {
          project_id: pid,
          title: project.title || entry.title || pid,
          project_root: entry.project_root,
          latest_version: project.active_version,
          version_count: (project.versions || []).filter(v => !v.stream_for).length,
          pending_rounds: rounds.length,
          updated_at: project.updated_at || entry.updated_at,
        },
      };
    } catch {
      // A broken listing must not hide other registered projects.
      return null;
    }
  }

  #projectRows(projectId, includeRounds) {
    const projects = this._loadRegistry().projects || {};
    const ids = projectId === null ? Object.keys(projects) : [projectId];
    const items = [];
    for (const pid of ids) {
      const row = this.#listedProject(projects, pid);
      if (row) items.push(includeRounds ? {...row.summary, rounds:row.rounds} : row.summary);
    }
    return items.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  }

  listProjects(projectId = null) {
    return this.#projectRows(projectId, false);
  }

  pendingReviews(projectId = null) {
    return this.#projectRows(projectId, true).flatMap(({project_id, title, rounds}) =>
      rounds.map(round => ({...round, project_id, title})));
  }

  // ------------------------------------------------------------------
  // Scene Mapping & Duration-Shift Remapping
  // ------------------------------------------------------------------
  static mapTimeToScenes(manifest, t0, t1 = null) {
    const matched = [];
    const overlaps = [];
    const cues = [];
    const hasRange = t1 != null && t1 !== t0;
    const a = hasRange ? Math.min(t0, t1) : t0;
    const b = hasRange ? Math.max(t0, t1) : t0;

    // Both scenes and selections use [in, out). A frame exactly at a cut
    // belongs to the incoming scene. Real crossfades still match both.
    const intersects = (start, end) => a < end && (hasRange ? b > start : a >= start);
    if (a != null) {
      for (const sc of manifest.scenes || []) {
        if (intersects(sc.t0, sc.t1)) matched.push(sc);
        for (const kind of ['transition_in', 'transition_out']) {
          const tr = sc[kind];
          if (tr && intersects(tr.t0, tr.t1)) overlaps.push({scene_id: sc.scene_id, kind, ...tr});
        }
      }
      matched.sort((x, y) => x.t0 - y.t0);
      if (!matched.length && manifest.scenes?.length) {
        const distance = s => Math.min(Math.abs(a - s.t0), Math.abs(a - s.t1));
        matched.push(manifest.scenes.reduce((x, y) => distance(x) <= distance(y) ? x : y));
      }
      // Cues can have more precision than a saved note. Compare their
      // positions on the same frame grid, keeping the original cue times.
      const fps = manifest.render?.fps;
      const position = time => fps ? framePosition(time, fps) : time;
      const first = position(a), last = position(b);
      for (const tr of manifest.transcript || []) {
        const start = position(tr.t0);
        if (first < position(tr.t1) && (hasRange ? last > start : first >= start)) cues.push({cue_id: tr.cue_id || tr.id, t0: tr.t0, t1: tr.t1, text: tr.text || ''});
      }
    }

    const primary = matched[0];
    const last = hasRange ? matched.at(-1) : null;
    const local = (scene, t) => scene ? Number((Math.max(0, t - scene.t0) + Number(scene.local_t0 || 0)).toFixed(4)) : null;
    return {
      scene_ids: matched.map(s => s.scene_id),
      primary_scene_id: primary?.scene_id ?? null,
      scene_local_t: local(primary, a),
      end_scene_id: last?.scene_id ?? null,
      scene_local_t_end: local(last, b),
      spans_transition: matched.length > 1 || overlaps.length > 0,
      transition_overlaps: overlaps,
      audio_cues: cues,
    };
  }

  // A range can straddle edits. Locate each endpoint in its own scene
  // instead of carrying the old total duration across a changed cut.
  static _remapComment(c, original, target) {
    const source = ReviewStore.mapTimeToScenes(original, c.t, c.t_end);
    const scenes = new Map(target.scenes.map(sc => [sc.scene_id, sc]));
    const duration = target.render.duration_sec;
    let method = 'scene_local_offset';
    function project(id, local, fallback, end = false) {
      const sc = scenes.get(id);
      if (!sc) method = 'clamped_fallback';
      const limit = Math.min(duration, sc?.t1 ?? duration);
      const t = sc ? sc.t0 + local - (sc.local_t0 || 0) : fallback;
      // A point snapped to the end of a shortened shot must still show
      // that shot's last frame, not the first frame of the following shot.
      const upper = end || t < limit ? limit : Math.max(sc?.t0 ?? 0, limit - 1 / target.render.fps);
      return Number(Math.min(upper, Math.max(sc?.t0 ?? 0, t)).toFixed(4));
    }
    const t = project(source.primary_scene_id, source.scene_local_t, c.t);
    const info = {t, scene_id: source.primary_scene_id, delta_sec: Number((t - c.t).toFixed(4))};
    if (c.t_end != null) {
      const end = project(source.end_scene_id, source.scene_local_t_end, c.t_end, true);
      if (end > t) info.t_end = end;
      else method = 'clamped_fallback';
    }
    return {...info, method};
  }

  _updateRemappingsForNewVersion(rdir, newVersion, newManifest) {
    const roundsDir = join(rdir, 'rounds');
    if (!exists(roundsDir)) return;

    for (const name of readdirSync(roundsDir)) {
      const rp = join(roundsDir, name, 'round.json');
      if (!exists(rp)) continue;
      const rd = json(rp);
      if (rd.version === newVersion) continue;
      const original = json(join(dirname(rp), 'manifest-snapshot.json'));
      for (const c of rd.comments) {
        if (c.t == null) continue;
        c.remapped_times ??= {};
        c.remapped_times[newVersion] = ReviewStore._remapComment(c, original, newManifest);
      }
      write(rp, rd);
      this._writeReviewMarkdown(rd.project_id, dirname(rdir), dirname(rp), rd, original);
    }
  }

  // ------------------------------------------------------------------
  // Rounds & Comments
  // ------------------------------------------------------------------
  _readInbox(rdir) {
    const p = join(rdir, 'inbox.json');
    return exists(p) ? json(p) : {pending_rounds: [], updated_at: null};
  }

  _syncInbox(projectId, rdir) {
    const roundsDir = join(rdir, 'rounds');
    const pending = [];
    if (exists(roundsDir)) {
      for (const name of readdirSync(roundsDir).sort()) {
        const rp = join(roundsDir, name, 'round.json');
        if (!exists(rp)) continue;
        const rd = json(rp);
        if (rd.status === 'submitted' || rd.status === 'in_progress') {
          pending.push({
            round_id: rd.round_id,
            status: rd.status,
            version: rd.version,
            submitted_at: rd.submitted_at,
            comment_count: (rd.comments || []).length,
            review_md_abs: join(roundsDir, name, 'REVIEW.md'),
            round_json_abs: rp,
          });
        }
      }
    }
    const inbox = {project_id: projectId, pending_rounds: pending, updated_at: utcNow()};
    write(join(rdir, 'inbox.json'), inbox);
    return inbox;
  }

  #readCut(projectId, rdir, project, version) {
    this._checkVersion(project, version);
    const vdir = join(rdir, 'versions', version);
    const file = join(vdir, 'manifest.json');
    if (!exists(file)) throw new ReviewNotFound(`Unknown version ${version} for ${projectId}`);
    return {manifest:json(file), vdir};
  }

  #readRounds(rdir) {
    const rounds = [];
    const roundsDir = join(rdir, 'rounds');
    if (exists(roundsDir)) {
      for (const name of readdirSync(roundsDir).sort((a, b) => a.localeCompare(b, 'en', {numeric: true}))) {
        const rp = join(roundsDir, name, 'round.json');
        if (exists(rp)) rounds.push(json(rp));
      }
    }
    return rounds;
  }

  // Studio needs the active cut and discussion. Reuse the records that
  // established eligibility, leaving playback data to the desk.
  getStudioReview(projectId) {
    const row = this.#listedProject(this._loadRegistry().projects || {}, projectId, {pinFolder:true});
    if (!row) return null;
    const {dir, project, identity} = row;
    need(project.project_id === projectId, 'Review project belongs to another video.');
    const checkFolder = () => {
      try {
        if (isDeepStrictEqual(reviewIdentity(dir), identity)) return;
      } catch { /* A move or restore can temporarily remove the folder. */ }
      throw new ReviewConflict('The review folder changed or a new cut registered. Read context again.');
    };
    checkFolder();
    const {manifest} = this.#readCut(projectId, dir, project, project.active_version);
    const rounds = this.#readRounds(dir);
    checkFolder();
    return {project, manifest, rounds, watcher:this.watcherStatus(projectId)};
  }

  getState(projectId, version = null) {
    const root = this._projectRoot(projectId);
    const rdir = join(root, 'review');
    const proj = json(join(rdir, 'project.json'));
    const ver = version || proj.active_version;
    const {manifest, vdir} = this.#readCut(projectId, rdir, proj, ver);
    const waveform = exists(join(vdir, 'waveform.json')) ? json(join(vdir, 'waveform.json')) : {peaks: [], duration_sec: 0};
    return {
      project: proj,
      version: ver,
      manifest,
      waveform,
      rounds: this.#readRounds(rdir),
      inbox: this._readInbox(rdir),
      watcher: this.watcherStatus(projectId),
      project_root_abs: root,
    };
  }

  _checkVersion(proj, version) {
    need(typeof version === 'string' && VERSION_ID_RE.test(version), 'Invalid review version.');
    if (!proj.versions.some(v => v.version === version && !v.stream_for)) throw new ReviewNotFound(`Unknown version: ${version}`);
  }

  _readRound(rdir, roundId) {
    need(typeof roundId === 'string' && /^round-\d+$/.test(roundId), 'Invalid round ID.');
    const rp = join(rdir, 'rounds', roundId, 'round.json');
    if (!exists(rp)) throw new ReviewNotFound(`Unknown round: ${roundId}`);
    return {rd: json(rp), rp};
  }

  _draftComment(rd, commentId, expectedUpdatedAt) {
    if (rd.status !== 'draft') throw new ReviewConflict('This round is locked. Reload to see the latest notes.');
    const comment = rd.comments.find(c => c.comment_id === commentId);
    if (!comment || (expectedUpdatedAt && expectedUpdatedAt !== comment.updated_at)) {
      throw new ReviewConflict('This note has been changed or deleted. Reload before editing.');
    }
    return comment;
  }

  // Keep a proposed first round in memory through asynchronous capture.
  // A failed or revoked first note must not leave an empty draft behind.
  _draftRound(projectId, rdir, version) {
    const roundsDir = join(rdir, 'rounds');
    const names = (exists(roundsDir) ? readdirSync(roundsDir) : []).filter(n => /^round-\d+$/.test(n)).sort();
    for (let i = names.length - 1; i >= 0; i--) {
      const rp = join(roundsDir, names[i], 'round.json');
      if (!exists(rp)) continue;
      const rd = json(rp);
      if (rd.status === 'draft' && rd.version === version) return {rd, rp};
    }

    let nextNum = 1;
    for (const n of names) {
      const m = n.match(/round-(\d+)$/);
      if (m) nextNum = Math.max(nextNum, Number(m[1]) + 1);
    }
    const rid = `round-${String(nextNum).padStart(3, '0')}`;
    const rdDir = join(roundsDir, rid);
    const rd = {
      round_id: rid,
      project_id: projectId,
      version,
      status: 'draft',
      created_at: utcNow(),
      updated_at: utcNow(),
      submitted_at: null,
      addressed_in_version: null,
      comments: [],
    };
    return {rd, rp:join(rdDir, 'round.json'), fresh:true};
  }

  static _checkShapes(shapes, sameCapture = false) {
    need(Array.isArray(shapes), 'Shapes must be an array.');
    const unit = x => Number.isFinite(x) && x >= 0 && x <= 1;
    const point = (x, y) => unit(x) && unit(y);
    // Boxes can be drawn backwards. Allow a rounding error at the canvas edge.
    const edge = (a, length) => Number.isFinite(length) && a + length >= -0.0001 && a + length <= 1.0001;
    for (const s of shapes) {
      need(s && typeof s === 'object', 'Invalid annotation.');
      if (s.color != null) {
        need(typeof s.color === 'string' && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(s.color), 'Use a hex stroke color.');
      }
      if (s.type === 'lasso') {
        need(Array.isArray(s.points) && s.points.length >= 3 &&
          s.points.every(p => Array.isArray(p) && p.length === 2 && point(p[0], p[1])),
          'A lasso needs at least three points with coordinates between 0 and 1.');
        // The saved capture already passed the native area test for these points.
        if (sameCapture) continue;
        // Simplify at the desk's four-decimal precision. Even-odd fill keeps
        // both lobes of a figure eight but cancels a fully retraced boundary.
        const [x0, y0, x1, y1] = annotationPath(s, 10000, 10000).simplify().getBounds();
        need(x1 > x0 && y1 > y0, 'Draw a lasso around an area of the picture.');
        continue;
      }
      const valid = (s.type === 'pin' && point(s.x, s.y))
        || (s.type === 'rect' && point(s.x, s.y) && edge(s.x, s.w) && edge(s.y, s.h))
        || (s.type === 'arrow' && point(s.x1, s.y1) && point(s.x2, s.y2))
        || (s.type === 'freehand' && Array.isArray(s.points) && s.points.length >= 2 &&
          s.points.every(p => Array.isArray(p) && point(p[0], p[1])));
      need(valid, 'Use a pin, box, arrow, lasso or freehand stroke with coordinates between 0 and 1.');
    }
  }

  async upsertComment(projectId, payload, checkAccess) {
    return this.withProjectLock(projectId,
      () => this._saveComment(projectId, this._projectRoot(projectId), payload, checkAccess), checkAccess);
  }

  async _saveComment(projectId, root, payload, checkAccess) {
    const rdir = join(root, 'review');
    const proj = json(join(rdir, 'project.json'));
    const version = payload.version ?? proj.active_version;
    this._checkVersion(proj, version);
    const man = json(join(rdir, 'versions', version, 'manifest.json'));
    const scope = payload.scope ?? 'frame';
    need(COMMENT_SCOPES.has(scope), 'Invalid comment scope.');
    const audioKind = scope === 'audio' ? (payload.audio_kind ?? '') : '';
    need(AUDIO_KINDS.has(audioKind), 'Invalid audio track.');
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    need(text.length > 0 && text.length <= 4000, 'Comment text is required (max 4000 chars).');
    const shapes = scope === 'frame' ? (payload.shapes ?? []) : [];

    const {fps, duration_sec: duration} = man.render;
    function timestamp(value) {
      need(Number.isFinite(value) && value >= 0 && value <= duration + 0.0001, 'Choose a time within this cut.');
      return Number(Math.min(duration, value).toFixed(4));
    }
    let t = scope === 'global' ? null : timestamp(payload.t);
    // Rounding a precise point before snapping can cross a frame boundary.
    const frame = t === null ? null : frameAtTime(man.render, scope === 'frame' ? payload.t : t);
    if (scope === 'frame') t = Number((frame / fps).toFixed(4));
    let tEnd = null;
    if (scope === 'range' || (scope === 'audio' && payload.t_end != null)) {
      tEnd = timestamp(payload.t_end);
      need(tEnd > t, 'Set the out point after the in point.');
    }
    const offset = man.render.master_time_offset_sec ?? 0;
    const scale = man.render.master_time_scale ?? 1;
    const master = time => time === null ? null : Number((offset + time * scale).toFixed(4));
    const mapping = ReviewStore.mapTimeToScenes(man, t, tEnd);
    if (payload.audio_cues != null) {
      need(Array.isArray(payload.audio_cues) && payload.audio_cues.every(q => q && typeof q === 'object'), 'Invalid audio cues.');
      mapping.audio_cues = payload.audio_cues;
    }

    const editing = payload.comment_id != null;
    const selected = editing || payload.round_id != null ? this._readRound(rdir, payload.round_id) : null;
    if (selected && (selected.rd.version !== version || selected.rd.status !== 'draft')) {
      throw new ReviewConflict('This round is locked or belongs to a different version. Reload to see the latest notes.');
    }
    const old = editing ? this._draftComment(selected.rd, payload.comment_id, payload.expected_updated_at) : null;
    const sameCapture = old?.scope === scope && old.t === t && old.t_end === tEnd &&
      isDeepStrictEqual(old.shapes, shapes) && Object.entries(captureFiles(scope, old.comment_id)).every(([key, path]) => {
        const file = lstatSync(join(dirname(selected.rp), path), {throwIfNoEntry: false});
        return old[key] === path && file?.isFile() && file.size > 0;
      });
    ReviewStore._checkShapes(shapes, sameCapture);
    // Check capture support before creating any new draft, after resolving edit conflicts.
    const capture = (scope === 'frame' || scope === 'range') && !sameCapture;
    if (capture) reviewCanvas();
    const {rd, rp, fresh} = selected ?? this._draftRound(projectId, rdir, version);
    const cid = old?.comment_id ?? `c${String(this._nextCommentNumber(rd)).padStart(3, '0')}`;
    if (!old) rd.next_comment_number = Number(cid.slice(1)) + 1;
    const now = new Date(Math.max(Date.now(), (Date.parse(old?.updated_at) || 0) + 1)).toISOString();
    const comment = {
      comment_id: cid, round_id: rd.round_id, version, status: 'draft',
      created_at: old?.created_at ?? now, updated_at: now,
      replies: [], addressed_in_version: null, remapped_times: {},
      scope, audio_kind: audioKind, text, t, t_end: tEnd, frame,
      master_t: master(t), master_t_end: master(tEnd), shapes, ...mapping,
      ...captureFiles(scope, cid),
    };

    // Editing an old draft after registering a new cut must refresh offsets
    // immediately, without requiring the newer cut to be registered again.
    if (t != null) {
      const index = proj.versions.findIndex(v => v.version === version);
      for (const v of proj.versions.slice(index + 1)) {
        if (v.stream_for) continue;
        const target = json(join(rdir, 'versions', v.version, 'manifest.json'));
        comment.remapped_times[v.version] = ReviewStore._remapComment(comment, man, target);
      }
    }

    const rdDir = dirname(rp);
    const frames = join(rdDir, 'frames');
    // Render to temporary files so a failed capture or simultaneous submit
    // can never overwrite the accepted images of a previously saved note.
    if (capture) {
      const temp = mkdtempSync(join(rdir, '.capture-'));
      try {
        const video = this.resolveMediaPath(projectId, man.video_rel);
        if (scope === 'frame') {
          const raw = join(temp, `${cid}_raw.jpg`);
          const badge = String(Number(cid.slice(1)));
          need(extractFrameJpg(video, t, raw, man.render), 'Could not capture this frame. Check the registered video.', 422);
          write(join(temp, `${cid}_overlay.svg`), buildSvgOverlay(shapes, man.render.width, man.render.height, badge));
          await renderAnnotatedFrame(raw, shapes, join(temp, `${cid}_annotated.jpg`), badge);
        } else {
          const strip = join(temp, `${cid}_strip.jpg`);
          need(await renderMotionStrip(video, t, tEnd, strip, 5, man.render), 'Could not capture this range. Check the registered video.', 422);
        }
        checkAccess?.();
        const latest = fresh ? rd : json(rp);
        if ((fresh && exists(rdDir)) || latest.status !== 'draft' || latest.updated_at !== rd.updated_at ||
            json(join(rdir, 'project.json')).active_version !== proj.active_version) {
          throw new ReviewConflict('The round changed while saving. Reload before trying again.');
        }
        mkdirSync(frames, {recursive: true});
        for (const file of readdirSync(temp)) renameSync(join(temp, file), join(frames, file));
      } finally {
        rmSync(temp, {recursive: true, force: true});
      }
    }

    if (fresh) {
      if (!capture) mkdirSync(frames, {recursive:true});
      write(join(rdDir, 'manifest-snapshot.json'), man);
    }
    if (old) rd.comments[rd.comments.indexOf(old)] = comment;
    else rd.comments.push(comment);
    rd.updated_at = now;
    write(rp, rd);
    this._writeReviewMarkdown(projectId, root, rdDir, rd, man);
    if (old && old.scope !== scope) this._removeCapture(rdDir, old);
    return {round: rd, comment};
  }

  _nextCommentNumber(rd) {
    // Older drafts only recorded surviving comments.
    return rd.next_comment_number ?? rd.comments.reduce((n, c) => Math.max(n, Number(c.comment_id.slice(1)) + 1), 1);
  }

  _removeCapture(rdDir, comment) {
    for (const ref of [comment.raw_frame_rel, comment.annotated_frame_rel, comment.overlay_svg_rel, comment.motion_strip_rel]) {
      if (ref && /^frames\/c\d+_(?:raw\.jpg|annotated\.jpg|overlay\.svg|strip\.jpg)$/.test(ref)) {
        rmSync(join(rdDir, ref), {force: true});
      }
    }
  }

  deleteDraftComment(projectId, roundId, commentId, expectedUpdatedAt = null) {
    const root = this._projectRoot(projectId);
    const {rd, rp} = this._readRound(join(root, 'review'), roundId);
    const old = this._draftComment(rd, commentId, expectedUpdatedAt);
    rd.next_comment_number = this._nextCommentNumber(rd);
    rd.comments.splice(rd.comments.indexOf(old), 1);
    rd.updated_at = new Date().toISOString();
    write(rp, rd);
    const man = json(join(dirname(rp), 'manifest-snapshot.json'));
    this._writeReviewMarkdown(projectId, root, dirname(rp), rd, man);
    this._removeCapture(dirname(rp), old);
    return {round: rd};
  }

  submitRound(projectId, roundId, summaryNote = '', expectedUpdatedAt = null) {
    const root = this._projectRoot(projectId);
    const rdir = join(root, 'review');
    const {rd, rp} = this._readRound(rdir, roundId);
    if (rd.status !== 'draft') throw new ReviewConflict(`Round ${roundId} is already ${rd.status}.`);
    if (expectedUpdatedAt && expectedUpdatedAt !== rd.updated_at) {
      throw new ReviewConflict('The draft changed. Refresh and check the latest notes before submitting.');
    }
    need((rd.comments || []).length > 0, 'Add at least one comment before submitting.');

    const now = utcNow();
    rd.status = 'submitted';
    rd.submitted_at = now;
    rd.updated_at = now;
    if (String(summaryNote || '').trim()) rd.summary_note = String(summaryNote).trim();
    for (const c of rd.comments) {
      if (c.status === 'draft') { c.status = 'submitted'; c.updated_at = now; }
    }
    const man = json(join(dirname(rp), 'manifest-snapshot.json'));
    write(rp, rd);
    const mdPath = this._writeReviewMarkdown(projectId, root, dirname(rp), rd, man);
    const inbox = this._syncInbox(projectId, rdir);
    return {
      round: rd,
      inbox,
      review_md_abs: mdPath,
      resume_prompt: `Apply the submitted review package at "${mdPath}" to the referenced project.`,
    };
  }

  startRoundWork(projectId, roundId, agentName = 'Agent') {
    const root = this._projectRoot(projectId);
    const rdir = join(root, 'review');
    const {rd, rp} = this._readRound(rdir, roundId);
    need(['submitted', 'in_progress', 'reopened'].includes(rd.status), `Cannot start round in status ${rd.status}.`, 409);
    const now = utcNow();
    rd.status = 'in_progress';
    rd.started_by = agentName;
    rd.started_at = now;
    rd.updated_at = now;
    for (const c of rd.comments) {
      if (c.status === 'submitted' || c.status === 'reopened') { c.status = 'in_progress'; c.updated_at = now; }
    }
    write(rp, rd);
    this._writeReviewMarkdown(projectId, root, dirname(rp), rd, json(join(dirname(rp), 'manifest-snapshot.json')));
    this._syncInbox(projectId, rdir);
    return {round: rd};
  }

  markCommentAddressed(projectId, roundId, commentId, replyText, addressedInVersion, filesChanged = [], author = 'Agent') {
    const root = this._projectRoot(projectId);
    const rdir = join(root, 'review');
    const {rd, rp} = this._readRound(rdir, roundId);
    const c = rd.comments.find(x => x.comment_id === commentId);
    if (!c) throw new ReviewNotFound(`Unknown comment: ${commentId}`);
    need(['submitted', 'in_progress', 'reopened'].includes(c.status), `Cannot address a ${c.status} comment.`, 409);
    this._checkVersion(json(join(rdir, 'project.json')), addressedInVersion);
    need(typeof replyText === 'string' && replyText.trim(), 'Describe how you addressed this comment.');
    const now = utcNow();
    c.status = 'addressed';
    c.addressed_in_version = addressedInVersion;
    c.updated_at = now;
    c.replies = c.replies || [];
    c.replies.push({
      author,
      role: 'agent',
      text: String(replyText || '').trim(),
      files_changed: Array.isArray(filesChanged) ? filesChanged : [],
      version: addressedInVersion,
      created_at: now,
    });
    if (rd.comments.every(x => x.status === 'addressed' || x.status === 'approved')) {
      rd.status = 'addressed';
      rd.addressed_in_version = addressedInVersion;
    }
    rd.updated_at = now;
    write(rp, rd);
    this._writeReviewMarkdown(projectId, root, dirname(rp), rd, json(join(dirname(rp), 'manifest-snapshot.json')));
    this._syncInbox(projectId, rdir);
    return {round: rd, comment: c};
  }

  ownerDecideComment(projectId, roundId, commentId, decision, note = '') {
    need(decision === 'approved' || decision === 'reopened', "Decision must be 'approved' or 'reopened'.");
    const root = this._projectRoot(projectId);
    const rdir = join(root, 'review');
    const {rd, rp} = this._readRound(rdir, roundId);
    const c = rd.comments.find(x => x.comment_id === commentId);
    if (!c) throw new ReviewNotFound(`Unknown comment: ${commentId}`);
    need(c.status === 'addressed' || (decision === 'reopened' && c.status === 'approved'),
      'Only addressed notes can be approved. Only addressed or approved notes can be reopened.', 409);
    const now = utcNow();
    const reviewedVersion = c.addressed_in_version;
    c.status = decision;
    c.updated_at = now;
    if (String(note || '').trim()) {
      c.replies = c.replies || [];
      c.replies.push({author: 'Owner', role: 'owner', text: String(note).trim(), version: reviewedVersion, created_at: now});
    }
    if (rd.comments.every(x => x.status === 'approved')) rd.status = 'approved';
    else if (decision === 'reopened') {
      rd.status = 'submitted';
      rd.addressed_in_version = null;
      c.addressed_in_version = null;
    }
    rd.updated_at = now;
    write(rp, rd);
    this._writeReviewMarkdown(projectId, root, dirname(rp), rd, json(join(dirname(rp), 'manifest-snapshot.json')));
    this._syncInbox(projectId, rdir);
    return {round: rd, comment: c};
  }

  _writeReviewMarkdown(projectId, projectRoot, roundDir, rd, manifest) {
    const r = manifest.render || {};
    const relProject = toPosix(relative(roundDir, projectRoot));
    const scenesById = new Map((manifest.scenes || []).map(s => [s.scene_id, s]));

    const lines = [
      `# Folio Review Package — ${manifest.title || projectId} (${rd.round_id})`,
      '',
      `- **Project ID:** \`${projectId}\``,
      `- **Reviewed Version:** \`${rd.version}\` (\`${r.width}x${r.height}\` @ \`${r.fps} fps\`, \`${r.duration_sec}s\`, proxy=\`${Boolean(r.is_proxy)}\`)`,
      `- **Round Status:** \`${rd.status}\`${rd.addressed_in_version ? ` (Addressed in \`${rd.addressed_in_version}\`)` : ''}`,
      `- **Submitted At:** \`${rd.submitted_at || 'draft'}\``,
      `- **Source Project Path (relative):** \`${relProject}\``,
      `- **Source Project Path (local absolute):** \`${projectRoot}\``,
      ...(rd.summary_note ? ['', '## Reviewer summary', '', rd.summary_note] : []),
      '',
      '> Applying this review requires access to the original source project, including its assets and build recipes.',
      '',
      '## How to Apply This Review',
      '',
      '1. Inspect `round.json`, `manifest-snapshot.json`, and the screenshots/strips in `frames/`.',
      '2. Group edits by `scene_id`, `audio`, and `global` so each affected scene rebuilds at most once.',
      manifest.source_project_rel
        ? `3. In the project root, copy \`${manifest.source_project_rel}\` to \`.review-edit\` before editing or running recipes. If that folder already exists, use a fresh folder and adjust the commands. Preserve the original bundle for verification.`
        : '3. Edit the source files or inputs for each affected scene.',
      '4. Rebuild only affected outputs using the scene recipes and assemble the next version (`v<N+1>`).',
      '5. Register the new version (`folio review register`) and mark each comment addressed (`folio review address`), leaving final approval to the owner.',
      ...(manifest.assembly_cmd ? ['', `Assembly command from the project root is \`${manifest.assembly_cmd}\`.`] : []),
      '',
      '---',
      '',
      `## Comments (${(rd.comments || []).length})`,
      '',
    ];

    for (const c of rd.comments || []) {
      const loc = c.scope === 'global'
        ? 'Whole video (Global)'
        : c.t_end !== null && c.t_end !== undefined
          ? `${fmtTc(c.t)} to ${fmtTc(c.t_end)}`
          : `${fmtTc(c.t)} (frame ${c.frame})`;
      const sceneStr = (c.scene_ids || []).join(', ') || 'Unmapped / Global';
      lines.push(`### \`${c.comment_id}\` [${c.scope.toUpperCase()} | ${c.status}] — ${loc}`);
      lines.push(`- **Instruction:** ${c.text}`);
      lines.push(`- **Mapped Scene(s):** \`${sceneStr}\`${c.scene_local_t !== null && c.scene_local_t !== undefined ? ` (scene-local \`t=${c.scene_local_t}s\`)` : ''}`);
      if (c.spans_transition) lines.push('- **Transition Overlap:** YES — spans adjacent scenes/transition; verify continuity on both sides.');
      if (c.scope === 'audio' && c.audio_kind) lines.push(`- **Audio Track:** \`${c.audio_kind}\``);
      if (c.audio_cues?.length) {
        const cueStr = c.audio_cues.slice(0, 3).map(q => `\`${q.cue_id}\`: "${String(q.text || '').slice(0, 90)}"`).join(' / ');
        lines.push(`- **Audio Cues:** ${cueStr}`);
      }
      for (const sid of c.scene_ids || []) {
        const sc = scenesById.get(sid);
        if (sc) lines.push(`- **Recipe (\`${sid}\`, \`${sc.renderer}\`):** sources=\`${JSON.stringify(sc.sources)}\` | rebuild=\`${sc.rebuild_cmd}\``);
      }
      if (c.annotated_frame_rel) lines.push(`- **Annotated Frame:** [${c.annotated_frame_rel}](${c.annotated_frame_rel})`);
      if (c.raw_frame_rel) lines.push(`- **Original Frame:** [${c.raw_frame_rel}](${c.raw_frame_rel})`);
      if (c.overlay_svg_rel) lines.push(`- **Vector Overlay:** [${c.overlay_svg_rel}](${c.overlay_svg_rel})`);
      if (c.motion_strip_rel) lines.push(`- **Motion Filmstrip:** [${c.motion_strip_rel}](${c.motion_strip_rel})`);
      if (c.remapped_times && Object.keys(c.remapped_times).length) {
        const rm = Object.entries(c.remapped_times)
          .map(([v, info]) => `\`${v}\` -> \`${fmtTc(info.t)}${info.t_end == null ? '' : ' to ' + fmtTc(info.t_end)}\` (delta \`${info.delta_sec >= 0 ? '+' : ''}${info.delta_sec}s\`)`)
          .join(', ');
        lines.push(`- **Remapped in Later Versions:** ${rm}`);
      }
      if (c.replies?.length) {
        lines.push('- **Replies:**');
        for (const rep of c.replies) {
          const fc = rep.files_changed?.length ? ` (files: \`${rep.files_changed.join(', ')}\`)` : '';
          lines.push(`  - **${rep.author}** (\`${rep.version || rd.version}\`): ${rep.text}${fc}`);
        }
      }
      lines.push('');
    }

    lines.push('---', '## Scene Manifest Summary (`manifest-snapshot.json`)', '');
    lines.push('| Scene ID | Time | Renderer | Sources | Rebuild Command |');
    lines.push('| :--- | :--- | :--- | :--- | :--- |');
    for (const sc of manifest.scenes || []) {
      const srcs = (sc.sources || []).map(s => `\`${s}\``).join(', ');
      lines.push(`| \`${sc.scene_id}\` | \`${fmtTc(sc.t0)}\`–\`${fmtTc(sc.t1)}\` | \`${sc.renderer}\` | ${srcs} | \`${sc.rebuild_cmd}\` |`);
    }
    lines.push('');

    const mdPath = join(roundDir, 'REVIEW.md');
    write(mdPath, lines.join('\n'));
    return mdPath;
  }

  resolveMediaPath(projectId, relSubpath) {
    const root = this._projectRoot(projectId);
    const project = json(join(root, 'review', 'project.json'));
    const registered = project.versions.some(v => v.video_rel === relSubpath);
    const artifact = /^review\/rounds\/round-\d+\/frames\/c\d+_(?:(?:raw|annotated|strip)\.jpg|overlay\.svg)$/.test(relSubpath);
    need(registered || artifact, 'Unknown review media.', 404);
    const file = resolve(root, relSubpath);
    if (!exists(file) || !statSync(file).isFile()) throw new ReviewNotFound('Media file not found.');
    const path = realpathSync(file);
    need(path === resolve(realpathSync(root), relSubpath) && underRoot(realpathSync(root), path), 'Invalid media path.');
    return path;
  }
}
