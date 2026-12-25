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

The worker reads one JSON request per line from standard input. Each request contains `text`, `output`, `voice`, `speed` and `lang`. Write a 24 kHz mono PCM16 WAV to the supplied path and reply with one JSON line containing `{"ok":true}`. On failure, reply with `{"ok":false,"error":"message"}`. Send diagnostic text to standard error. The [included worker](../tools/kokoro_voice.py) implements this interface.

## Connect ElevenLabs

Run `npx -y @elevenlabs/cli@latest onboard init` from the checkout root to connect your account. The worker reads `ELEVENLABS_API_KEY` from the process environment, then `.env.local`, then `.env` in the current directory. Folio ignores both files in Git. Use `npm ci` to install the SDK from this checkout's lockfile.

In your private channel’s `brand.json`, set `voice.name` to the voice ID copied from your ElevenLabs voice library. Set `voice.lang` to a locale such as `en-US`, and `voice.speed` to `1` to keep the recorded performance at its original pace. Use `speaker.name`, `speaker.lang` and `speaker.speed` on individual shots to override those defaults. The provider receives the two- or three-letter base language of the locale, for example `en` or `yue`. Multilingual v2 detects the language itself. Speed changes between 0.5 and 2 use local, pitch-preserving FFmpeg processing.

Run a short proof from the checkout root, replacing the channel path, episode and shot with your own. This command generates billable narration on cache misses.

```sh
node src/cli.mjs proof EPISODE --channel ./my-channel --shot SHOT --voice-worker adapters/elevenlabs-voice.json
```

The same `--voice-worker` option works for full renders. The worker requests 24 kHz PCM and writes each successful take to Folio's WAV cache. Its final command argument selects `eleven_v4` on the single-speaker Text to Dialogue route. Other TTS models use the Text to Speech endpoint. A private copy of the worker configuration can select another ElevenLabs TTS model. Folio includes the command, worker version and shot voice settings in its cache key. Bump the worker version when you change the processing code. The SDK sends each request once. Check the provider’s history after interrupted requests before starting another render. To direct a continuous performance across shot or sentence boundaries, record the passage as one take and use the timed-recording workflow above.

## Choose subtitle output

| `--subs` | Files and picture |
| --- | --- |
| `sidecar` | Separate `captions.srt` and `captions.vtt` files. Default for standalone `proof` and `render`. |
| `burn` | Captions rendered into the picture. |
| `both` | Captions in the picture and both sidecar files. Default for Studio. |
| `none` | Video with captions disabled. |
