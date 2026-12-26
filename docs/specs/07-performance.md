# 07 · Find the slow part before choosing a desktop runtime

**Decision** — Keep Node as the host, the headless CLI for production, browser Studio for hands-on editing and the existing player for review. Keep heavy media work in workers and media tools. Reconsider a desktop shell when a specific editing workflow needs it. Require a measured bottleneck on the target device and equivalent recovery and output before adopting a native component.

## What speed buys a creator

A creator changes a line. An agent needs the current brief immediately. The producer wants to see which take or shot must change, start the work, keep editing and understand when the next cut is trustworthy. A ten-minute render can be usable if Studio responds, the creator can cancel and the next edit reuses nine minutes of work. A two-second save that risks losing a note is a bad experience.

Count time to **acknowledgment**, **first useful proof** and **verified cut** separately. Also count hands-on review time, stale completions, provider submissions and bytes transferred. Compare the same task, input versions and output quality. Never claim a speedup by skipping verification, lowering quality silently or incurring a second charge.

The pilot serves a local editor, a CLI agent doing repeated reads and a producer reviewing remotely. It excludes a complete NLE, new hosting, an always-running service and a renderer rewrite. Changes to persistence and agent access have independent decisions in 08 and 09.

## Why this decision holds

Two production changes reduced waiting without a new runtime.

