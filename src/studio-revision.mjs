// Studio owns the edit vocabulary and the encoder. Agent output is data only.
// This edits a review copy of the current cut. It never runs project code.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {promisify} from 'node:util';
import {json, ROOT, write} from './common.mjs';
import {localPath, realFile} from './project-file.mjs';
import {ReviewError} from './review-engine.mjs';

// Only fixed, user-facing messages are passed through to Review Desk.
const need = (ok, message) => { if (!ok) throw new ReviewError(message); };
const exec = promisify(execFile);
const limit = 24;
const ranges = {
  hold: [0.1, 10], brightness: [-0.5, 0.5, 0], contrast: [0.5, 2, 1],
  saturation: [0, 2, 1], volume: [0, 2, 1], zoom: [1.02, 2], label: [0, 1],
};
const object = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false});
const number = {type:'number'};
const string = {type:'string'};

// A provider can propose a label even when the notes do not mention text.
// Check the full edit vocabulary before requesting a potentially paid plan.
let createCanvas;
export async function prepareRevisionLabels() {
  if (createCanvas) return;
  try {
    const canvas = await import('@napi-rs/canvas');
    if (createCanvas) return;
    if (typeof canvas.createCanvas === 'function' &&
        canvas.GlobalFonts.registerFromPath(join(ROOT,'assets/fonts/DMSans.ttf'), 'Folio Label')) {
      createCanvas = canvas.createCanvas;
      return;
    }
  } catch { /* Keep native library details on the host. */ }
  throw new ReviewError('Review labels need canvas and the bundled font. Check the local installation.', 503);
}

export function revisionSchema(outstanding) {
  return object({
    edits:{type:'array', maxItems:limit, items:object({
      type:{type:'string', enum:Object.keys(ranges)}, start:number, end:number, value:number, text:string,
    })},
    replies:object(Object.fromEntries(outstanding.map(id => [id,string]))),
    blocked:string,
  });
}

export const revisionInstructions = `Return one JSON object with edits, replies keyed by every supplied comment ID, and blocked.
Each edit requires type, start, end, value and text. Use seconds measured from the start of the current cut.
Use only the following operations, with at most 24 edits and no overlapping edits of the same type.
- hold adds 0.1 to 10 seconds to the end, freezing the final frame and padding with silence.
  Use start 0 and end 0, and put the number of added seconds in value. Only one hold is allowed.
- brightness adds -0.5 to +0.5. contrast multiplies by 0.5 to 2. saturation multiplies by 0 to 2.
- volume multiplies the entire audio mix by 0 to 2 (0 mutes it). You cannot isolate voices or music.
- zoom crops around the center by a factor from 1.02 to 2.
- label draws a single line of plain text (up to 80 characters) at the top (value 0) or bottom (value 1).
Except for hold, use the exact affected interval from start inclusive to end exclusive. For a single frame,
end one frame after its start. To cover the entire cut use start 0 and end duration. Use text "" except on labels.
Do not add unrelated changes or operations with no effect. Write a short honest reply for each request.
Set blocked to "" only if the edits satisfy all requests. If any request requires different capabilities,
more information or permission, return no edits and explain the limitation in blocked. Do not invent an edit.`;

