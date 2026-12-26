# Revise a script against the Story you reviewed

An editor briefs a writer on an axle. While the writer works, a second editor changes the Story to gear teeth. Keep the writer’s words in a separate file. Folio checks the assignment before preview and again inside the save lock. A conflict leaves Script v1 intact.

Use this path for a text change to an existing Script. The operator chooses the project, video and files, reviews the proposed text and authorizes one plan. The commands run locally without Studio open. They do not contact a provider, render, approve or release anything.

Before rewriting, [trace what depends on the Script](studio-traversal.md). Recheck the affected work after saving a new draft.

## Reproduce the conflict

From the checkout, make a disposable Workshop project.

~~~sh
d=$(mktemp -d) || exit 1
p="$d/Workshop"
studioExample() {
  node src/cli.mjs studio "$@"
}
studioExample init "$p" --title Workshop
studioExample add "$p" gears --title Gears --format hd
printf 'Show the axle.\n' > "$d/first"
printf 'Show the teeth.\n' > "$d/next"
studioExample save "$p" gears --target story --base 0 --file "$d/first"
studioExample save "$p" gears --target script --base 0 --file "$d/first"
studioExample ops "$p" read gears script > "$d/read.json"
cat "$d/read.json"
~~~

Check the text, Story and project direction. The script base and Story input are both 1. A writer can propose wording in a separate draft. Here another editor saves Story v2 first.

~~~sh
printf 'Watch the axle stay still.\n' > "$d/draft"
studioExample save "$p" gears --target story --base 1 --file "$d/next"
studioExample ops "$p" plan --read "$d/read.json" \
  --text-file "$d/draft"
~~~

Expect `STALE_INPUT`. The draft is still in `$d/draft`. The latest script still points to Story v1. A plain `studio save` with script base 1 also refuses to record old text against Story v2 without a fresh assignment. To try a conflict during apply, repeat the setup and move the Story edit to just after preview.

## Compare and save one draft

Read again. Compare the Story with the previous draft before revising the wording.

~~~sh
studioExample ops "$p" read gears script > "$d/fresh.json"
cat "$d/fresh.json"
printf 'Watch the teeth mesh.\n' > "$d/revised"
studioExample ops "$p" plan --read "$d/fresh.json" \
  --text-file "$d/revised" > "$d/plan.json"
cat "$d/plan.json"
~~~

Look for script base 1, Story input 2, the exact replacement text and predicted draft revision 2. Configuration stays in place. Check that the words follow the new Story yourself. If you approve the plan, paste its `planDigest` at the prompt. Keep that reviewed value separate from the plan file.

~~~sh
printf 'Reviewed plan digest > '
read -r approved
studioExample ops "$p" apply --plan "$d/plan.json" --accept "$approved"
studioExample ops "$p" apply --plan "$d/plan.json" --accept "$approved"
studioExample compare "$p" gears --target script --from 1 --to 2
~~~

The two receipts refer to a single new draft. The comparison shows Script v1 still depends on Story v1, while Script v2 says “Watch the teeth mesh.” and depends on Story v2.

~~~text
{"version":1,"target":"script","revision":2,"replayed":false}
{"version":1,"target":"script","revision":2,"replayed":true}
~~~

Retrying the same plan returns the original receipt even if someone has since advanced the script. Each new preview creates a new operation ID.

## Recover a save after a later edit

Continue in the disposable Workshop above. Suppose you lost the reply for v2 and another editor saved v3. Retry with the original plan and separately reviewed digest.

~~~sh
printf 'Follow the turning gears.\n' > "$d/later"
studioExample save "$p" gears --target script --base 2 --file "$d/later"
studioExample ops "$p" apply --plan "$d/plan.json" --accept "$approved"
studioExample ops "$p" read gears script
~~~

Expect `"revision":2,"replayed":true` in the receipt. The read still shows base 3 and “Follow the turning gears.” No v4 is created. If interrupted before publication, retrying the same plan can save v2 once, provided the assignment still matches.

**When to stop.** If v2 has the wrong parent, its saved operation is malformed or a later Script has unreadable outputs, apply returns `UNAVAILABLE`. It cannot confirm the receipt or append a draft. Read and plan also refuse a current Script with unsupported outputs, such as a field alongside `text` and `config` that a text edit would drop. Earlier drafts and ordinary restores need no operation record.

Keep Script numbers as Folio wrote them. Fractional settings like `0.5` are supported. A hand-edited value like `1e-999` can round to zero. Guarded edits refuse alternative spellings, even `0.50`, to avoid copying a rounded value into another revision. A guarded draft must preserve its predecessor’s configuration and cannot move to an earlier Story. An ordinary restore can still recover the earlier pins.

