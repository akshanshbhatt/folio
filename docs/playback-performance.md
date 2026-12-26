# Measure long-form playback

If scrubbing a long cut feels slow, try [Stream in Review Desk](interactive-review.md#play-a-cut-over-a-slower-connection). Switch back to **Original** to check fine detail before giving feedback. Both use the same review round.

## Try a local sample

From the checkout, install the [local prerequisites](../README.md#local-setup) and use a Chromium browser with H.264 and AAC support. Close other heavy jobs and run the following command.

```sh
node tools/measure-playback.mjs --sample
```

The tool opens a private Review Desk on loopback. It generates ten-minute 4K30 and 4K60 timelines, then tests each original and a 960 × 540 proxy. Expect one JSON report on stdout with eight rows. No user project, remote service or paid call is needed.

### Read the result

On one Apple M6 Mac with 16 GiB of memory, Node 26.15.1 and headless Chromium 159, the slowest sampled 4K60 seek took about 307 ms. The slowest seek on that proxy took about 40 ms. If your results show a similar gap, prepare a streaming copy before a session that involves lots of jumping around.

| Source | First pass p95 | Repeat p95 |
| --- | ---: | ---: |
| 4K30 | 158.4 ms | 161.7 ms |
| 30 fps proxy | 38.9 ms | 19.3 ms |
| 4K60 | 299.9 ms | 306.5 ms |
| 60 fps proxy | 39.5 ms | 29.5 ms |

All 48 timed seeks reached the requested picture. Playback counters reported zero drops in 906 frames over 24 short windows. Each row has only six timed seeks, so its nearest-rank p95 is its slowest observation. These numbers describe one short sample. They cannot establish sustained playback quality or the effect of a particular code change.

## What the tool measures

- Each rendition starts in a new browser context with a 1366 × 850 viewport and an open transcript. The first pass is labeled `cold`. The `warm` pass repeats the same jumps on the same page. Browser startup, loading the cut and opening the transcript are outside the timer. The OS file cache and decoder hardware may already be warm.
- A paused seek starts when the tool sets the media clock. It ends when both the seek and a presentation within 0.5 ms of the target have arrived. The tool then reads the picture's frame code. A stale callback cannot restart the deadline. A fast jump to the wrong picture fails the run.
- `seek` records individual times, the median, p95 and largest presentation error in milliseconds. For the short sample the tool seeks separately to 4, 300 and 596 seconds, then plays at normal speed for about 0.8 seconds each. The browser's total frame counter includes drops. `playback.droppedPercent` divides the sum of drops by the sum of total frames. Wall time includes starting playback.
- `renderer` reports Chromium thread CPU time during playback and the largest sampled JavaScript heap size. The tool takes readings at the start and end of each window and at minute boundaries during continuous playback. An unavailable, incomplete or timed-out reading leaves `renderer` null. You can still use the playback results. These samples exclude other processes and do not measure total decoder or GPU memory.

### How the fixtures work

Folio encodes a moving test chart with eight binary stripes. At 3840 × 2160 the H.264 keyframe interval is four seconds. The existing streaming encoder makes a short proxy with keyframes at most a second apart. The tool repeats the video packets to reach ten minutes and adds a continuous silent 48 kHz AAC track. It verifies every presentation timestamp, keyframe spacing, dimensions, duration and frame count before playback.

The two renditions open as separate temporary versions with matching scenes and cues. The chart repeats every four seconds. The stripes identify the picture within a cycle, and the browser's presentation timestamp identifies the cycle. This keeps setup short and tests long seeks, with less picture complexity than most footage. The trial does not time proxy generation, test audible sync or simulate phone hardware.

## Check sustained playback

If a cut stutters several minutes in, start with one **4K60 original**. Allow ten minutes plus setup and 100 paused seeks.

```sh
node tools/measure-playback.mjs --sustained
```

Expect one `cold` row. The tool uses a fresh browser context, checks the same 100 pictures as the first 4K60 original pass in the full trial, then returns to frame zero. It plays once at normal speed to the end with the transcript open. It skips proxy generation and repeat passes.

Read `playback.minutes` to find a burst of drops that a ten-minute average might hide. Each entry counts frames since the previous reading. The tool samples near each minute boundary without pausing or seeking. The ten entries must account for the whole run. A pause and restart or a missing frame count invalidates the result. The clock must reach the end of the picture track, allowing for the initial seek offset and up to one AAC packet of trailing audio. Losing optional CPU or heap readings still leaves a usable playback report. [Check the cause and rerun](#if-a-check-fails) before drawing conclusions.

The [performance proposal](https://github.com/akshanshbhatt/folio/pull/10) suggests a seek p95 below 100 ms and fewer than 1% dropped frames overall. A run can play smoothly and still miss the seek target. Check `seek.withinBudget` and `playback.withinBudget` separately. The tool checks each limit before rounding the displayed values. The row’s `withinBudget` requires both. The short sample always reports `null` for all three.

### Read a sustained result

On the same Apple M6 setup as the short sample, one 4K60 original played to the end in 600.044 seconds of wall time. All ten minutes reported zero drops. All 100 paused seeks reached the requested picture.

| Measurement | Observed | Proposed target |
| --- | ---: | ---: |
| Dropped frames | 0 of 35,996 | Below 1% |
| Median paused seek | 160 ms | No target |
| Paused seek p95 | 285.7 ms | Below 100 ms |

The file contained 36,000 frames. The browser counter advanced by 35,996 between the paused starting picture and the end, within the four-frame tolerance. The ten readings add up to that counter change. This check measures browser counters during playback. It verifies individual pictures only at the seek targets.

The row missed the seek target. For a session with frequent jumps, try **Stream** and check details on **Original**. This single run covers a synthetic chart on one machine.

For all eight conditions, run `node tools/measure-playback.mjs --full` and allow **at least 80 minutes**. Each condition gets the same 100-seek and continuous ten-minute procedure.

Keep wall-clock thresholds out of shared tests. Before considering a different player, repeat under representative production load and check the physical review device separately. [Check frame, captions, keyboard controls and sound](interactive-review.md#check-the-same-frame-in-both-qualities) before trusting a faster result.

## If a check fails

A changed source, unsupported frame callbacks, hidden page, bad picture or missing counters invalidates the trial. The playhead must agree with the requested frame even if another cycle shows the same stripes. The tool rejects a buffering wait after playback starts, more than one second of drift between wall and media clocks, observed counter resets and frame totals more than four frames from elapsed media time. These checks catch incomplete runs. They are separate from the performance targets.

Expect a nonzero exit, a short JSON error on stderr and no partial report. Check the local browser, FFmpeg installation and temporary disk space, then rerun the sample. Continue reviewing the original cut independently.

Press **Ctrl+C** to stop, including during browser launch. An active media command may finish before cleanup. The tool removes its own temporary project on normal exit and handled errors. A forced kill or storage failure can leave a `folio-playback-*` directory. Verify ownership and that no trial is running before removing it. Reports include hardware and software versions. Review them before sharing.

## Keep long cuts responsive

Open a long cut with the transcript closed. Folio waits to build the cue list until you open **Transcript**. Seek toward the end, then step back across a cue. The highlighted text should follow the picture in both directions. If two cues overlap, the first match in the supplied order still wins. Background refreshes reuse the indexes for unchanged chronological lists. Close **Transcript**, switch cuts and reopen it. Folio releases the previous cut’s indexes and shows only the new cues.
