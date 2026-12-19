import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { wav } from '../src/speech.mjs';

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
  const { text, voice, output, lang = 'en', speed = 1 } = request;
  if (typeof text !== 'string' || !text.trim()) throw Error('Supply a nonempty narration passage.');
  if (typeof voice !== 'string' || !voice.trim()) throw Error('Set voice.name or speaker.name to an ElevenLabs voice ID.');
  if (typeof output !== 'string' || !isAbsolute(output) || !output.endsWith('.wav')) throw Error('Supply a fresh absolute .wav output path.');
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) throw Error('The worker accepts speeds from 0.5 to 2.');
  const language = new Intl.Locale(lang).language;
  if (!/^[a-z]{2,3}$/.test(language)) throw Error('Supply a locale with a two- or three-letter language code, such as en-US or yue.');
  const settings = { modelId: model, outputFormat: 'pcm_24000' };
  // Multilingual v2 selects its own language and rejects an explicit language code.
  if (model !== 'eleven_multilingual_v2') settings.languageCode = language;
  const file = await open(output, 'wx', 0o600);
  try {
    let samples;
    try {
      const options = { maxRetries: 0 };
      const audio = model === 'eleven_v4'
        ? await client.textToDialogue.convert({ ...settings, inputs: [{ text, voiceId: voice }] }, options)
        : await client.textToSpeech.convert(voice, { ...settings, text }, options);
      samples = Buffer.from(await new Response(audio).arrayBuffer());
    } catch (error) {
      const status = error.statusCode ? ` (HTTP ${error.statusCode})` : '';
      throw Error(`ElevenLabs generation failed${status}. Check account history before retrying.`);
    }
    if (!samples.length || samples.length % 2) throw Error('ElevenLabs returned incomplete PCM audio.');
    // Eleven v4 does not apply voice_settings.speed. Preserve pitch when changing pace.
    if (speed !== 1) {
      samples = execFileSync('ffmpeg', ['-v', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0',
        '-af', `atempo=${speed}`, '-f', 's16le', 'pipe:1'], { input: samples, maxBuffer: Math.max(1024 * 1024, samples.length * 3) });
      if (!samples.length) throw Error('The requested speed produced empty audio.');
    }
    await file.writeFile(wav(samples));
  } catch (error) {
    await file.close();
    await unlink(output);
    throw error;
  }
  await file.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const model = process.argv[2];
  let client;
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    try {
      if (!model) throw Error('Supply the ElevenLabs model ID in the worker command.');
      client ??= new ElevenLabsClient({ apiKey: projectApiKey(), maxRetries: 0 });
      await record(client, model, JSON.parse(line));
      console.log(JSON.stringify({ ok: true }));
    } catch (error) {
      console.log(JSON.stringify({ ok: false, error: error.message }));
    }
  }
}