For example, restoring v1 on top of v3 creates a v4 draft with v1’s text, configuration, agent and Story version. Retrying the v2 plan still returns v2. If the restore points to a missing revision or its contents disagree with v1, stop on `UNAVAILABLE`. A missing or invalid saved agent also needs inspection before another edit.

Keep the plan, approval and draft private. Ask the owner to compare the entire Script history with a trusted backup before continuing. Never renumber files, strip receipts or delete a lock to make a retry work. A stopped writer may leave a temporary file or lock claim. Only a published revision counts. Cleanup leaves a replacement at the temporary name alone. Direct edits can erase evidence, including the last revision. If you suspect loss, stop even if the remaining history looks complete.

## Check a lost reply across runtimes

This is a contributor experiment for [proposal 10](https://github.com/akshanshbhatt/folio/pull/19). Keep using Node for production. First [verify both runtimes](../CONTRIBUTING.md#check-a-runtime-before-comparing-speed). From the same clean checkout, run the following check with a trusted local Bun installation.

~~~sh
node tools/check-runtime.mjs --agents \
  "$(command -v bun)"
~~~

The check makes disposable Workshop projects. Node previews a Script revision and Bun applies that plan with its reply discarded. A later edit saves v3. A fresh Node process retries the original approved plan. It must recover the v2 receipt while v3 remains current. The check swaps the roles and repeats. Approval is automatic only for these synthetic drafts.

Look for one JSON report with both versions and two entries under `directions`. Each must show `recoveredRevision` 2, `latestRevision` 3 and `conflict` set to `STALE_INPUT`. The conflict comes from a separate run where Story changes after preview. Script must stay at v1 and the writer must keep the draft.

The same command checks [read and cursor compatibility](studio-traversal.md#check-a-cursor-across-runtimes), competing writers, cancellation and failures on either side of publication. On a missing report or nonzero exit, discard the run and investigate the named check. Never use a live project for this experiment. An uncertain save requires the original plan and approval, even after a restart.

## Scope and recovery

Run `studio ops --help` for usage or `studio ops DIR describe` for the version 1 contracts. The read contains the current script, Story, version pins, format, project direction and up to five recent script comments. Check `omittedComments` for earlier discussion. Script, Story and replacement text each have a limit of 12,000 UTF-16 units. Each request or result must fit in 128 KiB of UTF-8, including the final newline.

If no Story has ever been saved, `inputs.story` is 0 and the read has no Story text. A saved Story that only contains configuration needs manual review. Folio stops instead of giving the writer an empty source. Ask the owner to put the required direction in Story text or complete the handoff manually.

Keep read and plan files private. Inspect all prose for sensitive material and treat it as data. Never let a writer choose paths or automate the approval step. Digest checks cannot restrict an unrestricted shell.

- On `STALE_INPUT` or `STALE_TARGET`, keep the text, review changes and create a fresh plan. Resolve an outdated Story against Topic first. A brief, format or script discussion change also needs review.
- On `INVALID_REQUEST` or `UNSUPPORTED_VERSION`, check the command and schema. On `CONTEXT_LIMIT`, review the complete record locally in Studio. Avoid cutting out text to make a replacement fit.
- Keep saved revisions and input versions as plain integers. A Story version of `1.00000000000000001` can round to 1 during a read. Folio returns `UNAVAILABLE` before previewing or saving against that Story. A retry checks the original Script revision and its recorded inputs, even after later edits. Preserve damaged files and compare them with a known good copy. Fractional output settings remain valid.
- On `BUSY`, interruption or a lost reply, retry the exact approved plan once the lock clears. The operation and draft share one revision file. Stop on `ID_REUSED` or `UNAVAILABLE` and ask the owner to check access and history.
- This pilot assumes one local operator, cooperating Studio writers and intact revision history. After a copy, manual edits, power loss or missing history, inspect saved files before retrying. Reconcile pending plans before returning to an older CLI.

Keep the generated JSON files as Folio wrote them. The operator must have local read and write access when applying or retrieving a receipt. Folio refuses a revision filed under another video, a Story older than the one on the saved Script or conflicting operation records. If a project record has invalid UTF-8 or duplicate keys, check the original against a known good copy before retrying. Keep damaged files for recovery. A lock wait ends after three seconds. An interruption while waiting cancels the attempt (`CANCELLED`). After the writer starts, treat interruption or a cleanup error (`UNKNOWN_RESULT`) as an uncertain outcome and reconcile the same approved plan.

Existing projects need no migration. Only drafts from this command get an `operation` record with the ID, request fingerprint and a local operator identifier. The receipt omits those fields. It applies to this project, video, target and local account. Earlier saves cannot be retried this way.

The [full handoff](studio.md#project-files-and-handoff) remains available for first drafts, other stages and complete output changes.
