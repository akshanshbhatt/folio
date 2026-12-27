---
name: folio-keyed-motion
description: Bind a mechanical slider to shot cues and check its direction, timing and holds in a silent plate.
---

# Key a slider to a shot

Use this when the editor has approved the scene, start and end positions, and timing of a slider move. Return unclear units, conflicting cues or a change of camera to the designer. A reveal or a different rig needs its own check.

1. Inspect the supplied `scene` and declared assets. Read the shot rate, frame count and motion bounds from `cues`. Confirm the slider and both positions use the same axis and units.
2. Check the [host review](../../docs/blender-qualification.md) for `keyed-slider`. Stop if the operation is unavailable, stale or withdrawn. Ask the editor before changing tools.
3. Follow the [Blender guide](../guides/blender/GUIDE.md) to set the keyframes. With permission to render, make a fresh silent `plate`. Leave the approved scene and picture intact.
4. Inspect the decoded positions before, during and after the move. Check direction, holds, frame timing and easing. Return the plate for review if it passes. Otherwise report the first unexpected frame and the measured position.

## References

See the [keyframe offset example](references/example.md).
