# 04 · Reuse a visual treatment across shots and tools

**Accepted · read-only placement first.** [Decision #4](https://github.com/akshanshbhatt/folio/pull/4) starts with a [Workshop preview](../look-placement.md) so a designer can catch a collision before paying for a render. The planner covers 04-A through C. The [Remotion and HyperFrames proofs](../look-proof.md) exercise the Workshop portion of 04-D and E independently. [Workshop qualification](../workshop-qualification.md) adds reviewed planning and the 04-F checklist. The [assembly handoff](../look-handoff.md) adds readable labels, an independently reviewed finish check and a local plate with a receipt. Editorial decisions remain with the operator. Studio jobs and concurrent cut registration remain open.

## Business case

A series producer pays twice when a good treatment exists only inside an old composition. An artist reconstructs it for the next episode, then a reviewer rediscovers its exceptions on a phone. A recipe should preserve the choices that define the look and leave room for a different subject, aspect ratio or artist.

**Decision.** Prioritize one reusable treatment and two equivalent ways to author it. Start with a technical drawing. It has measurable geometry, timing and label constraints. Defer a marketplace, automatic style extraction, 3D occlusion and a general layout editor until creators can reproduce this simple case.

### What success looks like

- As an art director, I can say which controls another editor may change and which values come from the series. I can change one scene without changing its sibling.
- As a motion designer, I can see why an available tool can or cannot produce this shot before spending render time. I can keep my chosen tool or take a manual handoff.
- As a reviewer, I can identify the asset, rule and source of a placement, inspect failures by frame and compare a new version with a previously accepted one.

Run a paired pilot on the same machine with the same approved assets. First recreate a second shot from the first composition by hand. Then let another editor start from the recipe. Swap order on a second pair. Record preparation minutes to first acceptable proof, hand adjustments, rejected labels and render time separately in a local worksheet. Report both attempts, including failures. The proposed gate is fewer repeated edits, no increase in preparation time, zero covered captions and no edits to the approved source. If it costs more to maintain the second renderer than it saves, release only the qualified path and record the gap. No usage figures are assumed.

## Established practice and tradeoffs

- [Adobe Motion Graphics templates](https://helpx.adobe.com/after-effects/desktop/motion-graphics/work-with-motion-graphics-templates/creating-motion-graphics-templates.html) let authors expose a subset of editable properties. Folio should expose named controls with constraints and keep implementation files under the artist's control. Copying a whole composition per shot makes fixes hard to propagate.
- The [Design Tokens Community Group format](https://www.designtokens.org/tr/2025.10/format/) separates typed values and references. Resolve semantic names such as the label ink and typeface through the project's existing identity. A recipe may map these names to renderer inputs. This is a design precedent, with no claim of format conformance.
- [MapLibre's variable anchors](https://maplibre.org/maplibre-style-spec/layers/#text-variable-anchor) let a label try several positions in order. Borrow ordered candidates and collision tests. For a moving picture, choose a position valid over the whole visible interval to avoid flicker. Our directions name the side of the subject, so an adapter may need to invert a text anchor convention.

Folio already has [world and screen transforms](../motion-scene.md), [measured cues](../cue-direction.md) and [declared per-shot renderers](../../src/scene-renderers.mjs). Keep those mechanisms. A single export preset cannot describe a moving anchor, and a generic prompt cannot enforce protected areas. A universal scene language would also discard useful tool-specific controls.

The [existing identity preview](../studio-identity.md) already selects the rules and files, but leaves every position to the artist. Copying an existing scene preserves the drawing at its original size and adds another place to correct it. A read-only layout pass can reuse the identity and report a bad frame before rendering. Its cost is maintaining a predictable text measurement and collision rule for each supported drawing style. Revisit that cost after the paired pilot.

## A concrete walkthrough

The Workshop series has two videos, `gears` at 1920 × 1080 and `pulleys` at 1080 × 1920. Both use the same technical drawing, axle marker revision v2 and type role. The pilot uses [Remotion for the wide shot](../look-proof.md#prove-the-wide-shot) and [HyperFrames for the Short](../look-proof.md#inspect-the-vertical-shot). Verify both using FFmpeg. The second subject is near the right edge. The designer wants the label to stay legible and to point to the same part throughout the move.

~~~mermaid
flowchart TD
    A[Read allowed sides] --> B[Test each full cue]
    B --> C{Any fit?}
    C -->|Yes| D[First fit]
    C -->|No| E[Block cue]
~~~

Try right, then left, then above in the Workshop order. Each fit test covers every visible frame. The Short changes sides because of its available space. A different Short could use the right side. For a deliberate exception, the designer can choose above for just this shot. A manually chosen position that hides a caption goes back to the designer.

## Engineering contract

### One input, two possible implementations

Add a versioned, declarative recipe file under a trusted recipe root. Ship the neutral pilot separately from private project recipes. Lookup uses an explicit source plus ID and exact version, with a digest of the validated content. Reject a duplicate identity within a root. Require an explicit choice if two roots offer the same ID. No path, URL, script or command is executable from this record.

~~~json
{
  "schemaVersion": 1,
  "id": "technical-drawing",
  "version": "1.0.0",
  "stage": "scenes",
  "skills": ["folio-label-placement"],
  "checks": ["folio-cut-check"],
  "toolPaths": [
    {"picture": "remotion", "finish": "ffmpeg"},
    {"picture": "hyperframes", "finish": "ffmpeg"}
  ],
  "slots": {"marker": "axle-marker"},
  "controls": {
    "ink": {"from": "theme.accent"},
    "face": {"from": "label.face"},
    "order": {"from": "callout.order"}
  },
  "placement": {
    "gap": 24,
    "inset": 54,
    "captionBand": 0.18,
    "minType": 42,
    "markerSize": 36,
    "leaderWidth": 2,
    "labelWidth": 240,
    "labelHeight": 72,
    "padding": 8
  }
}
~~~

This is the [bundled Workshop recipe](../../examples/looks/technical-drawing.json). The 1.0.0 example names the same [finish method](../../skills/folio-cut-check/SKILL.md) used for the larger 1.1.0 label. Its slot names an asset ID, never the bytes or revision. The public pilot uses the redistributable Workshop marker. All scalar distances are design pixels at a short edge of 1080. The band is a fraction of frame height. Validate the schema and reject unknown fields, unsupported versions, nonfinite or negative dimensions, an empty order, missing bindings or an invalid fraction. Require positive type size and a nonempty usable rectangle.

### Read-only pilot for 04-A through C

Start with the [two fresh Workshop videos](../studio-identity.md#try-two-videos) before the [later v3 exercise](../studio-identity-handoff.md). Use the [series defaults](../../examples/identity/series.json), bundled marker and registered face. The editor supplies one shot request and the host selects a trusted recipe. Follow the [setup and recovery walkthrough](../look-placement.md) to create the project and run this command.

~~~sh
node src/cli.mjs studio look "$p" gears \
  --target scene/axle \
  --request examples/looks/gears.json \
  --host examples/skills/timing-host.json \
  --json
~~~

Repeat for `pulleys` with its request. Expect the same stamped marker and face, a different identity for each shot, and a stable side for the cue. To test a clash, reserve the right box on frame 12 of Gears. The explanation should point to that frame and show the left choice across all twelve frames. Remove that reservation to recover the original result. This inspection writes no files.

Only the host selects the recipe source. A shot may name an ID and exact version, never a filesystem path or executable. Keep the pilot to the single bundled recipe until a second trusted root is needed. A request for Gears could use this complete record. The caption is an example of a protected box on a single frame. Inspect the output for the full interval.

~~~json
{
  "schemaVersion": 1,
  "recipe": {"id":"technical-drawing","version":"1.0.0"},
  "picture": "remotion",
  "fps": 30,
  "frames": 30,
  "scale": 1,
  "labels": [{
    "id": "axle",
    "text": "Axle",
    "startFrame": 6,
    "endFrame": 18,
    "priority": 1,
    "anchor": [850,480]
  }],
  "obstacles": [{
    "id": "caption",
    "startFrame": 12,
    "endFrame": 13,
    "box": [300,900,1620,980]
  }]
}
~~~

For Pulleys use `hyperframes`, point `[900,800]` and no additional obstacles. A moving anchor supplies `anchors`, one projected point per visible frame in order, in place of `anchor`. A manual `side` belongs to one label. Take dimensions from the selected Studio video and accept a full or half size preview. Reject unknown keys, repeated JSON keys, duplicate IDs, non-finite coordinates, incomplete samples and intervals outside the shot. Bound work before allocating frame arrays. For the pilot allow up to 1 MiB per request, 32 labels, 64 obstacles, 3,600 shot frames and 8,192 visible label samples in total. Stop with a repair hint when any limit is exceeded.

- Resolve the current designer view with [`resolveIdentity`](../../src/studio-identity.mjs) using the video and shot IDs. An unbound video or a valid identity without a look returns `null` with exit 0. A selected but unknown recipe blocks. Validate the one authorized marker SVG and one matching TTF with their dependencies. Bind the exact variants, revisions and byte stamps selected by identity. Reject a missing, ambiguous, redirected or inaccessible asset. For Workshop, the ink is the locked `theme.accent`. Use `label.face` and `callout.order` as supplied. A manual side must appear in the order and may narrow an unlocked choice for one cue. If the order is locked, use the full sequence without forcing a side. Do not write defaults or bypass a lock.
- Use the [version 1 placement method](../../skills/folio-label-placement/skill.json), [skill planner](../../src/skill-plan.mjs) and [host inventory](../../examples/skills/timing-host.json) to check the explicit reading path with `anchor`, `label` and `layout`. The host list allows a guide for preview. A timed reveal or a keyed slider gives no evidence of label placement. Only the separate handoff resolves `folio-cut-check` and the finish guide. Report placement rendering and finishing as unverified. No tool discovery by execution, video generation, review write, registration or network access occurs here.
- Return a versioned private preview with shot IDs, source and recipe pin, identity and reading plan digests, asset stamps, effective controls and sources, frame geometry, clock, chosen directions, frame bounds and candidate failures. Bind these to a deterministic preview digest. Keep paths, raw files, examples and unrelated notes out of the report. Recheck selection and file identity before returning success. A preview grants no permission to render or reuse a plate.
- Invalid data returns exit 2 with a repair hint. A valid request with missing requirements or no legal placement returns exit 3, a stable reason and no successful digest. Give a cue ID, candidate, zero-based frame and obstacle ID when available. Suppress partial placements. Keep the previous plan and cut intact. Fix the offending input and re-read the selection before trying again.

### Guided rendering after the preview

The local plate uses the [qualification rules](03-skill-repertoire.md#tool-guides-and-qualification). The [Studio handoff](https://github.com/akshanshbhatt/folio/pull/5) covers the later job and registration boundary.

1. Resolve the designer's role for the bound shot using `resolveIdentity` from 02. Read `look.id`, the asset selection, the control values and their sources. Follow existing per-key inheritance and locks. An allowed shot edit changes the relevant scoped decision. The recipe cannot overwrite a locked value. If no look is selected, leave the current render route alone.
2. Call `resolveLook` with the recipe, identity, selected tool path, trusted inventory, declared shot implementations, frame geometry and resolved cues. A draft without timing or geometry may display intended rules with placement pending. A render requires both. Use `resolveSkills` from 01 and guides from 03 for the selected path. Combine explicit stage skills with the recipe’s skills. Resolve placement with the anchor, label and layout roles and the picture choice. Resolve checks separately with the finish choice. Preflight the declared plate output as a required input contract, then verify that the actual plate exists before running the check. A missing check capability blocks a guided render up front. Pin the planned check inputs as a contract and record its separate resolved plan once the plate exists. A tool path requires **all** its capabilities. The two paths are alternatives. A guide describes usage. The host still verifies the installed tools and the shot's actual renderer source, required controls and asset formats.
3. Honor a valid explicit selection. Otherwise offer compatible paths in declared order, preserving the saved renderer when possible. If an explicit choice is unavailable, show alternatives and the missing requirement. Never install software, send media or substitute a renderer silently. Manual export remains available with its inputs and checks listed.
4. For a complete render request, return either a blocked result with stable reasons, shot and offending inputs, or a private plan with recipe pin, `identityDigest`, the placement `planDigest` and the finish check input contract, selected path, implementation hashes, applied controls, placements by cue and the reason for each choice. Bind the plan to the stage revision and cue clock. Compute `renderDigest` over the effective drawing inputs, selected renderer and source pins, geometry, resolved cue frames, assets and layout using recursively sorted JSON keys and preserved array order. Keep explanatory text and unrelated guides out of the picture cache key.

~~~mermaid
stateDiagram-v2
    [*] --> Preview
    Preview --> Blocked : Conflict
    Preview --> Approved : Owner permits
    Approved --> Staged : Render
    Staged --> Blocked : Drift or failure
    Staged --> Verified : Check frames
    Verified --> [*]
~~~

A preview never advances to rendering on its own. A conflict stops the job and leaves the previous cut active. After normal render authorization, the selected adapter consumes the frozen plan. The checker compares its reported bounds with the plan and inspects the encoded result. A matching manifest alone cannot establish that the label was visible.

### Placement and timing

Use top-left coordinates with positive y down. Input points and rectangles are in full Studio video pixels after the camera transform. Frame numbers start at zero. Count the start frame but exclude the end frame. Include the left and top edges of a box and exclude the right and bottom edges. A box is `[left,top,right,bottom]`. Two edges that just touch do not overlap. Sort manual placements first, then automatic ones. Within each group use descending integer priority then ascending ASCII ID. Earlier accepted locations reserve their space only while visible.

1. Multiply each design distance by the full short edge divided by 1080. Apply the preview scale to all positions and distances once. Require integer output dimensions. Reserve an inset on every side and the bottom caption band, using the tighter bottom limit. Round final edges to the nearest pixel with halves toward positive infinity. Round the usable frame inward. Round the edges of protected boxes outward. Test the actual rounded bounds. Reject collapsed shapes.
2. Center the marker in a 36 × 36 box on the projected point. This is its displayed size, independent of the [96 × 96 SVG canvas](../../examples/identity/marker.svg). Right and left labels center vertically on the point. Above centers horizontally. Measure the 24 px gap from the point to the nearest edge of the label. Connect the marker rim to that edge with an axis-aligned 2 px leader. Exempt only the object's own joins. Require the complete marker, leader and box to be inside the usable area and clear of other reservations.
3. For 1.0.0 keep a fixed 240 × 72 label box in design units. This specifies the container separately from the measured glyph width. Check shaped text at the target size with the approved face, type size at least 42 design pixels and 8 design pixels of padding. Include outlines in the occupied bounds if the renderer adds them. For the first proof use the bundled DM Sans TTF with the known Workshop lettering. Refuse unsupported faces or glyphs instead of falling back to system fonts. Do not shrink type or truncate text to rescue an invalid layout.
4. For each candidate, visit the visible frames in order. A direction must pass the whole interval. The label can follow its anchor but must never flip sides within a cue. On a tie, check the frame boundary and band first, then reservations in stable ID order. Keep the first failure per rejected side even if a later side succeeds. A manual choice gets one attempt. If all attempts fail, report a blocked preview. A designer can move an obstruction, reframe or split the cue. Greedy placement may miss a legal global rearrangement.

**Original 1.0.0 fixture.** At 30 fps the label is visible on frames 6 through 17. The Short's right edge would reach 1164, past its usable limit of 1026. A manual above override puts the bottom at 776.

![At the same scale, the axle label fits on the right in Gears. In Pulleys the dashed right option extends 138 pixels past the safe limit. The left option fits.](../diagrams/workshop-callout-bounds.svg)

Both crops use full-size coordinates. The solid boxes show the chosen side. Hatching marks the part outside the safe area. These are layout diagrams. The renderer proof must still verify the actual type and marker.

| Shot and choice | Full size box | Half size box |
| --- | --- | --- |
| Gears, right | 874, 444, 1114, 516 | 437, 222, 557, 258 |
| Pulleys, left | 636, 764, 876, 836 | 318, 382, 438, 418 |
| Pulleys, above | 780, 704, 1020, 776 | 390, 352, 510, 388 |

For 04-C, put a box at `[950,460,990,500]` on frame 12 of Gears only. The label must stay left even on frame 6. Add boxes at `[690,460,730,500]` and `[830,400,870,430]` on that frame to block the remaining sides. A protected box across just the leader, such as `[869,479,873,481]`, also rejects right.

### Qualification for Workshop planning

For phone playback the original wide cue had about five pixels of letter height at a 350 px display width and held for only 0.4 seconds. The [1.1.0 recipe](../../examples/looks/technical-drawing-readable.json) fixes the box at 272 × 120 design pixels with 12 px padding and 96 px type. Keep the same marker and protected areas. Show the word for 36 frames in a 48-frame plate at 30 fps. Check frames 5, 6, 41 and 42 and the intervening motion. Earlier decisions stay readable but cannot qualify this version. A readable layout still requires an editor’s judgment.

Review the [placement method](../../skills/folio-label-placement/skill.v2.json) independently of the picture tool. For each renderer, run `workshop-callout` on a fresh copy of the v2 fixtures. Gears holds its right-side label. In Pulleys the anchor moves from [900, 800] to [867, 822] in equal steps across frames 6–17, then holds through frame 41. Verify both encodes against the known layout and record the exact video hashes. A one-shot proof or a timed flash cannot qualify this path.

The editor watches both unaltered clips at phone size and normal speed, judging legibility, timing and stability separately. A missing check, exception or changed file blocks approval. A successful review binds the operation, proof, checklist and guide pin in the host’s existing decision history. A new plan also requires the reviewed method, an allowed tool and a matching installation. It grants no permission to dispatch. Keep the [private evidence and recovery steps](../workshop-qualification.md#recover-safely) separate from project files.

### Checked local assembly input

The Workshop proof passes the frozen layout as props to the [Remotion composition](../../examples/looks/workshop.jsx) and as a staged JSON file to the [HyperFrames composition](../../examples/looks/workshop.html). Both use the same cue clock. Neither guide supplies executable source.

The [operator walkthrough](../look-handoff.md) covers a single full-size Axle cue. Resolve the placement and [FFmpeg check](../finish-qualification.md) with a shared private history. Review each method and operation independently. A development render and a production render have different plan identities for Remotion. A compatible saved scene and its upstream revisions must be ready and current. New shots start at revision zero. Refuse to override a saved renderer or any custom shot implementation.

The operator approves the proposed digest for one project, video, shot, revision chain, profile and destination. Bind the placement and finish plans and the plate contract to this approval. Changing a review or moving the destination should require a new approval without changing the drawing digest. Reserve the private folder exclusively, stage verified source and dependency bytes, check every decoded frame, resolve the finish plan again with the plate present and strictly decode one silent square-pixel H.264 stream. Require the declared dimensions, constant clock, exact count and 4:2:0 pixel format. Bind both results to the file hash. Recheck the inputs before publishing the receipt last. A partial folder is never eligible for assembly.

### Later Studio handoff

Keep recordings, duration, caption timing and frame count fixed when switching paths.

Log the candidate decision and frame IDs locally. Recheck source pins at job start and before registration. On drift, cancellation, malformed output or a missing required check, discard only the new temporary output. Retain the last good cut and the artist's original source. Studio in 05 receives a redacted explanation. A renderer without geometry reporting can supply a manual proof with an explicit human check, never an automated pass.

### Failure modes and recovery

Use the [failure review](../development/failure-modes.md) before each slice. A preview is local and disposable. The separate proof command recomputes the layout before rendering. It stages only the approved Workshop inputs and verifies the result without registering it. A separate approval is required for an assembly plate. Production jobs never consume the preview.

| Case and consequence | Safe response and evidence to require |
| --- | --- |
| 04-A · A missing binding, ambiguous file, stale shot, lock conflict or substituted asset gives a plausible but wrong look. | Reject the selection with the affected ID. The designer checks permissions and revisions and repeats the read. Verify unchanged inputs, saved cut and sibling shot. |
| 04-B · Wrong scale, font fallback, incomplete tracking or bad rounding clips a label. | Stop on unsupported measurements. Check corners, joins, lettering and interval endpoints in both sizes. The tool owner must verify additional fonts and scripts before supporting them. |
| 04-C · A brief collision, manual clash or excessive request causes flicker or a stalled preview. | Report the blocked candidate and frame or the exceeded limit. Test a one-frame obstruction, exact edge contact, ordering ties and limit boundaries. The editor decides whether to split the shot. |
| 04-D · Missing checks or an adapter that ignores the approved layout could produce a misleading pass. | Block guided rendering. The renderer maintainer compares the encoded picture with the expected geometry and requalifies that path independently. |
| 04-E · Interrupted work, drift or concurrent registration could replace the wrong cut or expose assets. | Recheck pins and expected base, publish only verified output and keep prior receipts. Reconcile an unknown registration result before retrying. Test cancellation, stale base and late asset replacement before dispatch. |
| 04-E · Lost reply, a late withdrawal or another writer may leave ambiguous files. | The operator compares the receipt, trusted approval and actual file hash before assembly. Preserve any incomplete attempts. Review a fresh plan for a new output path. |
| 04-F · Geometric success can still leave unreadable text or distracting motion. | Require the editor's review at phone size and normal speed. Record exceptions separately. No automatic promotion follows a preview. |

Keep path-bearing inputs, observations and recipes local. The operator owns the project, host inventory and any future render permission. Do not copy a recipe, teaching example, source paths, executable settings or unrelated identity fields into browser or agent responses. No new service, dependency, paid account or telemetry is required for the preview.

## Documentation and acceptance plan

Write the two-shot walkthrough and the failure messages first. Use synthetic art, the existing [renderer exercises](../renderers.md) and a new isolated Workshop fixture. Each row starts with a failing test. Run the existing renderer tests for regression coverage.

| ID | First test and expected evidence | Documentation to prove |
| --- | --- | --- |
| 04-A | [Recipe tests](../../tests/look-recipes.test.mjs) check the bindings. [Studio tests](../../tests/studio-look.test.mjs) reject a missing marker or locked control override before rendering. Unbound returns null. Unknown selected recipe blocks. No project or sibling edits. | Recipe reference and corrective messages |
| 04-B | `look-placement.test.mjs` reproduces all three boxes, checks a moving point and manual above placement, and repeats at half scale. | Wide and Short walkthrough |
| 04-C | In the same suite block the right side only at frame 12. Use left for the full cue. Block all sides and assert obstacle IDs, frame numbers and unchanged type size. | Collision recovery guide |
| 04-D | [Renderer tests](../../tests/look-renderers.test.mjs) check both paths with the same clock. Decode frames 5, 6, 17 and 18. Detect the marker only on 6 and 17 among those samples, with bounds within one output pixel of the fixture. | [Adapter guide and decoded contact sheet](../look-proof.md) |
| 04-E | Replace a font after planning, cancel an encode and try an undeclared renderer. Assert no new active cut or changed source bytes. | [Retry and rollback procedure](../look-handoff.md#recover-safely) |
| 04-D/E | [Finish tests](../../tests/skill-finish.test.mjs) require a complete decode and exact rejections for wrong count and chroma. [Handoff tests](../../tests/look-handoff.test.mjs) block unreviewed tools, stale upstream work, competing writers and late withdrawal. | [Approve and inspect the receipt](../look-handoff.md#make-the-plate) |
| 04-F | Review both aspect ratios at phone size and normal speed. Record legibility, cue timing and any visible jumping separately from geometry results. | [Human review checklist](../workshop-qualification.md#watch-at-phone-size) and [decision tests](../../tests/workshop-qualification.test.mjs) |

Ship a read-only planner first. Next qualify a single renderer, then compare the second. Work through 04-D and E on each path and record 04-F separately. Keep qualification per path and record unavailable binaries as unverified. Save a new recipe version for changes. Reverting selects an earlier compatible pin for new work. Existing cuts keep their receipts. Before expanding, decide whether to support multiple language layouts per shot and whether the real pilot warrants a more expensive collision solver.
