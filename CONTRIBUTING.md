# Contributing to Folio

Start with the [architecture](docs/architecture.md) for a tour of how Folio tracks a revision from source material through review and delivery. The [README](README.md#choose-a-starting-point) links to worked examples by subject.

## Propose a change

For features and changes to shared patterns, start with the [development process](docs/development/README.md) and the [specification template](docs/development/spec-template.md). Open one proposal per decision on a topic branch. After acceptance or explicit maintainer direction, take one new behavior at a time from a documented example to a failing test, then to working code and a verified guide. Keep process decisions in the [development guide](docs/development/README.md) and product proposals in the [specification index](docs/specs/README.md). Small corrections can follow the short path described in the guide.

[Review failure modes](docs/development/failure-modes.md) before designing the happy path. Trace the effects of interruption, retry and concurrent edits. Record major risks, safeguards, evidence and known limits in the proposal and revisit them in the implementation PR. For a small change, a single concrete failure and its check may suffice.

For fenced Mermaid diagrams, include the takeaway in plain text, check each graph renders, and use the same phone, reading-width and theme checks as for [documentation visuals](#documentation-visuals). Use synthetic or redistributable fixtures in all examples.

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
- `node --test tests/studio-live.test.mjs tests/studio-pairings.test.mjs tests/studio-remote.test.mjs` checks saved edits, drafts, pairing and local defaults. On a connected Tailscale host, `FOLIO_TAILSCALE_TEST=1 node --test tests/studio-remote.test.mjs tests/studio-remember.test.mjs` also opens temporary listeners for disposable projects. Isolated browsers on the host test streaming, editing, review, persistence across restarts and individual revocation. Check another physical device separately for firewall and routing issues.
- The optional [renderer tests](docs/renderers.md) use `FOLIO_HYPERFRAMES_BIN` and `FOLIO_BLENDER_BIN` for the respective executables. HyperFrames also needs its supported Chromium runtime. Set both variables to exercise the full handoff with `node --test tests/adapters.test.mjs tests/performance-handoff.test.mjs`.
- The [Remotion tests](docs/renderers.md#set-up-remotion) need `FOLIO_REMOTION_ROOT` pointing to a prepared installation, including a browser. Run `node --test tests/remotion.test.mjs` to verify the React example, props and cue timing.
- With all three optional renderers available and graphics support for Blender Workbench, run `FOLIO_WHEEL_TEST=1 node --test tests/studio-wheel.test.mjs` to build [all eight review cuts](docs/studio.md#compare-the-four-wheels) and compare their recorded audio, cue timing and encoded frames.

For a manual [Studio revision](docs/studio.md#try-a-real-revision), create a disposable project. Reuse the printed directory to reopen it with `studio serve`.

```sh
demo=$(mktemp -d) &&
  echo "$demo" &&
  node src/cli.mjs studio demo "$demo" &&
  node src/cli.mjs studio serve "$demo" --open
```

Finish or cancel queued work before removing the project. Jobs can outlive the server. Inspect any unfamiliar channel, source bundle or workflow command before running it. These can execute code with your permissions.

## Documentation visuals

Keep the README focused on one working path. Put longer procedures and technical diagrams in the relevant guide. For a new illustration, start with a decision the reader can make. In the [interview example](docs/diagrams/interview-edit.svg), you can see what cutting the pause would remove and who approves the result.

- Use an editable, self-contained SVG with a clear reading order. Label the important details directly. Check numbers against the example, give the image useful alt text and explain the takeaway in the surrounding prose.
- Use the [Viewfinder originals](assets/brand/) for Folio. Use amber and ivory in the product, ink or ivory in documentation. When the identity changes, check browser tabs, empty states, generated catalogs, both READMEs and the pixels in screenshots.
- Check the rendered page in light and dark themes at a phone width and at GitHub’s reading width (about 820 px). Look for clipped labels, illegible text and stale artwork. Give replacement images new descriptive paths when the branding changes, update all references and remove unused copies.

Run `node tools/docs-screenshots.mjs` to preview the Studio board, Remote access dialog and Review Desk screenshots in a temporary folder. It uses the bundled demo, the local browser and a disposable Studio project. Only that browser session gets the monochrome artwork. On a connected Tailscale host, `FOLIO_TAILSCALE_TEST=1` briefly enables access to that demo to capture the duration checkbox alone. Never include real addresses or pairing codes. With the wheel test setup and `FOLIO_WHEEL_TEST=1`, the script also renders all four widescreen cuts and captures the comparison at frame 55. To refresh the checked-in images, run `node tools/docs-screenshots.mjs docs/diagrams`, inspect each updated PNG and run `node --test tests/documentation.test.mjs`.

## Share a reproducible change

- For a bug, include the smallest example that reproduces it, the command or UI steps, and the expected and observed results. Add a regression test when practical. Use temporary directories for mutable test data.
- Prefer small synthetic fixtures. Include their generation steps, relevant tool versions and any timing or seed settings. Confirm redistribution rights and record attribution and license terms in [NOTICE.md](NOTICE.md) for new bundled assets.
- Check the staged diff, logs and screenshots for credentials, personal paths, private recordings and review notes. Keep local projects, caches and generated deliveries out of the patch.
- In the pull request, explain the user-visible effect, list the checks you ran and mention any skips or untested platforms. Update the relevant guide, CLI help or example when behavior changes. For visual or audio changes, identify the frame or time range a reviewer should inspect.
