# Check an encoded Workshop callout

A placement preview can show that a label fits. Render a private one-shot test to see whether the selected renderer actually drew the marker, leader and lettering on the planned frames. Folio uses the local adapter and FFmpeg. It never registers a cut or changes tool qualification.

## What this proves

Run `studio prove-look` only when you want to launch a local test render. The [placement preview](look-placement.md) remains read-only. The host inventory selects reading material. The operator chooses whether to run the test. Each invocation renders a fresh silent H.264 plate, checks it and removes the temporary copy. The command never installs tools, executes a scene from the project or requests a production render.

~~~mermaid
flowchart TD
    A[Check preview digest] --> B[Stage verified copies]
    B --> C{Requested tool}
    C -->|Remotion| R[Use staged props]
    C -->|HyperFrames| H1[Read local layout]
    R --> D[Verify frame clock]
    H1 --> D
    D --> E[Measure every frame]
    E --> F{Inputs still match?}
    F -->|Yes| G[Return report or sheet]
    F -->|No| H[Discard proof]
~~~

A mismatch at any step stops the proof. A correct clock alone cannot prove the picture contains the callout. To keep both clips and review a renderer for planning, use the [separate Workshop qualification exercise](workshop-qualification.md). That exercise uses the [larger 1.1.0 label](look-handoff.md) for assembly. The examples below keep the original 1.0.0 geometry and timing.

## Prepare a private test

