# 02 · Creative identity and the asset library

**Proposal for implementation.** A creator should be able to open the second video in a project, choose the established look, and know exactly which artwork and rules the next render will use.

## Product decision

A repeatable look depends on hundreds of small choices. An editor who copies the last video may inherit an emergency fix along with the typeface. An agent given a brief may redraw the right symbol with the wrong weight. A library that always supplies the newest artwork can silently change a previously approved cut.

Give each Studio project an optional connection to a private Folio series. Use the series to resolve decisions and files for a specific shot and recipient. Record what the editor accepted. Keep reusable methods in skills and project choices in the creator's library.

### Who benefits

- As a creator, I can set a type family once, lock a required mark and let a director vary an accent for one episode.
- As an editor, I can trace a choice to its source, preview which drafts a replacement would affect and adopt it selectively.
- As an artist, I can supply several usable forms of one design. A renderer receives the approved form, its dependencies and the controls it needs.
- As a producer, I can account for what a delivered cut used even after the design evolves.

This saves repeated setup and revision rounds. The pilot should require one registration of the shared mark, zero manual file copies between videos and zero edits to the first approved cut. Measure time from opening a second project video to its first valid identity selection against the same task using today's manual handoff. Record operator actions and corrections alongside elapsed time. These are targets and a measurement plan.

### A decision the editor can inspect

In the proposed **Workshop** pilot, `gears` is a 1920 × 1080 video and `pulleys` is a 1080 × 1920 Short. Each has a shot called `axle`. Both use the `technical-drawing` look, the same licensed font and revision `v2` of the axle marker. The callout prefers right, then left, then above, with the caption area reserved. The first shot has space on the right. The second needs the left.

**Both shots should pass.** The inherited choice is the placement rule. The final coordinates depend on the picture. Specification 04 owns that calculation, including what happens when every position is blocked. The skill `folio-label-placement` teaches the method. Its small teaching example stays in its reference directory.

## What to adopt

