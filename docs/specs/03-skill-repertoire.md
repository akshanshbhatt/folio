# 03 · Production skills and tool guides

**Decision · qualify one operation at a time.** Start with a read-only coverage report, structural checks on small examples and a native placement proof. Each addition to the creative repertoire still needs its own review.

## Business case

An instruction to put a label on the right might work on a widescreen gear diagram and clip the same label on a vertical pulley diagram. A large handbook leaves each recipient to decide which advice applies today.

Folio already offers [worked motion exercises](../motion-recipes/principles.md), [renderer contracts](../renderers.md) and [two standalone skill packages](../chatgpt-video-skills.md). Shared methods cut repeated briefing. A tested tool guide saves each new designer from rediscovering how to stage the same fonts, assets and cues.

### User stories and success criteria

- A producer starting from any [Studio stage](../../src/studio-stages.mjs) can see what the team has documented, what needs a human and which capabilities are still missing.
- A designer can switch picture tools for a new format while preserving an approved visual rule.
- A file-capable agent can look up a small input and its expected result without receiving a whole example film. A reviewer can judge the work without seeing teaching material in Studio.
- A maintainer can retire stale advice without editing every skill that uses that tool.

**Pilot targets.** Account for all ten stages in the coverage report, including gaps. Require a checked example for every registered skill, a test record for every qualified tool operation and zero example content in browser responses. Both Workshop assignments must preserve the designated marker and pass placement checks on their selected tools. Count reader lookups, corrective edits and abandoned tool paths during the pilot. Record failures separately.

**Boundaries.** [Decision 01](01-skill-registry.md) owns traversal. Identity, look computation, dispatch and continuity checks belong to 02, 04, 05 and 06 respectively. This standard sets no mandatory skill count, chooses no final style and installs no software.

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

### See where help is missing

The [shipped registry](../../skills/registry.json) contains one skill shared between Scenes and Thumbnail. The other rows above describe possible work, with no implied registration. Generating the report from a parallel checklist would let it drift as the team adds stages. Use the [Studio stages](../../src/studio-stages.mjs) and validated [skill graph](../../src/skill-index.mjs) instead.

The first implementation should support these local reads.

~~~sh
node src/cli.mjs skills coverage
node src/cli.mjs skills coverage --json
~~~

Return `schemaVersion: 1`, a `counts` object with stage totals by status and a `stages` array in Studio order. A stage has `id`, `label`, `status` and `skills`. Show every registered candidate for that stage once, sorted by ID. Each skill has `id`, `version`, `status` and a `pending` list. Use `method-review` first and add `operation-proof` for a direct or inherited tool requirement. Show no prose from skills, examples, host paths or fixture data. Use the existing trusted `--registry` and `--host` boundaries. Do not execute tools or write files.

| Stage status | Decision |
| --- | --- |
| `gap` | No registered skills for this stage. Include newly added stages automatically. |
| `draft` | At least one valid candidate, none with a reviewed method and all required operation proofs. |
| `covered` | At least one reviewed skill has a qualified route through all its prerequisites. Still list unfinished candidates. |

Expect **eight gaps, two drafts and zero covered** on the current checkout. A structurally valid skill still needs method review. A skill with tool requirements also needs qualified operations. There is no trusted evidence store yet. Do not accept a self-declared status. Host inventory, a passing test or a second occurrence of the skill cannot promote it. The report can succeed with gaps. Invalid data fails the entire command with exit 2 and a repair hint as in 01.

## Engineering contract

### Independent skills

Use the three files defined in [01](01-skill-registry.md). In `SKILL.md`, state the decision, positive and negative triggers, required inputs, steps, output ownership, verification and when to stop. Include a References heading linking directly to `references/example.md`. Each input or output role must match `skill.json`. Give a caller enough information to use one skill in isolation with supplied inputs. Declare a required skill only when its work is essential. Promote a distinct operation to its own skill when another caller can use and check it independently.

