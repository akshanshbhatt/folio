# 05 · Skills in Studio and production workflows

**Proposal for implementation.** A creator should be able to hand the same shot to a colleague, a stage agent or a rendering workflow without rebuilding its instructions. Give each stage or scene an inspectable plan that records the selected skills, the creative decisions they must respect and the work the recipient may perform.

## The production problem

In the proposed **Workshop** pilot, a designer labels an axle in *Gears*, a widescreen video. The next job is *Pulleys*, a Short. Both use the technical drawing look and axle marker v2. The designer carries the placement order of right, left, then above from the 1920 × 1080 video to the 1080 × 1920 Short. The narrower frame changes where the label fits. Copying the earlier prompt risks copying the old coordinates. Assigning the same model again gives the designer no reliable record of the rules it received.

Each missed instruction can mean another paid request, another render and another review. A team also needs to know which changes are possible on a review copy. An editor can extend a final frame on a review copy. Moving a label attached to a revolving axle requires a change in the scene source.

### What success means

| Person | Decision the pilot should support |
| --- | --- |
| Producer | I can change the person or model drafting the scene and retain its creative direction. |
| Designer | I can see why the Short uses this asset, choose an allowed technique and save a manual draft on the host without a model connection. |
| Reviewer | I can identify which scene needs a source edit even when Final review owns the note. |
| Maintainer | I can trace the instructions behind an old revision after the skill library changes. |

Measure setup from opening the second scene to an actionable brief, first by hand and then with this proposal. Count repeated instructions, provider calls and revisions caused by missing guidance. Target zero retyped shared rules, zero additional calls per skill and a traceable plan for every pilot handoff. Record timings locally. A two-video pilot can reveal friction but cannot establish average cost savings or prove visual quality.

## Build on the existing boundaries

[Studio stages](../../src/studio.mjs) already track ten targets plus individual scenes, upstream revisions and a short assignment guide. [Stage agents](../agent-handoff.md) select a recipient per target. The [workflow engine](../../src/workflow.mjs) already supports human contributions, approved revisions, input fingerprints and protected overrides.

