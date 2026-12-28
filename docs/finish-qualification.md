# Qualify a silent plate check

An editor expects six frames at 30 fps. A five-frame file could play without errors and still shorten the shot. Check the installed FFmpeg and FFprobe against a tiny local example before using them to accept an assembly input.

## Inspect the evidence

Use the same shell and private `history_dir` as the [Workshop review](workshop-qualification.md#review-the-route). For a separate exercise, set `history_dir=$(mktemp -d)` in a trusted temporary location outside projects and repositories. Keep both tools on PATH in absolute directories. The proof uses FFmpeg with libx264 and a disposable synthetic clip. It reads no project files.

~~~sh
skills() { node src/cli.mjs skills "$@"; }
finish_dir=$(mktemp -d) || exit 1
finish_host=examples/skills/workshop-host.json
finish_status() {
  skills qualifications --host "$finish_host" \
    --reviews "$history_dir" --json
}
finish_status > "$finish_dir/before.json"
skills show folio-cut-check --operations
skills prove ffmpeg --operation plate-check --json \
  > "$finish_dir/proof.json"
cat "$finish_dir/proof.json"
~~~

Expect a 160 × 90 silent H.264 plate with six decoded frames, square pixels and 4:2:0 chroma. The checker must reject the wrong frame count and a second plate with 4:4:4 chroma. Compare both tool versions and the [FFmpeg guide](../skills/guides/ffmpeg/GUIDE.md) with the installation you trust. Keep the reviewed digest. A passing proof alone grants no approval.

## Review the method and tool

Only an authorized reviewer should record decisions. Inspect the [method](../skills/folio-cut-check/SKILL.md), current pins and history first. Use your reviewer ID. If a decision is already present, check its status and skip that write. The example starts with both pending.

~~~sh
reviewer=editor
method_pin=$(node -p 'require(process.argv[1]).skills.find(s => s.id === "folio-cut-check").digest' "$finish_dir/before.json")
base=$(node -p 'require(process.argv[1]).base' "$finish_dir/before.json")
skills review folio-cut-check --reviews "$history_dir" \
  --decision qualified --reviewer "$reviewer" \
  --base "$base" --pin "$method_pin"
finish_status > "$finish_dir/current.json"
base=$(node -p 'require(process.argv[1]).base' "$finish_dir/current.json")
report="$finish_dir/proof.json"
pin=$(node -p 'require(process.argv[1]).guide.digest' "$report")
proof=$(node -p 'require(process.argv[1]).proofDigest' "$report")
skills review ffmpeg --operation plate-check \
  --reviews "$history_dir" --reviewer "$reviewer" \
  --decision qualified --base "$base" --pin "$pin" \
  --proof "$report" --proof-digest "$proof"
node src/cli.mjs motion tools ffmpeg plate-check \
  --host "$finish_host" --reviews "$history_dir"
~~~

Expect `plate-check` to be qualified and eligible. The [Workshop handoff](look-handoff.md) also requires a reviewed picture route. At handoff the checker inspects the actual file against its declared dimensions and clock. Watch the result for picture quality. Audio sync, editorial approval, captions and master delivery require separate review.

## Recover safely

- If proof fails, check local executables, write access, the H.264 encoder and available storage. A cancelled proof may leave private temporary files. Inspect them after confirming the tools have stopped.
- A changed executable or checker requires a new proof and review. A missing tool blocks new plans. Keep prior receipts and cuts.
- Invalid evidence or stale decisions return exit 2. After interruption or a stale base, inspect the current history before trying again. A blocked plan returns exit 3. Never substitute an unchecked tool.
- Keep a trusted backup before adding decisions. Earlier readers cannot interpret a new operation. Preserve the full history and suspend reviewed plans on rollback. For withdrawal and record recovery see the [review guide](skill-qualification.md#review-one-route).