The [Agent Skills format](https://agentskills.io/specification) supports references loaded on demand. Make the example a required local reference for Folio authors. Aim for one screen, at most 200 words and one small data block. Review length, correctness and the failure example during authoring. Use a short original fixture or a tiny excerpt of a permitted public example. Keep longer lessons in the guides. Use these headings.

| Heading | Required content |
| --- | --- |
| Input | Small, self-contained facts and units |
| Method | The one choice or transformation that matters |
| Expected result | A concrete artifact, measurement or editorial decision |
| Check | A passing observation and a change that should fail |

Use the [shipped placement reference](../../skills/folio-label-placement/references/example.md) as the single teaching copy. Require each of the four headings once, in order, as a top-level Markdown heading of depth two with visible content. Ignore fenced or quoted lookalikes. A comment alone is empty. Failure identifies the skill, relative slot and section without returning its contents. Apply this to every registered example on load. Previously accepted one-paragraph local examples need these sections. Omit the add-on registry while repairing it, bump changed package versions and resolve affected plans again. Leave the standalone archive formats alone.

For 03-C, calculate both candidate bounds from the reference fixture, assert the safe-side choice and reject the crossing variant. Exercise the actual native scene encoder with the bundled font, a measured label inside the supplied box and a decoded frame. Check the box edges and visible ink. A fixed-width box and a glyph advance measure different things. Read fixture values from the checked reference in the test. Do not add fixture constants to production code. This check cannot qualify a tool automatically or prove full layout behavior.

The [Workshop pilot](../studio-identity.md) starts with `technical-drawing` and `axle-marker` v2 on both shots. The [later v3 adoption exercise](../studio-identity-handoff.md) is independent. For 03-F, use fresh v2 inputs. [Proposal 04](https://github.com/akshanshbhatt/folio/pull/4) owns actual measured layout, protected areas and fallback order. Expect right in Gears and left in Pulleys. A blocked placement needs an editorial explanation.

A future `folio-cut-check` skill could support Scenes and Assembly, consume a rendered `plate` and return `plate-check` with `"toolGuides": {"finish": ["ffmpeg"]}`. Register it and its guide separately before using them. Resolve placement before rendering and check the plate once it exists. A thumbnail needs only the first skill.

### Tool guides and qualification

Today the three reading guides have a version in the registry and a digest over `GUIDE.md` alone. The [Workshop host](../../examples/skills/workshop.json) supplies synthetic inventory for dry runs. Preserve those previews and pins. Never use a version 1 preview as execution authority.

For the operation pilot, opt in through a versioned registry contract. Register `guide.json` alongside `GUIDE.md` under `skills/guides/<id>/`, bump the package version and pin both files in ASCII filename order using the 01 digest convention. Require matching guide ID and exact version, unique operation IDs, capabilities, handoff types, prerequisites and known fixture IDs. Reject ambiguous JSON, unknown fields, missing slots and redirects before making a plan. The proposed record below illustrates timing only.

```json
{
  "schemaVersion": 1,
  "id": "hyperframes",
  "version": "1.1.0",
  "operations": [{
    "id": "timed-plate",
    "capability": "picture",
    "handoff": "direct-adapter",
    "requirements": ["hyperframes", "chromium"],
    "test": "pulse-boundaries"
  }]
}
```

A subsequent version of each participating skill must bind its guide choices to explicit operation IDs for each capability. Check that every selected guide supports the requested operations, including prerequisites. Never infer an operation from a guide name. Retain original saved plans. Add the new schema and migration examples in the operation slice before allowing new qualified plans.

The `test` ID maps to a maintained test fixture. Never interpret it as a shell command. Cover setup, units, permitted assets, adapter usage, proof, recovery and human checks. A successful test records the operation, guide digest, adapter revision, runtime versions, environment and observed result. Changes to these inputs require fresh evidence for the affected operation.

### A guide’s lifecycle

A reviewer checks evidence before promoting a candidate. A changed operation proof affects that operation. A changed shared guide pin requires review of every operation on the new pin. Retired versions remain readable with historical work.

```mermaid
stateDiagram-v2
  [*] --> Candidate
  Candidate --> Qualified : Proof reviewed
  Qualified --> Stale : Change
  Stale --> Qualified : Retest
  Stale --> Retired : Withdraw
  Qualified --> Retired : Replace
```

Keep operation qualification in separate records keyed by guide digest and operation ID. Use `candidate`, `qualified`, `stale` and `retired`. Changing state never changes the guide digest. Guidance-only tools can remain useful for reading. For a qualified plan, intersect host approval, qualified operations and current runtime readiness. A passing pulse test alone cannot qualify placement. A missing tool or font makes the route unavailable on that host. Keep the historical proof. A changed adapter, fixture, guide or relevant runtime fingerprint makes the affected proof stale. Missing, invalid or conflicting evidence blocks new qualified selections. A retired operation stays withdrawn. Require an explicit fallback selection.

Keep review records outside production projects and skill packages under host control. Key a method review by skill pin. Bind tool evidence to its guide pin, operation and proof environment. Include evidence identity, result, reviewer decision and revision. Preserve previous records and validate the expected base before publishing a new decision. Reuse the [storage rules](08-project-storage.md). A partial update or interrupted publication cannot grant a qualification. Recheck the selected pins before dispatch in 05.

| Guide ID | Path to demonstrate | Qualification evidence |
| --- | --- | --- |
| `folio-native` | Draw a measured label with the native scene format | Inspect bounds in the scene and a decoded frame |
| `remotion` | Bind shot timing and declared assets to a React composition | Check the actual output clock and cue frames |
| `hyperframes` | Bind the same cues to an HTML composition | Verify the same frame boundaries on the rendered plate |
| `blender` | Translate a shot cue to a keyed 3D object | Measure the moving slider in the encoded picture |
| `ffmpeg` | Finish and inspect a local cut | Verify streams, timing and a decoded sample |

The [tool catalog](../motion-tools.json) describes Remotion as an external output, while [the adapter guide](../renderers.md) documents a direct path. Preserve source history. Have [tool search](../../src/motion-tools.mjs) read current handoff information from qualified records and flag conflicts. Keep existing guide names as aliases. Preserve a clear distinction between upstream guidance and a tested local operation.

## Verification, privacy and rollout

Use the [existing contact timing fixture](../../examples/renderers/timing.json) separately from Workshop. At 24 fps the contact is off on frame 5, on for frames 6 through 17 and off again at 18. Reuse the [adapter tests](../../tests/adapters.test.mjs) and [Remotion tests](../../tests/remotion.test.mjs). Test [HTML](../../examples/renderers/pulse.html) and [React](../../examples/renderers/pulse.jsx) against the same boundary. This verifies timing only. Test placement separately with the chosen font and marker.

[FFprobe](https://ffmpeg.org/ffprobe.html) provides machine-readable stream information. Pair that check with decoded pixels and measured geometry. [Playwright’s visual testing guidance](https://playwright.dev/docs/test-snapshots) explains why rendering environments affect comparisons. Pin the environment for screenshot comparisons, use geometry checks across renderers and ask a person to judge readability. For editorial skills, use a short rubric and compare the same brief with the previous method, following [Agent Skills evaluation guidance](https://agentskills.io/skill-creation/evaluating-skills). Record deviations and review time locally.

Document each walkthrough and expected result, then write a failing test before implementation.

| ID | Fixture | Acceptance |
| --- | --- | --- |
| 03-A | Ten stages plus a synthetic new one | All appear and the new stage shows a gap |
| 03-B | Missing example, broken link or missing Check heading | Reject registration with the exact field to repair |
| 03-C | Placement fixture and crossing variant | Confirm the left interval and reject the crossing position from the reference. Decode a native frame and inspect ink and bounds |
| 03-D | Same cue on two tools | Both pass the four boundary frames. A one-frame slip fails |
| 03-E | Change a guide after proof or remove its runtime | Mark stale or unavailable and prevent silent substitution |
| 03-F | Workshop across both formats | Same approved marker, right then left, both clear of captions |
| 03-G | Unique example text and an adjacent private asset | Neither reaches Studio or a job prompt. Only the declared example is eligible for a public skill archive |

### Sequence and recovery

1. Deliver 03-A through C with the [skills guide](../skills.md), coverage, reference validation and native proof. Preserve existing discovery, Workshop preview and archive tests. Prove that coverage never discloses the reference.
2. Introduce operation bindings and reviewed evidence with 03-D and E. Separate the timing fixtures from the shared FFmpeg checks. Qualify Blender independently. Resolve catalog conflicts explicitly.
3. Test 03-F alongside layout in 04 and the remaining 03-G boundaries with handoff in 05. Keep the [archive allowlist](../../tools/motion-skills.py). A public release requires a separate decision.

| Case | Failure and containment | Owner and next check |
| --- | --- | --- |
| 03-A/B | A new stage is missed or an add-on is invalid. Derive the stage list on every read. Reject invalid input with no partial report. | Registry maintainer checks the stage fixture and repairs or removes the local list. |
| 03-C/F | Missing font, wrong bounds or blocked placement. Keep the approved picture unchanged. Do not switch sides or fonts silently. | Designer checks the decoded frame, then readability at delivery size. |
| 03-D/E | A tool is absent, skipped, changed or retired. Keep the prior receipt. No new qualification or silent fallback. | Tool maintainer restores the requested setup, rechecks the operation and submits evidence for review. |
| 03-G | Teaching text or adjacent private files enter an output. Stop packaging or sending. Preserve evidence privately. | Release owner checks sent material, rebuilds from the allowlist and reruns disclosure tests. |

Rollback disables new checks and qualified dispatch while keeping reviewed records, project files and existing editions. Older readers can use their compatible registry versions only. Manual work remains available. A skipped check leaves its operation unverified. A human still judges readability.

**Open decisions.** Which uncovered task causes the most editorial rework after the pilot? Which tool and operating system combinations justify continuous testing?
