# Preview a Workshop callout

A wide drawing and a Short share one axle marker. Before rendering, check where the label fits and whether a caption hides it on any frame. This local preview reads the current designer choices. It never changes a saved cut, starts a renderer or approves a tool.

## Compare the two shots

Run from a checkout after [local setup](../README.md#local-setup). Use one shell and a fresh copy of [Workshop](studio-identity.md#try-two-videos) with the original v2 marker.

~~~sh
d=$(mktemp -d) || exit 1
p="$d/Workshop"
studio() {
  node src/cli.mjs studio "$@"
}
studio init "$p" --title Workshop
studio add "$p" gears --title Gears --format hd
studio add "$p" pulleys --title Pulleys --format short
cp -R examples/identity "$p/library"
cp assets/fonts/DMSans.ttf assets/fonts/DMSans-LICENSE.txt "$p/library/"
~~~

~~~sh
preview() {
  studio look "$p" "$1" --target scene/axle \
    --request "$2" \
    --host examples/skills/timing-host.json \
    --json
}
preview gears examples/looks/gears.json > "$d/wide.json"
preview pulleys examples/looks/pulleys.json > "$d/short.json"
node -e '
  for (const file of process.argv.slice(1)) {
    const plan = require(file)
    const label = plan.placements[0]
    console.log(plan.video, label.side,
      label.frames[0].box, label.rejected)
  }
' "$d/wide.json" "$d/short.json"
~~~

Expect Gears on the right at `[874,444,1114,516]` and Pulleys on the left at `[636,764,876,836]`. The Short would need 138 more pixels to fit the right option. The side stays fixed from frame 6 through 17. Each entry includes the marker, leader and label bounds.

![The label fits right in Gears and left in Pulleys. The hatched area shows the rejected overhang.](diagrams/workshop-callout-bounds.svg)

## Test a single-frame conflict

~~~sh
node -e '
  const r = require("./examples/looks/gears.json")
  r.obstacles.push({
    id: "badge", startFrame: 12, endFrame: 13,
    box: [950,460,990,500]
  })
  console.log(JSON.stringify(r))
' > "$d/clash.json"
preview gears "$d/clash.json" > "$d/result.json"
node -e '
  const l = require(process.argv[1]).placements[0]
  console.log(l.side,l.rejected)
' "$d/result.json"
~~~

Expect left for the whole cue. The rejected right option names frame 12 and `badge`. Now require the right side. A manual choice gets one attempt.

~~~sh
node -e '
  const request = require(process.argv[1])
  request.labels[0].side = "right"
  console.log(JSON.stringify(request))
' "$d/clash.json" > "$d/manual.json"
if preview gears "$d/manual.json" > "$d/blocked.json"
then
  echo "Unexpected placement"
  exit 1
else
  test "$?" -eq 3
fi
node -e '
  const plan = require(process.argv[1])
  console.log(plan.fontSize, plan.blockers)
' "$d/blocked.json"
~~~

The result keeps the 42 px type size and reports a `COLLISION` on the right. Move the badge or remove the manual choice and try again. Write each attempt to a fresh file so a failed command cannot truncate your earlier result.

## Adapt a request

Copy [Gears](../examples/looks/gears.json) or [Pulleys](../examples/looks/pulleys.json). The command reads the current Studio dimensions and [designer selection](studio-identity.md). A saved identity or cut stays untouched.

- Keep the exact [technical drawing recipe](../examples/looks/technical-drawing.json) ID and version. Supply `picture` as `remotion` or `hyperframes`. The separate [host file](../examples/skills/timing-host.json) allows a reading guide. Neither tool needs to be running.
- Supply a positive `fps` and 1–3,600 `frames`. Frame numbers start at zero. Include `startFrame` and stop just before `endFrame`. Set `scale` to 1 or 0.5. Both output dimensions must be whole pixels.
- Enter full-size video pixels, even at half scale. Use one `anchor` pair or supply `anchors` with one projected [x, y] pair per visible frame. The origin is the top left. An obstacle protects a `[left,top,right,bottom]` box while visible. Touching edges are allowed.
- Give each label an integer `priority` and a single line of 1–128 printable ASCII characters with visible text. An optional `side` must appear in an unlocked `callout.order`. Try `above` on Pulleys with `scale` set to 0.5. Expect a 21 px label at `[390,352,510,388]`.
- Use unique IDs up to 64 characters with lowercase letters, digits and single hyphens between words. Allow 1–32 labels, up to 64 obstacles and at most 8,192 visible label frames summed across cues. Use a regular UTF-8 JSON file up to 1 MiB. Avoid links, duplicate keys, extra fields or rounded numbers. Write numbers as `JSON.stringify` would.

These exercises use version 1.0.0 with 42 px type and an 18% caption band. For the longer cue and 96 px type, follow the [1.1.0 walkthrough](look-handoff.md#check-the-larger-label). Both versions keep the same caption band. If you see `INVALID_RECIPE`, restore the matching file from the checkout. A changed design needs its own supported version.

The pilot recognizes the standard Workshop marker at [v2](../examples/identity/marker.svg) or [v3](../examples/identity/marker-v3.svg) and the [bundled DM Sans](../assets/fonts/DMSans.ttf). It checks the selected bytes and records dependency stamps. It measures text locally. Unsupported artwork, lettering or fonts block the preview.

## Read the result

Check `controls` for the ink, face and side order, including the source key, scope and lock. Check `assets` for the exact revisions and hashes. The planner reserves manual choices first, then automatic choices. Within each group higher priority wins, with ties settled by ID in ASCII order. It checks the marker, leader and label box against the inset, caption band and other reservations on every visible frame. It never shrinks the type to fit.

Inspect `placements[].frames` for the bounds and `rejected` for the first failure on each earlier side. The planner keeps earlier placements fixed. If no side fits, try a different priority, reframe the shot or split the cue. See the [geometry rules](specs/04-look-recipes.md#placement-and-timing).

Keep the report private. The `previewDigest` binds the recipe, request, identity, reading plan and result. The `readingPlan` identifies guidance only. Both placement rendering and finishing remain `unverified`. A preview grants no permission to dispatch a job or reuse a render.

To check the actual pixels, run the [Workshop proof](look-proof.md) with the original v2 marker. Gears selects Remotion and Pulleys selects HyperFrames. To [check the same shot with both tools](look-proof.md#check-the-same-shot-with-both-tools), preview each choice separately and use its own digest.

## Recovery

| Exit | Where to look with `--json` | What to do |
| --- | --- | --- |
| 0 | Preview on stdout, or `null` for an unmapped video or absent look | Check the video mapping and `look.id` if you expected a layout. |
| 2 | Input error on stderr | Check the command, request, host file and designer access. Fix the named input before retrying. |
| 3 | Blockers on stdout, with no placements and a null digest | Check the rule, asset or failed frame. For `STALE_PREVIEW`, read the shot again and repeat the preview. |

After an interruption, discard any incomplete redirected output and rerun from the current files. The command saves no project state and starts no jobs.
