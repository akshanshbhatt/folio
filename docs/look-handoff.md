# Hand off a checked Workshop plate

Use this when a designer needs one silent, verified scene for assembly. The Workshop wide shot used to show “Axle” for 0.4 seconds at about 5½ CSS pixels of ink height on a phone. The new [1.1.0 drawing](../examples/looks/technical-drawing-readable.json) uses 96 px type in a 272 × 120 box and holds the word for 1.2 seconds. The [original recipe](../examples/looks/technical-drawing.json) remains available for earlier previews.

~~~mermaid
flowchart TD
    A[Preview shot] --> B[Check both reviews]
    B --> C{Approved plan?}
    C -->|No| D[Hold]
    C -->|Yes| E[Render privately]
    E --> F[Inspect frames]
    F --> G[Check finish]
    G --> H[Recheck inputs]
    H --> I[Publish receipt]
~~~

Any failed check stops the handoff. The existing Studio cut, scene and source files stay in place. The result is an input to assembly. No job is enqueued and no cut is registered.

## Check the larger label

Follow [Compare the two shots](look-placement.md#compare-the-two-shots) in a fresh shell. Keep the original v2 marker. Run the following from the same checkout.

~~~sh
preview gears examples/looks/gears-readable.json
preview pulleys examples/looks/pulleys-readable.json
~~~

Expect 48 frames at 30 fps. The label appears on frame 6 and clears at 42. Coordinates are in full-size pixels with the bottom and right edges excluded.

| Shot | Frame 6 | Frames 17–41 |
| --- | --- | --- |
| [Gears](../examples/looks/gears-readable.json) | Right at `[874,420,1146,540]` | Same box |
| [Pulleys](../examples/looks/pulleys-readable.json) | Left at `[604,740,876,860]` | Left at `[571,762,843,882]` |

On Pulleys the label moves with the axle for eleven steps and then settles on the left. Check both at phone size and normal speed using the [private Workshop pair](workshop-qualification.md). Keep unreadable or unstable results on hold.

## Check the whole route

Complete the [picture reviews](workshop-qualification.md#review-the-route) and [FFmpeg review](finish-qualification.md) in the **same private history**. Each method and each operation needs its own current decision. Use an authorized host inventory. The [example](../examples/skills/workshop-host.json) permits both browser tools and FFmpeg. It cannot grant a review or make an unavailable tool ready.

The following example uses the Gears request and Remotion. For HyperFrames use `pulleys` instead of `gears` in the first line. Choose a new private destination under a directory you own with mode `0700`. The parent must be outside projects, repositories and review histories.

For this development exercise, use Remotion’s review mode. For a production plate, follow the [renderer setup and license instructions](renderers.md#set-up-remotion), unset `FOLIO_REMOTION_TEST` and inspect a new plan before approving. Remotion may report production renders. Keep any required key in the operator’s environment. HyperFrames uses the local production adapter. Confirm `implementation.profile` in the plan and receipt.

~~~sh
video=gears
export FOLIO_REMOTION_TEST=1
dest="$d/$video-plate"
handoff() {
  studio handoff-look "$p" "$video" --target scene/axle \
    --request "examples/looks/$video-readable.json" \
    --host examples/skills/workshop-host.json \
    --reviews "$history_dir" --out "$dest" --json "$@"
}
handoff > "$d/plan.json"
cat "$d/plan.json"
~~~

This exercise starts with an unsaved scene at revision zero. If the shot or its upstream stages already have revisions, each must be ready and reference current inputs. The bundled composition owns the clock and drawing. A saved shot can select the same renderer. A different renderer, custom implementation or other shot settings block this handoff.

Without `--approve` the command checks current plans and prints the proposed placement, scene revision, evidence and expected plate properties. It creates no output and starts no renderer. A missing tool, unavailable layout, withdrawn approval or unreviewed finish blocks the plan with exit 3. Read the blockers and correct the selection before asking for approval.

## Make the plate

Only an operator who has inspected this plan and authorized this local render should continue. Keep the reviewed plan in a trusted folder. Approval applies to this shot, destination, renderer, clock, assets and current reviews.

~~~sh
approval=$(node -p 'require(process.argv[1]).approvalDigest' "$d/plan.json")
handoff --approve "$approval"
shasum -a 256 "$dest/plate.mp4"
cat "$dest/receipt.json"
~~~

Expect a single silent H.264 stream with square pixels, `yuv420p` chroma and 48 decoded frames. The checker verifies each timestamp, frame size and duration and rejects extra streams or decode errors. The receipt is written last. Require the approved `approvalDigest`, the planned `renderDigest`, both plan digests, passing placement and finish checks and a matching file. Compare the printed file hash with `plateSha256` before using it. Check the finish evidence and watch the actual clip in context before assembly. A finished plate cannot establish audio sync, caption readability or master delivery quality.

## Recover safely

- Exit 2 means the inputs or destination need attention. For `INVALID_OUTPUT`, check free space, permissions and the original folder before choosing a new one. Never replace a prior attempt.
- Exit 3 means the handoff was held. For `SCENE_NOT_READY`, review the upstream revisions first. Resolve `SCENE_CONFLICT` with the designer. For `CHECK_FAILED` inspect the reported frame, and for `FINISH_FAILED` check the stream, clock and decoder.
- If the scene, host, tool, asset or review changes, discard the old approval and read a fresh plan. Do not switch renderers silently.
- On interruption, failed decoding or a stale approval, leave the current cut and any uncertain scratch files alone. Inspect the destination before retrying. A plate without a complete matching receipt is unusable.
- If a reply was lost, compare the receipt with the approved plan and the actual file hash. Preserve existing attempts. Choose a fresh path and obtain a new approval only if another render is needed.
- A receipt records a completed check at a point in time. It cannot authorize a later cut. Verify it against a trusted local copy and review any newer decisions before assembly. Anyone with write access to both the evidence and the file could change both.
- Keep the handoff private. To roll back, stop using the command and select the original recipe for previews. Keep older decisions and cuts for audit.