Start in the same shell after [comparing both Workshop shots](look-placement.md#compare-the-two-shots). Use the fresh v2 marker. Put FFmpeg and FFprobe on PATH. Use trusted local installations and a temporary directory outside the Studio project. No credentials are needed for this test.

Both renderers use the same limits. Use one `Axle` label with the locked Workshop teal, original v2 marker, bundled DM Sans and its original license. The request can move the anchor or change the side. Use full-size HD or Short, an integer 1–60 fps and at most 60 frames. Leave one clear frame before and after at least two visible frames. The label, marker and line are drawn as a group from the frozen coordinates. Edit the request and preview it again to change the placement.

Define this helper once. You can then run either shot independently with the corresponding renderer installed.

~~~sh
proof() {
  pin=$(node -p 'require(process.argv[1]).previewDigest' "$3") || return 1
  studio prove-look "$p" "$1" --target scene/axle \
    --request "$2" --host examples/skills/timing-host.json \
    --preview "$pin" "$4"
}
~~~

## Prove the wide shot

Gears selects the [Remotion composition](../examples/looks/workshop.jsx). Follow [Remotion setup](renderers.md#set-up-remotion) and set `FOLIO_REMOTION_ROOT` and `FOLIO_REMOTION_BROWSER_BIN` to absolute paths for the installed runtime and its headless browser.

~~~sh
( set -C
  proof gears examples/looks/gears.json "$d/wide.json" --json > "$d/proof.json"
) &&
node -e '
  const p = require(process.argv[1])
  console.log(p.verification, p.observed.boundaries)
' "$d/proof.json"
~~~

Expect a silent 30-frame plate at 30 fps. Frames 5 and 18 should be clear. Frames 6 and 17 should show the label on the right at `[874,444,1114,516]` within one pixel. The verifier checks every frame. The result applies to this proof only.

Read the report before using the evidence. A successful test sets `verification.placement` to `passed`. Finishing stays `unverified` and qualification stays `unreviewed`. The report binds the preview and identity, adapter and runtime, composition and checker, encoded plate hash and observations to a `proofDigest`. It grants no permission to run a job or reuse the plate.

The clock check requires a single H.264 stream, exact dimensions, presentation timestamps, duration and frame count. It rejects stretched pixels and display transforms such as rotation. The picture check reads RGB pixels from each decoded frame. It measures the box and connecting line, checks the teal on each, fits the v2 marker pattern and looks for distinctive strokes in all four letters. A tolerance for compression around edges allows slight color variation. The measured edges must stay within one pixel. Other areas should show clear paper. These tests cover this drawing only. They cannot read arbitrary words or judge legibility.

## Inspect the vertical shot

The original Pulleys request selects [HyperFrames](../examples/looks/workshop.html). Use the [installed CLI](renderers.md#run-a-renderer-workflow) and its supported browser. Set `FOLIO_HYPERFRAMES_BIN` and `HYPERFRAMES_BROWSER_PATH` to their absolute executable paths. The HTML scene reads a local copy of the layout, marker and font. It selects the planned row for each requested frame.

Use the original preview from the same shell and the `proof` function above. A HyperFrames proof runs independently of Remotion. Ask for a PNG contact sheet on stdout and use a new output filename.

~~~sh
( set -C
  proof pulleys examples/looks/pulleys.json "$d/short.json" --sheet > "$d/vertical.png"
)
~~~

Open `$d/vertical.png`. Read left to right across the top row, then the bottom row. Each pair uses the same crop at original pixel size. Expect clear paper, a label left of the axle, that same side at the end of the cue, then clear paper again. For a moving point the second pair follows its last position. The expected label box is `[636,764,876,836]`. Inspect the result at phone size and normal speed before making an editorial decision. The sheet alone cannot establish motion quality.

To get the wide sheet, repeat the first proof with `--sheet` in place of `--json` and redirect to a new PNG. To measure the vertical layout, use `--json` with a fresh JSON destination. Keep the sheets and reports private. Each run is independent.

## Check the same shot with both tools

Change only the picture choice in a copy. Run the wide proof above first. Its preview digest belongs to Remotion. Reusing it here would return `STALE_PREVIEW`.

~~~sh
( set -C
  node -e '
    const r = require("./examples/looks/gears.json")
    r.picture = "hyperframes"
    console.log(JSON.stringify(r))
  ' > "$d/alternate.json" &&
  preview gears "$d/alternate.json" > "$d/alternate-plan.json" &&
  proof gears "$d/alternate.json" "$d/alternate-plan.json" --json > "$d/alternate-proof.json"
) &&
node -e '
  for (const file of process.argv.slice(1)) {
    const p = require(file)
    console.log(p.picture, p.observed.fps,
      p.observed.boundaries.map(b => [b.frame, b.box ?? "clear"]))
  }
' "$d/proof.json" "$d/alternate-proof.json"
~~~

Expect the same 30 fps clock and visible bounds within one pixel on both paths. Each report names the requested renderer and binds its own scene, environment and observations. Encoded files can differ. A successful proof for one renderer gives no credit to the other.

## Recovery

Exit 0 returns the report or PNG on stdout. Exit 2 reports invalid inputs on stderr. Exit 3 returns a blocker with no successful proof digest. With `--sheet`, blockers go to stderr so error text stays out of the image. Discard any incomplete redirected file after failure. Always write to a fresh destination.

| Blocker | Recovery |
| --- | --- |
| `STALE_PREVIEW` | Check the current folder, shot, assets, host and request. Regenerate the preview and inspect it before retrying. |
| `UNSUPPORTED_PROOF` | Check the Workshop limits and explicit picture choice. The command never switches tools for you. |
| `PROOF_UNAVAILABLE` or `RENDER_FAILED` | Verify the selected runtime, installed headless browser, FFmpeg and FFprobe. A missing tool blocks only that path. The adapter has a 90-second limit. |
| `CHECK_FAILED` | Check cue boundaries, the reported frame if available, the exact stream clock and the local decoder. A tiny duration discrepancy can invalidate an otherwise playable MP4. |
| `STAGING_FAILED` or `CLEANUP_FAILED` | Check space, permissions and the private `folio-look-` directory in the system temporary folder. Folio keeps the folder if the plate appears before handoff, changes during verification or the adapter cannot confirm shutdown. Check ownership and stop any writers before removing abandoned files. |
| `PROOF_CANCELLED` | Allow the adapter and decoder to stop. Recheck the project before running a fresh proof. |

Use trusted local tools. HyperFrames serves staged files on loopback. Folio disables its automatic updates, optional installs, telemetry and unrelated browser cleanup for this proof. This is a local render without network sandboxing.

On POSIX, a cancellation or timeout gives Remotion or HyperFrames up to three seconds to close Chromium before forcing the adapter group to stop. Helpers in that group are stopped even if the adapter exits early. If Chromium is still writing its temporary profile, Folio checks folder ownership before each of up to three cleanup retries. A running FFprobe check may take up to 15 seconds to return. An abrupt host exit, a very early browser launch or a detached child on Windows can still leave a browser or temporary files behind. Check for them before retrying. Existing cuts and source files stay in place.

Changes to cancellation in the shared adapter can make earlier [timing](skill-qualification.md#recover-a-blocked-plan) and [Blender](blender-qualification.md) evidence stale. Keep the previous records. Repeat the appropriate operation and its independent review when needed. Stopping use of `prove-look` requires no project migration.