Keep three questions independent. Production dependencies determine **what must exist first**. Assignments determine **who acts**. The skill tree determines **how to approach the task**. The [W3C provenance model](https://www.w3.org/TR/prov-o/#Association) distinguishes an agent, role and plan for an activity. Adopt that distinction in the existing JSON records. A separate provenance database would add a second system to back up and reconcile.

A skill per agent job would multiply calls and introduce competing edits to one stage. A single prompt for every stage would expose unrelated material and make small changes affect the entire production. Resolve one plan per target and operation. Keep the existing owner, job count and approval gates. This proposal adds no model provider, rendering engine, automatic publication or permission to execute a skill.

## How a handoff works

The creator picks a target and task. The host resolves the plan locally. A conflict stops the handoff before a provider request. A valid plan can guide manual work or accompany an already authorized job.

```mermaid
flowchart TD
    A[Select target and task] --> B[Resolve the plan]
    B --> C{Ready?}
    C -->|No| D[Explain the conflict]
    C -->|Yes| E[Work with the plan]
    E --> F[Check and save]
```

On the host, open **Guidance** beside the stage assignment. Start with a short summary such as “Label placement · Axle marker v2 · Remotion”. Expand a decision to see its scope and reason. A keyboard user can add an eligible skill, remove an optional choice, reset an override and inspect affected targets before saving. Required skills show their parent and the effect of removing that parent. A separate action requests a draft. Selecting guidance alone never starts a job.

For *Pulleys*, the designer selects HyperFrames from the approved alternatives. *Gears* uses Remotion. Both videos finish with FFmpeg. The designer sees which tool path changed and which rules still apply. The host supplies the applicable placement order, asset version and format constraints. The renderer must still measure the label against the available space. Proposal 06 checks the result.

### What the editor controls

Put a collapsed **Skills and direction** section beside the current stage or scene. Its summary names the active look, skill count and any unresolved choice. Expand it to see selected skills, tool path, approved asset versions, inherited constraints and exceptions. A **Why** action explains the source and the rule that won. Use short labels and an accessible disclosure control. Preserve the draft and return focus to the same control after a change. Long reasons must wrap on a phone.

Offer three ways to choose skills. A manual selection starts with the creator’s choices. Assisted selection presents suggestions for individual acceptance. Automatic selection uses a previously authorized stage preset and required dependencies. Never auto-accept optional suggestions or resolve competing tools by guesswork. These modes select instructions only. Each can serve a person editing by hand. The existing agent assignment and automatic review settings remain separate.

A local editor may add a skill, remove an optional root, restore inherited choices or set a shot exception. Removing a prerequisite must identify the dependent and offer to remove that root too. Preview changes without a write. Save them with an explicit scope, expected revision and digest. Reject stale saves and locked exceptions. Show inherited settings again on reset. Bindings belong to the production target, so changing the assigned model cannot discard a manual edit.

## Contracts and ownership

### Resolve once for a specific operation

Add a host function `planHandoff(context, request)`. The following proposed request selects a scene in the open Workshop project. The caller supplies identifiers. The host derives the role, permitted tools, asset paths and effective rules from trusted configuration.

```json
{
  "schemaVersion": 1,
  "video": "pulleys",
  "target": "scene/axle",
  "operation": "draft",
  "base": 3,
  "requested": ["folio-label-placement"],
  "renderer": "hyperframes"
}
```

1. Check the target, base revision and operation against the current project. Map the scene to the declared shot and designer role. If a mapping is ambiguous, return the candidate IDs for the creator to disambiguate.
2. Map `scene/axle` to stage `scenes` and shot `axle`. Resolve identity once with 02 and pass the result to 04’s `resolveLook`, which calls 01’s `resolveSkills`. An early text draft can carry planned placement rules with geometry pending. A render requires complete layout and timing inputs. A stage without a look can use the registry directly with its scoped inputs. Preserve the registry’s order, reasons and blockers. Proposal 03 owns the instructions and tool guides.
3. For this shot, retain `folio-label-placement` version `1.0.0`, the `technical-drawing` look, `axle-marker` revision `v2`, the ordered placement choices and the `hyperframes` and `ffmpeg` guide IDs. Distinguish a planned renderer from a verified executable. Check the actual renderer selection and required binaries before a render. Never switch tools silently.
4. Return a versioned plan containing target, operation, role, upstream revisions, ordered pins, decision sources, allowed outputs, blockers and a `handoffDigest`. Include each registry plan’s `planDigest` and, where applicable, the scoped `identityDigest`, look pins and `renderDigest`. The handoff digest covers the canonical effective inputs and resolver version. Exclude timestamps and display labels. Keep the recipient profile in the job record so changing models preserves the creative choices.

Use typed failures such as `MISSING_PIN`, `AMBIGUOUS_SHOT`, `LOCK_CONFLICT` and `STALE_PLAN`. Include a field, a safe explanation and a possible correction. A blocker leaves notes and manual editing available. Allow saving unfinished work as an explicitly unresolved draft. Require successful resolution before claiming conformance or dispatching a guided job.

### Send each recipient the minimum

| Destination | Allowed material |
| --- | --- |
| Studio guidance summary and API | Approved display names, IDs, versions, status, short reasons and an opaque digest |
| Stage agent | Task instructions, relevant constraints, authorized upstream text and the existing output schema |
| Review agent | Assigned notes, permitted images, rules for affected shots and supported edit operations |
| Trusted local workflow | Declared input files and the scoped machine-readable plan for this operator |

Build browser responses from an allowlist, including revision history, paired sessions, errors and job status. Keep full plans separate from [Studio server responses](../../src/studio-server.mjs). Never serve skill reference examples, their paths or a fetch endpoint through Studio. An authoring agent with local file access can open the installed skill’s `references/example.md` separately. [Studio providers](../../src/studio-providers.mjs) cannot browse files or call tools. The host supplies concise approved instructions, excluding examples. If required guidance exceeds the request budget, offer a narrower assignment or manual handoff.

Only the host may approve new skill sources or change a tool path. Treat free text, comments and external material as data. Reject unknown fields, command strings in identifier fields and files outside trusted roots. Never pass account settings or an entire asset catalog as guidance. [GitHub reusable workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows#nesting-reusable-workflows) restrict permission growth across nested calls. Apply that rule to dependencies. A renderer guide cannot give a drafting agent shell access.

### Save, retry and review

A job freezes its inputs when queued. The host verifies them again before dispatch and before committing a result. This sequence shows the successful draft path. If an input changes, preserve the latest owner edit and offer a fresh comparison.

```mermaid
sequenceDiagram
    participant H as Host
    participant A as Agent
    H->>H: Pin inputs
    H->>A: Scoped brief
    A-->>H: Draft
    H->>H: Check inputs
    H->>H: Save revision
```

Extend [draft and review tasks](../../src/studio-agent-tasks.mjs) with the handoff digest in `draftKey` and each review group's result key. Under the existing save lock, check base, upstream revisions and adopted plan together. Store a verified immutable snapshot before appending its receipt to the revision. Keep snapshots in a private local store outside served directories. The receipt carries the digest and a safe summary. If saving fails, an unreferenced snapshot must never appear as a completed job.

A retry may reuse a validated result only when the request, input bytes, plan and recipient match. Resume missing replies for an already registered cut without another provider call.

Route submitted notes using existing assignments. Resolve each note against the reviewed cut’s pinned scene context even when several scenes route to Final review. Keep the appropriate constraints beside each note. Use the reviewed scene to identify the source, then verify that it still maps to the active cut. Preflight all groups before sending any. If the active cut changed after queuing or a note crosses incompatible scene rules, request a new decision. A request to reposition the axle artwork belongs with the source scene. Preserve the outstanding note and identify that scene. An unsupported agent response must leave the cut untouched.

[Structured output guidance](https://developers.openai.com/api/docs/guides/structured-outputs#handling-mistakes) warns that schema-compliant responses can still be wrong. Retain [local edit validation](../../src/studio-revision.mjs), combined conflict checks, stream checks and human approval. A review copy remains separate from production sources.

### Workflow reuse and migration

Declare the effective plan as a scoped workflow input alongside existing series context. [Bazel's action model](https://bazel.build/remote/caching#overview) demonstrates the value of explicit inputs and content hashes. Reuse Folio's local fingerprints and receipts. Keep provider results private. A changed catalog entry alone cannot invalidate a pinned job. Adopting a new dependency affects its consumers and their downstream work. A stored plan explains the request without guaranteeing identical model output.

Existing projects without bindings follow their present behavior. Label old revisions as having no recorded plan. Never infer historical instructions. Turning the feature off preserves receipts and manual access. Stop queued guided work before disabling resolution. Restoring a revision creates a draft with its original pins and reports unavailable dependencies.

## Documentation and tests before implementation

Write each user walkthrough and expected failure first. Turn it into a failing test with disposable Workshop fixtures and fake providers. Implement only enough to satisfy that slice, then run the focused tests and full suite.

| ID | Guide to update first | Acceptance test |
| --- | --- | --- |
| 05-A | [Studio](../studio.md) | Changing recipient preserves both videos’ shared pins. A scene override affects only the Short. No provider calls occur. |
| 05-B | Studio keyboard controls | Add and reset a skill without a mouse. Focus returns to the trigger. An unresolved draft survives reload. |
| 05-C | [Agent handoff](../agent-handoff.md) | A reference containing a unique sentinel never appears in browser traffic, errors, history, agent requests or replies. A paired client cannot alter bindings. |
| 05-D | Agent recovery | Edit upstream text during a draft. The stale save fails. Restart after registration and verify one cut and one reply per note. |
| 05-E | [Interactive review](../interactive-review.md) | Route an axle note to Final review. Preserve its scene rules. Reject a source change and accept a supported ending hold in a separate round. |
| 05-F | [Workflows](../workflows.md) | Adopt a marker update. Recompute affected work while preserving an unrelated audio stage and protected human overrides. |
| 05-G | Studio migration | Open an old project without writes. Roll back a guided project and verify prior media and receipts still resolve. |
| 05-H | Skills and direction | Compare all three selection modes. Suggestions remain optional, prerequisites survive removal attempts and a locked override fails before saving. |

Ship host inspection first, then manual binding, draft requests and finally automatic review integration. Require the matching tests at each step. Keep automatic handoff opt-in. Before expanding beyond Workshop, decide whether paired editors may propose binding changes for host approval and how long to retain private snapshots after a project moves.
