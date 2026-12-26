import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { wav } from '../src/speech.mjs';

class Refusal extends Error {}
class Uncertain extends Error {}

// Never follow a redirect with the original billable POST. Keep a deadline
// through body consumption, since the SDK stops its timer at response headers.
async function fetchOnce(url, options) {
  try {
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(240_000)]);
    const response = await fetch(url, { ...options, signal, redirect: 'error' });
    if (response.ok && (!response.body || response.status === 206 || /^text\/|json/i.test(response.headers.get('content-type')))) {
      await response.body?.cancel();
      return Response.error();
    }
    return response;
  } catch {
    // The SDK leaves its timer running if fetch rejects. Settle with a network
    // error so it clears the timer and cannot expose the raw error to the user.
    return Response.error();
  }
}

// Eleven v4 does not apply voice_settings.speed. Preserve pitch locally.
function retime(samples, speed) {
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0',
    '-af', `atempo=${speed}`, '-f', 's16le', 'pipe:1'], {
    input: samples, stdio: 'pipe', timeout: 60000, maxBuffer: Math.max(1024 * 1024, samples.length * 3)
  });
  if (!audio.length || audio.length % 2) throw Error('The requested speed produced incomplete audio.');
  return audio;
}

export function projectApiKey(directory = process.cwd(), env = process.env) {
  if (env.ELEVENLABS_API_KEY) return env.ELEVENLABS_API_KEY;
  for (const filename of ['.env.local', '.env']) {
    try {
      const key = parseEnv(readFileSync(join(directory, filename), 'utf8')).ELEVENLABS_API_KEY;
      if (key) return key;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw Error('Set ELEVENLABS_API_KEY or run ElevenLabs onboarding in the project directory.');
}

export async function record(client, model, request) {
  if (!model) throw new Refusal('Supply the ElevenLabs model ID in the worker command.');
  if (!request || typeof request !== 'object') throw new Refusal('Supply a narration request.');
  const { text, voice, output, lang = 'en', speed = 1 } = request;
  if (typeof text !== 'string' || !text.trim()) throw new Refusal('Supply a nonempty narration passage.');
  if (typeof voice !== 'string' || !voice.trim()) throw new Refusal('Set voice.name or speaker.name to an ElevenLabs voice ID.');
  if (typeof output !== 'string' || !isAbsolute(output) || !output.endsWith('.wav')) throw new Refusal('Supply a fresh absolute .wav output path.');
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) throw new Refusal('The worker accepts speeds from 0.5 to 2.');
  let language;
  try { language = new Intl.Locale(lang).language; }
  catch { throw new Refusal('Supply a valid locale, such as en-US or yue.'); }
  if (!/^[a-z]{2,3}$/.test(language)) throw new Refusal('Supply a locale with a two- or three-letter language code, such as en-US or yue.');
  if (speed !== 1) {
    try { retime(Buffer.alloc(4800), speed); }
    catch { throw new Refusal('Check FFmpeg and its atempo filter before changing narration speed.'); }
  }
  const settings = { modelId: model, outputFormat: 'pcm_24000' };
  // Multilingual v2 selects its own language and rejects an explicit language code.
  if (model !== 'eleven_multilingual_v2') settings.languageCode = language;
  const file = await open(output, 'wx', 0o600).catch(error => {
    throw Object.assign(new Refusal('Could not reserve a fresh WAV. Check the destination.'), {code: error.code});
  });
  let reserved;
  function ownsOutput(size = 0n) {
    const entry = lstatSync(output, { bigint: true, throwIfNoEntry: false });
    return reserved && entry?.isFile() && entry.dev === reserved.dev && entry.ino === reserved.ino &&
      entry.nlink === 1n && entry.size === size;
  }
  try {
    reserved = await file.stat({ bigint: true });
    if (!ownsOutput()) throw new Refusal('The reserved voice destination changed before submission.');
    let samples;
    try {
      const options = { maxRetries: 0 };
      const audio = model === 'eleven_v4'
        ? await client.textToDialogue.convert({ ...settings, inputs: [{ text, voiceId: voice }] }, options)
        : await client.textToSpeech.convert(voice, { ...settings, text }, options);
      samples = Buffer.from(await new Response(audio).arrayBuffer());
    } catch (error) {
      const status = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode <= 599
        ? ` (HTTP ${error.statusCode})` : '';
      throw new Uncertain(`ElevenLabs generation failed${status}. Check account history before retrying.`);
    }
    if (!samples.length || samples.length % 2) throw new Uncertain('ElevenLabs returned incomplete PCM audio. Check account history before retrying.');
    if (speed !== 1) samples = retime(samples, speed);
    if (!ownsOutput()) throw Error('Voice destination changed during generation.');
    const take = wav(samples);
    await file.writeFile(take);
    if (!ownsOutput(BigInt(take.length))) throw Error('Voice destination changed during save.');
  } catch (error) {
    // Only delete our empty reservation. Leave changed or partial files for inspection.
    if (ownsOutput()) unlinkSync(output);
    throw error;
  } finally {
    await file.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const model = process.argv[2];
  let client;
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    try {
      let request;
      try { request = JSON.parse(line); }
      catch { throw new Refusal('Supply one JSON request per line.'); }
      try { client ??= new ElevenLabsClient({ apiKey: projectApiKey(), maxRetries: 0, fetch: fetchOnce }); }
      catch { throw new Refusal('Check ELEVENLABS_API_KEY and the ElevenLabs worker setup.'); }
      await record(client, model, request);
      console.log(JSON.stringify({ ok: true }));
    } catch (error) {
      const outcome = error instanceof Refusal ? 'not_sent' : 'unknown';
      const message = error instanceof Refusal || error instanceof Uncertain ? error.message
        : 'Could not process or save the take. Check account history before retrying.';
      console.log(JSON.stringify({ ok: false, outcome, error: message }));
    }
  }
}
