# Check keyed motion in Blender

A scene can have the right duration and still move the wrong way or one frame late. This check follows an orange slider in a one-second plate from the [Blender scene](../examples/renderers/slider.py). Keep its evidence separate from the [browser reveal test](skill-qualification.md).

## Render the example

Use the [local setup](../README.md#local-setup) and a trusted Blender installation. Set `FOLIO_BLENDER_BIN` to the absolute path of its executable. Keep FFmpeg and FFprobe on PATH. No browser is needed. Run the commands from the checkout in a single shell.

~~~sh
work=$(mktemp -d)
mkdir -m 700 "$work/reviews"
skills() {
  node src/cli.mjs skills "$@"
}
skills prove blender \
  --operation keyed-slider --json \
  > "$work/proof.json"
proof="$work/proof.json"
reviewed=$(node -p \
  'require(process.argv[1]).proofDigest' \
  "$proof")
cat "$proof"
~~~

Folio runs only the bundled scene with the [slider cue](../examples/renderers/slider-timing.json). It renders two silent 320 × 180 plates at 24 fps. The camera is fixed. Both plates must have the right presentation time for each of the 24 frames.

Look at `observed.centers` and `observed.control` in pixels from the left edge. The slider holds through frame 6, passes the middle on frame 12 and reaches the other end on frame 18. The reverse control starts one frame later and stops at frame 15. It moves from +1.38 to −0.69 scene units. This shorter, uneven move catches a scene that guesses the destination or duration from the first key. Here are rounded positions from one local render.

| Move | First key | Midpoint | Last key |
| --- | --- | --- | --- |
| Forward | 6 → 76 px | 12 → 158 px | 18 → 240 px |
| Reverse | 7 → 240 px | 11 → 179 px | 15 → 117 px |

Each entry shows the frame number and horizontal position. Check the direction, both holds and smooth progress. A missing slider, reversed result or one-frame slip fails the proof.

## Review a disposable plan

Use the [keyed motion skill](../skills/folio-keyed-motion/SKILL.md) and [Blender guide](../skills/guides/blender/GUIDE.md). Inspect the proof and both pins before recording decisions. Only an authorized reviewer should do this. The example uses a new private folder for practice.

~~~sh
reviewdir="$work/reviews"
host=examples/skills/blender-host.json
request=examples/skills/keyed-motion.json
review_status() {
  skills qualifications --host "$host" \
    --reviews "$reviewdir" --json
}
review_status > "$work/first.json"
cat "$work/first.json"
~~~

Expect a candidate method and a candidate `keyed-slider` operation. A successful render alone leaves the plan blocked. Compare the digest in the proof with `$reviewed` from the render. Keep that value for the decision.

~~~sh
field() {
  node --input-type=module -e '
    import {readFileSync} from "node:fs"
    const s = JSON.parse(readFileSync(0))
    const key = process.argv[1]
    const rows = s.skills ?? []
    console.log(s[key] ??
      rows.concat(s.operations)
        .find(x => x.id === key).digest)
  ' "$1"
}
id=folio-keyed-motion
pin=$(field "$id" < "$work/first.json")
base=$(field base < "$work/first.json")
skills review "$id" --reviews "$reviewdir" \
  --reviewer editor --decision qualified \
  --base "$base" --pin "$pin"
review_status > "$work/second.json"
base=$(field base < "$work/second.json")
pin=$(field blender < "$work/second.json")
skills review blender \
  --reviews "$reviewdir" --reviewer editor \
  --decision qualified --base "$base" \
  --pin "$pin" --operation keyed-slider \
  --proof "$proof" \
  --proof-digest "$reviewed"
~~~

~~~sh
skills resolve --operations --host "$host" \
  --reviews "$reviewdir" \
  --request "$request" --json
node src/cli.mjs motion tools blender \
  --host "$host" --reviews "$reviewdir"
~~~

Expect a plan digest, an explicit Blender selection and a reviewed keyed-slider operation. The review covers this motion test only. It cannot qualify a browser reveal, a different rig or placement. Judge the camera, easing and readability in the finished shot yourself.

## Recover a blocked preview

If the executable is missing, restore the approved setup. The launch path matters even when two aliases point to one file. Restore the bundled source files if one is missing, redirected, oversized or no longer a regular file. Status checks read local file metadata without starting any tools. Keep the installations trusted and repeat the test after changing libraries or color settings. The color, size and track checks assume this scene and camera. A pair of stationary marks can mimic a moving center, so Folio also checks that the orange pixels stay together on the rail.

If the scene, adapter, guide or runtime changed, check the new result before approving it. A stale or unavailable selection returns exit 3 with no plan digest. An invalid proof or review returns exit 2. After interruption, inspect the current revision before retrying. See [host history and recovery](skill-qualification.md#review-one-route) for permissions, backup and withdrawal.

Existing projects and the version 1 registry need no migration. Older builds reject a history containing a Blender operation they cannot check. For a rollback, keep the complete history intact and use the default registry for manual work. Resume reviewed planning on a build that understands all decisions. Never delete a revision to make an older reader accept the folder.
