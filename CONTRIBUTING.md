# Contributing to Folio

Start with the [architecture](docs/architecture.md) for a tour of how Folio tracks a revision from source material through review and delivery. The [README](README.md#choose-a-starting-point) links to worked examples by subject.

## Run a local proof

Use Node.js 22 or newer with npm, Python 3.9 or newer (`python3`) and FFmpeg. Put `ffmpeg` and `ffprobe` on your `PATH` and check that FFmpeg includes the libx264 and AAC encoders. Run these commands from the checkout root in a POSIX shell.

```sh
npm ci
node src/cli.mjs validate rolling-wheel
node src/cli.mjs proof rolling-wheel --shot fixed-axle \
  --recordings channels/starter/reference-takes --subs both
```

The proof uses a bundled recording and needs no API keys or [voice setup](docs/voice.md). Check the picture, audio and captions under `renders/shot-proofs/fixed-axle/`. Use `--out` and `--cache` with fresh directories to reproduce a render without reusing earlier results.

## Test a change

Start with a focused test such as the Studio queue suite, then run all tests.

```sh
node --test tests/studio-jobs.test.mjs
npm test
```

Check the skip count and reasons in the test output.

- Browser tests use `playwright-core`. Folio checks common macOS and Linux browser locations. Set `FOLIO_BROWSER` to the full path of a local Chrome or Chromium executable if needed. Playback tests need H.264 and AAC support.
- The optional [renderer tests](docs/renderers.md) use `FOLIO_HYPERFRAMES_BIN` and `FOLIO_BLENDER_BIN` for the respective executables. HyperFrames also needs its supported Chromium runtime. Set both variables to exercise the full handoff with `node --test tests/adapters.test.mjs tests/performance-handoff.test.mjs`.

For a manual [Studio revision](docs/studio.md#try-a-real-revision), create a disposable project. Reuse the printed directory to reopen it with `studio serve`.

```sh
demo=$(mktemp -d) &&
  echo "$demo" &&
  node src/cli.mjs studio demo "$demo" &&
  node src/cli.mjs studio serve "$demo" --open
```

Finish or cancel queued work before removing the project. Jobs can outlive the server. Inspect any unfamiliar channel, source bundle or workflow command before running it. These can execute code with your permissions.

## Share a reproducible change

- For a bug, include the smallest example that reproduces it, the command or UI steps, and the expected and observed results. Add a regression test when practical. Use temporary directories for mutable test data.
- Prefer small synthetic fixtures. Include their generation steps, relevant tool versions and any timing or seed settings. Confirm redistribution rights and record attribution and license terms in [NOTICE.md](NOTICE.md) for new bundled assets.
- Check the staged diff, logs and screenshots for credentials, personal paths, private recordings and review notes. Keep local projects, caches and generated deliveries out of the patch.
- In the pull request, explain the user-visible effect, list the checks you ran and mention any skips or untested platforms. Update the relevant guide, CLI help or example when behavior changes. For visual or audio changes, identify the frame or time range a reviewer should inspect.
