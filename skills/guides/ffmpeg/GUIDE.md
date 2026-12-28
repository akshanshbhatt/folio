# FFmpeg plate inspection

Put trusted local installations of FFmpeg and FFprobe on PATH. Run the [silent plate exercise](../../../docs/finish-qualification.md) and review the tool evidence before starting production.

Use the staged MP4 from the selected renderer. Compare its coded size, frame count and rate with the approved plan. Require one H.264 video stream in `yuv420p` with square pixels and no display rotation. Sound, subtitles and data streams belong outside this silent plate.

Use FFprobe to inspect timestamps and durations in track ticks. Frame zero starts at tick zero. The duration of each frame is the track ticks per second divided by the shot rate. Decode the entire plate with FFmpeg, with errors fatal and frame duplication disabled. Compare the final decoded count to the approved count.

If the inspection fails, preserve the previous cut and inspect the original renderer settings before starting a fresh attempt. Watch the moving artwork at delivery size before accepting a shot.
