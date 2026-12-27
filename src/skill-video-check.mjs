import {execFileSync} from 'node:child_process';

// Inspect a locally rendered plate. Never send a tool log, file path or raw
// decoder output back to the caller on failure.
function run(tool, args, env) {
  try {
    return execFileSync(tool,['-v','error',...args],{
      env,stdio:['ignore','pipe','pipe'],timeout:15_000,killSignal:'SIGKILL',maxBuffer:1024*1024,
    });
  } catch { throw Error('Cannot inspect the test plate. Check FFmpeg, FFprobe and the render.'); }
}

export function checkPlateClock(file, {width,height,fps,frames}, env, {squarePixels=false}={}) {
  const output = run('ffprobe',['-show_entries',
    'stream=codec_name,width,height,time_base,duration_ts,nb_frames,sample_aspect_ratio:stream_tags=rotate:'+
    'stream_side_data=side_data_type:frame=pts,sample_aspect_ratio:frame_side_data=side_data_type','-of','json',file],env);
  let data;
  try { data = JSON.parse(output); } catch { throw Error('Cannot read the test plate clock.'); }
  const stream = data?.streams?.[0];
  const [n,d] = String(stream?.time_base).split('/').map(Number);
  // Compare actual presentation times in track ticks. Average frame rate
  // alone cannot detect a short frame followed by a long one.
  const step = d/(n*fps);
  // Layout coordinates describe the displayed frame. A container can stretch
  // or turn a correctly sized bitstream without changing any coded pixels.
  const transformed = item => (item.sample_aspect_ratio !== undefined && item.sample_aspect_ratio !== '1:1') ||
    item.side_data_list?.some(entry => entry.side_data_type === 'Display Matrix') || Number(item.tags?.rotate ?? 0) !== 0;
  if (data?.streams?.length !== 1 || stream.codec_name !== 'h264' ||
      stream.width !== width || stream.height !== height || Number(stream.nb_frames) !== frames ||
      !Number.isSafeInteger(step) || step <= 0 || stream.duration_ts !== step*frames ||
      data.frames?.length !== frames || data.frames.some((frame,i) => frame.pts !== i*step) ||
      (squarePixels && (transformed(stream) || data.frames.some(transformed)))) {
    throw Error('Check the silent test plate dimensions and frame clock.');
  }
}

export function samplePlate(file, {x,y,frames}, env) {
  const pixels = run('ffmpeg',['-nostdin','-xerror','-i',file,'-vf','crop=4:4:'+x+':'+y,
    '-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'],env);
  if (pixels.length !== 48*frames) throw Error('Incomplete test plate. Check all frames.');
  return Array.from({length:frames}, (_,i) => {
    const rgb = [0,0,0];
    pixels.subarray(i*48,(i+1)*48).forEach((value,k) => { rgb[k%3] += value/16; });
    return rgb;
  });
}
