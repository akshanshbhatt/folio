# Inspect the look of a Studio shot

Workshop has a wide video about gears and a Short about pulleys. Both need the same typeface and axle marker. Check the actual files, inherited rules and locks before briefing the designer.

This is a local, read-only preview for the designer role. The owner selects a trusted project and a shot. The command never saves a selection, sends a prompt, opens a server or changes a render. Keep the report private. Its digest identifies a preview and grants no permission.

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

Compare each asset’s `sha256` and `bytes` across the reports. Matching stamps confirm the same file content. Check that your tools actually support the controls and glyphs and that you may use the material. The same placement preference can lead to different coordinates in a Short. The preview does not calculate positions.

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

## Connect your own project

Use [identity.json](../examples/identity/identity.json) as a template at `library/identity.json` inside the project. Keep it out of `studio.json` and public repositories. Name the series, its manifest relative to the library folder and a one-to-one map from Studio video IDs to registered series episodes. A video omitted from the map remains unbound. The selector `scene/axle` means the unique shot `axle` inside that episode, even before a Studio scene draft exists.

Follow the [series context format](series/context-format.md) and [asset guide](series/library-format.md). Declare `designer` in the series roles. Keep files local, without links or traversal. Omit a revision to use its registered default. An explicit `null` is invalid for a revision or a list of uses, controls, requirements or dependencies. Use control names like `handle.turn` that begin with a letter and contain only letters, digits, dots, hyphens or underscores. Use the numbers as Folio writes them. Only declared visual keys appear. Decisions show the winning scope, prior choices and locks. A `revisionDigest` identifies a series revision without printing its author’s notes. The latest Visual ideas colors enter at episode scope. Look for `visualsRevision` and, when both sources agree, `episodeDefault`. Matching episode values keep the lock. Conflicting values need review. A narrower scope can change an unlocked choice. Render-time brand defaults are outside this preview.

On missing, changing or invalid inputs, verify the mapping, IDs, numeric values, permissions, required controls and files locally. Keep the previous cut and retry after correcting the source. Never bypass a lock by dropping a dependency or widening a role. Source notes and file paths stay private. Back up the whole library with the project. Removing a video’s mapping stops future inspection for that video.
