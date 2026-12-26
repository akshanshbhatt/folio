# Measure cut registration and render reuse

Can you save a note while Folio checks a cut? Will the next proof repaint the shot? Measure these separately. After [local setup](../README.md#local-setup), run the recorded **fixed-axle** example from the repository root.

~~~sh
node tools/measure-registration.mjs \
  --samples 3
~~~

The [probe](../tools/measure-registration.mjs) runs offline in temporary folders and prints one JSON report. It accepts 1–100 trials. Each starts with empty Folio directories, then repeats the same request three ways. File identity distinguishes an untouched file from a new encode with identical bytes.

## Read the four render results

The proof has 423 H.264 frames at 720 × 1280 and 30 fps, recorded narration and both burned and sidecar captions. Each row shows what happened to the single shot and the median time from CLI launch to exit across three trials on an Apple M6 with Node 26.15.1 and FFmpeg 9.1.

| Case | Shot | Median |
| --- | --- | ---: |
| `empty` | Drawn | 1,236 ms |
| `both` | Skipped | 247 ms |
| `shotOnly` | Reused | 888 ms |
| `bundleOnly` | Skipped | 250 ms |

**An unchanged proof can skip the shot cache entirely.** Rerun the same recorded proof with the original output folder and a fresh cache. Folio checks the current inputs, timing, narration and packaged files against the finished bundle. If they match, the command returns the same revision without drawing a frame or rebuilding a missing shot. With only the shot, Folio reuses the picture and assembles a new film.

Under `renders`, each trial adds one to `repaintedShots`, `reusedShots` or `bypassedShots`. The `both` and `bundleOnly` cases should each report one hit in `reusedBundles` per trial. The probe infers a skip from an untouched film and an unchanged or absent shot. A separate [renderer test](../tests/render-reuse.test.mjs) blocks access to the shot directory on a hit.

Outside each CLI timer the probe checks the bundle and any shot receipt, fully decodes the movie and compares its digest with the first film. All 12 films matched. Each timing includes `samplesMs`, `medianMs` and nearest-rank `p95Ms`. With three samples the last figure is just the slowest run. The operating system may keep files in memory.

### What makes a render reusable

~~~mermaid
flowchart TD
    A[Check inputs and cues] --> B{Verified bundle?}
    B -->|Yes| C[Reuse film]
    B -->|No| D[Check shots]
    D --> E[Draw missing shots]
    E --> F[Assemble and verify]
~~~

Keep the original sources available. A render needs the effective narration, cues, shot keys, renderer versions, project sources and export settings to look up the correct input digest. The index can point to a repaired revision. Folio checks the file list, checksums, packaged settings, timeline, archived takes, mixed narration and technical report, including the original full decode result. Studio also decodes the film again before registering it. Use trusted local outputs. A receipt alone cannot authenticate a third party's files.

If a bundle is damaged or the renderer source hashes in `qc.json` disagree with the current code, Folio keeps that revision and publishes a verified repair separately. If files change while the job is paused or checking a result, inspect the current sources and active revision before retrying. The assembly code itself contributes to the input digest, so upgrading can require a first assembly even if the original shots are still reusable.

For example, if a second editor adds an override that changes which component wins while a proof waits, stop and confirm the module order in `brand.json`. A changed selection, a replaced shot during assembly or a changed film after decoding must stop publication. Keep the last good cut. Check the source and any moved folders before retrying with a fresh cache. Cancelling while waiting for a publisher leaves the previous pointers in place.

The example uses a bundled recording. A custom voice worker may charge for an uncached line. Follow the [voice recovery guide](voice.md) before approving any new requests. Folio finishes earlier shots before sending a new request so a broken picture can stop further spending. In that case some drawing can happen before the bundle lookup.

### Editing a drawing between proofs

Run the [one-second lamp example](../tests/render-reuse.test.mjs) with synthetic audio and temporary files.

~~~sh
node --test --test-name-pattern=10-G \
  tests/render-reuse.test.mjs
~~~

The test replaces a blue square with a red rectangle in the component. It checks for red at the center, all 30 frames and the caption “On the right.” It repeats the proof and checks that the film stays untouched. A stage plug-in can also draw the episode question. Changing that question should refresh the picture even if the shot itself stayed the same.

Keep drawing code stable during each render. Folio can reload a changed component between proofs. Both Node and the Bun trial can retain helpers and plug-ins in memory. Use literal relative imports such as `import {x} from './helper.mjs'`. Folio scans for quoted relative paths, so it can miss computed imports, aliases and files that custom code opens itself. Declare extra files in `params.dependencies`. For changes to those inputs or to a loaded helper, restart the command in a fresh process before drawing again. Keep the last verified cut. Avoid `?` in drawing paths on Bun.

For example, edit the lamp helper after reviewing a voice request. If the old helper is still loaded, Folio stops before sending the request, even with approval. A matching complete film made in another process can still pass verification because reuse loads no drawing code.

Earlier versions could stamp an old drawing with a new key after a component edit on Bun. The new drawing keys separate those entries on both runtimes. Allow for a first repaint and keep the old bundles for review. Look at the picture before accepting an older proof, even when its checksums match.

To check the [Bun trial](../CONTRIBUTING.md#check-a-runtime-before-comparing-speed), use the test-only [preload](../tests/fixtures/runtime-media-preload.mjs) for the focused cache tests. It lets Bun observe injected file reads and FFmpeg calls. The suite checks those hooks before relying on a count of zero. Keep the preload out of production commands.

~~~sh
bun --no-env-file --no-install test \
  --preload ./tests/fixtures/runtime-media-preload.mjs \
  --timeout 60000 tests/render-reuse.test.mjs \
  tests/bundle-reuse.test.mjs tests/integrity.test.mjs \
  tests/recording-integrity.test.mjs
~~~

### Reusing older shots

A decodable red shot can have the same timing and dimensions as the requested blue shot. When a picture is needed for assembly, Folio checks the shot key, byte count and SHA-256 digest in a version 1 `.sha256.json` receipt. A missing, malformed, unkeyed or mismatched receipt requires a fresh encode. Allow room for both copies. Folio retains previous files with a `.damaged-` suffix and a unique ID. Inspect them before removal. Use a fresh cache if you cannot establish ownership. Keep the original sources and verified output bundles intact.

### If a media command hangs

For example, if the last step on v2 is **Checking the finished video and audio**, allow time for a full decode. Synchronous FFmpeg and ffprobe commands have a one-hour limit per invocation. A timeout stops the command. Check the source and available resources, then [inspect the attempt](studio.md#check-an-interrupted-save) before retrying. External [scene renderers](renderers.md) run separately.

### If drawing stops

For example, **Drawing shot 1 of 1** can stay at zero if FFmpeg stops reading the first frame. Choose **Cancel** in Studio and wait for the job to finish stopping. Check the active cut, available disk space and the local FFmpeg installation before starting again. Keep any earlier verified shot and its receipt.

While drawing a shot, Folio checks for cancellation even while waiting for a video frame, a blocked write or FFmpeg to exit. A wait over two minutes of active time or more than 1 MiB of error output from one of these processes stops the shot. Time spent paused at a Studio checkpoint does not count. A failed decoder can invalidate even a complete last frame. Folio discards the unfinished candidate and leaves the previous shot alone.

These limits apply to the shot encoder and directed video decoder. On macOS and Linux, cancellation and timeouts also stop helpers in their process groups. If an editor moves a temporary shot while a job is paused, Folio leaves any replacement in place. After a host crash or cleanup error, check for surviving processes and verify ownership before removing temporary files.

## Read the registration results

The probe registers the prepared film in a fresh review store after the four renders. It checks the active version, movie digest, revision and a nonempty audio signal. In this example the median `registration.callback` was **3.12 ms** until a scheduled callback could run. The median `registration.wall` was **60.62 ms** until registration finished. Worker startup can increase total time while freeing the host to handle other requests.

~~~mermaid
flowchart TD
    A[Host records inputs] --> B[Worker checks media]
    B --> C{Still current?}
    C -->|Yes| D[Host saves cut]
    C -->|No| E[Keep active cut]
~~~

The host can accept edits during the media check. Only the host can publish a version. It checks the current files, permissions and active cut again under the writer locks. [Try this in Studio](studio.md#keep-editing-while-a-cut-is-checked) with a local MP4.

The callback clock starts immediately before `ReviewStore.registerCut` and uses `setImmediate`. It measures one opportunity to run on the host. It excludes browser paint, network delay and playback. Each store prepares one cut at a time. Metadata checks, copying an external CLI import, saving files and mapping notes still run on the host. The older synchronous `registerVersion` API still blocks its caller.

### If a check stops

- **Linked render folder or index.** Use a fresh local output directory. Preserve the linked files and inspect the original destination before making changes.
- **No report.** Discard incomplete trials. Check temporary storage, the local renderer, FFmpeg and ffprobe. Run the command again. Each proof has a two-minute limit.
- **Moved folder or changed source.** Keep the cache, project, review folders and referenced assets in place while work runs. A replacement at the same path can stop a pending writer. Check the original folder for an unfinished candidate, a `.register-` staging folder or a lock. Confirm the writer has stopped before cleanup. Inspect the agent history and active version before another submission.
- **Media error or cancellation.** Before publication, leave the active cut in place. Check the input file and local tools. The probe of a cut has a 30-second timeout and waveform extraction has a 30-minute timeout. An undecodable audio track can leave a flat waveform. Listen to the source before relying on it.
- **Interrupted save or full disk.** Preserve the project and any partial files. Check the active version, its manifest, waveform, review replies and project listing before retrying. Folio stages the version files before switching the active cut. Updating note mappings and the registry happens afterward. A crash can interrupt those steps. Recover from a known copy if the files disagree. Avoid repeating any agent or provider submission.