function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function validateRevision(result, outstanding, durationSeconds) {
  need(exact(result, ['edits','replies','blocked']) && typeof result.blocked === 'string', 'Invalid agent result.');
  need(!result.blocked.trim(), 'The agent could not safely complete every request. Review the notes and edit capabilities.');
  need(outstanding.length && exact(result.replies, outstanding) && outstanding.every(id => {
    const reply = result.replies[id];
    return typeof reply === 'string' && reply.trim() && reply.length <= 2000 && !reply.includes('\0');
  }), 'Expected one short reply per outstanding note.');
  const {edits} = result;
  need(Array.isArray(edits) && edits.length && edits.length <= limit, 'Expected 1 to 24 review edits.');
  for (const [index, edit] of edits.entries()) {
    need(exact(edit, ['type','start','end','value','text']), 'Unexpected edit fields.');
    const {type, start, end, value, text} = edit;
    need(typeof type === 'string' && Object.hasOwn(ranges,type), 'Unsupported edit type.');
    const [min,max,neutral] = ranges[type];
    need(Number.isFinite(value) && value >= min && value <= max && (neutral == null || Math.abs(value-neutral) >= 0.001),
      'Edit value out of range or unchanged.');
    need(type === 'label' ? Number.isInteger(value) && typeof text === 'string' && text.trim()
      && text.length <= 80 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text) : text === '', 'Invalid label or unexpected edit text.');
    need(type === 'hold' ? start === 0 && end === 0 : Number.isFinite(start) && Number.isFinite(end)
      && start >= 0 && start < end && end <= durationSeconds, 'Edit interval outside the current cut.');
    need(!edits.slice(0,index).some(e => e.type === type && (type === 'hold' || start < e.end && e.start < end)),
      'Overlapping edits or duplicate ending holds. Resolve the conflict before rendering.');
  }
  return result;
}

// Keep user text out of the command line and FFmpeg filter syntax, including
// when it contains quotes, filter names, paths or special characters.
function labelImage(path, text, {width, height}) {
  const font = Math.max(10, Math.round(Math.min(width,height) * 0.056));
  const canvas = createCanvas(width, 2*font);
  const ctx = canvas.getContext('2d');
  ctx.font = '700 ' + font + 'px Folio Label';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = Math.min(width * 0.87, ctx.measureText(text).width);
  need(w > 0, 'The label needs visible text.');
  ctx.fillStyle = 'rgba(12, 12, 12, 0.82)';
  ctx.fillRect((width-w)/2 - 0.5*font, 0.1*font, w+font, 1.8*font);
  ctx.fillStyle = '#fffdf7';
  ctx.fillText(text, width/2, font, w);
  writeFileSync(path, canvas.toBuffer('image/png'), {flag:'wx'});
}

// Only numeric operands from the validated edit list enter the filter graph.
function encode(source, destination, dir, edits, info, addedFrames) {
  const {width,height,fps,has_audio:audio} = info;
  const args = ['-n','-filter_complex_threads','1','-protocol_whitelist','file','-threads','2','-f','mov','-i',source];
  const filters = [], gains = [];
  let picture = '0:v:0', labels = 0;
  for (const [i, edit] of edits.entries()) {
    const {type,start,end,value,text} = edit;
    if (type === 'hold') continue;
    if (type === 'volume') {
      need(audio, 'This cut has no audio track to adjust.');
      // FFmpeg evaluates volume once per audio block. A full AAC packet
      // can span several video frames, so split it before applying gain.
      need(end - start >= 0.005 && start < info.audioDuration, 'Select at least 5 ms of audio.');
      if (!gains.length) gains.push('asetnsamples=n=128:p=0');
      gains.push(`volume=${value}:enable='gte(t,${start})*lt(t,${end})'`);
      continue;
    }
    // Snap rounded player times back to the matching frame.
    const first = Math.ceil((start - 0.0001) * fps), last = Math.ceil((end - 0.0001) * fps);
    need(first < last && first < info.frame_count, 'The edit does not include a video frame.');
    const when = `enable='gte(n,${first})*lt(n,${last})'`;
    if (type === 'zoom') {
      filters.push(`[${picture}]split[base${i}][crop${i}]`,
        `[crop${i}]crop=trunc(iw/${value}/2)*2:trunc(ih/${value}/2)*2,scale=${width}:${height}[zoom${i}]`,
        `[base${i}][zoom${i}]overlay=${when}[v${i}]`);
    } else if (type === 'label') {
      const png = join(dir, 'label-' + (++labels) + '.png');
      labelImage(png, text, info);
      args.push('-protocol_whitelist','file','-f','png_pipe','-i',png);
      const y = value ? 'H-h-H*0.06' : 'H*0.06';
      filters.push(`[${picture}][${labels}:v]overlay=y=${y}:${when}[v${i}]`);
    } else {
      filters.push(`[${picture}]eq=${type}=${value}:${when}[v${i}]`);
    }
    picture = 'v'+i;
  }
  if (addedFrames) {
    const length = (info.frame_count + addedFrames) / fps;
    filters.push(`[${picture}]tpad=stop_mode=clone:stop=${addedFrames}[held]`);
    picture = 'held';
    if (audio) gains.push(`apad=whole_dur=${length},atrim=end=${length}`);
  }
  if (gains.length) filters.push('[0:a:0]' + gains.join(',') + '[sound]');
  args.push('-filter_complex', filters.join(';'));
  if (picture === '0:v:0') args.push('-map', picture, '-c:v','copy');
  else args.push('-map',`[${picture}]`,'-c:v','libx264','-preset','veryfast','-threads:v','4','-crf','16','-pix_fmt','yuv420p');
  if (gains.length) args.push('-map','[sound]','-c:a','aac','-b:a','192k');
  else if (audio) args.push('-map','0:a:0','-c:a','copy');
  return [...args,'-map_metadata','-1','-movflags','+faststart',destination];
}

