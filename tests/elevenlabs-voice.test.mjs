import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

// Keep the real command, protocol and SDK. Intercept only the transport in a
// disposable working directory with no onboarding files, tools or inherited key.
async function worker(dir, requests, apiKey = 'sensitive-fixture-key') {
  const adapter = fileURLToPath(new URL('../adapters/elevenlabs-voice.mjs', import.meta.url));
  const preload = join(dir, 'offline.mjs');
  await writeFile(preload, `
    import { appendFileSync, linkSync, unlinkSync, writeFileSync } from 'node:fs';
    globalThis.fetch = async (_, options) => {
      const id = JSON.parse(options.body).inputs[0].text;
      appendFileSync('admissions', JSON.stringify([id, options.redirect]) + '\\n');
      if (id === 'timeout') throw new DOMException('sensitive-provider-detail', 'TimeoutError');
      if (id === 'failure') return new Response('sensitive-provider-detail', {status:503});
      if (id === 'empty') return new Response(null, {status:204});
      if (id === 'partial') return new Response(new Uint8Array(2), {status:206});
      if (id === 'json') return Response.json({});
      if (id === 'broken') return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(2)); controller.error(Error('sensitive-provider-detail')); }
      }));
      if (id === 'replaced' || id === 'lost') {
        unlinkSync(id + '.wav');
        writeFileSync(id + '.wav', 'previous work');
        if (id === 'lost') throw Error('sensitive-provider-detail');
      }
      if (id === 'changed') writeFileSync(id + '.wav', 'previous work');
      if (id === 'linked') linkSync(id + '.wav', 'other.wav');
      return new Response(new Uint8Array(id === 'odd' ? 3 : 2400));
    };
  `);
  const args = process.versions.bun ? ['--no-env-file', '--no-install', '--preload'] : ['--import'];
  const input = requests.map(request => typeof request === 'string' ? request : JSON.stringify(request)).join('\n') + '\n';
  const result = spawnSync(process.execPath, [...args, preload, adapter, 'eleven_v4'], {
    cwd: dir, env: { PATH: dir, ELEVENLABS_API_KEY: apiKey },
    input, encoding: 'utf8', timeout: 15000
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /sensitive-|folio-elevenlabs-/);
  return result.stdout.trim().split('\n').map(line => JSON.parse(line));
}

test('10-J: only a local refusal can report not_sent, with zero admissions', async t => {
  const dir = await workspace(t);
  const request = {text: 'test', voice: 'example', output: join(dir, 'existing.wav')};
  await writeFile(request.output, 'previous work');
  const fresh = {...request, output: join(dir, 'fresh.wav')};
  const [missingKey] = await worker(dir, [fresh], '');
  assert.equal(missingKey.outcome, 'not_sent');
  assert.match(missingKey.error, /ELEVENLABS_API_KEY/);
  const replies = await worker(dir, [
    {...request, speed: 3}, {...request, lang: 'sensitive-invalid_locale'}, '{sensitive-line', request, {...fresh, speed: 1.1}
  ]);
  assert.equal(existsSync(join(dir, 'admissions')), false);
  assert.equal(existsSync(fresh.output), false);
  assert.equal(await readFile(request.output, 'utf8'), 'previous work');
  assert.equal(replies.length, 5);
  assert.deepEqual(replies[0], {ok: false, outcome: 'not_sent', error: 'The worker accepts speeds from 0.5 to 2.'});
  assert.match(replies.at(-1).error, /FFmpeg/);
  for (const reply of replies) {
    assert.equal(reply.ok, false);
    assert.equal(reply.outcome, 'not_sent');
    assert.ok(reply.error);
  }
});

test('10-J: one admission per submission, unknown after a lost reply, invalid PCM or local failure', async t => {
  const dir = await workspace(t);
  const ids = ['timeout', 'failure', 'empty', 'partial', 'json', 'broken', 'odd', 'replaced', 'lost', 'changed', 'linked', 'success'];
  const requests = ids.map(text => ({text, voice: 'example', output: join(dir, text + '.wav')}));
  const replies = await worker(dir, requests);
  const admissions = (await readFile(join(dir, 'admissions'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(admissions, ids.map(id => [id, 'error']));
  assert.equal(replies.length, ids.length);
  assert.deepEqual(replies[0], {ok: false, outcome: 'unknown', error: 'ElevenLabs generation failed. Check account history before retrying.'});
  assert.match(replies[1].error, /HTTP 503/);
  for (const [i, {text, output}] of requests.entries()) {
    if (text === 'success') {
      assert.deepEqual(replies[i], {ok: true});
      assert.equal(pcm(output).bytes.length, 2400);
      continue;
    }
    assert.equal(replies[i].ok, false, text);
    assert.equal(replies[i].outcome, 'unknown', text);
    assert.match(replies[i].error, /Check account history/, text);
    if (['replaced', 'lost', 'changed'].includes(text)) assert.equal(await readFile(output, 'utf8'), 'previous work');
    else if (text === 'linked') assert.equal((await readFile(join(dir, 'other.wav'))).length, 0);
    else assert.equal(existsSync(output), false, text);
  }
});
