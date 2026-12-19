# Review the decoded film

A `folio motion build` delivers `review.json`, a twelve-position contact sheet and the final film. The review checks the exported stream dimensions, frame rate, frame count, presentation times and expected AAC audio. It fingerprints every frame on a 96 × 54 luma raster and lists consecutive identical fingerprints lasting at least 0.2 seconds. Authored holds can be entirely intentional. The contact sheet and fingerprints come from the encoded master. Use the film at playback speed and full size to assess motion, sound, color and text.

## Declare what the shot should do

Edit the `review` object in the project’s `project.json`. Set optional checks only for the behavior you want to verify. For a four-second loop the following checks a moving interval, the picture across the playback boundary and three cold-rendered poses.

```json
{
  "review": {
    "moving": [[0.4, 1.1]],
    "loop": true,
    "coldSeek": {"times": [0.25, 1.2, 3.7]}
  }
}
```

Run `folio motion build path/to/project` or add `--out path/to/new-delivery`. The two added checks are off by default. They share one additional selective decode when enabled and retain at most 18 RGB samples, each at most 96 pixels on the longest side with its original aspect. The decoder can still read the full source to reach the last selected frame. Review uses at most two decoder threads and one filter thread per pass. A normal build uses the existing full-frame clock check and contact-sheet passes without opening extra rendering engines.

## Read the boundary of a loop

`review.loop: true` compares the first and last five decoded frames. A loop must contain at least six output frames. The last displayed frame is one frame interval before the next cycle's first displayed frame, so a subject moving through the seam should advance normally across it. Freezing the last pose to match the first can produce a hitch.

- `position` measures the RGB change from the last frame to the first. It reports the whole-image mean absolute channel difference and the largest mean difference in an 8 × 8 tile. Both use 8-bit channel levels.
- `incomingVelocity` compares the signed temporal change from the penultimate frame to the last with the change across the seam. `outgoingVelocity` compares the change across the seam with the first regular step. These are finite differences in **pixel color per frame**. Their changes can flag a jerk or sudden reversal. A slight local motion may disappear at thumbnail size. For object or camera velocity in design units, inspect the layer's authored position separately with `folio motion inspect`.
- Each observed value is compared with the largest nearby ordinary step of the same kind. The default limit is the local value × 2.25 plus two levels for the whole image or eight for the busiest tile. The floor allows minor encoder variations around static edges. `observed`, `surrounding`, `limit` and `pass` are recorded for each measurement. For a review-only diagnostic, use `"loop": {"enforce": false}`. An enforced failure reports the measurements and stops publication of the replacement delivery. `gain` can be set between 1 and 20.

For a character that moves behind a stationary graphic, inspect an isolated render of the animated layer if a small seam still looks suspect. A change in exposure or texture can also trigger the pixel check. A closed image seam does not establish a seamless audio loop, preserved 3D orientation, or closure of off-camera mechanisms. Listen across repeated playback and review the authored controls when those matter.

## Compare a cold seek with the delivered frame

`review.coldSeek: true` samples three frames near 19%, 53% and 83% of the clip. Give `times` for one to eight specific seconds in the encoded interval, excluding the end. Times select the frame beginning at or before the requested second. Each sample creates a new renderer with the exact project, prepared geography, export dimensions and fps. It seeks directly to the requested frame, visits a distant frame, and seeks back.

The first native draw is compared with the corresponding **decoded** delivery pixels. Both are area-scaled to the same small RGB raster. The initial draw and repeat draw must also have identical full-size native RGBA hashes. `review.json` records the frame, seconds, detour frame, repeatability, mean image error and largest 8 × 8 tile error. The native-to-delivery comparison allows a default mean of 5 and a tile mean of 15 channel levels for YUV conversion, chroma subsampling and video compression. These thresholds can be tuned from 0 to 255. Exact repeatability of the native draws always applies.

```json
{"coldSeek":{"times":[0.2,1.35],"meanTolerance":5,"tileTolerance":15,"enforce":false}}
```

This example is the value inside `review`. If only `repeatable` is false, look for accumulated transforms, random state, incremental simulations and clocks that require playback from frame zero. If the native seeks agree but the decoded frame differs, inspect time offsets, compositing, color conversion and the asset versions. A passing sample covers its chosen pose. Add the time of a suspect cut or event explicitly. The extra native work is three draws per selected frame; sample count stays bounded for long films.

## Verify a change

Run `node --test tests/motion-review.test.mjs` from the checkout. The fixtures encode and decode an orbital loop, a wraparound jump, a continuous-brightness seam with an abrupt velocity reversal, a seekable native scene and an intentionally stateful renderer. They also check that ordinary one-off films retain their existing review behavior. [Frame-sampled scene format](motion-scene.md)
