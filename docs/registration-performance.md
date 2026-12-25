# Measure cut registration and render reuse

Can you save a note while Folio checks a cut? Will the next proof repaint the shot? Measure these separately. After [local setup](../README.md#local-setup), run the recorded **fixed-axle** example from the repository root.

~~~sh
node tools/measure-registration.mjs \
  --samples 3
~~~

The [probe](../tools/measure-registration.mjs) runs offline in temporary folders and prints one JSON report. It accepts 1–100 trials. Each starts with empty Folio directories, then repeats the same request three ways. File identity distinguishes an untouched file from a new encode with identical bytes.

## Read the four render results

This run used an Apple M6, Node 26.15.1 and FFmpeg 9.1. The proof has 423 H.264 frames at 720 × 1280 and 30 fps, recorded narration and both burned and sidecar captions. Times are median milliseconds from CLI launch to exit.

| Case | Repaints | Film hits | ms |
| --- | ---: | ---: | ---: |
| `empty` | 3 | 0 | 1,248 |
| `both` | 0 | 3 | 247 |
| `shotOnly` | 0 | 0 | 873 |
| `bundleOnly` | 3 | 3 | 610 |

**An existing film can still cost a repaint.** Folio acquires the shot before looking up the finished bundle. Keep both caches if you expect to rerun a proof. With only the shot, Folio reuses the picture and assembles a new film.

Under `renders`, check each case for `repaintedShots`, `reusedShots` and `reusedBundles` across all trials. A film hit means the original movie file was reused. Outside each CLI timer the probe checks both receipts, decodes the movie and compares its digest with the first film. All 12 films here matched. Each timing includes `samplesMs`, `medianMs` and nearest-rank `p95Ms`. With three samples the last figure is just the slowest run. The operating system may keep files in memory.

### Reusing older shots

A decodable red shot can have the same timing and dimensions as the requested blue shot. Folio checks the shot key, byte count and SHA-256 digest in a version 1 `.sha256.json` receipt. A missing, malformed, unkeyed or mismatched receipt requires a fresh encode. Allow room for both copies. Folio retains previous files with a `.damaged-` suffix and a unique ID. Inspect them before removal. Use a fresh cache if you cannot establish ownership. Keep the original sources and verified output bundles intact.

## Read the registration results

The probe registers the prepared film in a fresh review store after the four renders. It checks the active version, movie digest, revision and a nonempty audio signal. In this example the median `registration.callback` was **2.17 ms** until a scheduled callback could run. The median `registration.wall` was **59.56 ms** until registration finished. Worker startup can increase total time while freeing the host to handle other requests.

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
