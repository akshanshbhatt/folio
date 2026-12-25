# 01 · Skill registry and traversal

**Proposal for implementation.** The commands and data contracts below are design targets. Existing Folio commands are linked separately.

## Business case

### The problem

A producer asks for one small change. Move the label away from a spinning axle in the vertical edit. The picture editor knows the tool, the art director knows the placement rules and the producer knows which version of the marker was approved. Today an agent can follow links in the [motion skill](../../skills/folio-motion-studio/SKILL.md), but each handoff still depends on someone collecting the right instructions and pointing out which bits apply.

At series scale, copying the instructions into every stage makes corrections expensive. A folder tree also gives a shared skill only one obvious home. A designer may look under Scenes, while a cover artist starts at Thumbnail. Both need to find the same placement rule.

**Decision** Give each skill one stable identity. Generate a browsable tree by stage with links across branches. Resolve the selected skills into an ordered, inspectable plan before any work starts. A skill describes a repeatable operation. A stage owns an editable deliverable. A stage may use zero, one or several skills.

### Who benefits

- As a creator, I can work manually, ask for one skill by name or approve several together. I can see why each prerequisite was included.
- As an agent, I can start from the assigned stage, follow required steps and fetch one small worked example when I need it.
- As a maintainer, I can trace which stages and other skills rely on a changed instruction before releasing an update.

**Pilot targets** On Workshop, resolve the wide `gears` and vertical `pulleys` assignments to the same approved placement skill without duplicating instructions. For each pilot plan, every selected item must have a reason and a content pin. Reordering discovery must yield identical bytes across 100 shuffled runs. Measure setup effort by counting manual guide lookups for the second video with and without resolution. Target zero manual lookups once the producer selects the task. These are acceptance targets pending measurement.

**Scope** This proposal covers local discovery, traversal and the plan contract. Identity and assets belong to 02, skill contents and tool qualification to 03, reusable looks to 04, Studio handoff to 05 and continuity checks to 06. Hosting a marketplace, installing third-party code, running tools and changing stage dependencies are outside scope.

## Design choices

