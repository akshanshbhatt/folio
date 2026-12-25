# 03 · Production skills and tool guides

**Proposal for implementation.** This standard governs how to add and test individual production skills. The creative repertoire will grow through separate additions.

## Business case

An instruction to put a label on the right might work on a widescreen gear diagram and clip the same label on a vertical pulley diagram. A large handbook leaves each recipient to decide which advice applies today.

Folio already offers [worked motion exercises](../motion-recipes/principles.md), [renderer contracts](../renderers.md) and [two standalone skill packages](../chatgpt-video-skills.md). Shared methods cut repeated briefing. A tested tool guide saves each new designer from rediscovering how to stage the same fonts, assets and cues.

### User stories and success criteria

- A producer starting from any [Studio stage](../../src/studio.mjs) can see what the team has documented, what needs a human and which capabilities are still missing.
- A designer can switch picture tools for a new format while preserving an approved visual rule.
- A file-capable agent can look up a small input and its expected result without receiving a whole example film. A reviewer can judge the work without seeing teaching material in Studio.
- A maintainer can retire stale advice without editing every skill that uses that tool.

**Pilot targets** Account for all ten stages in the coverage report, including gaps. Require a checked example for every registered skill, a test record for every qualified tool operation and zero example content in browser responses. Both Workshop assignments must preserve the designated marker and pass placement checks on their selected tools. Count reader lookups, corrective edits and abandoned tool paths during the pilot. Record failures separately.

**Boundaries** Proposal 01 owns traversal. Identity, look computation, dispatch and continuity checks belong to 02, 04, 05 and 06 respectively. This standard sets no mandatory skill count, chooses no final style and installs no software.

## Organize by the creative decision