- In the [wheel reuse check](../registration-performance.md#read-the-four-render-results), the median proof took 1,236 ms with empty caches and 250 ms with only the finished bundle. Folio verified the existing film and skipped drawing.
- In the [4K60 seek check](../studio.md#seek-in-a-4k-master), reducing the maximum keyframe interval from 240 to 30 frames brought paused seek p95 from 320.9 ms to 52.8 ms. Both runs reached all 100 target pictures. The file grew 9.8%.

These are fixture results on one machine. A [sustained playback run](../playback-performance.md#check-sustained-playback) can pass the dropped-frame target and miss the seek target. Review both on the intended device before changing players. For slow edits, inspect [local production traces](../studio-tracing.md) first.

## Historical baseline and reproduction

### Starting work and finding a video

Run the [disposable measurement](07-measure.mjs) after [local setup](../../README.md#local-setup). It creates a synthetic project on local disk, starts loopback Studio on an ephemeral port and uses the [test browser](../../src/webplate.mjs). It requires a supported local browser. No media, real accounts or provider requests.

~~~sh
node docs/specs/07-measure.mjs
~~~

Expect four JSON lines after the checks finish. The first identifies the environment. The others describe 10, 100 and 300 videos, in order. The probe checks the fixture content, including the selected Script and gallery titles. Use only a complete report from a successful exit. On a failed check, the probe withholds the samples. Check the local browser and setup before trying again. An interruption or changed temporary directory can leave files behind. Inspect ownership before cleaning up.

The timings in this section were recorded on base `1c99b12` on one Apple M6 Mac, Node 26.15.1 and headless Chromium 159.0.4402.72. Ten stages and four scenes per video, one short revision per target, no cuts or reviews. Median elapsed milliseconds from 11 repetitions after two warmups per condition. Fresh processes still benefit from warm OS caches. The current probe checks results outside the timers. Use the historical table for context and collect a fresh baseline for comparisons.

| Task | 10 videos | 100 | 300 |
| --- | ---: | ---: | ---: |
| In-process project listing | 0.25 | 1.99 | 6.55 |
| Search current text across all videos | 4.58 | 46.24 | 147.78 |
| Search one video | 0.48 | 0.41 | 0.44 |
| In-process script context | 0.43 | 0.42 | 0.46 |
| New Node process calling context directly | 125.17 | 101.13 | 100.59 |
| New CLI process reading the same context | 233.63 | 234.09 | 231.24 |
| Local gallery API through JSON decode | 0.82 | 2.50 | 7.13 |
| Navigate until all gallery card titles exist | 33.60 | 45.37 | 53.10 |

The last row includes navigation, network and DOM work. It excludes browser startup, media and actual screen presentation. Do not subtract the API row to estimate paint time. [Project search](../../src/studio-queries.mjs) walks every video's current records. A target-specific request can avoid that work when the question is scoped. Preserve full search when the user needs it.

**Startup experiment.** A disposable copy deferred [CLI](../../src/cli.mjs) imports until after subcommand dispatch and loaded the server and browser opener only inside `serve`. We alternated the launch order for a one-video project with one script. After one warmup per variant, 13 paired fresh process launches had medians of **230.94 ms before and 98.35 ms after**. Stdout matched byte for byte. The [current startup checks](README.md#cli-startup) cover the shipped change. The paired numbers describe the prototype.

### Producing and reviewing a shot

Use new disposable output and cache locations. Run from the checkout with the bundled take.

~~~sh
d=$(mktemp -d) || exit 1
node src/cli.mjs proof rolling-wheel \
  --shot fixed-axle \
  --recordings channels/starter/reference-takes \
  --subs both \
  --cache "$d/cache" --out "$d/out"
~~~

The public 720 × 1280 proof has 423 frames at 30 fps. With FFmpeg 9.1 on the same host, median CLI wall times across three trials per condition were as follows. For each trial, run the four conditions in order. Use new paths for empty locations and reuse the original paths where indicated.

| Shot cache | Verified output | Seconds |
| --- | --- | ---: |
| Empty | Empty | 1.274 |
| Reused | Reused | 0.234 |
| Reused | Empty | 0.856 |
| Empty | Reused | 0.613 |

All 12 movies had the same file hash. At the baseline, rendering acquired shots before looking for a finished bundle. [Current rendering](../registration-performance.md#what-makes-a-render-reusable) can verify an existing film before repainting. A matching filename alone is insufficient.

**Paused seeks.** With the local [Review Desk fixture setup](../../tests/review-browser.test.mjs), register this proof, open at 1366 × 850 and pause. Warm up at frames 165 and 335. Repeat frames 21, 397, 127, 301, 18, 178, 237, 360, 220, 48, 390 and 210 three times, allowing two animation frames between seeks. Time from setting `currentTime = frame / 30 + 0.0001` until a video frame callback with the matching rounded media frame. All 36 matched. Median 33.05 ms, nearest-rank p95 38.5 ms. This short clip was buffered by the end. The measurement excludes user input, physical display and sustained playback.

These baseline samples exclude live agents, generated narration, long assembly, cold disk, memory pressure, battery, remote links and other devices.

## Architecture and industry practice

~~~mermaid
sequenceDiagram
  participant C as Client
  participant H as Folio
  C->>H: Submit job
  H-->>C: Job ID
  Note over H: Worker runs
  C->>H: Reconnect
  H-->>C: Verifying
  C->>H: Check job
  H-->>C: Saved result
~~~

A client can close and later ask the host for the same job by ID. The worker continues independently. [Studio jobs](../../src/studio-jobs.mjs) already support worker processes. Keep durable job identity and state there. The CLI and future desktop UI should call the same operations. A long-running client may reuse the host module with bounded requests. Batch independent reads before introducing another transport.

| Option | What improves | Cost and decision |
| --- | --- | --- |
| Optimize the existing local core | All callers benefit from fewer imports, scans, repeated renders and copies. | First choice. Watch event-loop stalls, subprocess startup and memory. |
| Desktop shell using Tauri or Electron | Dedicated windows, file access and shortcuts. A useful product choice even if processing time stays equal. | [Tauri](https://v2.tauri.app/concept/architecture/) uses a webview with Rust integration. [Electron](https://www.electronjs.org/docs/latest/tutorial/performance) also needs careful main-process scheduling. Both add packaging, updates, IPC and permission work. Neither removes the UI engine or network waits. |
| Native playback or compute component | Can address measured decoder, frame-copy or per-pixel CPU limits. | Try a replaceable worker or a single platform player first. Account for copying, cancellation, memory, codec parity and fallback. |
| Entire native application | Maximum control of platform UI, media surfaces and lifecycle. | Rebuilds editing, accessibility and distribution. Keep remote review available. Require a failed smaller experiment and a named platform owner. |

Follow [Node's event-loop guidance](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop). Move long probes, hashes and waveform work off request handling, prepare immutable candidates, then recheck source identity, authority and active version before publishing. At the baseline, the [review store](../../src/review-engine.mjs) performed synchronous media work during registration. On the small proof, scheduling `setImmediate` immediately before `ReviewStore.registerCut` delayed the callback by a median of 49 ms across seven registrations into a disposable store. This measures one local process, without network or browser work. The [current registration path](../registration-performance.md#read-the-registration-results) prepares media separately and rechecks the active cut before publication.

### Time the path that matters

~~~mermaid
flowchart TD
  A[Trace the edit] --> B{Main wait?}
  B -->|Client| C[Profile frames]
  B -->|Host| D[Profile jobs]
  C --> E[Change one thing]
  D --> E
  E --> F[Repeat same task]
  F --> G{Verified gain?}
  G -->|No| H[Keep baseline]
  G -->|Yes| I[Review change]
~~~

Use an opt-in local trace with [OpenTelemetry's parent and child spans](https://opentelemetry.io/docs/concepts/signals/traces/) as a model. The host writes local JSON only when requested. Each trace gets a fresh random ID. Keep durable job IDs in job history. Record parent, operation, elapsed time and outcome, with queue delay, cache status, concurrency, bytes and frame count where observed. Omit paths, project identities, prompts, tokens, media and raw provider errors. Compare durations only within a shared monotonic clock.

- **Read and edit** — Measure process startup, query, serialized bytes, transfer, client update, input-to-paint and saved acknowledgment. Track dropped frames, seek error, memory and CPU during playback. Preserve dirty fields, board strokes and playhead on updates.
- **Agent and audio** — Split queue, launch, handshake, upload, time to first response, completion, validation and local save. Use deterministic fake delays first. The host sees its local process streams. Unobserved intervals are null. Count potentially billable attempts and uncertain replies separately. Check the provider account for charges. A slower provider may be tolerable if the user can keep working. Never make a paid benchmark call implicitly.
- **Render and assembly** — Measure shot reuse, tool startup, decode, paint, encode, audio conversion, mix, mux, final verification and registration. [FFmpeg benchmark output](https://ffmpeg.org/ffmpeg.html) helps separate CPU from elapsed time. Use end-to-end elapsed time for overlapping steps. Do not sum parallel work. Verify frame count, timebase, cue positions, decoded picture, audio and final receipt.

## Pilot budgets and escalation

These are proposed gates, subject to remeasurement. Compare matched inputs and report hardware, codec, cache state, sample count, failures and distribution. Use 100 or more interactions per condition on each reference machine. Repeat with one concurrent render. Keep timing assertions out of shared CI.

| Decision | Proposed evidence |
| --- | --- |
| Agent startup | Reduce median fresh CLI context cost by at least 30% with identical output, no startup regression for rendering and no extra host process. |
| Responsiveness | At least 75% of measured interactions within 200 ms, informed by [INP guidance](https://web.dev/articles/inp). Track local save acknowledgment p95 under 150 ms separately. A navigation stopwatch cannot stand in for interaction latency. |
| Player experiment | Test ten minutes of 4K30 and 4K60 footage with long keyframe intervals and a proxy, cold and warm. Target local paused seek p95 under 100 ms and under 1% dropped playback frames. Include phone review separately. |
| Native work | If proxies, scoped updates and worker isolation still miss the budget, compare one native path with the same source, clock and device. Require a material user gain, proposed at least 30% lower p95, preserved accuracy and bounded memory before adopting it. |
| Expensive work | Track time to first correct proof and verified cut, reused shots and paid calls. Accept caching only with identical inputs and unchanged integrity checks. Compare long-cut wall time and peak memory before raising parallelism. |

A desktop-first experience is a separate product question. Test keyboard navigation, drag-and-drop, reopening a project and background jobs with an editor. Choose packaging on observed workflow friction even if raw speed is equal. Keep a headless route for agents.

## Failure review and delivery

| ID and test | Safe outcome and recovery |
| --- | --- |
| [07-A](README.md#cli-startup) · Read context with renderer startup instrumented | Assert no unnecessary renderer initialization. Test help, invalid arguments and all rendering routes. Missing optional tools fail only on the relevant path. |
| [07-B](README.md#job-status-after-reconnecting) · Restart the client during a job | Reattach to one job. Preserve the editor's draft and show the last confirmed phase. Do not resubmit remote work on reconnect. |
| [07-C](README.md#cut-registration-and-render-reuse) · Source changes after preparation or cache corruption | Refuse stale registration. Preserve the active cut. Recompute or reverify authoritative inputs before reuse. |
| [07-D](README.md#storage-failures-in-the-job-queue) · Full disk, cancelled worker or late result | Stop new work. Bound memory and queue depth. Clean only owned scratch files. Reject late publication and surface an unknown provider outcome for inspection. |
| [07-E](README.md#local-production-traces) · Lost trace sink or missing browser capability | Production still works. Mark incomplete samples and browser coverage explicitly. Keep traces local and disabled by default. |
| [07-F](README.md#playback-accuracy) · New player is faster but seeks the wrong frame | Fail parity. Keep the current player and source media. An editor inspects frame, captions, sound and keyboard access. |

Each case links to the maintained guide and tests. The [measurement checks](../../tests/performance-measure.test.mjs) also cover incorrect results, browser setup failure and replacement of the temporary folder. A failed probe provides no basis for a performance decision.

Keep the current stack unless the mixed-load and device checks justify another experiment. An editor should still inspect the picture, captions, sound and keyboard controls on the intended device. Live provider cost and latency require explicit approval. Revert one optimization at a time, preserving old jobs and receipts. No migration or deployment is required.
