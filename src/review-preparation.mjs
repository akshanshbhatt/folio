// Read-only registration worker. The host alone owns review locks and writes.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {promisify} from 'node:util';
import {Worker, parentPort, workerData} from 'node:worker_threads';
import {probeVideo, waveformArgs, waveformPeaks, ReviewError} from './review-engine.mjs';

const exec = promisify(execFile);
async function prepare({video,sources}, signal) {
  const options = {signal, killSignal:'SIGKILL', maxBuffer:1024*1024, encoding:'utf8'};
  // Limit the report to probeVideo's fields. Embedded comments alone can
  // exceed the worker's output budget on otherwise valid movies.
  const fields = 'format=size,duration:stream=codec_type,codec_name,r_frame_rate,duration,width,height:' +
    'stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate';
  const probe = await exec('ffprobe',['-v','error','-show_entries',fields,'-of','json',video],
    {...options,timeout:30_000});
  const info = probeVideo(video,JSON.parse(probe.stdout));
  async function hash(file) {
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(file,{signal,highWaterMark:1024*1024})) digest.update(chunk);
    return digest.digest('hex');
  }
  const sha256 = await hash(video);
  const fingerprints = new Map();
  for (const file of sources) {
    fingerprints.set(file,(video === file ? sha256 : await hash(file)).slice(0,16));
  }
  let output = '';
  if (info.has_audio) {
    try {
      output = (await exec('ffmpeg',waveformArgs(video,800,info),{...options,timeout:1_800_000})).stdout;
    } catch (error) {
      // Preserve Review Desk's empty waveform for a track it cannot decode.
      if (signal.aborted || error.killed || error.signal || typeof error.code !== 'number') throw error;
    }
  }
  return {info,sha256,fingerprints,waveform:waveformPeaks(output,800,info)};
}

if (parentPort && workerData?.task === 'prepare-review-media') {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parentPort.once('message',cancel);
  try {
    parentPort.postMessage({media:await prepare(workerData,controller.signal)});
  } catch (error) {
    // No command lines, file paths or codec diagnostics in a browser response.
    parentPort.postMessage({error:error instanceof ReviewError ? error.message : null});
  } finally {
    parentPort.off('message',cancel);
  }
}

export function prepareMedia(video,sources,signal) {
  return new Promise((resolve,reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL(import.meta.url), {
      workerData:{task:'prepare-review-media',video,sources},execArgv:[],
    });
    const cancel = () => worker.postMessage('cancel');
    signal?.addEventListener('abort',cancel,{once:true});
    let result;
    worker.once('message', message => { result = message; });
    worker.once('error', () => { result = null; });
    // Wait for exit before giving the next registration the preparation slot.
    worker.once('exit', code => {
      signal?.removeEventListener('abort',cancel);
      if (signal?.aborted) reject(signal.reason);
      else if (code === 0 && result?.media) resolve(result.media);
      else if (result?.error) reject(new ReviewError(result.error));
      else reject(new ReviewError('Could not prepare the review cut. Check the media and local tools.',422));
    });
  });
}
