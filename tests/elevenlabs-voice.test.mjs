import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { projectApiKey, record } from '../adapters/elevenlabs-voice.mjs';
import { pcm } from '../src/speech.mjs';

async function workspace(t) {
  const path = await mkdtemp(join(tmpdir(), 'folio-elevenlabs-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('an environment key takes precedence over the project-local onboarding files', async t => {
  const dir = await workspace(t);
  assert.throws(() => projectApiKey(dir, {}), /ELEVENLABS_API_KEY/);
  await writeFile(join(dir, '.env'), 'ELEVENLABS_API_KEY="first"\n');
  assert.equal(projectApiKey(dir, {}), 'first');
  await writeFile(join(dir, '.env.local'), 'ELEVENLABS_API_KEY=second\n');
  assert.equal(projectApiKey(dir, {}), 'second');
  assert.equal(projectApiKey(dir, { ELEVENLABS_API_KEY: 'explicit' }), 'explicit');
});

test('the SDK uses the shot voice, language and model and emits measured mono 24 kHz WAVs', async t => {
  const directory = await workspace(t);
  const samples = Buffer.alloc(24000 * 2);
  for (let i = 0; i < 24000; i++) samples.writeInt16LE(Math.round(4000 * Math.sin(i * Math.PI / 30)), i * 2);
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url: new URL(url), payload: JSON.parse(options.body) });
    return new Response(samples, { headers: { 'content-type': 'audio/pcm' } });
  };
  const client = new ElevenLabsClient({ apiKey: 'offline-fixture', fetch });
  const request = { text: 'Follow this line.', voice: 'example-voice', lang: 'yue-HK', output: join(directory, 'one.wav') };
  await record(client, 'eleven_v4', request);
  const { bytes, rate } = pcm(request.output);
  assert.equal(rate, 24000);
  assert.deepEqual(bytes, samples);
  assert.equal(calls[0].url.pathname, '/v1/text-to-dialogue');
  assert.equal(calls[0].url.searchParams.get('output_format'), 'pcm_24000');
  assert.deepEqual(calls[0].payload, { language_code: 'yue', model_id: 'eleven_v4', inputs: [{ text: request.text, voice_id: request.voice }] });
  await assert.rejects(record(client, 'eleven_v4', request), { code: 'EEXIST' });
  assert.equal(calls.length, 1);
  const second = { ...request, voice: 'other-voice', speed: 1.2, output: join(directory, 'two.wav') };
  await record(client, 'eleven_multilingual_v2', second);
  assert.equal(calls[1].url.pathname, '/v1/text-to-speech/other-voice');
  assert.deepEqual(calls[1].payload, { text: request.text, model_id: 'eleven_multilingual_v2' });
  assert.ok(Math.abs(pcm(second.output).duration - 1 / 1.2) < 0.04);
});

test('a provider error leaves no partial take and cannot cause an automatic paid retry', async t => {
  const dir = await workspace(t);
  let calls = 0;
  const client = new ElevenLabsClient({ apiKey: 'offline-fixture', fetch: async () => {
    calls++;
    return new Response('temporarily unavailable', { status: 503 });
  } });
  const request = { text: 'A sentence.', voice: 'test', output: join(dir, 'failed.wav') };
  await assert.rejects(record(client, 'eleven_v4', request), /HTTP 503/);
  assert.equal(calls, 1);
  assert.equal(existsSync(request.output), false);
});
