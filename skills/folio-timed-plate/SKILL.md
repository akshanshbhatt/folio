---
name: folio-timed-plate
description: Check that a scene reveals an object on the intended frames and return a silent plate for review.
---

# Time a reveal

Use this when the composition and reveal cues are approved. Return unclear cue boundaries to the editor. Review placement, type and sound separately.

1. Check the supplied `composition`, its declared assets and shot clock. Read the `cues` as shot-local frame intervals with the end frame excluded.
2. Check the [host review](../../docs/skill-qualification.md) for the chosen `timed-plate` operation. It needs a working browser, FFmpeg and the selected adapter. Stop if the review is stale, missing or withdrawn, or the setup is unavailable. Ask for a new selection before changing tools.
3. For [HyperFrames](../guides/hyperframes/GUIDE.md), seek the HTML animation to the frame time in seconds. For [Remotion](../guides/remotion/GUIDE.md), compare the current React composition frame to the cue bounds. Use the shot frame rate in both.
4. With permission to render, make a fresh silent `plate`. Verify the decoded frame count, rate and reveal on both sides of each boundary. Inspect the intervening motion for flicker. Return the plate for review only if it passes. On failure, identify the first wrong frame and keep the approved picture unchanged.

## References

See the [short boundary check](references/example.md).