[Agent Skills](https://agentskills.io/specification) separates a discoverable description from the instructions and optional references. Keep that portable directory layout. A small Folio sidecar carries graph data so ordinary skill clients can still use the Markdown alone. This introduces a second file to validate. The description stays in one place.

[Bazel’s dependency model](https://bazel.build/concepts/dependencies) distinguishes direct prerequisites from the full set reached through them. Apply that rule to required instructions. Keep browsing links separate so a reader can return from typography to composition without creating a scheduling loop. A single nested taxonomy would duplicate shared skills. Free-text recommendations alone would make the selected route hard to reproduce.

[The npm lockfile](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/) records an exact resolved dependency tree. Borrow the snapshot principle per assignment. Folio already preserves revision-specific inputs in its [series workflow](../series/README.md). Keep one installed revision per ID in a registry and retain the chosen bytes with accepted work. This avoids a package solver while supporting old revisions.

### From browsing to a plan

A person can arrive through either stage, inspect the skill, or continue with a chosen set. Only required links grow that set automatically.

```mermaid
flowchart TD
  A[Scenes] --> C[Label placement]
  B[Thumbnail] --> C
  C --> D[Check required skills]
  D --> E{Inputs and tools ready?}
  E -->|Yes| F[Preview pins]
  E -->|No| G[Show blocker]
```

## Engineering contract

### Files and identifiers

Each registered directory `skills/<id>/` contains `SKILL.md`, `skill.json` and `references/example.md`. The first file links directly to the example under a References heading. Use a single concise example as specified in 03. The registry reads only explicitly registered directories from the shipped list and a separately enabled, trusted local list. A project cannot add a directory to either list. Build the search index in memory from validated metadata. Deleting a cache must have no effect on results.

The proposed `skill.json` for the Workshop pilot is complete.

```json
{
  "schemaVersion": 1,
  "id": "folio-label-placement",
  "version": "1.0.0",
  "stages": ["scenes", "thumbnail"],
  "inputs": ["anchor", "label", "layout"],
  "outputs": ["label-box"],
  "requires": [],
  "suggests": [],
  "related": [],
  "toolGuides": {
    "picture": ["folio-native", "remotion", "hyperframes"]
  }
}
```

- Require a lowercase ASCII ID matching `^[a-z0-9]+(-[a-z0-9]+)*$`, at most 64 characters, identical to the directory and frontmatter `name`. Require a nonblank `description` up to 1,024 characters. Validate metadata without evaluating YAML tags or aliases.
- Use exact three-part numeric versions. Reject duplicate IDs across roots, repeated object keys, unknown schema versions or fields, duplicate array members and unresolved references. A revised published package needs a new version. A renamed skill receives a new ID. Never reinterpret a saved ID.
- `stages` is a nonempty set of [Studio stage IDs](../../src/studio.mjs). Input and output names identify roles within the assignment. A skill declares the roles it needs even if it can obtain them from a prerequisite. Validate unique output ownership. A prerequisite must support every stage where its dependent can run.
- `requires` names direct prerequisites. `suggests` is an opt-in extension. `related` is a navigation link. Index reverse links for impact queries. If two optional links point to each other, display each once per visited ID. Only `requires` must be acyclic.
- Each key in `toolGuides` is a required capability. Values are alternative guide IDs from 03. Empty objects support tool-independent tasks. A multi-tool operation declares several keys.

### Read-only entry points

Under the proposed `folio skills` CLI, `list --stage scenes` starts a branch. `show folio-label-placement` returns the summary, parents, prerequisites, suggestions, related skills and reverse dependencies. A caller traverses by ID and can keep its own breadcrumb. `show folio-label-placement --example` reads just that example in a trusted local session. `check` validates all entries, paths and graph invariants. `resolve --request <file> --json` accepts the request below, with `available` supplied separately by the host.

```json
{
  "stage": "scenes",
  "requested": ["folio-label-placement"],
  "tools": { "picture": "folio-native" },
  "inputs": ["layout", "anchor", "label"]
}
```

The same index should support three entry points. Filter by stage, ask `list --tool hyperframes` for skills with a compatible path, or follow `list --look technical-drawing` to the requirements of a registered look from 04. A combined query takes the intersection and displays unavailable choices with reasons. A look query without a look catalog reports that missing dependency. Reverse search lists direct and transitive users with their paths, without disclosing projects outside the authorized scope. A guide match alone does not prove the entire path can run.

This standalone request selects the native guide. The complete pilot also exercises the Remotion and HyperFrames alternatives.

The host calls `resolveSkills({stage, requested, tools, available, inputs})` with the validated registry in scope. `available` lists only guide IDs the host has verified for every operation requested of each tool in this resolution, following 03. Querying the registry never launches an executable. The Workshop `axle` shot supplies the marker anchor, label text and layout resolved for the `designer` role. After rendering, the full recipe resolves `folio-cut-check` separately with the actual `plate` input and the `ffmpeg` finishing guide. The marker revision `v2` and `technical-drawing` look belong in separate production inputs.

1. Validate requested roots against the stage. An empty selection returns a valid manual plan with empty lists. Expand required edges once per ID, retaining every immediate parent for the explanation. Return the full cycle path on a back edge.
2. Sort prerequisites before dependents. Break ties by ASCII ID among ready nodes. Check each input against supplied roles and outputs from transitive prerequisites. Two independent roots cannot implicitly feed each other. Report ambiguous output writers.
3. Intersect allowed guide IDs for each capability across the selected skills. An explicit choice must be compatible and available. Select a sole available option in the absence of a choice. Otherwise report missing capability or request a choice. Never substitute a different guide for an explicit selection.
4. Return `{schemaVersion, skills, guides, reasons, suggestions, blockers, planDigest}`. Skills and guides are ordered `{id, version, digest}` records. Sort guides by ID and deduplicate them. Reasons identify requested roots, required parents and capability choices. Suggestions exclude selected skills. A blocker carries a stable code, relevant IDs and the next corrective action. A blocked preview has a null digest and cannot be dispatched.

### What a retry means

A queued job verifies its pins before dispatch. An unavailable snapshot requires a new preview. An accepted revision keeps its original snapshot.

```mermaid
stateDiagram-v2
  [*] --> Preview
  Preview --> Blocked : Invalid
  Blocked --> Preview : Fix
  Preview --> Pinned : Accept
  Pinned --> Ready : Pins match
  Pinned --> Preview : Stale
  Ready --> [*]
```

Use [Folio’s digest helper](../../src/common.mjs) on each permitted file buffer, then on the sorted array of relative names and file hashes for the package digest. Build `planDigest` over the schema version, normalized request, ordered pins and capability bindings. Pass a normalized object to the same helper. Sort keys recursively and sort set values. Preserve order in sequences. Exclude clocks, absolute paths and unrelated inventory. Keep the job's identity and stage revision checks separate. An example edit changes its package pin. Discovery and validation may verify file bytes locally, while the agent receives example content only upon explicit retrieval.

### Failure handling and privacy

Malformed registry data fails `check` and blocks skill-assisted dispatch. Manual editing remains available. Return exit status 0 for success, 2 for invalid input or registry, and 3 for a valid but blocked request. Examples of recoverable codes include `MISSING_INPUT` and `TOOL_CHOICE_REQUIRED`. Path errors identify the package and relative slot. Reject missing files, nonregular files, path escapes and symlinked ancestors inside the trusted root. Recheck content when opening a pinned file.

Treat Markdown as data with no permission to execute code, contact services or change account settings. Keep examples, source paths and private instructions outside Studio payloads. Preserve the [existing archive allowlist](../../tools/motion-skills.py). An installed private skill never joins a public bundle through discovery.

## Delivery and acceptance

Document the planned CLI transcript, schema, two-video fixture and error codes first. For each slice, add a failing test for the listed case, implement the smallest matching behavior and run the documented example against the result. Use temporary directories.

| ID | First failing case | Required result |
| --- | --- | --- |
| 01-A | Install two IDs with the same name or mismatched frontmatter | `check` fails before replacing a valid index |
| 01-B | Browse Scenes and Thumbnail, then follow reciprocal related links | Both paths show one placement ID and navigation terminates |
| 01-C | Resolve two roots sharing a prerequisite with 100 input permutations | One prerequisite precedes both roots, both reasons survive and all digests match |
| 01-D | Add a required cycle, missing input or second writer | Each returns a distinct diagnosis and no runnable plan |
| 01-E | Select an unavailable explicit tool while another is installed | Explain the blocked choice without substitution |
| 01-F | Change selected instructions after preview, then change only unrelated files | Only the selected change invalidates the pin |
| 01-G | Replace the example with a symlink or add a private file beside it | Refuse the link and exclude unrelated files from archives and browser responses |
| 01-H | Open a legacy project and select no skills | No project writes, provider calls or changes to existing commands |
| 01-I | Start from a stage, tool and fixture look, then traverse back from placement | All routes reach the same ID. Only authorized consumers appear in reverse results. |

**Rollout** Start with file checks and browsing, then add resolution, then pinned job handoff through 05. Preserve [existing installation commands](../motion-studio.md#set-up-locally) and leave unregistered skill directories usable through their original clients. Introduce sidecars for existing skills only after their examples pass 03. Disabling registry integration returns producers to manual selection and leaves saved receipts readable.

**Open decisions** Does demand justify multiple installed versions of one ID? How long should unaccepted job snapshots survive cancellation? Start with one active version and remove abandoned temporary snapshots after job cleanup. Retain accepted inputs according to project policy.
