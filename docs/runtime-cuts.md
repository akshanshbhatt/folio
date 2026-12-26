# Compare long cuts for review

Take the [wheel proof](studio.md#try-a-real-revision). A dot on the rim returns to the same point. After the words “both prints”, the camera moves toward the contact point and the zero measurement appears. This [runtime trial](https://github.com/akshanshbhatt/folio/pull/19) checks whether two hosts can take the same long movie through registration and playback preparation while preserving the picture and sound.

Use a trusted checkout, [local proof tools](../CONTRIBUTING.md#run-a-local-proof), a local Chromium browser with H.264 and AAC support, and an independently installed Bun. Run on local storage with at least 2 GiB free. Leave the machine idle for the trial. It can take tens of minutes. Use the [paired trial instructions](../CONTRIBUTING.md#run-paired-trials-and-rehearse-rollback) to collect a complete report or run just this workload.

~~~sh
node tools/check-runtime.mjs \
  --trial-cuts "$(command -v bun)"
~~~

## What runs

The [fixture](../tests/fixtures/runtime-cuts.mjs) draws the 15-second horizontal wheel cycle at 3840 × 2160 and 60 fps. It extends the hold after the supplied narration and keeps the camera moves and burned captions. Taking every other frame gives the 30 fps cycle. Each ten-minute movie repeats its cycle 40 times with the same recording. This keeps the source identical across runtime comparisons and limits the amount of drawing.

Each measured command starts with a separate copy and an empty Review Desk registry. The host registers the cut, generates a waveform and [prepares a playback copy](interactive-review.md#play-a-cut-over-a-slower-connection). Time and peak memory include the selected host and its media tools. Source construction, copying and independent verification happen outside that interval. The operating system can retain cached files.

| Case | Master frames | Playback copy |
| --- | ---: | --- |
| `uhd30` | 18,000 | 960 × 540 at 30 fps |
| `uhd60` | 36,000 | 960 × 540 at 60 fps |

Compare like frame rates. Each row counts the combined bytes of the movie and playback copy. The picture digest covers both files, the transcript and checksums of every decoded proxy frame. The audio digest covers both decoded tracks. Each digest must match across runtimes. Both rates must use the same audio.

The trial also checks every presentation timestamp and the continued availability of the original cut. A changed file, incomplete playback or failed command invalidates the pair.

## Check what the browser played

A fresh browser opens Review Desk over loopback and selects **Stream**. The trial samples at least three seconds each near the start, middle and end of the proxy. It checks playback at normal speed, excludes intentional seeks from dropped frame counts and verifies the selected source at each window. Divide `dropped` by `total` for the fraction of frames dropped during `playbackSeconds`. These counts describe the sampled windows only. The repeated shot cannot establish ten minutes of uninterrupted playback or performance on a complex edit.

Before considering a runtime change, review the full duration, including the captions and narration at cycle boundaries, on the intended hardware. If playback fails, keep Node, check local tools and disk capacity, and repeat both engines on a fresh fixture. Keep temporary files and personal project paths out of reports.

For a short development check, run the [excerpt tests](../tests/runtime-cuts.test.mjs). They use a smaller version of the same cycle and exercise the same registration and browser path. Never submit these results as long-cut evidence.

~~~sh
FOLIO_BUN_BIN="$(command -v bun)" \
node --test tests/runtime-cuts.test.mjs
~~~
