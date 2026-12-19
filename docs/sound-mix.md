# Mix a locked picture

Use `folio mix` when a picture edit has separate dialogue, production sound, effects, music or demonstration recordings. The mixer copies the encoded video, sums the selected audio in stereo at 48 kHz, then writes a new MP4 with 256 kb/s AAC. It measures the completed mix and applies one gain to the entire programme, preserving relative levels and deliberate silences. A decoded AAC peak check can reduce that gain again. A high peak can keep a mix below its target loudness.

Place a JSON mix sheet alongside the project assets. Times are seconds on the cut. Each track starts at zero unless it has a `start` time. Set `in` to skip into its source recording. `duration` limits how much plays. `fadeIn` and `fadeOut` apply linear fades inside that playable duration. `gainDb` sets the clip level before summing. Mono files play at equal level in both channels. Stereo sources retain their channel balance. Gaps in the mix are silent.

```json
{
  "picture": "edit/picture.mp4",
  "targetLUFS": -17,
  "truePeakDBTP": -1.5,
  "tracks": [
    {"file": "edit/dialogue.wav"},
    {"file": "sound/room.wav", "start": 0.4, "in": 2.2, "duration": 5, "gainDb": -9, "fadeOut": 0.4},
    {"file": "sound/music.wav", "start": 5.8, "fadeIn": 0.25}
  ]
}
```

```sh
node src/cli.mjs mix edit-mix.json --out delivery/film.mp4
```

Only listed tracks are audible. To keep sound already embedded in the picture, list that file as a track. Times resolve to the nearest audio sample. The picture must have a video stream with a known duration starting at zero. The picture end defines the mix length. Use `targetLUFS` and `truePeakDBTP` to set the programme target and peak ceiling. The command prints pre- and post-encode measurements and the uniform mastering gain. Clean up a clipped source, or automate a particularly loud transient in its stem, before raising the entire mix. Captions and other delivery files can continue using the locked picture timeline.

For an automated workflow, run the same command in a command stage following picture and performance approval. Declare the mix sheet, the stems and the picture as inputs so changing a take makes the delivery eligible to run again.
