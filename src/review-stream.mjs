// Prepare a seekable companion once, on the host. Reviewers keep the original
// version, frame coordinates and shared round, regardless of playback quality.
import {lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {ff, json, probe, run, write} from './common.mjs';
import {replaceJson, stamp} from './project-file.mjs';
import {probeVideo, ReviewConflict} from './review-engine.mjs';

const exists = path => lstatSync(path, {throwIfNoEntry:false});
function checkPath(path) {
  if (realpathSync(path) !== path) throw Error('Unexpected symbolic link in review storage.');
  return path;
}

function videoTrack(path) {
  return probe(path).streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
}

// Presentation order can differ from H.264 packet order. Verify every
// timestamp, including variable-rate cuts, before sharing a frame grid.
function timestamps(file) {
  const rows = run('ffprobe',['-v','error','-select_streams','V:0','-show_entries','packet=pts_time',
    '-of','csv=p=0',file]);
  const times = rows.trim().split('\n').filter(Boolean).map(row => Number(row.split(',')[0]));
  if (!times.length || !times.every(Number.isFinite)) throw Error('Missing frame timestamps.');
  return times.sort((a,b) => a-b);
}

function encode(source, file, original) {
  const {width,height,fps} = original;
  const scale = Math.min(1, 960 / Math.max(width,height), 540 / Math.min(width,height));
  const even = n => Math.max(2, Math.round(n * scale / 2) * 2);
  ff(['-threads','3','-i',source,'-map','0:V:0','-map','0:a:0?', '-map_metadata','-1','-map_chapters','-1',
    '-vf', 'scale='+even(width)+':'+even(height)+':flags=lanczos', '-fps_mode','passthrough',
    '-c:v','libx264','-threads','4','-preset','fast','-pix_fmt','yuv420p','-crf','24',
    '-g',String(Math.max(1, Math.round(fps))),'-maxrate','1350k','-bufsize','900k',
    '-c:a','aac','-ac','2','-ar','48000','-b:a','96k','-movflags','+faststart',file]);
  const result = probeVideo(file);
  const a = videoTrack(source), b = videoTrack(file);
  const first = timestamps(source), second = timestamps(file);
  if (first.length !== second.length || first.some((t,i) => Math.abs(t-second[i]) > 0.00005) ||
      result.fps !== fps || result.frame_count !== original.frame_count ||
      result.has_audio !== original.has_audio || (a.nb_frames && a.nb_frames !== b.nb_frames) ||
      Math.abs(Number(a.start_time || 0) - Number(b.start_time || 0)) > 0.001 ||
      Math.abs(result.duration_sec - original.duration_sec) > 0.04) {
    throw Error('Playback timing changed during encoding. The original cut is unchanged.');
  }
  return result;
}

export async function prepareStream(store, project, requested) {
  if (!project) throw Error('Supply --project ID.');
  const {version,manifest,project_root_abs:root,project:record} = store.getState(project,requested);
  const parent = checkPath(join(realpathSync(root),'review','versions'));
  const index = checkPath(join(root,'review','project.json'));
  const source = store.resolveMediaPath(project,manifest.video_rel);
  if (stamp(source).sha256 !== manifest.video_sha256) throw Error('Registered cut changed on disk.');
  const name = version + '-stream';
  const dest = join(parent,name);
  const prior = record.versions.find(v => v.stream_for === version);
  if (prior) {
    const file = store.resolveMediaPath(project,prior.video_rel);
    if (stamp(file).sha256 !== prior.video_sha256) throw Error('Playback copy changed on disk.');
    return prior;
  }
  if (exists(dest)) throw new ReviewConflict('Playback version already in use: '+name);
  const temp = mkdtempSync(join(parent,'.stream-'));
  try {
    // Keep the expensive encode outside the review lock. A reviewer may be
    // saving notes or switching cuts while this is running in another process.
    const file = join(temp,'stream.mp4');
    const render = encode(source,file,manifest.render);
    const item = {
      version:name, stream_for:version, video_rel:'review/versions/'+name+'/stream.mp4',
      video_sha256:stamp(file).sha256, bytes:render.bytes, width:render.width, height:render.height,
      fps:render.fps, duration_sec:render.duration_sec, is_proxy:true, registered_at:new Date().toISOString(),
    };
    // Keep a complete record for older hosts that read every registered
    // rendition when remapping comments. No round is created or activated.
    write(join(temp,'manifest.json'), {...manifest,...item,render:{...manifest.render,...render,is_proxy:true}});
    write(join(temp,'waveform.json'),json(checkPath(join(parent,version,'waveform.json'))));
    return await store.withProjectLock(project, () => {
      checkPath(index);
      checkPath(parent);
      const before = readFileSync(index);
      const current = JSON.parse(before);
      if (current.project_id !== project || exists(dest) ||
          current.versions.some(v => v.version === name || v.stream_for === version) ||
          !current.versions.some(v => v.version === version && v.video_rel === manifest.video_rel) ||
          stamp(store.resolveMediaPath(project,manifest.video_rel)).sha256 !== manifest.video_sha256) {
        throw new ReviewConflict('Cut changed while preparing playback. Check the registered versions.');
      }
      current.versions.push(item);
      renameSync(temp,dest);
      try { replaceJson(index,before,current); }
      catch (error) { rmSync(dest,{recursive:true,force:true}); throw error; }
      return item;
    });
  } finally {
    rmSync(temp,{recursive:true,force:true});
  }
}