async function media(command, args, signal) {
  signal?.throwIfAborted();
  try {
    const {stdout} = await exec('nice', ['-n','15',command,'-v','error',...args], {
      signal, timeout:command === 'ffprobe' ? 30_000 : 1_800_000, killSignal:'SIGKILL', maxBuffer:2**20,
    });
    return stdout;
  } catch {
    signal?.throwIfAborted();
    throw new ReviewError('The media tool could not process this revision. Check the cut and local FFmpeg installation.');
  }
}

async function probe(file, signal) {
  const info = JSON.parse(await media('ffprobe', ['-protocol_whitelist','file','-f','mov',
    '-show_streams','-show_format','-of','json',file], signal));
  const videos = info.streams.filter(s => s.codec_type === 'video');
  const sounds = info.streams.filter(s => s.codec_type === 'audio');
  const v = videos[0], a = sounds[0];
  need(videos.length === 1 && sounds.length <= 1 && videos.length + sounds.length === info.streams.length
    && !v.disposition?.attached_pic, 'Automatic edits need one video track and at most one audio track.');
  const [n,d] = v.r_frame_rate.split('/').map(Number), fps=n/d;
  const videoSeconds = Number(v.duration), duration = Number(info.format.duration);
  const tolerance = Math.max(1/fps,0.05);
  need(v.width >= 16 && v.height >= 16 && v.width <= 4096 && v.height <= 4096 && !(v.width%2 || v.height%2)
    && fps >= 1 && fps <= 120 && Number.isFinite(duration) && duration > 0
    && Math.abs(videoSeconds*fps-Number(v.nb_frames)) <= 0.1 && Math.abs(Number(v.start_time)) < 0.001
    && !v.side_data_list?.some(s => Number(s.rotation)) && !Number(v.tags?.rotate),
    'Use a constant frame rate, unrotated review MP4 with even dimensions up to 4096 pixels.');
  need(!a || Math.abs(Number(a.start_time)) <= tolerance && Math.abs(Number(a.duration)-videoSeconds) <= tolerance,
    'Check audio and picture synchronization first.');
  return {width:v.width,height:v.height,fps,has_audio:!!a,audioDuration:Number(a?.duration),
    duration_sec:Number(duration.toFixed(4)),frame_count:Number(v.nb_frames)};
}