[Diátaxis how-to guidance](https://diataxis.fr/how-to-guides/) organizes instructions around the job a reader needs to complete. Its [reference guidance](https://diataxis.fr/reference/) keeps technical facts concise and easy to consult. Teach **place a callout** once. Record the renderer-specific coordinate system, asset binding and output checks in a reusable tool guide. A separate skill for every combination of tool, format and brand would repeat the same design decisions and multiply fixes.

Choose a task, read its method and follow the selected tool guide. The example is optional reading.

```mermaid
flowchart TD
  A[Stage or scene] --> B[Choose a task]
  B --> C[Read the skill]
  C -. optional .-> D[Small example]
  C --> E[Selected tool guide]
  E --> F[Check the result]
```

### Coverage map

These candidates can share skills across stages. Existing dependencies and approvals remain in effect.

| Stage | Candidate task | Small observable result |
| --- | --- | --- |
| Topic `idea` | Frame a question and check feasibility | A question paired with one possible visual demonstration |
| Story `story` | Connect evidence to the payoff | One beat traces a claim to a source and its limitation |
| Script `script` | Write a speakable cue | A short line identifies the word that starts a reveal |
| Visual ideas `visuals` | Block the picture and choose assets | A sketch identifies the focal object and caption reserve |
| Scenes `scenes` | Stage motion and place a label | A measured label box clears the axle and captions |
| Audio `audio` | Align a recording and plan a sound cue | A selected word has a measured onset and take ID |
| Assembly `assembly` | Join picture, audio and captions | The reveal is visible on the intended frame |
| Final review `review` | Locate a defect and decide who can fix it | One note names the frame and affected source |
| Thumbnail `thumbnail` | Compose for a small viewing size | A reduced proof preserves the focal object and readable title |
| Release `release` | Verify the approved delivery | The chosen revision and expected files match the receipt |

For each stage, derive registered candidates from 01. Report `gap` when there are none, `draft` while examples or required reviews remain outstanding and `covered` when at least one task has passed qualification. List outstanding tasks alongside the count to avoid implying full coverage. Check the map against exported stage IDs on every change. A new stage must appear as a visible gap until someone documents it.

## Engineering contract

### Independent skills

Use the three files defined in 01. In `SKILL.md`, state the decision, positive and negative triggers, required inputs, steps, output ownership, verification and when to stop. Include a References heading linking directly to `references/example.md`. Each input or output role must match `skill.json`. Give a caller enough information to use one skill in isolation with supplied inputs. Declare a required skill only when its work is essential. Promote a distinct operation to its own skill when another caller can use and check it independently.

The [Agent Skills format](https://agentskills.io/specification) supports references loaded on demand. Make the example a required local reference for Folio authors. Aim for one screen, at most 200 words and one small data block. Use a short original fixture or a tiny excerpt of a permitted public example. Keep longer lessons in the guides. Use these headings.

| Heading | Required content |
| --- | --- |
| Input | Small, self-contained facts and units |
| Method | The one choice or transformation that matters |
| Expected result | A concrete artifact, measurement or editorial decision |
| Check | A passing observation and a change that should fail |

The proposed `folio-label-placement` reference uses a miniature canvas.

```text
Input
  Canvas width 320 px. Right limit 300 px.
  Anchor x 244 px. Gap 12 px. Label width 64 px.
  Try right then left. Vertical space is clear.
Method
  Right edge = 244 + 12 + 64 = 320 px.
  Try left because 320 exceeds 300.
Expected result
  Left edge = 244 - 12 - 64 = 168 px.
  The label occupies [168, 232) on the x axis.
Check
  Accept the 12 px gap. Reject a left edge of 190 px
  because the box would cross the anchor.
```

Keep the fixture values local to the reference. The real method in 04 uses measured bounds, protected areas and the project’s ordered choices. In Workshop, `gears` uses the right side at 1920 × 1080 and `pulleys` uses the left at 1080 × 1920. Each uses the `technical-drawing` treatment and `axle-marker` revision `v2`. A blocked placement returns a reason for editorial review.

Pair the placement skill with `folio-cut-check` in Workshop. This second skill supports `scenes` and `assembly`, consumes a rendered `plate`, emits `plate-check` and declares `"toolGuides": {"finish": ["ffmpeg"]}`. Resolve placement before rendering and the check separately once the plate exists. A thumbnail needs only the first.

### Tool guides and qualification

Store one proposed `guide.json` and `GUIDE.md` per registered tool under `skills/guides/<id>/`. Registry 01 distinguishes guide entries from skills by their explicit registration. Each guide declares exact package version, supported operation, capability, handoff type, prerequisites, evidence and limits. The sample describes one candidate operation.

```json
{
  "schemaVersion": 1,
  "id": "hyperframes",
  "version": "1.0.0",
  "operations": [{
    "id": "timed-plate",
    "capability": "picture",
    "handoff": "direct-adapter",
    "requirements": ["hyperframes", "chromium"],
    "test": "pulse-boundaries"
  }]
}
```

The `test` ID maps to a maintained test fixture. Never interpret it as a shell command. Cover setup, units, permitted assets, adapter usage, proof, recovery and human checks. A successful test records the operation, guide digest, adapter revision, runtime versions, environment and observed result. Changes to these inputs require fresh evidence for the affected operation.

### A guide’s lifecycle

A reviewer checks evidence before promoting a candidate. A changed contract sends only that operation back for qualification. Retired versions remain readable with historical work.

```mermaid
stateDiagram-v2
  [*] --> Candidate
  Candidate --> Qualified : Proof reviewed
  Qualified --> Stale : Change
  Stale --> Qualified : Retest
  Stale --> Retired : Withdraw
  Qualified --> Retired : Replace
```

Keep qualification in separate records keyed by guide digest and operation ID. Use `candidate`, `qualified`, `stale` and `retired`. Changing state never changes the guide digest. Guidance-only tools can remain useful for reading. For 01, filter `available` to host-approved guides qualified for every requested operation. A passing pulse test alone cannot qualify placement. Host readiness is a separate check before execution. Report missing tools or fonts. Require an explicit fallback selection.

| Guide ID | Path to demonstrate | Qualification evidence |
| --- | --- | --- |
| `folio-native` | Draw a measured label with the native scene format | Inspect bounds in the scene and a decoded frame |
| `remotion` | Bind shot timing and declared assets to a React composition | Check the actual output clock and cue frames |
| `hyperframes` | Bind the same cues to an HTML composition | Verify the same frame boundaries on the rendered plate |
| `blender` | Translate a shot cue to a keyed 3D object | Measure the moving slider in the encoded picture |
| `ffmpeg` | Finish and inspect a local cut | Verify streams, timing and a decoded sample |

The [tool catalog](../motion-tools.json) describes Remotion as an external output, while [the adapter guide](../renderers.md) documents a direct path. Preserve source history. Have [tool search](../../src/motion-tools.mjs) read current handoff information from qualified records and flag conflicts. Keep existing guide names as aliases. Preserve a clear distinction between upstream guidance and a tested local operation.

## Verification, privacy and rollout

Use the [existing contact timing fixture](../../examples/renderers/timing.json) separately from Workshop. At 24 fps the contact is off on frame 5, on for frames 6 through 17 and off again at 18. Test [HTML](../../examples/renderers/pulse.html) and [React](../../examples/renderers/pulse.jsx) against the same boundary. This verifies timing only. Test placement separately with the chosen font and marker.

[FFprobe](https://ffmpeg.org/ffprobe.html) provides machine-readable stream information. Pair that check with decoded pixels and measured geometry. [Playwright’s visual testing guidance](https://playwright.dev/docs/test-snapshots) explains why rendering environments affect comparisons. Pin the environment for screenshot comparisons, use geometry checks across renderers and ask a person to judge readability. For editorial skills, use a short rubric and compare the same brief with the previous method, following [Agent Skills evaluation guidance](https://agentskills.io/skill-creation/evaluating-skills). Record deviations and review time locally.

Document each walkthrough and expected result, then write a failing test before implementation.

| ID | Fixture | Acceptance |
| --- | --- | --- |
| 03-A | Ten stages plus a synthetic new one | All appear and the new stage shows a gap |
| 03-B | Missing example, broken link or missing Check heading | Reject registration with the exact field to repair |
| 03-C | Placement fixture and crossing variant | Accept 168 px and reject 190 px |
| 03-D | Same cue on two tools | Both pass the four boundary frames. A one-frame slip fails |
| 03-E | Change a guide after proof or remove its runtime | Mark stale or unavailable and prevent silent substitution |
| 03-F | Workshop across both formats | Same approved marker, right then left, both clear of captions |
| 03-G | Unique example text and an adjacent private asset | Neither reaches Studio or a job prompt. Only the declared example is eligible for a public skill archive |

Start with the coverage report, placement example and a native proof. Add the Remotion and HyperFrames paths and shared FFmpeg checks before the two-video pilot. Qualify Blender independently. Never count a skipped optional integration as proof. Keep existing [package allowlists](../../tools/motion-skills.py), reject private examples and review redistribution terms before packaging. Withdrawing a guide prevents new selections and preserves historical receipts.

**Open decisions** Which uncovered task causes the most editorial rework after the pilot? Which tool and operating system combinations justify continuous testing?
