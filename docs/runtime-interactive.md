# Check Studio while a shot renders

An editor working on **Workshop 1** searches for “axle”, saves a new Script and checks a frame in Review Desk. Can the editor do that while another process draws a shot? This is the interactive part of [10-H](https://github.com/akshanshbhatt/folio/pull/19).

Use the [local proof tools](../CONTRIBUTING.md#run-a-local-proof), a Chromium browser that decodes H.264 and an otherwise idle machine. Choose the same browser and power settings for the whole comparison. Run from the repository root.

~~~sh
node tools/check-runtime.mjs \
  --trial-interactive \
  "$(command -v bun)"
~~~

The command needs no project, provider or pairing. It creates private temporary projects and uses a local Studio server. Keep the timing report local. The tests exercise a short version without enforcing timing thresholds.

## What to check

Each condition starts with 300 videos, ten stages and four scenes per video. After two warmups the trial repeats the following sequence 100 times. Each engine runs once with an idle editor and once with a separate process continuously rendering a single 1280 × 720 shot. Check two runs with the engine order reversed.

| Sample | Action and expected effect |
| --- | --- |
| `scoped` | Search one video for “axle”. Find that Script at its current version. |
| `search` | Search the whole project. Find exactly one Script per video. |
| `edit` | Save a fresh Script over loopback. Check the response and read back the new revision. |
| `seek` | Select **Stream**, leave playback paused and seek to a different frame. Check its presentation time and the eight binary digits in the picture. Check the digest of every decoded picture against the other conditions. |

For example, the first and third marks from the right light up on frame 5, a binary value of 00000101. A player that moves the playhead but keeps showing frame 4 fails the trial.

Search timers cover the in-process Studio query. The edit timer runs from sending the same-origin save request to parsing its response. The seek timer ends once the player has both finished seeking and presented the requested frame. Either event can arrive first. An older frame callback keeps the timer running under the original ten-second deadline. A missing callback, a timeout, a switch away from the streaming copy or the wrong decoded picture fails the check. Browser launch, project setup and checks of the returned content stay outside these timers. Byte counts cover the search results, save response and decoded RGBA picture respectively. The peak memory figure covers the measured process tree for the whole condition, including its browser and any renderer.

## When to stop

Reject the comparison if either engine skips an operation, returns different work, seeks to the wrong frame or loses its background render. A missing browser, codec, native drawing module or FFmpeg also blocks a result. Check the failing stage and repeat both engines on fresh projects. Leave the current runtime in place if the 95th percentile reaches 150 ms for local saves or 100 ms for proxy seeks, or if the paired time or memory limits fail.

The busy condition renders one Folio canvas shot into an H.264 file until the last action finishes. The trial checks that the render advances and decodes the result. Its duration can vary with the editor’s workload. Use the separate media trials to compare the cost of rendering a fixed number of frames.

## Interrupt a trial safely

If you stop the comparison while the shot is rendering, discard the entire pair. The supervisor checks the active process tree before stopping descendants, including browser and encoder processes that created separate process groups. It then stops the selected runtime. A missing observation of the runtime or an expected child invalidates the sample.

Process-tree memory is a sampled estimate. A process that starts and exits between samples can be missed. A forced shutdown of the supervisor, a process that becomes orphaned before it can be identified or an unavailable process list can also prevent complete cleanup. Check that the test browser, renderer and encoder have exited before trying again. Verify their ownership before stopping anything. Leave unrelated processes alone.
