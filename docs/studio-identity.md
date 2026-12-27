# Inspect the look of a Studio shot

Workshop has a wide video about gears and a Short about pulleys. Both need the same typeface and axle marker. Check the actual files, inherited rules and locks before briefing the designer.

The owner selects a trusted local project and a shot. The default command previews the designer’s choices without writing. Only an explicit acceptance saves a selection. Keep the report private. Its digest identifies a preview and grants no permission.

## Try two videos

Run from the checkout in a POSIX shell. Start with a disposable project. The last command prints JSON `null` because the owner has not supplied a library.

~~~sh
d=$(mktemp -d) || exit 1
p="$d/Workshop"
studioExample() {
  node src/cli.mjs studio "$@"
}
studioExample init "$p" --title Workshop
studioExample add "$p" gears --title Gears --format hd
studioExample add "$p" pulleys --title Pulleys --format short
studioExample identity "$p" gears --target scene/axle
~~~

Copy the [Workshop library](../examples/identity/series.json) and the bundled typeface and license once for the project. Each episode lists its own shots and references the shared assets.

~~~sh
cp -R examples/identity "$p/library"
cp assets/fonts/DMSans.ttf assets/fonts/DMSans-LICENSE.txt "$p/library/"
studioExample identity "$p" gears --target scene/axle > "$d/wide.json"
studioExample identity "$p" pulleys --target scene/axle > "$d/short.json"
cat "$d/wide.json"
cat "$d/short.json"
~~~

Expect different episode IDs and `identityDigest` values. Both results select `technical-drawing`, prefer right, left and then above, and list the same two files in order.

![Workshop marker v2 with a teal ring and crosshairs at the axle center](../examples/identity/marker.svg)

- `axle-marker` selects the `standard` variant, revision `v2`, as SVG.
- `drawing-face` selects the `regular` variant, revision `v1`, as TTF.

Compare each asset’s `sha256` and `bytes` across the reports. Matching stamps confirm the same file content. Check that your tools actually support the controls and glyphs and that you may use the material. The same placement preference can lead to different coordinates in a Short. Use the separate [Workshop placement preview](look-placement.md) to calculate positions and diagnose blocked frames.

## Resolve a conflict

The series locks `theme.accent`. Try a different color in Visual ideas on the disposable project.

~~~sh
printf '%s\n' '{"config":{"theme":{"accent":"#bb3344"}}}' > "$d/color.json"
studioExample save "$p" gears --target visuals --base 0 --outputs "$d/color.json"
studioExample identity "$p" gears --target scene/axle --json
~~~

Expect a nonzero exit, no partial report and a JSON error naming `theme.accent`, the series and Visual ideas. The inspection leaves the saved revision in place. Review the rule with its owner. To inherit the series color again in this example, replace only the sample output with an empty theme.

~~~sh
printf '%s\n' '{"config":{"theme":{}}}' > "$d/inherit.json"
studioExample save "$p" gears --target visuals --base 1 --outputs "$d/inherit.json"
studioExample identity "$p" gears --target scene/axle
~~~

## Save a reviewed selection

Use this on one trusted local machine. In the Workshop project above, plan a save for Gears. Check the video, shot, choices, file stamps and current identity revision before accepting.

~~~sh
studioExample identity "$p" gears --target scene/axle --plan > "$d/plan.json"
cat "$d/plan.json"
~~~

The plan contains the preview in `selection`, a `base` of zero for this first save, and an `approvalDigest`. The portable `identityDigest` identifies the choices. The approval also binds this account, project directory, video directory and previous identity revision. Plan again on a new copy. Neither digest grants access.

~~~sh
approval=$(node -p 'require(process.argv[1]).approvalDigest' "$d/plan.json")
studioExample identity "$p" gears --target scene/axle --accept "$approval" --base 0
studioExample identity "$p" gears --target scene/axle --saved latest
studioExample identity "$p" gears --target scene/axle --accept "$approval" --base 0
~~~

