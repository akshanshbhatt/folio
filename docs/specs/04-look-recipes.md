# 04 · Reuse a visual treatment across shots and tools

**Proposal for implementation.** A creator can choose a look, see what it requires and move a callout for one shot. This proposal adds a recipe format and a placement planner. The examples describe future behavior. They do not install a renderer or run a job.

## Business case

A series producer pays twice when a good treatment exists only inside an old composition. An artist reconstructs it for the next episode, then a reviewer rediscovers its exceptions on a phone. A recipe should preserve the choices that define the look and leave room for a different subject, aspect ratio or artist.

**Decision requested.** Prioritize one reusable treatment and two equivalent ways to author it. Start with a technical drawing. It has measurable geometry, timing and label constraints. Defer a marketplace, automatic style extraction, 3D occlusion and a general layout editor until creators can reproduce this simple case.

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

## A concrete walkthrough

The proposed Workshop series has two videos, `gears` at 1920 × 1080 and `pulleys` at 1080 × 1920. Both use the same technical drawing, axle marker revision v2 and type role. For the pilot choose Remotion for the wide shot and HyperFrames for the Short. Verify both using FFmpeg. The second subject is near the right edge. The designer wants the label to stay legible and to point to the same part throughout the move.

~~~mermaid
flowchart TD
    A[Axle label] --> B{Right fits?}
    B -->|Yes| C[Use right]
    B -->|No| D{Left fits?}
    D -->|Yes| E[Use left]
    D -->|No| F{Above fits?}
    F -->|Yes| G[Use above]
    F -->|No| H[Flag]
~~~

Each fit test covers every visible frame. The Short changes sides because of its available space. A different Short could use the right side. For a deliberate exception, the designer can choose above for just this shot. A manually chosen position that hides a caption goes back to the designer.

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
    "ink": {"from": "label.ink"},
    "face": {"from": "label.face"},
    "order": {"from": "callout.order"}
  },
  "placement": {
    "gap": 24,
    "inset": 54,
    "captionBand": 0.18,
    "minType": 42
  }
}
~~~

This is a proposed project recipe. Its slot names an asset ID, never the bytes or revision. The public equivalent must use a redistributable fixture or an unbound slot. All scalar distances are design pixels at a short edge of 1080. The band is a fraction of frame height. Validate the schema and reject unknown fields, unsupported versions, nonfinite or negative dimensions, an empty order, missing bindings or an invalid fraction. Require positive type size and a nonempty usable rectangle.

1. Resolve the designer's role for the bound shot using `resolveIdentity` from 02. Read `look.id`, the asset selection, the control values and their sources. Follow existing per-key inheritance and locks. An allowed shot edit changes the relevant scoped decision. The recipe cannot overwrite a locked value. If no look is selected, leave the current render route alone.
2. Call `resolveLook` with the recipe, identity, selected tool path, trusted inventory, declared shot implementations, frame geometry and resolved cues. A draft without timing or geometry may display intended rules with placement pending. A render requires both. Use `resolveSkills` from 01 and guides from 03 for the selected path. Combine explicit stage skills with the recipe’s skills. Resolve placement with the anchor, label and layout roles and the picture choice. Resolve checks separately with the finish choice. Preflight the declared plate output as a required input contract, then verify that the actual plate exists before running the check. A missing check capability blocks a guided render up front. Pin the planned check inputs as a contract and record its separate resolved plan once the plate exists. A tool path requires **all** its capabilities. The two paths are alternatives. A guide describes usage. The host still verifies the installed tools and the shot's actual renderer source, required controls and asset formats.
3. Honor a valid explicit selection. Otherwise offer compatible paths in declared order, preserving the saved renderer when possible. If an explicit choice is unavailable, show alternatives and the missing requirement. Never install software, send media or substitute a renderer silently. Manual export remains available with its inputs and checks listed.
4. For a complete render request, return either a blocked result with stable reasons, shot and offending inputs, or a private plan with recipe pin, `identityDigest`, both skill plans and their `planDigest` values, selected path, implementation hashes, applied controls, placements by cue and the reason for each choice. Bind the plan to the stage revision and cue clock. Compute `renderDigest` over the effective drawing inputs, selected renderer and source pins, geometry, resolved cue frames, assets and layout using recursively sorted JSON keys and preserved array order. Keep explanatory text and unrelated guides out of the picture cache key.

