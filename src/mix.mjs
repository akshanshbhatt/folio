// Mix the signed-off picture with independently editable sound stems. Times in
// the filter graph are integer samples so repeated placements do not drift.
import { mkdirSync, mkdtempSync, renameSync, rmSync, realpathSync, existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ff, json, probe } from './common.mjs';
import { spawnSync } from 'node:child_process';

const rate = 48000;
const samples = seconds => Math.round(seconds * rate);

function number(value, name, min, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw Error('Invalid ' + name);
  return value;
}

function loudness(file) {
  const result = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-i', file, '-map', '0:a:0',
    '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], {encoding:'utf8'});
  if (result.status !== 0) throw Error('Audio measurement failed: ' + (result.stderr || '').slice(-1400));
  const report = result.stderr.match(/\{\s*"input_i"\s*:[^}]+\}/);
  if (!report) throw Error('No decoded loudness measurement');
  const values = JSON.parse(report[0]);
  return { integratedLUFS: Number(values.input_i), truePeakDBTP: Number(values.input_tp) };
}

function fileAt(base, path, label) {
  if (typeof path !== 'string' || !path.trim()) throw Error('Missing ' + label);
  return realpathSync(resolve(base, path));
}

export function mixFilm(manifest, output) {
  const base = dirname(resolve(manifest)), plan = json(manifest);
  const picture = fileAt(base, plan.picture, 'picture');
  const video = probe(picture).streams.find(s => s.codec_type === 'video');
  if (!video || Number(video.start_time || 0) !== 0) throw Error('Expected a picture starting at zero');
  const total = samples(number(Number(video.duration), 'picture duration', 1 / rate));
  if (!Array.isArray(plan.tracks) || !plan.tracks.length) throw Error('Supply at least one audio track');
  const target = number(plan.targetLUFS ?? -17, 'targetLUFS', -36, -5);
  const ceiling = number(plan.truePeakDBTP ?? -1.5, 'truePeakDBTP', -12, -0.1);
  const files = [], stages = [], names = [];
  for (const [i, track] of plan.tracks.entries()) {
    const file = fileAt(base, track.file, 'track file');
    let input = files.indexOf(file);
    if (input < 0) { input = files.length; files.push(file); }
    const start = samples(number(track.start ?? 0, 'track start', 0));
    const from = samples(number(track.in ?? 0, 'source in', 0));
    const gain = number(track.gainDb ?? 0, 'gainDb', -144, 48);
    if (start >= total) throw Error('Track starts after picture: ' + track.file);
    const duration = track.duration === undefined ? total - start : samples(number(track.duration, 'track duration', 1 / rate));
    const fadeIn = samples(number(track.fadeIn ?? 0, 'fadeIn', 0));
    const fadeOut = samples(number(track.fadeOut ?? 0, 'fadeOut', 0));
    const source = probe(file).streams.find(s => s.codec_type === 'audio');
    if (!source) throw Error('No audio stream in ' + track.file);
    const sourceSeconds = Number(source.duration);
    if (Number.isFinite(sourceSeconds) && from >= samples(sourceSeconds)) throw Error('Track starts past source: ' + track.file);
    const available = Number.isFinite(sourceSeconds) ? samples(sourceSeconds) - from : duration;
    const audible = Math.min(total - start, duration, available);
    if (fadeIn + fadeOut > audible) throw Error('Fades exceed the playable part of ' + track.file);
    const filters = ['aresample=' + rate + ':osf=flt', 'atrim=start_sample=' + from + ':end_sample=' + (from + audible),
      'asetpts=PTS-STARTPTS'];
    if (source.channels === 1) filters.push('pan=stereo|c0=c0|c1=c0');
    else filters.push('aformat=channel_layouts=stereo');
    filters.push('volume=' + gain + 'dB');
    if (fadeIn) filters.push('afade=t=in:ss=0:ns=' + fadeIn);
    if (fadeOut) filters.push('afade=t=out:ss=' + (audible - fadeOut) + ':ns=' + fadeOut);
    filters.push('adelay=' + start + 'S:all=1');
    stages.push('[' + input + ':a:0]' + filters.join(',') + '[t' + i + ']');
    names.push('[t' + i + ']');
  }
  output = resolve(output);
  if (existsSync(output) && [picture, ...files, realpathSync(manifest)].includes(realpathSync(output)))
    throw Error('Choose an output distinct from the picture, stems and mix manifest');
  mkdirSync(dirname(output), { recursive:true });
  const temp = mkdtempSync(join(dirname(output), '.folio-mix-'));
  try {
    const premaster = join(temp, 'mix.wav'), encoded = join(temp, 'film.mp4');
    stages.push(names.join('') + 'amix=inputs=' + names.length + ':normalize=0,apad=whole_len=' + total +
      ',atrim=end_sample=' + total + '[mix]');
    ff([...files.flatMap(f => ['-i', f]), '-filter_complex_threads', '1', '-filter_complex', stages.join(';'),
      '-map', '[mix]', '-ar', String(rate), '-c:a', 'pcm_f32le', premaster]);
    const before = loudness(premaster);
    if (!Number.isFinite(before.integratedLUFS) || !Number.isFinite(before.truePeakDBTP)) throw Error('The mix has no measurable programme audio');
    let gain = Math.min(target - before.integratedLUFS, ceiling - before.truePeakDBTP);
    for (let attempt = 0; attempt < 3; attempt++) {
      ff(['-i', picture, '-i', premaster, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac',
        '-b:a', '256k', '-af', 'volume=' + gain + 'dB', '-movflags', '+faststart', encoded]);
      const after = loudness(encoded);
      if (!Number.isFinite(after.integratedLUFS) || !Number.isFinite(after.truePeakDBTP)) throw Error('The encoded mix has no measurable audio');
      if (after.truePeakDBTP <= ceiling + 0.05) {
        const stream = probe(encoded).streams.find(s => s.codec_type === 'audio');
        if (stream.channels !== 2 || Math.abs(Number(stream.duration) - total/rate) > 1024/rate)
          throw Error('Encoded stereo duration mismatch');
        renameSync(encoded,output);
        return { output:basename(output), seconds:total/rate, sampleRate:rate, channels:2, tracks:names.length,
          uniformMasterGainDb:gain, before, after };
      }
      gain -= after.truePeakDBTP - ceiling + 0.12;
    }
    throw Error('Encoded true peak exceeds the requested ceiling');
  } finally { rmSync(temp, { recursive:true, force:true }); }
}

export function mixCli(argv) {
  const { positionals, values } = parseArgs({ args:argv, allowPositionals:true,
    options:{ out:{type:'string'}, help:{type:'boolean',short:'h'} } });
  if (values.help) { console.log('folio mix <mix.json> --out film.mp4'); return; }
  if (positionals.length !== 1 || !values.out) throw Error('Usage: folio mix <mix.json> --out film.mp4');
  console.log(JSON.stringify(mixFilm(positionals[0], values.out), null, 2));
}