Expect revision 1 with `replayed: false`, the saved selection with the same identity digest, then revision 1 with `replayed: true`. Folio keeps one private copy of each distinct file per shot across its revisions. The identity counter belongs to this video and shot. It is independent of scene drafts. Accepting starts no job and changes no assignment, render or cut. Pulleys has its own history.

## Relink files by content

Suppose an artist moves the marker. This example updates the private series entry to point to the new location. Compare the resulting digest with the saved one.

~~~sh
mv "$p/library/marker.svg" "$p/library/moved.svg"
node - "$p/library/series.json" <<'JS'
const fs = require('node:fs')
const file = process.argv[2]
const series = JSON.parse(fs.readFileSync(file))
series.assets['axle-marker'].variants.standard.revisions.v2.representations.svg.file = 'moved.svg'
fs.writeFileSync(file, JSON.stringify(series, null, 2) + '\n')
JS
studioExample identity "$p" gears --target scene/axle --relink 1
studioExample identity "$p" gears --target scene/axle --saved 1
~~~

Expect revision 1 again. The owner chooses the replacement in the library. `--relink 1` verifies that the full current selection still matches revision 1, including byte counts and SHA-256 for the files and dependencies. It can restore missing private copies from that selection. It never replaces a damaged file or appends a revision. A different design, changed permission or missing control requires review. If the project or library has advanced, a new plan cannot repair the old selection. Restore a verified backup on a disposable copy, including the original Visual ideas revision and library. Verify the saved revision there before restoring the missing file.

Ready to use the saved revision? [Update the Short and prepare a handoff](studio-identity-handoff.md). Keep Gears on the original design and export only approved files.

## Recover an interrupted save

- Read `--saved latest` first. No saved selection returns `null`. Use `--saved 1` for a particular revision, even after unbinding. A saved read verifies its files independently of the current library.
- After a lost reply, check the intended revision and digest. If the library is still available and authorized, retry the **same** approval and base on the original project. An exact retry returns the original receipt even after a newer edit. A competing edit or changed input requires a fresh plan. Wait out a busy lock. Do not delete it.
- Back up the entire project including `.folio/identity`. Stop on gaps, corrupt records, changed copies or a suspected incomplete restore. Preserve the evidence. The owner should verify a backup before restoring it. If only a copy is missing, use the relink procedure above. An interrupted relink can be repeated. Verify the saved revision before using it.
- Keep prepared files after an interruption until the storage maintainer checks all references. Never infer success from those files. Disabling the writer leaves saved history intact. This pilot assumes cooperating local writers. It cannot detect every manual edit or lost tail, protect against sync clients or guarantee recovery from power loss.

## Connect your own project

Use [identity.json](../examples/identity/identity.json) as a template at `library/identity.json` inside the project. Keep it out of `studio.json` and public repositories. Name the series, its manifest relative to the library folder and a one-to-one map from Studio video IDs to registered series episodes. A video omitted from the map remains unbound. The selector `scene/axle` means the unique shot `axle` inside that episode, even before a Studio scene draft exists.

Follow the [series context format](series/context-format.md) and [asset guide](series/library-format.md). Declare `designer` in the series roles. Keep files local, without links or traversal. Omit a revision to use its registered default. An explicit `null` is invalid for a revision or a list of uses, controls, requirements or dependencies. Use control names like `handle.turn` that begin with a letter and contain only letters, digits, dots, hyphens or underscores. Use the numbers as Folio writes them. Only declared visual keys appear. Decisions show the winning scope, prior choices and locks. A `revisionDigest` identifies a series revision without printing its author’s notes. The latest Visual ideas colors enter at episode scope. Look for `visualsRevision` and, when both sources agree, `episodeDefault`. Matching episode values keep the lock. Conflicting values need review. A narrower scope can change an unlocked choice. Render-time brand defaults are outside this preview.

On missing, changing or invalid inputs, verify the mapping, IDs, numeric values, permissions, required controls and files locally. Keep the previous cut and retry after correcting the source. Never bypass a lock by dropping a dependency or widening a role. Source notes and file paths stay private. Back up the whole library with the project. Removing a video’s mapping stops future inspection for that video.
