# Directing a product demonstration

Start with a real action whose result someone can recognize. For an export demo, prepare an actual report in the product, capture the enabled export control and preserve the resulting file. Storyboard the state before the click, the visible acknowledgement, and the finished result. A viewer should be able to follow the change with the audio muted.

## Run a measured action-to-result cut

The small public example models an instrument test with a spoken line and an indicator that travels along a rail. It demonstrates the same timing handoff needed for a press and its visible consequence. From the checkout, install the locked dependencies with `npm ci`; the edit uses Node 22+, Python 3, FFmpeg and ffprobe.

```sh
node src/cli.mjs workflow run examples/renderers/workflow.json --stage native-cut
node src/cli.mjs workflow export examples/renderers/workflow.json --stage native-cut --dir launch-proof
ffprobe -v error -show_entries stream=codec_type,avg_frame_rate,nb_frames -of json launch-proof/native-cut.mp4
```

The example's shot uses the action ID `pulse`. Its start is tied to the recorded phrase “Room test.” The action lasts half a second. The picture moves between `{"cue":"pulse"}` and `{"cue":"pulse.end"}`; the remaining footage holds the result. To move the event, edit the alignment or selected performance and rerun the graph. For screen capture, create a measured mark from the actual press in the recording. [Direction](../../examples/renderers/direction.json) · [Native action and result](../../examples/renderers/contacts.motion.json)

## Design the next proof

| State | What to configure | How to judge it |
| --- | --- | --- |
| Approach | Mark a target in the final crop, with a cursor path ending inside the active control. | Check the displayed capture scale. The cursor tip and control must share coordinates after reframing. |
| Press | Tie button depression or focus to the measured click. Place the first audible transient on that event. | Step through the frame before the press and the first changed frame; inspect the corresponding audio onset. |
| Result | Keep a common object or control visible through the transition. Introduce the result while adjacent labels remain still. | Inspect the complete result on a phone-size display, including the longest genuine label or filename. |
| Exit | Reserve a reading hold; record the cursor and panel's outgoing transforms. | At normal speed, identify the result and follow the next shot without hunting for the subject. |

For a new product, record source dimensions, crop, cursor hotspot, time of click and first readable result. Let the model propose changes to one beat at a time, or edit the scene by hand. Use local captures as assets and retain rights plus an editable copy of the original states. Keep the real application behavior visible when adding emphasis.

## Repeatable check

In the example, check the beginning, middle, and end with the film muted. The 24 fps master has 24 frames; the indicator remains at its left stop before frame 6, is moving at frame 12 and has settled by frame 18. Compare those frames with the exported caption time, then play once at normal speed with the recording. For your own film, carry the task-appropriate fps throughout the timing, plate and edit. Keep the hero still, clock, stems, and final proof with the source assets. [Launch workflow and source notes](../motion-references.md#5-launch-films-built-from-real-product-states) · [Source article](https://x.com/beamnxw/status/2108616740846420354)
