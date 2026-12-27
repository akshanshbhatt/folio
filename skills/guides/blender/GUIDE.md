# Blender slider guide

Set `FOLIO_BLENDER_BIN` to a trusted Blender executable. Put FFmpeg and FFprobe on the host path. Follow the [local qualification guide](../../../docs/blender-qualification.md) to check the installed tools with the bundled scene.

## Bind the motion

Use the [Blender adapter](../../../docs/renderers.md) with a reviewed scene script and its declared assets. Scripts can execute code. Inspect them before running them. Pass the scene as `inputs.scene` and the shot timing as `inputs.cues`.

Read the selected shot from `FOLIO_CUES_FILE`. Set the frame rate and use `scene.frame_start + frames - 1` for the last frame. Add `scene.frame_start` to the cue's `startFrame` and `endFrame`. Key the slider's location at the supplied starting position and destination on those frames. Keep the camera fixed for the measurement.

## Check the picture

The adapter renders a temporary frame sequence and encodes a silent plate. Check the presentation times and follow the slider center across the decoded frames. Confirm both holds and the direction of travel. If the move is late, check the frame offset before adjusting the animation. Preserve the previous plate and repeat the proof after a setup change. Review easing, framing and readability at delivery size.
