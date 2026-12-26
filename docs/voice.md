# Supply narration

Record your own voice or bring in audio from a voice model as a WAV for each shot. A [speech worker](#connect-a-speech-worker) can also generate takes with an open-source model or a hosted text-to-speech service. The renderer measures the resulting audio to place captions and animation cues. The shot’s `voice` field supplies the written narration.

## Use recorded takes

Name each file after its shot ID and put it under the episode ID in a common recordings directory. For the starter’s first shot, the path is `takes/rolling-wheel/one-turn.wav`. The renderer converts the WAV to mono at 24 kHz.

```sh
node src/cli.mjs proof rolling-wheel \
  --shot one-turn --recordings ./takes \
  --subs both
```

A proof needs only the selected shot’s audio. For a full render, supply a take for every shot. The standalone `proof` and `render` commands treat an untimed take as one caption span. For sentence-level cues, put an array of `{"start": 0.0, "end": 1.7, "text": "…"}` records in a JSON file next to the WAV, with the same basename. Give times in seconds from the beginning of that shot. The rows must be ordered, nonoverlapping and within the recording.

Try the bundled recording twice from the repository root. Both runs should return the same [verified film](registration-performance.md#what-makes-a-render-reusable).

```sh
takes=channels/starter/reference-takes
node src/cli.mjs proof rolling-wheel \
  --shot fixed-axle --subs both \
  --recordings "$takes"
```

Each run reads the supplied WAV. Folio reads its own 24 kHz mono PCM16 format directly and converts other recordings afresh with FFmpeg. Old cached conversions stay untouched. If a take changes during a render or the timing JSON contains a `bytes` field, check the WAV and its matching timings, remove any audio data from the JSON, then retry. Recorded proofs make no speech requests. The [speech worker](#connect-a-speech-worker) cache is separate.

When rendering from recordings in [Studio](studio.md#stage-fields-the-renderer-reads), supply both the WAV and JSON for every selected shot. The timing text must match the saved script, including case and punctuation.

To split a continuous recording, supply the episode, the take, and a timestamped transcript. Each transcript row has the same three fields, with times measured from the beginning of the whole performance. Use word or sentence rows that respect the scripted sentence boundaries.

```sh
python3 tools/align_take.py --episode channels/starter/episodes/rolling-wheel.json \
  --take ./session.wav --transcript ./timed-words.json --recordings ./takes
node src/cli.mjs render rolling-wheel --recordings ./takes --subs sidecar
```

The importer compares transcript words with the episode and writes per-shot WAV and timing files. Use a fresh output location when importing a revised performance.

## Install the local voice

Folio’s default local voice uses Kokoro. With Python 3, `uv` and `curl` available, run the installer from the checkout root. It creates an isolated Python 3.12 environment, installs the speech dependencies and downloads two model files. It verifies the downloads against the hashes in the [installer](../tools/setup_voice.py). After setup the speech worker runs locally.

```sh
python3 tools/setup_voice.py
node src/cli.mjs proof rolling-wheel --shot one-turn
```

Set the channel’s default `voice` in `brand.json`. A shot’s `speaker` can override `name`, `speed` and `lang`. To change pronunciation while preserving the caption text, provide `spoken` alongside `voice`. Their sentence counts must agree.

## Connect a speech worker

Pass `--voice-worker ./worker.json` to `proof` or `render`. Its configuration contains an executable argument array and a version string, for example `{"command":["python3","my_worker.py"],"version":"1"}`. Update the version when the engine or model changes so the speech cache gets a new identity.

The worker reads one JSON request per line from standard input. Each request contains `text`, `output`, `voice`, `speed` and `lang`. Write a 24 kHz mono PCM16 WAV to the supplied path and reply with one JSON line containing `{"ok":true}`. On failure, reply with `{"ok":false,"error":"message"}`.

Keep secrets, narration and paths out of diagnostics. Folio suppresses custom worker stderr and raw error text. A worker must reply within five minutes with one line of at most 64 KiB. The [included worker](../tools/kokoro_voice.py) implements this interface.

## Review missing takes

A custom command can send text off the machine and charge for each passage. Selecting a worker lets Folio look for verified takes. It needs a separate decision to send any missing passages. Try a short proof with your trusted worker first.

```sh
node src/cli.mjs proof rolling-wheel \
  --shot one-turn \
  --voice-worker ./worker.json
```

On a fresh cache the proof stops before starting the worker. Expect three requests for `one-turn`, one for each sentence. Check the episode, shot IDs, request count, worker, account and cost. If you want those requests, repeat the same command with the printed `--approve-voice` value. Never automate copying the value from an error. Replace `TOKEN` below with the value you reviewed.

```sh
node src/cli.mjs proof rolling-wheel \
  --shot one-turn \
  --voice-worker ./worker.json \
  --approve-voice TOKEN
```

Folio counts each distinct missing passage once, including splits at animation cues. An unchanged repeat needs no approval and makes no requests. The same check applies to `render`, each episode in `batch` and `studio render`. A different selection, worker, cache or set of missing takes may need a new review. This applies to all custom commands, including offline ones. Supplied recordings and bundled Kokoro stay local.

Keep the same working directory, tool paths, worker version and account during review. Set a distinct nonsecret `identity` in your configuration for each account sharing a cache. An approval cannot verify changes to credentials or an executable on disk.

## Recover an interrupted request

If a worker stops after sending a passage, the provider may have accepted it. Folio marks the attempt **unknown** before handing it to the worker. A timeout, lost reply, invalid WAV or failed save leaves that warning in place. Restarting under Node or Bun with the original approval cannot send it again.

1. Stop outstanding workers and check the provider’s history for the account, voice and time of the request. A missing file proves nothing about billing.
2. If a take exists, recover the performance as a [recorded take](#use-recorded-takes), or restore the verified WAV and its matching receipt from a trusted backup. Keep any partial files for inspection.
3. Only if you have confirmed it is safe or explicitly accept another possible charge, review the remaining requests and use the **new** approval value. A worker reporting **not sent** refused locally before contacting the service. Correct the local problem and review again.

Keep the private `voice` directory under `--cache` (default `.folio/voice`) together with its receipts. Each `.wav.json` contains a request digest, state, random ID and timestamp. A ready receipt also has the audio length in bytes and its SHA-256. No transcript or API key is stored there. Folio checks the request identity, WAV bytes and audio format before reuse. A mismatched pair or an older custom take without a receipt stops the render. Keep the original files, recover through recordings or choose a separate cache and review the cost of making new takes. Kokoro can rebuild locally and retains damaged files with a `.rejected` suffix.

Moving to a fresh cache loses the history of uncertain requests. Check the original cache and account before approving. Older Folio versions can send requests without this check. Use recordings when reverting to one.

## Connect ElevenLabs

Run `npx -y @elevenlabs/cli@latest onboard init` from the checkout root to connect your account. The worker reads `ELEVENLABS_API_KEY` from the process environment, then `.env.local`, then `.env` in the current directory. Folio ignores both files in Git. Use `npm ci` to install the SDK from this checkout's lockfile.

In your private channel’s `brand.json`, set `voice.name` to the voice ID copied from your ElevenLabs voice library. Set `voice.lang` to a locale such as `en-US`, and `voice.speed` to `1` to keep the recorded performance at its original pace. Use `speaker.name`, `speaker.lang` and `speaker.speed` on individual shots to override those defaults. The provider receives the two- or three-letter base language of the locale, for example `en` or `yue`. Multilingual v2 detects the language itself. Speed changes between 0.5 and 2 use local, pitch-preserving FFmpeg processing.

Run a short proof from the checkout root, replacing the channel path, episode and shot with your own. This command [lists any missing takes for review](#review-missing-takes). Approving them generates billable narration.

```sh
node src/cli.mjs proof EPISODE --channel ./my-channel --shot SHOT --voice-worker adapters/elevenlabs-voice.json
```

The same `--voice-worker` option works for full renders. The worker requests 24 kHz PCM and writes each successful take to Folio's WAV cache. Its final command argument selects `eleven_v4` on the single-speaker Text to Dialogue route. Other TTS models use the Text to Speech endpoint. A private copy of the worker configuration can select another ElevenLabs TTS model. Folio includes the command, worker version and shot voice settings in its cache key. Bump the worker version when you change the processing code. The adapter disables SDK retries and refuses redirects. Check the provider’s history after interrupted requests before starting another render. To direct a continuous performance across shot or sentence boundaries, record the passage as one take and use the timed-recording workflow above.

## Choose subtitle output

| `--subs` | Files and picture |
| --- | --- |
| `sidecar` | Separate `captions.srt` and `captions.vtt` files. Default for standalone `proof` and `render`. |
| `burn` | Captions rendered into the picture. |
| `both` | Captions in the picture and both sidecar files. Default for Studio. |
| `none` | Video with captions disabled. |

## Interpret a failed worker reply

A local refusal means the worker can prove it never sent the request. For example, the ElevenLabs adapter rejects an invalid speed before contacting the service. When you request a speed change it also checks FFmpeg on a tenth of a second of silence first.

```json
{"ok":false,"outcome":"not_sent","error":"The worker accepts speeds from 0.5 to 2."}
```

Correct the input and review the request before trying again. Worker authors should reserve `not_sent` for this kind of certainty. A timeout after submission can mean the service accepted the take and charged for it, even if there is no WAV.

```json
{"ok":false,"outcome":"unknown","error":"ElevenLabs generation failed. Check account history before retrying."}
```

Treat a lost reply, an older worker’s unclassified failure and an audio or disk error after submission as uncertain too. Stop and check provider history. Recover a completed take as a [recording](#use-recorded-takes) if available. If you cannot establish what happened, another request requires a new decision by the person who can authorize a possible duplicate charge. The [offline adapter tests](../tests/elevenlabs-voice.test.mjs) exercise both replies without a provider account.
