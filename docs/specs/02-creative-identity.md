# 02 · Creative identity and the asset library

**Accepted · one private series library.** Start with a local, read-only preview of the designer’s decisions and files for one shot. Saving a selection, using it in a render and adopting an update each require a later step.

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

**Both shots should pass.** The inherited choice is the placement rule. The final coordinates depend on the picture. Specification 04 owns that calculation, including what happens when every position is blocked. The [placement skill](../skills.md) teaches the method. Its small teaching example stays in its reference directory.

## What to adopt

[Adobe Creative Cloud Libraries](https://helpx.adobe.com/illustrator/desktop/get-started/learn-the-basics/creative-cloud-libraries.html) lets authors reuse graphics and styles and choose linked or independent copies. Keep the link for discovering updates. Pin a revision for an approved production use. The editor pays one explicit adoption step to keep old cuts reproducible.

The [Design Tokens Community Group format](https://www.designtokens.org/tr/2025.10/format/) describes named values, types and aliases. Use named roles such as `theme.accent` to give a color meaning across tools. Folio already resolves individual keys with scope and provenance. A small registry of supported keys and types fits those records. Defer a full token interchange parser and arbitrary alias chains.

[OpenUSD asset resolution](https://openusd.org/release/api/ar_page_front.html) separates authored identifiers from resolved locations and allows resolution to depend on context. Apply that separation locally. A project selects the library, a shot names an asset, and a host resolves the files. The initial implementation needs neither a network service nor a USD installation.

[After Effects template controls](https://helpx.adobe.com/after-effects/desktop/motion-graphics/work-with-motion-graphics-templates/creating-motion-graphics-templates.html) let a designer expose specific editable properties. Use Folio's existing required controls to reject an incompatible representation before rendering. A declared control still needs an adapter test proving that it affects the output.

### Existing foundations and boundaries

[Series context](../series/context-format.md) already handles inheritance, roles and locks. The [library](../series/library-format.md) already records variants, revisions, representations and rights. [Workflow execution](../../src/workflow.mjs) can snapshot a role's selected files. [Studio rendering](../../src/studio-render.mjs) separately loads a channel or packaged cut and permits six theme color overrides. [Studio assignments](../../src/studio-agent-tasks.mjs) currently send a bounded text brief.

Connect those paths through one resolver. Maintaining a second Studio asset catalog would create competing revision and access rules. A prompt alone would give renderers no enforceable input. Defer cloud synchronization, automated rights judgments, universal support for native editor formats and extraction of styles from user media.

## Engineering contract

### Local inspection and trust

The original draft put the binding in `studio.json`. [Studio responses](../../src/studio-server.mjs) include project settings and can reach a paired browser. Keep this owner-managed file separate at `library/identity.json` under the Studio project. Copy it with the private library. Do not expose it in project settings, stage context, the skill registry or agent requests.

```json
{
  "version": 1,
  "file": "series.json",
  "series": "workshop",
  "episodes": {
    "gears": "gears",
    "pulleys": "pulleys"
  }
}
```

Use the [Workshop inspection guide](../studio-identity.md) from the checkout, with the project folder in `$p`.

```sh
node src/cli.mjs studio identity "$p" gears --target scene/axle
```

Use the same command for `pulleys`. The owner supplies the project, video and target. The first command fixes the role to `designer`, which the series must declare. There is no role flag or remote route. The selector names a unique series **shot** inside its mapped episode. Its parent series scene is a group. Inspection can precede the first Studio scene draft. A skill or look ID cannot load tools or change access.

Require an existing Studio video. A missing binding or omitted mapping returns JSON `null` without opening the manifest. Never infer mappings from titles. Reject unknown binding fields and versions, invalid IDs and repeated episode destinations. Require the selected episode in the named series. A malformed binding stops inspection. A missing library file on a mapped video fails explicitly. Other Studio actions continue working. During future owner-managed updates, verify every mapping before publishing.

Use [project file checks](../../src/project-file.mjs). The manifest path is relative to the library directory. Episode and asset paths are relative to the manifest directory. Require regular local files, reject traversal and redirected paths, check unique episode and shot IDs, and refuse ambiguous JSON including duplicate keys and invalid UTF-8. Use Folio’s serialized number spellings to avoid silently rounded revisions or settings. A trusted local project and cooperating writers are assumed. For a changed read, recheck the projected selection and stop on disagreement. A preview can become stale immediately. It never grants approval.

```mermaid
flowchart TD
  A[Studio video] --> B{Mapped?}
  B -->|No| C[Unbound]
  B -->|Yes| D[Verify series]
  D --> E[Resolve designer rules]
  E --> F[Check asset files]
  F --> G[Recheck preview]
```

### Resolve one shot for one role

Use a local `resolveIdentity(root, {video, shot})` for this pilot. The private result carries `version: 1`, `video`, `series`, `episode`, `scene`, `shot`, `role`, `decisions`, `assets` and `identityDigest`. Reuse [series loading](../../src/series.mjs), [decision resolution](../../src/series-context.mjs) and [asset selection](../../src/series-assets.mjs). A variant may require story facts internally. Never forward the complete series report.

The operator sees typed values, logical scopes, lock history, selected asset IDs, controls and file stamps. Keep source notes, paths, rights text, scripts, board notes, facts and audience material off stdout and stderr. On conflict identify the key and both logical sources, including the original locking scope through equal restatements. Return a nonzero exit with no partial result. Use `--json` for machine-readable errors. This local report still belongs to the creator. The future agent projection will be smaller.

Example series default and shot uses, shown together for comparison. Store the default in the series and both uses on each shot. The placement order is a preference. Geometry belongs to [04](https://github.com/akshanshbhatt/folio/pull/4).

```json
{
  "defaults": [
    {"key":"look.id","value":"technical-drawing","roles":["designer"],"source":"Workshop drawing guide"},
    {"key":"label.face","value":"drawing-face","roles":["designer"],"source":"Workshop type guide"},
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
2. Import only the latest Visual ideas revision’s explicit `outputs.config.theme` at episode scope. Support Studio’s six keys `paper`, `ink`, `accent`, `second`, `muted` and `line` as `theme.*` six-digit hex colors. Preserve the Visual ideas revision. Coalesce identical Studio and series episode values for this role alone, retaining both sources and locks. Reject differing values. Two native series declarations for the same role and key at one scope remain invalid even when equal. A narrower override can change an unlocked value. The render-time channel or packaged cut is unknown here. Defer native brand fallback and per-shot renderer compatibility to [05](https://github.com/akshanshbhatt/folio/pull/5).
3. Validate registered keys throughout the visible history. `look.id` is a slug. `label.ink` is a six-digit hex color. `label.face` names exactly one selected font use, initially a `ttf` representation of a `.ttf` file. File stamps establish byte identity. They do not prove glyph coverage, licensing or adapter support. `callout.order` is a nonempty ordered subset of right, left and above without duplicates. Other series decisions remain in the series and stay outside the inspection.
4. Resolve each designer use to one variant, revision and representation. A variant describes a state. A revision changes the design. A representation supplies a format. Verify role permissions and declared controls. Record actual `bytes` and `sha256` for each selected file and dependency. Resolve a default revision once per inspection and display its exact ID. Retain the order of visible uses and dependencies. A hidden use must not renumber visible rows or alter the digest.

### Pin a reviewed selection

```mermaid
sequenceDiagram
  participant E as Editor
  participant H as Host
  E->>H: Plan axle
  H-->>E: Marker v2, base 0
  E->>H: Accept plan
  Note over H: Verify copies<br/>Link v1
  H-->>E: Receipt
```

The editor [reviews a plan](../studio-identity.md#save-a-reviewed-selection) for the axle shot. Accept the plan’s `approvalDigest` and base. Revision 1 of the selection pins revision v2 of the marker. A concurrent change to the selected bytes requires another inspection.

Compute `identityDigest` with [Folio's digest helper](../../src/common.mjs) over the versioned selection excluding the digest itself. Sort object keys recursively and preserve array order. Include the selected identifiers, values, provenance scopes, source revisions, locks, controls and file stamps. Exclude filesystem locations, free-form notes, wall clocks and unrelated library records. A file stamp describes bytes. The preview digest describes the reviewed choices. Neither is a render cache key or an access token.

Follow the [compound publication protocol](08-project-storage.md#publish-a-private-identity-revision) and recovery tests for 08-G. Acquire the Studio lock before the series lock with bounded waiting. Check owner authority, expected base and preview digest again. Prepare permitted files using `snapshotSeriesFiles`, recheck source and copy stamps, then publish a complete selection with the local revision through one commit point. A failed copy leaves the prior selection usable. Reconcile an uncertain reply before retrying. Keep slow rendering and provider calls outside the lock.

Specification 05 should feed the accepted selection to assignments and renders. Record the actual effective picture inputs and their separate digest. A current library preview may differ from both. Opening an accepted cut uses its saved selection. No live library change invalidates an old cut by itself.

Provide agents with allowed values and logical asset IDs only. Keep native files, local paths and provenance notes on the host. Preserve the [edition policy](../series/library-format.md#pin-a-delivery) for editable source files and dependencies. A role's access grant and a redistribution grant are separate. Missing permissions exclude source bytes from export. Missing files during a rebuild require relinking by verified digest.

### Prepare one handoff

The [Workshop handoff](../studio-identity-handoff.md) uses existing series registration, impact and adoption. A working change still needs a reviewed Studio acceptance on its target. Check the saved bytes and current designer permissions before sharing. A different live selection blocks a new handoff of that revision. Old private records and editions remain independently verifiable.

~~~mermaid
flowchart TD
  A[Verify access] --> B{Export?}
  B -->|Yes| D[Check grants]
  B -->|No| C[Scoped brief]
  D --> E{Approved?}
  E -->|No| F[Stop]
  E -->|Yes| G[Verify and pin]
~~~

An agent gets only the visible values, lock flags and logical asset choices. A trusted renderer gets those inputs plus controls and file stamps. Hash the canonical versioned renderer inputs separately from the approval. Actual placement, job dispatch and render signatures remain with 04 and 05.

An edition requires a distinct approval over the saved receipt, currently permitted bytes and public attribution, local owner and destination. Reject conflicting grants for identical content. Copy from verified private storage using digest names. Recheck permissions, contents and destination before publishing. Keep incomplete directories private and preserve any replacement owned by another writer.

## Acceptance and rollout

The [inspection tests](../../tests/studio-identity.test.mjs) use disposable projects and the shared Workshop library. Start each slice by documenting the concrete command or user action and expected result. Write the failing case before its implementation.

| ID | Fixture or operation | Required result |
| --- | --- | --- |
| 02-A | Open a legacy project and a partially mapped one | Return null without creating files. Preserve Studio settings, assignment and render signatures on both mapped and unmapped inspection. |
| 02-B | Select both Workshop shots as designer | Same marker v2 and font v1 stamps and order, distinct episodes and digests. Deny invalid values and omit unrelated content. |
| 02-C | Change a locked accent or supply two episode colors | Identify both sources without disclosure or mutation. Equal imported colors preserve locks. An unlocked shot override wins. |
| 02-D | Remove a required control or deny a font dependency | Reject selection before a job starts. |
| 02-E | Move the entire project, reorder JSON keys, then change a texture | First two digests stay stable. The texture change affects its consumers. |
| 02-F | Escape the root or swap bytes during acceptance | No selection published and no outside bytes copied. |
| 02-G | Register v3 and adopt it only for pulleys | Gears remains pinned to v2. Its accepted edition still verifies. |
| 02-H | Inspect agent payload and exported sources | No private paths, disallowed dependencies or teaching examples. |

**Slice 1** documents binding and inspection, then delivers A–C with a read-only resolver. **Slice 2** documents relinking and failure recovery, then delivers D–F. **Slice 3** documents selective adoption and delivery, then delivers G–H alongside specifications 04 and 05. Run the existing series, Studio render and workflow tests plus the full suite before widening availability.

**Recovery and limits.** On a missing file, broken mapping or denied control, the owner should check the registered IDs, grants and bytes, then inspect again. On a lock conflict, compare the two scopes and revise the editable source. Never silently choose another font, drop a required dependency or weaken a lock. Treat a missing or changing source during acceptance as a failed attempt. Preserve the prior selection and inspect staging before cleanup. The storage maintainer owns interruption tests before any writer ships. The handoff maintainer must verify recipient and redistribution limits before exporting.

Enable the pilot only for explicitly bound videos. Unbinding stops future selection and preserves historical records. Keep old projects readable without a rewrite. Before extending the pilot, decide how separate Studio projects should share a trusted library outside either root and how long to retain large local snapshots. Measure repeated assets and relink frequency first.
