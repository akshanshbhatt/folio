# Qualify a Workshop picture tool

A timed flash can land perfectly while a moving label jumps or disappears. Use this local exercise to check a specific renderer with the original Workshop artwork, then ask an editor to watch the exact clips. Each renderer needs its own evidence. The method needs its own review too. A passing plan never launches a production job, registers a cut or approves finishing.

~~~mermaid
flowchart TD
    A[Prove both shots] --> B[Watch at 1×]
    B --> C{Both pass?}
    C -->|No| D[Hold]
    C -->|Yes| E[Review tool]
    E --> F[Check method]
    F --> G[Check host]
~~~

## Make a private pair

Start at the checkout root with the standard Folio dependencies installed, including the native Canvas package for text measurement. Use the standard npm binding. Remove custom local, universal or WebAssembly overrides. A missing reading manifest blocks readiness. A changed reading plan needs a new proof. Put FFmpeg and FFprobe on PATH. Choose one installed renderer and its supported headless browser. Use absolute paths.

- For [HyperFrames](renderers.md#run-a-renderer-workflow) set `FOLIO_HYPERFRAMES_BIN` and `HYPERFRAMES_BROWSER_PATH`.
- For [Remotion](renderers.md#set-up-remotion) set `FOLIO_REMOTION_ROOT` and `FOLIO_REMOTION_BROWSER_BIN` and use `tool=remotion` below.

Use one shell. This exercise creates a fresh synthetic Studio with the bundled v2 marker, font and [recipe](../examples/looks/technical-drawing.json). No project setup is needed. Use a private local temporary directory outside repositories, projects and skill packages. Keep the proof folder and history separate, with an owner-only parent (mode `0700`) and support for hard links.

~~~sh
skills() { node src/cli.mjs skills "$@"; }
work=$(mktemp -d) || exit 1
history_dir="$work/reviews"
mkdir -m 700 "$history_dir"
host=examples/skills/timing-host.json
tool=hyperframes
pair="$work/$tool"
skills prove "$tool" --operation workshop-callout \
  --out "$pair" --json > "$work/report.json"
cat "$work/report.json"
~~~

Expect `proof.json`, `gears.mp4`, `pulleys.mp4`, `review.html` and `editorial.json` in a new private directory. The proof measures every decoded frame. Gears holds its label on the right. The Pulleys label follows a moving axle on the left. Both are silent one-second clips at 30 fps. The label appears on frame 6 and disappears on frame 18. Check the report and keep the proof digest you inspected.

## Watch at phone size

Open the generated `review.html` locally. Watch both clips at normal speed in a phone-sized viewport. Watch once without pausing, then repeat to diagnose any problem. Look for a stable marker, a clean connecting line and enough time to read “Axle” in **0.4 seconds**. A [four-frame sheet](look-proof.md#prove-the-wide-shot) cannot show a jump between samples.

| Shot | What to look for at 1× |
| --- | --- |
| Gears at 1920 × 1080 | The label holds still to the right. Check the small type at the actual playback width. |
| Pulleys at 1080 × 1920 | The axle moves 33 pixels left and 22 down. The label stays on the left without flipping or jumping. |

**Example of a hold.** In a 390 px viewport the wide player was 350 px across. The letters measured 29–30 pixels high in the encoded frame, about 5½ CSS pixels in the player. The vertical player showed them at about 8 CSS pixels. Both tools passed the geometry checks. If the wide label takes a replay to read, hold the route and record the issue. Test a larger label or longer cue in a new recipe version before adopting it.

In `editorial.json`, record each shot separately. Set `phoneSize` and `normalSpeed` to true only after those checks. Mark `legibility`, `timing` and `stability` as `pass` or `fail`. Keep unseen items `pending`. Record exceptions in that shot’s `exceptions` list and retain a failed review locally. Any exception or incomplete check blocks qualification. Never change the proof digest or either clip hash.

## Review the route

Only an authorized reviewer should run these commands. Use your own reviewer ID. Inspect the method and current guide pins, compare the digest with your trusted copy and use the latest review base. Decisions here apply only to the disposable history above.

~~~sh
status_report() {
  skills qualifications --reviews "$history_dir" --host "$host" --json
}
status_report > "$work/status.json"
skills show folio-label-placement --operations
~~~

The `folio-label-placement` method covers the scene placement rules. Review it separately from the `workshop-callout` operation on the selected renderer. A successful `timed-plate` review cannot qualify this operation.

~~~sh
reviewer=editor
method=folio-label-placement
pin=$(node -p 'require(process.argv[1]).skills.find(s => s.id === process.argv[2]).digest' "$work/status.json" "$method")
base=$(node -p 'require(process.argv[1]).base' "$work/status.json")
skills review "$method" --decision qualified --reviewer "$reviewer" \
  --reviews "$history_dir" --pin "$pin" --base "$base"
status_report > "$work/method.json"
base=$(node -p 'require(process.argv[1]).base' "$work/method.json")
pin=$(node -p 'require(process.argv[1]).guide.digest' "$work/report.json")
proof=$(node -p 'require(process.argv[1]).proofDigest' "$work/report.json")
skills review "$tool" --operation workshop-callout --decision qualified \
  --reviewer "$reviewer" --pin "$pin" --base "$base" --reviews "$history_dir" \
  --proof "$pair/proof.json" --proof-digest "$proof" --editorial "$pair/editorial.json"
~~~

~~~sh
node -e '
  console.log(JSON.stringify({
    stage:"scenes",requested:["folio-label-placement"],
    inputs:["anchor","label","layout"],tools:{picture:process.argv[1]}
  }))
' "$tool" > "$work/request.json"
skills resolve --operations --host "$host" --reviews "$history_dir" \
  --request "$work/request.json" --json
node src/cli.mjs motion tools "$tool" workshop-callout \
  --host "$host" --reviews "$history_dir" --json
~~~

Expect a plan digest and one operation proof for the selected tool. The catalog should show `workshop-callout` as eligible. Searching for a browser tool without an operation still shows timing. To check the other tool, repeat from the top in a fresh workspace. Neither route qualifies a different font, recipe, language or finish check.

## Recover safely

Keep the files under trusted local control. The host checks the proof, both video hashes, review page and checklist again before recording a decision. The record keeps the measurements, hashes and reviewer’s answers. It contains no playback files or local paths. A later plan uses the decision history without reopening the clips. Archive the pair separately for audit. Hashes cannot authenticate a reviewer or show that someone actually watched.

| Result | Next action |
| --- | --- |
| `INVALID_OUTPUT` | Choose a new folder under a private parent. Keep it outside workflows and review histories. Avoid project or evidence names such as `.git` and `proof.json`. Existing files are never replaced. |
| `PROOF_FAILED` or `PROOF_CANCELLED` | Check the installed tools and temporary space. Wait for the adapter to stop. Leave uncertain scratch files alone. A partial folder grants no approval. Retry with a new path. |
| `INVALID_PROOF` or `EDITORIAL_REQUIRED` | Inspect the original report, page and clips together. Restore a trusted complete set or make a fresh pair. Keep any failed checklist and address the issue before requesting another review. |
| `STALE_PIN` or `STALE_PROOF` | Check the selected method, guide, sources and tool installation. Reprove and review the changed route. |
| `STALE_BASE`, a lost reply or interruption | Read the latest history before deciding again. If the intended decision is present, keep it. Never edit the history by hand. |
| Blocked plan, exit 3 | Inspect the blockers. Restore missing tools or explicitly choose a separately reviewed route. A retired pin stays withdrawn. |

Invalid evidence and failed proof commands return exit 2. A successful technical proof writes no decision. The [host owner](skill-qualification.md#review-one-route) controls review access, backup and withdrawal. To retire an operation, omit both proof flags and `--editorial`.

The [placement manifest](../skills/folio-label-placement/skill.v2.json) shares its instructions and example with the original reading skill. Reading pins and saved cuts stay intact. Guide version 1.2.0 changes the operation pins for both browser tools. Earlier timing records remain readable but need [fresh timing evidence](skill-qualification.md) for new plans. Before recording Workshop decisions, back up the history. Older readers cannot interpret the new decisions. On rollback keep the full history, suspend reviewed plans and use ordinary reading previews until a compatible reader is available.
