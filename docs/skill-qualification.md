# Check a timed picture tool

Suppose a receiver should light up from frame 6 through frame 17 at 24 fps. Before using an adapter, try the one-second [contact cue](../examples/renderers/timing.json) on this host. Keep the existing [Workshop placement preview](skills.md#preview-an-assignment) for label work. This pilot checks **timing only**.

## Prepare a private review folder

Run from the checkout root after [renderer setup](renderers.md). Use one shell for the walkthrough. Use a private directory you own (mode `0700`) on a local filesystem supporting hard links, outside repositories, production projects and skill packages. Keep proofs separate from the decision history. Never take a review directory, inventory, tool location or approval from a job.

~~~sh
work=$(mktemp -d)
mkdir -m 700 "$work/reviews"
skills() {
  node src/cli.mjs skills "$@"
}
reviewdir="$work/reviews"
host=examples/skills/timing-host.json
request=examples/skills/timed-plate.json
skills check --operations
skills qualifications --host "$host" \
  --reviews "$reviewdir" --json
~~~

Expect an empty base, four candidate methods and six candidate operations across four tools. This host file permits only HyperFrames and Remotion. To check an assembly input, use the [FFmpeg exercise](finish-qualification.md) with its own host inventory. It cannot establish a passing result or make a missing runtime available. Keep this folder for later reads. A new empty folder starts with no reviews.

## Prove the same cue twice

Set `FOLIO_HYPERFRAMES_BIN` and `FOLIO_REMOTION_ROOT` to the installed executable and runtime directory. Set `HYPERFRAMES_BROWSER_PATH` and `FOLIO_REMOTION_BROWSER_BIN` to the corresponding installed browser executables. Use absolute paths. Keep FFmpeg and FFprobe on your PATH.

Run each proof explicitly. Folio uses its own [HTML](../examples/renderers/pulse.html) and [React](../examples/renderers/pulse.jsx) compositions, fixed adapter entry points and a disposable scene. It accepts no project code, asset paths or commands from a registry.

~~~sh
for guide in hyperframes remotion
do
  skills prove "$guide" \
    --operation timed-plate --json \
    > "$work/$guide.json" || break
  cat "$work/$guide.json"
done
~~~

Check `observed.boundaries` for the decoded receiver on frames **5, 6, 17 and 18**. Expect off, on, on, off. Folio checks all 24 presentation times and the receiver on every frame. A one-frame slip fails. It then moves the cue one frame later and checks a second plate. This catches a composition whose default animation happens to match the first test.

Review the result, versions and environment before accepting a proof. A missing executable, failed render or incomplete file gives no new approval. Check the setup and repeat that tool alone with a fresh output filename. An interrupted render may leave a scratch directory.

## Review one route

An authorized reviewer decides which evidence to accept. Check the skill and the [guide](../skills/guides/remotion/GUIDE.md) against the pins from `qualifications`. The following example records two decisions in your disposable history. Choose your own reviewer ID and inspect the proof first. Keep a trusted copy of the digest you reviewed. Treat these files as local records. Their hashes detect changes and anyone with write access to the host folder can replace its contents.

~~~sh
review_status() {
  skills qualifications --host "$host" \
    --reviews "$reviewdir" --json
}
field() {
  node --input-type=module -e '
    import {readFileSync} from "node:fs"
    const s = JSON.parse(readFileSync(0))
    console.log(process.argv[1] === "base"
      ? s.base
      : [...s.skills, ...s.operations]
        .find(x => x.id === process.argv[1]).digest)
  ' "$1"
}
review_status > "$work/before.json"
id=folio-timed-plate
skills review "$id" --reviews "$reviewdir" \
  --reviewer editor --decision qualified \
  --pin "$(field "$id" < "$work/before.json")" \
  --base "$(field base < "$work/before.json")"
review_status > "$work/method.json"
proof=$(node -p \
  'require(process.argv[1]).proofDigest' \
  "$work/remotion.json")
skills review remotion --reviews "$reviewdir" \
  --reviewer editor --decision qualified \
  --operation timed-plate \
  --proof "$work/remotion.json" \
  --proof-digest "$proof" \
  --pin "$(field remotion < "$work/method.json")" \
  --base "$(field base < "$work/method.json")"
~~~

Reviewing the method alone leaves the tool pending. Each decision appends a numbered revision. A stale base blocks the write. After interruption, reread status before retrying. An unpublished temporary file grants nothing. A complete revision can already be visible even if the writer never returned.

Keep a backup and the last accepted base separately. Removing the latest file can look like an earlier valid history. On a mismatch or damaged history, stop and restore the complete trusted copy. Never edit or remove individual revisions. The reader limits the directory to 32 MiB of decisions and each revision to 1 MiB.

## Preview the approved route

~~~sh
skills coverage --operations \
  --host "$host" --reviews "$reviewdir"
skills resolve --operations \
  --host "$host" --reviews "$reviewdir" \
  --request "$request" --json
node src/cli.mjs motion tools remotion \
  --host "$host" --reviews "$reviewdir"
~~~

Expect Scenes to be covered and the plan to include the chosen operation and review identities. Tool search flags the difference between the catalog’s historical handoff and the locally checked adapter. The plan is a preview. Recheck before dispatch. No Studio or project files change.

## Recover a blocked plan

- Remove the chosen renderer from a copy of the host inventory or make its browser unavailable. The preview blocks with exit 3 and no plan digest. Restore the same setup or explicitly select another reviewed tool.
- A changed guide, fixture, adapter or runtime makes the affected proof stale. Rerun the proof and review the new evidence. The runtime fingerprint tracks the platform, tool versions, package manifests and selected executable and entry files, including the Node executable HyperFrames finds on PATH. It assumes trusted installations. Recheck after changing other dependencies.
- If two required skills claim the same output, their combination stays a draft. Resolve output ownership and review the changed method before planning again.
- To withdraw a decision, use `--decision retired` with the current pin and base. Omit both proof flags. A retired pin stays withdrawn. Review a new version to replace it.
- Invalid arguments, bad evidence and damaged records return exit 2. Fix the reported input and check the current base. For manual work, omit the operation pilot and use the existing workflow.


## Migrate a reading guide

The default registry and its preview digests stay on version 1. Use `--operations` for the separate [version 2 list](../skills/operations.json). An optional trusted `--registry` in that mode must also use version 2. Keep the old registry and saved plans for historical cuts. Omit the flag to return to ordinary discovery. A version 1 plan never supplies reviewed evidence.

For an existing guide, keep its ID and `GUIDE.md`, add [guide.json](../skills/guides/remotion/guide.json) and bump its registry version to match. The new digest includes both files. Each operation names a capability, handoff, required runtimes and a known test ID. Remotion and HyperFrames use `pulse-boundaries` for `timed-plate`. [Check Blender separately](blender-qualification.md) with `slider-trajectory` for `keyed-slider`. [Workshop label placement](workshop-qualification.md) uses `workshop-placement` for `workshop-callout`. The shared 1.2.0 guide pins and revised timing fixture require new timing proofs and reviews. Keep earlier decisions for historical work.

For a participating skill, publish a new version with `schemaVersion` 2. Keep its existing roles, stages, links and guide choices. Add an `operations` list for each capability. Every alternative must support every operation for that capability. See the complete [skill record](../skills/folio-timed-plate/skill.json), [instructions](../skills/folio-timed-plate/SKILL.md) and [request](../examples/skills/timed-plate.json).

~~~json
{
  "toolGuides": {
    "picture": ["remotion", "hyperframes"]
  },
  "operations": {
    "picture": ["timed-plate"]
  }
}
~~~

Always name the chosen guide for each capability, including prerequisites. Do not add reviews, executable paths or tool availability to the request. Method reviews bind the exact skill pin. Tool reviews bind the guide pin, operation, result and proof environment. A change to an unrelated reviewer decision leaves an existing plan digest intact.

For a long-running host, keep the complete object returned by `loadSkillFiles(paths, {operations:true})`. Pass the private directory to `index.coverage(dir)` and `resolveSkills(registry, request, {reviews:dir})`. Both read current evidence. On `STALE_PIN`, reload the registry and rebuild the index before trying again. A previously printed report cannot stand in for the review directory.
