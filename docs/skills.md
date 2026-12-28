# Find a production skill

Run these commands from the checkout root after [local setup](../README.md#local-setup). They read the local registry and stage definitions without starting Studio or loading renderers. They never edit a project, run a tool, contact a provider or install a package.

## Find a label rule from two stages

The Workshop series needs a label beside the axle in a wide video, `gears`, and a vertical one, `pulleys`. The cover artist starts from Thumbnail. The animator starts from Scenes. Both should find one copy of the method.

```sh
node src/cli.mjs skills check
node src/cli.mjs skills list \
  --stage scenes
node src/cli.mjs skills list \
  --stage thumbnail
node src/cli.mjs skills show \
  folio-label-placement
```

Both lists include `folio-label-placement` at version `1.0.0`. With no host inventory, the picture guides appear unavailable. You can still browse the skill. The summary includes these lines.

```text
Stages    scenes, thumbnail
Inputs    anchor, label, layout
Outputs   label-box
```

Use `show` to see the description, parent stages, roles, tool alternatives and links. Follow a linked **skill ID** with another `show`. Only `requires` means the other skill must run first. Suggestions are opt-in and related links are for browsing. Keep a set of visited IDs when following links automatically. Reverse dependencies include a path from each consumer back to the skill.

Read the [placement instructions](../skills/folio-label-placement/SKILL.md) for the method. For the picture capability, open the guide for [Folio native](../skills/guides/folio-native/GUIDE.md), [Remotion](../skills/guides/remotion/GUIDE.md) or [HyperFrames](../skills/guides/hyperframes/GUIDE.md). Use a guide ID with `list --tool` to find skills that support it.

To read the tiny worked example locally, ask for it explicitly.

```sh
node src/cli.mjs skills show \
  folio-label-placement --example
```

The example lives under References in the skill. Ordinary listings and plans omit the example, the instructions and filesystem paths. Studio never receives the example.

## Check stage coverage

Before assigning the Workshop video, find which stages still need a method.

```sh
node src/cli.mjs skills coverage
node src/cli.mjs skills coverage --json
```

Expect **8 gaps, 2 drafts and 0 covered** across the ten Studio stages. Scenes and Thumbnail both list `folio-label-placement@1.0.0`. A gap means no skill is registered for that stage. A draft gives you a method to inspect. Plan to do the work manually until a reviewer has checked the method and the required tools.

For automation, read `schemaVersion` 1, `counts` by stage status and `stages` in Studio order. Each stage has an ID, label, status and a list of skills sorted by ID. Each skill reports its ID, version, status and pending checks.

- All drafts need `method-review`. A tool requirement anywhere in the prerequisite chain adds `operation-proof`.
- The default registry contains reading guides. Even with `--host examples/skills/workshop.json` no stage can become `covered`. The separate operation registry supports [timed reveals](skill-qualification.md), [keyed motion in Blender](blender-qualification.md), [Workshop callouts](workshop-qualification.md) and [silent plate checks](finish-qualification.md). Follow the [assembly handoff](look-handoff.md) to use the last two together.
- Gaps are a successful read. An invalid list stops the whole report with exit 2.

To check the [placement reference](../skills/folio-label-placement/references/example.md) separately, run the native test with the bundled font and FFmpeg.

```sh
node --test \
  tests/skill-placement.test.mjs
```

Expect the left box to fit and the crossing variant to fail the placement rule. The test renders a temporary scene, decodes a frame and checks the box edges and visible lettering. If it fails, check the reference, font and frame before relying on the method. A passing test leaves coverage unchanged. Review readability in the finished shot yourself.

## Filter by tool or look

```sh
node src/cli.mjs skills list \
  --tool hyperframes
node src/cli.mjs skills list \
  --stage scenes --tool hyperframes \
  --look technical-drawing \
  --host \
    examples/skills/workshop.json \
  --json
```

Filters intersect. A match can still be unavailable. The Workshop host fixture supplies a synthetic inventory and a projection of one look for browsing. It lists only the native guide as available, so the second command includes placement with an explanation about HyperFrames. Without a look catalog, a look query reports the missing catalog. Supply the authorized host file or drop the look filter.

## Register a trusted skill

Folio loads its shipped list from `skills/registry.json`. To add a local list for just one command, pass `--registry /path/to/registry.json` explicitly. Choose the file yourself. Never accept registry or host settings from a project or request. A registry file sits beside the directories it names. No parent or child directories are scanned.

```json
{
  "schemaVersion": 1,
  "skills": ["my-label-review"],
  "guides": []
}
```

Put three regular files under `my-label-review/`.

- `SKILL.md` starts with YAML frontmatter between lines of three dashes. Set `name` to the directory ID and `description` to a nonblank string of up to 1,024 characters. Use plain data without tags or aliases. Under `## References`, include a direct Markdown link to `references/example.md`.
- `references/example.md` uses four headings in order, each exactly once at the top level, with visible content under each. Use `## Input` for the facts and units, `## Method` for the choice, `## Expected result` for the outcome and `## Check` for a passing observation and a change that should fail. Keep it to one screen. Headings inside quotes or code blocks do not count. A comment alone leaves a section empty.
- `skill.json` describes the roles and links. Use every field shown below.

```json
{
  "schemaVersion": 1,
  "id": "my-label-review",
  "version": "1.0.0",
  "stages": ["scenes"],
  "inputs": ["label-box"],
  "outputs": ["review-note"],
  "requires": [
    "folio-label-placement"
  ],
  "suggests": [],
  "related": [],
  "toolGuides": {}
}
```

Use up to 64 lowercase ASCII letters or digits with single hyphens between groups for IDs and roles. Versions have three numeric parts. Assign a new version when changing a published package. Use a new ID when renaming. Stages must come from [Studio](../src/studio.mjs). A prerequisite must cover every stage of the skill that requires it. Only required links must be acyclic. Each output role has one writer in a selection.

Each key in `toolGuides` names a required capability and its nonempty array lists alternative guide IDs. Each registry guide entry has an `id` and `version` and points to `guides/<id>/GUIDE.md`. These are reading guides. A host determines which operations it has verified separately. The [Workshop host file](../examples/skills/workshop.json) contains `schemaVersion` 1, an `available` array of guide IDs and an optional `looks` object mapping look IDs to required skill IDs. The default inventory is empty.

Use UTF-8 files up to 1 MiB each, with a maximum of 32 KiB for frontmatter. Write `schemaVersion` as the integer `1`. A registry load supports up to 1,024 entries across all skills and guides. Under References, use a direct Markdown link with a visible text label. Keep the link and at least one block of content per example section free of raw HTML tags. Image descriptions and invisible characters alone cannot supply the text.

Folio checks every dependency before browsing or planning, including when a host calls the planner directly. For example, a Scenes skill cannot require an audio-only skill. Fix that stage mismatch or remove the dependency. If a required cycle appears, follow the reported path and correct the link before trying again.

The combined registry can contain up to 65,536 guide choices after inheritance. Each skill counts the choices it inherits, including one slot for each capability with no common choice. If the registry exceeds the limit, narrow the local list to the skills and prerequisites you need.

Try `skills check --registry /path/to/registry.json` before using the new list. A duplicate ID, repeated key, unknown field, invalid reference, missing file or symlink invalidates the entire load. Fix the reported package and relative file or omit the local list. No persistent index or project migration is needed.

If your local examples were single paragraphs, omit `--registry` to keep using shipped skills while you add the four sections. Bump the changed package versions, check the list again and regenerate affected previews. The example contributes to the skill digest.

## Preview an assignment

For a local dry run, use the two Workshop requests with the synthetic host. Each video supplies the same input roles. A placement preview does not include the shot data, apply a look or start a render.

```sh
node src/cli.mjs skills resolve \
  --request \
    examples/skills/gears.json \
  --host \
    examples/skills/workshop.json \
  --json
node src/cli.mjs skills resolve \
  --request \
    examples/skills/pulleys.json \
  --host \
    examples/skills/workshop.json \
  --json
```

Both previews pin the same placement skill and native guide. Their digests agree because reordering roles does not change a request. The host must verify each guide for the actual operation before listing it as available in a real assignment. The fixture models a host decision and makes no claim about installed software.

Compare [gears](../examples/skills/gears.json) and [pulleys](../examples/skills/pulleys.json). Each request contains exactly four fields.

```json
{
  "stage": "scenes",
  "requested": [
    "folio-label-placement"
  ],
  "tools": {
    "picture": "folio-native"
  },
  "inputs": [
    "layout", "anchor", "label"
  ]
}
```

Use an empty `requested` array and empty `tools` object to work manually. Supply unique role names in `inputs`. Each required role must come from the assignment or a direct or indirect prerequisite. Two unrelated roots cannot supply inputs to each other. The resolver emits each prerequisite once, before its consumers, breaking ties by ASCII ID. It records every immediate reason for inclusion and leaves unselected suggestions separate.

For each capability the selected skills must agree on a guide. With no explicit choice, a single available match wins. When several match, select one in `tools`. An explicit choice is never replaced automatically. Try the first command without `--host` to see an unavailable choice.

| Exit | Meaning | Next step |
| --- | --- | --- |
| 0 | Successful read or complete preview | Inspect the selection, ordered pins and reasons |
| 2 | Invalid arguments, request, registry or host data | Correct the reported field, missing reference or cycle and retry |
| 3 | Valid request with blockers and a null `planDigest` | Supply a `MISSING_INPUT`, remove a conflicting writer or respond to `TOOL_CHOICE_REQUIRED` or `TOOL_UNAVAILABLE` |

Add `--json` for machine output. In a plan, `skills` and `guides` are ordered lists of ID, version and digest. Read `reasons` to see requested roots, immediate parents and explicit or inferred guide choices. The `suggestions` list excludes selected skills. A `TOOL_CONFLICT` means the skills lack a common guide or the named choice is incompatible.

Invalid calls write errors to stderr. A missing or unreadable request reports `INVALID_REQUEST`. A missing or unreadable host file reports `INVALID_HOST`. Check the matching file before changing the registry. A blocked preview goes to stdout and includes a corrective action per blocker. On success the plan digest covers the normalized request, ordered skill and guide pins and capability choices. Each pin records the ID, exact version and content digest. The digest covers all three files of a skill, including the example, or the single `GUIDE.md` file of a guide. Editing an unrelated file cannot change it. Rerun against the same request and host before relying on a pin. Review any changed digest. Job dispatch and retaining accepted snapshots belong to the later Studio handoff.