function manifestFor(base, root, folder, addedFrames, duration) {
  // registerStudioCut resolves input references relative to the manifest.
  const fromRoot = name => typeof name === 'string' && !/^[a-z]+:\/\//i.test(name)
    ? relative(folder, resolve(root,name)) : name;
  const scenes = base.scenes.map(scene => ({
    ...scene, sources:[...scene.sources.map(fromRoot), 'edits.json'], rebuild_cmd:'',
    assets:scene.assets.map(fromRoot), dependencies:scene.dependencies.map(fromRoot),
  }));
  const last = scenes.reduce((a,b) => b.t1 >= a.t1 ? b : a);
  if (addedFrames) {
    last.local_t1 += duration - last.t1;
    last.t1 = duration;
  }
  const sources = Array.isArray(base.global_sources) ? base.global_sources.map(fromRoot) : [];
  return {
    is_proxy:true, master_time_offset_sec:base.master_time_offset_sec, master_time_scale:base.master_time_scale,
    scenes, transcript:base.transcript,
    global_sources:[...sources,fromRoot(base.video_rel),'edits.json'],
  };
}

// Reading a full-length cut twice should not block Studio or prevent cancellation.
async function checksum(path, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path,{signal})) hash.update(chunk);
  return hash.digest('hex');
}

export async function renderRevision({dir, activeVersion, version, outstanding, result, signal}) {
  signal?.throwIfAborted();
  need([activeVersion,version].every(v => typeof v === 'string' && /^v\d+[\w.-]*$/.test(v)), 'Invalid revision version.');
  const root = realpathSync(dir);
  function file(name) {
    const actual = realFile(root, localPath(name,'Review file'));
    need(actual === join(root,name), 'Review files cannot be symbolic links.');
    return actual;
  }
  const project = json(file('review/project.json'));
  const current = project.versions.find(v => v.version === activeVersion);
  need(current && project.active_version === activeVersion && !project.versions.some(v => v.version === version),
    'The active cut changed or the proposed version already exists.');
  const base = json(file(`review/versions/${activeVersion}/manifest.json`));
  const source = file(current.video_rel);
  need(base.version === activeVersion && base.video_rel === current.video_rel && await checksum(source,signal) === base.video_sha256,
    'The registered source cut changed on disk.');
  const {edits,replies} = validateRevision(result, outstanding, current.duration_sec);
  if (edits.some(edit => edit.type === 'label')) await prepareRevisionLabels();
  const info = await probe(source, signal);
  const hold = edits.find(e => e.type === 'hold')?.value ?? 0;
  const addedFrames = Math.round(info.fps*hold);
  need(!hold || addedFrames >= 1, 'The hold is shorter than one frame.');
  const cuts = join(root,'cuts');
  need(lstatSync(cuts).isDirectory(), 'Invalid cuts folder.');
  const folder = mkdtempSync(join(cuts,'revision-'));
  const created = lstatSync(folder);
  const owned = () => {
    const entry = lstatSync(folder,{throwIfNoEntry:false});
    return entry?.isDirectory() && entry.dev === created.dev && entry.ino === created.ino && realpathSync(folder) === folder;
  };
  const movie = join(folder,'review.mp4'), manifest = join(folder,'manifest.json');
  try {
    const args = encode(source, movie, folder, edits, info, addedFrames);
    await media('ffmpeg', ['-nostdin','-xerror',...args], signal);
    const out = await probe(movie,signal);
    need(out.frame_count === info.frame_count + addedFrames && out.fps === info.fps
      && out.width === info.width && out.height === info.height && out.has_audio === info.has_audio
      && Math.abs(out.duration_sec-info.duration_sec-hold) <= 1/info.fps+0.02, 'Unexpected revision timing or tracks.');
    await media('ffmpeg', ['-nostdin','-xerror','-threads','4','-protocol_whitelist','file','-f','mov','-i',movie,'-f','null','-'],signal);
    need(await checksum(file(current.video_rel),signal) === base.video_sha256, 'The source changed during rendering.');
    need(owned(), 'Revision directory changed during rendering.');
    write(join(folder,'edits.json'),{version,activeVersion,sourceHash:base.video_sha256,edits});
    write(manifest,manifestFor(base,root,folder,addedFrames,out.duration_sec));
    return {version,file:relative(root,movie),manifest:relative(root,manifest),replies,hash:await checksum(movie,signal)};
  } catch (error) {
    if (owned()) rmSync(folder, {force:true,recursive:true});
    throw error;
  }
}
