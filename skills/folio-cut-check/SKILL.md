---
name: folio-cut-check
description: Check a silent scene plate against its approved dimensions, frame clock and delivery format before assembly.
---

# Check an encoded plate

1. Review the declared width, height, frame rate and frame count. Confirm the selected [FFmpeg guide](../guides/ffmpeg/GUIDE.md) has current evidence for `plate-check`.
2. Inspect the actual `plate` with the approved tool. Reject extra streams, display transforms, the wrong pixel format and gaps in the frame clock.
3. Decode the complete file. If any frame fails, hold the handoff and keep the previous plate. Never repair or transcode the editor’s input silently.
4. Return the `plate-check` observations bound to the checked file. Review lettering, framing and timing separately at the intended size. Leave audio sync and master approval to the final review.

## References

Try the [six-frame example](references/example.md).