[Adobe Creative Cloud Libraries](https://helpx.adobe.com/illustrator/desktop/get-started/learn-the-basics/creative-cloud-libraries.html) lets authors reuse graphics and styles and choose linked or independent copies. Keep the link for discovering updates. Pin a revision for an approved production use. The editor pays one explicit adoption step to keep old cuts reproducible.

The [Design Tokens Community Group format](https://www.designtokens.org/tr/2025.10/format/) describes named values, types and aliases. Use named roles such as `theme.accent` to give a color meaning across tools. Folio already resolves individual keys with scope and provenance. A small registry of supported keys and types fits those records. Defer a full token interchange parser and arbitrary alias chains.

[OpenUSD asset resolution](https://openusd.org/release/api/ar_page_front.html) separates authored identifiers from resolved locations and allows resolution to depend on context. Apply that separation locally. A project selects the library, a shot names an asset, and a host resolves the files. The initial implementation needs neither a network service nor a USD installation.

[After Effects template controls](https://helpx.adobe.com/after-effects/desktop/motion-graphics/work-with-motion-graphics-templates/creating-motion-graphics-templates.html) let a designer expose specific editable properties. Use Folio's existing required controls to reject an incompatible representation before rendering. A declared control still needs an adapter test proving that it affects the output.

### Existing foundations and boundaries

[Series context](../series/context-format.md) already handles inheritance, roles and locks. The [library](../series/library-format.md) already records variants, revisions, representations and rights. [Workflow execution](../../src/workflow.mjs) can snapshot a role's selected files. [Studio rendering](../../src/studio-render.mjs) separately loads a channel or packaged cut and permits six theme color overrides. [Studio assignments](../../src/studio-agent-tasks.mjs) currently send a bounded text brief.

Connect those paths through one resolver. Maintaining a second Studio asset catalog would create competing revision and access rules. A prompt alone would give renderers no enforceable input. Defer cloud synchronization, automated rights judgments, universal support for native editor formats and extraction of styles from user media.

## Engineering contract

### Bind by stable identifiers

Proposed optional field in `studio.json`, shown as a fragment of project settings.

```json
{
  "identity": {
    "version": 1,
    "file": "library/series.json",
    "series": "workshop",
    "episodes": {
      "gears": "gears",
      "pulleys": "pulleys"
    }
  }
}
```

Only a local owner action can change this binding. Use the project's expected revision and existing write lock. Validate the series ID, mapped videos and registered episode IDs before replacing settings. A missing mapping leaves that video unbound. A supplied invalid mapping blocks the affected operation with a repair instruction. Never infer a project from a nearby directory or a matching title.

The library lives under the project root for this first version. Resolve its manifest with [Folio's file helpers](../../src/project-file.mjs). Resolve episode and asset paths under the library root. Reject traversal, escaped links, malformed identifiers, duplicate destinations and unknown binding versions. The Studio target `scene/axle` addresses the series **shot** named `axle` inside its episode. The containing series scene remains a grouping. Missing or ambiguous shots require an explicit repair.

```mermaid
flowchart TD
  A[Video and shot] --> B{Bound video?}
  B -->|No| C[Existing behavior]
  B -->|Yes| D[Verify series]
  D --> E[Resolve role]
  E --> F[Check assets]
  F --> G[Pin selection]
```

An unbound video keeps its current workflow. A bound video gets a selection only after all required inputs pass validation.

### Resolve one shot for one role

Propose `resolveIdentity(root, {video, shot, role})`. Return `null` for an unbound video. Otherwise return a private record with `version: 1`, `series`, `episode`, `scene`, `shot`, `role`, `decisions`, `assets` and `identityDigest`. Select the role from an authorized assignment. Never let a model expand it. Reuse [project inspection](../../src/series.mjs), [decision resolution](../../src/series-context.mjs) and [asset selection](../../src/series-assets.mjs). Exclude unrelated script, board and audience material.

Example series default and shot uses, shown together for comparison. Store the default in the series and both uses on each shot. Set the designer’s `label.face` decision to `drawing-face` in the same series guide.

```json
{
  "defaults": [
    {
      "key": "callout.order",
      "value": ["right", "left", "above"],
      "roles": ["designer"],
      "source": "Workshop drawing guide"
    }
  ],
  "uses": [
    {
      "asset": "axle-marker",
      "variant": "standard",
      "revision": "v2",
      "representation": "svg",
      "roles": ["designer"]
    },
    {
      "asset": "drawing-face",
      "variant": "regular",
      "revision": "v1",
      "representation": "ttf",
      "roles": ["designer"]
    }
  ]
}
```

1. Read decisions in channel → series → season → episode → scene → shot order. Missing values inherit. Preserve explicit false, zero and null where the key allows them. Keep source, revision, history and lock state. Reject conflicting locks or competing values for one role at one scope.
2. Treat the existing channel theme as the fallback for supported native keys. Translate Studio's explicit `visuals.config.theme` colors into episode decisions for bound renders. Collapse identical same-scope values and flag conflicts for the editor. Keep narrower decisions and inherited locks effective. Resolve per shot before drawing. A renderer limited to a single theme must report incompatible shot choices.
3. Validate registered key types. For the pilot, `look.id` is a slug. Both `label.ink` and `theme.accent` use six-digit hex colors. The designer’s `label.face` value names the ID of a font asset selected for that shot. The `callout.order` value is a nonempty ordered subset of the three distinct positions. Preserve other series decisions. Only declared keys enter a tool's configuration.
4. Resolve every selected use to an exact variant, revision and representation. A variant describes a state. A revision changes the design. A representation supplies a usable format. Verify role permissions and declared controls. Record actual `bytes` and `sha256` for each file and dependency. Resolve a default revision once for the selection and display its exact ID.

### Pin once and reuse

```mermaid
sequenceDiagram
  participant E as Editor
  participant H as Host
  E->>H: Inspect axle
  H-->>E: Marker v2
  E->>H: Accept digest
  H->>H: Recheck files
  H-->>E: Saved selection
```

The editor accepts the selection they saw. A concurrent file change requires another inspection.

Compute `identityDigest` with [Folio's digest helper](../../src/common.mjs) over the record excluding the digest itself. Sort object keys recursively and preserve array order, including use indices. Include resolved fallback values and source revisions. Exclude absolute paths, wall clocks and unrelated library records. Keep per-file stamps separate from this structured digest.

Under the host lock, compare the expected digest, snapshot permitted files with `snapshotSeriesFiles`, recheck source and copy stamps, then publish the complete selection atomically. Store it with the local revision. A failed copy leaves the prior selection usable. Specification 05 should feed the same selection to the assignment and render, include its digest in the relevant input signatures and keep a human-readable explanation available. A library change can offer a new selection. Reopening an accepted cut uses its saved one.

Provide agents with allowed values and logical asset IDs only. Keep native files, local paths and provenance notes on the host. Preserve the [edition policy](../series/library-format.md#pin-a-delivery) for editable source files and dependencies. A role's access grant and a redistribution grant are separate. Missing permissions exclude source bytes from export. Missing files during a rebuild require relinking by verified digest.

## Acceptance and rollout

Proposed tests in `tests/studio-identity.test.mjs` should use isolated directories and synthetic artwork. Start each slice by documenting the concrete command or user action and expected result. Write the failing case before its implementation.

| ID | Fixture or operation | Required result |
| --- | --- | --- |
| 02-A | Open a legacy project and a partially mapped one | Unbound behavior and existing signatures stay unchanged. |
| 02-B | Select both Workshop shots as designer | Same v2 file stamp and order, distinct episode records. |
| 02-C | Change a locked accent or supply two episode colors | Explain both sources and preserve existing settings. |
| 02-D | Remove a required control or deny a font dependency | Reject selection before a job starts. |
| 02-E | Move the entire project, reorder JSON keys, then change a texture | First two digests stay stable. The texture change affects its consumers. |
| 02-F | Escape the root or swap bytes during acceptance | No selection published and no outside bytes copied. |
| 02-G | Register v3 and adopt it only for pulleys | Gears remains pinned to v2. Its accepted edition still verifies. |
| 02-H | Inspect agent payload and exported sources | No private paths, disallowed dependencies or teaching examples. |

**Slice 1** documents binding and inspection, then delivers A–C with a read-only resolver. **Slice 2** documents relinking and failure recovery, then delivers D–F. **Slice 3** documents selective adoption and delivery, then delivers G–H alongside specifications 04 and 05. Run the existing series, Studio render and workflow tests plus the full suite before widening availability.

Enable the pilot only for explicitly bound videos. Unbinding stops future selection and preserves historical records. Keep old projects readable without a rewrite. Before extending the pilot, decide how separate Studio projects should share a trusted library outside either root and how long to retain large local snapshots. Measure repeated assets and relink frequency first.