~~~mermaid
sequenceDiagram
    participant P as Planner
    participant R as Renderer
    P->>P: Bind assets and cues
    P->>R: Approved plan
    R-->>P: Plate and bounds
    P->>P: Verify frames
~~~

Planning ends before execution. After normal render authorization, the selected adapter consumes the frozen plan. The checker compares its reported bounds with the plan and inspects the encoded result. A matching manifest alone cannot establish that the label was visible.

### Placement and timing

Use a top-left origin with positive y down. Obtain the subject point after the camera transform at each output frame in the half-open cue interval. Keep marker and label size in screen space. Measure the real shaped text with the registered font, padding and outline. Missing glyphs or a missing typeface require an explicit replacement. Include other protected captions, logos and masks in addition to the reserved bottom band.

Place manual positions first, then required labels by descending priority and stable ID. At each priority use the first candidate that works throughout the interval. Reject a box outside the inset, a collision with another reserved box, or a leader crossing protected material. The marker's own anchor is exempt from its leader test. Return the first failing frame and obstacle per candidate if none fits. Do not silently reduce type, hide evidence or move a fixed label. A designer can split the cue or reframe. The first version uses a deterministic greedy search and reports unresolved conflicts even if a global rearrangement might succeed.

**Worked fixture.** At 30 fps the label runs on frames 6 through 17. A 240 × 72 box centered vertically on a stationary point at (850, 480) in `gears` starts at x = 874 on the right. At (900, 800) in `pulleys` its right edge would reach 1164, past the usable limit of 1026. On the left it spans 636–876. An above override centers it at x = 900 with its bottom at y = 776. Check the marker and leader separately. At half resolution, scale every distance by one half before rounding final edges.

### Rendering, failure and recovery

Extend the existing plate handoff with a validated, read-only layout input. A Remotion implementation can consume props. A HyperFrames composition can read a staged data asset. Neither guide supplies executable source. Stage only authorized representations with their dependencies and verify their hashes. Keep recordings, duration, caption timing and frame count fixed when switching paths.

Log the candidate decision and frame IDs locally. Recheck source pins at job start and before registration. On drift, cancellation, malformed output or a missing required check, discard only the new temporary output. Retain the last good cut and the artist's original source. Studio in 05 receives a redacted explanation. A renderer without geometry reporting can supply a manual proof with an explicit human check, never an automated pass.

## Documentation and acceptance plan

Write the two-shot walkthrough and the failure messages first. Use synthetic art, the existing [renderer exercises](../renderers.md) and a new isolated Workshop fixture. Each row starts with a failing test in the named future suite. Run the existing renderer tests for regression coverage.

| ID | First test and expected evidence | Documentation to prove |
| --- | --- | --- |
| 04-A | `look-recipes.test.mjs` rejects a missing marker or locked control override before a process starts. A project with no recipe takes its old path. | Recipe reference and corrective messages |
| 04-B | `look-placement.test.mjs` reproduces both boxes above, checks a manual above placement, and repeats at half scale. | Wide and Short walkthrough |
| 04-C | Block the right side only at frame 12. Use left for the full cue. Block all sides and assert obstacle IDs, frame numbers and unchanged type size. | Collision recovery guide |
| 04-D | `look-renderers.test.mjs` checks both paths with the same clock. Decode frames 5, 6, 17 and 18. Detect the marker only on 6 and 17 among those samples, with bounds within one output pixel of the fixture. | Adapter guide and decoded contact sheet |
| 04-E | Replace a font after planning, cancel an encode and try an undeclared renderer. Assert no new active cut or changed source bytes. | Retry and rollback procedure |
| 04-F | Review both aspect ratios at phone size and normal speed. Record legibility, cue timing and any visible jumping separately from geometry results. | Human review checklist |

Ship a read-only planner first. Next qualify a single renderer, then compare the second. Keep qualification per path and record unavailable binaries as unverified. Save a new recipe version for changes. Reverting selects an earlier compatible pin for new work. Existing cuts keep their receipts. Before expanding, decide whether to support multiple language layouts per shot and whether the real pilot warrants a more expensive collision solver.
