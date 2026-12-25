# 09 · Let an agent revise one draft safely

**Status** Proposed. The maintainer decides whether to pilot one local draft edit using Folio’s existing revisions and lock. Baseline `1c99b12`. This can ship independently of 07 and 08 and shares the retry contract with 08.

## Business case

### A stale script can look current

One editor briefs a writer on an axle demonstration. Another shifts the story to gear teeth. The writer finishes the axle script. Catching the mismatch now saves a wasted recording session.

[Studio context](../../src/studio.mjs) includes every stage and scene even with `--target script`. The [save command](../../src/studio-cli.mjs) checks the script version but omits the upstream versions the writer saw. Studio records current upstream versions at save time.

**Observed baseline.** Reproduce in a disposable project from a configured checkout.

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
studioExample context "$p" gears --target script > "$d/before.json"
studioExample save "$p" gears --target story --base 1 --file "$d/next"
studioExample save "$p" gears --target script --base 1 --file "$d/first"
studioExample context "$p" gears --target script > "$d/after.json"
~~~

Until guarded apply ships, keep the writer's text separate and compare the assignment inputs with fresh context before using a CLI save. A manual comparison cannot close the race between checking and saving.

In `before.json`, `assignment.inputs.story` was 1. The last save succeeded. In `after.json`, `items.script.current` was v2 with `inputs.story` equal to 2 and `items.script.stale` false. Passing the original input map directly to `changeStudio` in a separate replay produced a 409 conflict.

### Outcomes and scope

- As a writer, I can retrieve only my script and its sources.
- As an editor, I can inspect one change and stop if the brief changed.
- As an operator, I can recover the revision after an interrupted save.

Repeat Workshop with two editors. Compare packet bytes and manual lookups against today’s commands. Stop rollout for any silent save against changed inputs, unrelated fixture marker in the writer packet or duplicate draft after retry. A reviewer judges whether the script follows the revised story.

Limit edits to existing stage or scene text. Add no provider, server, database, dependency, rendering authority or release action. Budget maintenance for schema compatibility, receipt lookup and projection tests.

## Prior art and decision

| Approach | Limits disclosure | Detects input drift | Recovers lost reply |
| --- | --- | --- | --- |
| Current context and base-only save | Entire video context | Target version only | Inspect history manually |
| Pass the input map through the CLI | Same disclosure | Direct upstream versions too | Inspect history manually |
| Scoped read, plan and apply | Authorized fields only | Effective brief and dependencies | Return original receipt |

Borrow discoverable operations, typed inputs and pagination from the [Model Context Protocol tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Local dispatch avoids operating another server.

Extend [RFC 9110’s If-Match condition](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) conceptually to the whole assignment. A script version alone misses changes to the brief, sources and discussion.

Follow [AWS’s guidance on safe retries](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) by saving an intent ID alongside the mutation. Identical prose can represent two deliberate edits.

## Example for the guide

**Proposed commands.** Add to [Studio handoff](../studio.md#project-files-and-handoff) and `studio ops --help`. Repeat the setup through the first script save.

~~~sh
studioExample ops "$p" describe
studioExample ops "$p" read gears script > "$d/read.json"
printf 'Watch the axle stay still.\n' > "$d/draft"
studioExample ops "$p" plan --read "$d/read.json" \
  --text-file "$d/draft" > "$d/plan.json"
cat "$d/plan.json"
~~~

Verify one text replacement from script v1 to draft v2. Paste the reviewed plan digest at the prompt.

~~~sh
printf 'Reviewed plan digest > '
read -r approved
studioExample ops "$p" apply --plan "$d/plan.json" --accept "$approved"
~~~

The operator supplies the read, plan and text files. A model may propose the text but cannot supply a path, choose its own authority or authorize its own plan. Repeat apply to retrieve v2. On separate runs, change Story before plan or before apply. Both attempts must stop. Keep the proposed text and review the fresh assignment before replanning.

### Flow and ownership

The host controls access and saves. Reads and previews leave the project unchanged.

~~~mermaid
flowchart TD
  A[Read assignment] --> B[Propose text]
  B --> C{Still current?}
  C -->|No| D[Keep draft and reread]
  C -->|Yes| E[Inspect plan]
  E --> F[Host requests apply]
  F --> G{Recheck passes?}
  G -->|No| D
  G -->|Yes| H[Append one draft]
~~~

An authorized retry recovers the original result even after another editor advances the script.

~~~mermaid
sequenceDiagram
  participant E as Editor
  participant H as Host
  E->>H: Apply A
  H->>H: Save v2 with A
  H--xE: Reply lost
  H->>H: Another edit saves v3
  E->>H: Retry A
  H-->>E: A saved v2
~~~

## Engineering contract

### Discover and traverse

Use one local service behind the CLI and [draft adapter](../../src/studio-agent-tasks.mjs). Today the adapter already passes input versions but checks the brief outside the lock. The host binds project, actor, videos, targets, permissions and CLI file paths. Model output controls none of them.

`describe` lists allowed operations, limits and versioned JSON Schemas for requests, results and errors. Require explicit fields and close objects using [JSON Schema object constraints](https://json-schema.org/understanding-json-schema/reference/object). Reject unknown versions, extra fields, duplicate keys and invalid UTF-8. Breaking changes require a new version. The CLI sends version 1 by default. The following request lists the first ten targets for Gears.

~~~json
{
  "version": 1,
  "operation": "list",
  "parent": {"kind": "video", "id": "gears"},
  "kind": "target",
  "limit": 10
}
~~~

- Traverse project to video, video to target, target to direct input, direct consumer or saved revision. Return authorized IDs, labels, versions and next operations. Parse `scene/axle` as a typed scene target. Reject paths, patterns, links and recursive walks.
- Sort IDs by ASCII and revisions numerically. Default to 20 rows, maximum 50. Bind opaque cursors to scope, filter and listing digest. Reauthorize every page. Restart changed listings on `STALE_CURSOR`.
- `read` returns one assignment with video ID and format, target text, base, direct input versions and authorized text, project direction and assignment digest. Historical reads cannot seed edits. Follow [Studio dependencies](../../src/studio.mjs), including Assembly’s scenes. Omit review history, unrelated text, raw configuration, paths, private settings and skill examples.
- Limit target text to 12,000 UTF-16 units, direct source summaries to eight and recent target comments to five. Cap UTF-8 packets at 128 KiB. Flag omissions. Block replacement if required context is hidden or oversized. Never truncate the target.
- Recheck versions, content digests and membership after assembling a read. Retry once if they changed mid-read. Then return `STALE_INPUT`. This catches a scene added during an Assembly read.

### Plan the change

`plan` rechecks the scoped read and accepts only changed, nonblank text within the same limit. Return a local versioned preview with target, base, input versions, assignment digest, replacement text, changed fields, predicted revision, operation ID and plan digest. Preserve non-text outputs and force draft status.

Bind the assignment digest to host-derived project and video identity, target revision and contents, dependencies and versions, applicable brief, format, constraints, included discussion and projection version. Block stale upstream dependencies even when direct versions stay fixed. Unrelated video edits leave the digest unchanged.

The trusted host mints one UUID per intent and preserves it across retries. Keep the plan file local and private. Fingerprint versioned intent and preconditions with [Folio’s digest helper](../../src/common.mjs), recursively sorting keys and preserving array order and exact text. Exclude operation ID, credentials, clocks and paths. Include the host’s local project registration, actor, video, target, proposed text, base, inputs and assignment digest. Bind the plan digest to the fingerprint and operation ID. Derive preview fields from the covered values and reject discrepancies. Neither digest grants permission.

### Apply once under the writer lock

1. Validate host binding, permission, schema and recomputed plan digest against independent approval. Acquire the project lock once with bounded, cancellable waiting and reauthorize inside it. Avoid provider calls under lock.
2. Within project, video, target and actor, look up the operation ID in saved revisions **before** checking current inputs. Matching fingerprints return the original target and revision with `replayed: true`. Mismatches return `ID_REUSED`. Never infer absence from a cache miss.
3. For new operations, recheck host identity, expected versions and assignment under lock. Reject changed targets, sources or briefs. Share the revision writer through an internal function without reacquiring the lock.
4. Append one draft. Its optional `revision.operation` contains `operationId`, `requestFingerprint` and a stable, non-secret host-assigned `actorId`. Publish both together at the exclusive link to the final filename. Return the target, revision number and `replayed: false`. Never return raw revision contents or actor IDs in the receipt.

### Privacy

Treat comments, briefs and imported text as untrusted, following [OpenAI’s agent safety guidance](https://developers.openai.com/api/docs/guides/agent-builder-safety). Keep instructions separate. Only an editor-authorized projection may leave the host through the [existing provider adapter](../../src/studio-providers.mjs). Accept declared text fields only. The editor checks sensitive prose before sharing. Operators must restrict filesystem access separately because unrestricted shells bypass these controls.

### Follow the effect of a change

Before editing Story, ask for its direct consumers. Return Script if it is in scope. With suitable permissions, continue from Script to Visual ideas and Audio. Keep a visited set keyed by video, target and revision, so two paths to Assembly produce one result with both reasons. Return at most the page limit and count no hidden consumers. Apply this traversal limit to an entire request. A caller must ask explicitly for the next page or hop. A dependency is a reason to review an output, never permission to change it.

## Failure modes and recovery

Report code, field, safe versions and next action. Never log raw values, prompts, paths or credentials. Missing and unauthorized records look identical.

| Case and trigger | Protected outcome and recovery |
| --- | --- |
| 09-A · Invalid request or version | `INVALID_REQUEST` or `UNSUPPORTED_VERSION`. Caller corrects against `describe`. No write. |
| 09-B · Hidden or oversized context | `UNAVAILABLE` or `CONTEXT_LIMIT`. Owner reviews manually. |
| 09-C, 09-D · Concurrent edit | `STALE_TARGET` or `STALE_INPUT`. No append. Editor retains wording and rereads. |
| 09-E · Busy lock or lost reply | After `BUSY` or an unknown result, host retries the same local plan once the lock clears. Never repeat provider work. |
| 09-F · ID reuse or revoked access | Return `ID_REUSED` or `UNAVAILABLE` without a receipt. Operator checks permissions and history. |
| 09-G · Cancellation | Before publication, no draft. Afterwards recover the receipt. Correct with another draft. |

Guarantees require cooperating writers and retained local history. After manual changes, copying, conflicting receipts or power loss, retrying could duplicate work. The operator must stop and verify history before resuming. Revisit before supporting shared or replicated storage.

## Acceptance and delivery

Write the guide example first for each slice, then add a failing case in `tests/studio-operations.test.mjs`. Use disposable projects and a fake writer. No account is required.

| ID | Reproduction and required result | Guide |
| --- | --- | --- |
| 09-A | Validate schemas and page across two videos. Follow inputs and consumers without duplicating Assembly or revealing a hidden branch. Reject unknown fields, invalid targets and stale cursors. | CLI discovery |
| 09-B | Put sentinel text in another stage and instructions in a comment. Return only allowed data. Attempt no tool calls. Block oversized text. | Assignment scope |
| 09-C | Replay the Story race before plan and before apply. Both reject, with no append. | Conflict recovery |
| 09-D | Change brief, discussion, scene membership or upstream source. Block. Edit a different video. Allow one draft and preserve config. | Preview |
| 09-E | Race two writers at one base. One succeeds. Lose its reply, advance history and retry. Return the original receipt. | Retry |
| 09-F | Alter approved text, reuse an ID with different intent or revoke access before retry. Refuse each without disclosing prior work. | Permissions |
| 09-G | Interrupt either side of publication and discard the index. Recover zero or one draft from authoritative files. | Recovery |

Ship scoped reads first (09-A, 09-B), then preview (09-C, 09-D) and guarded apply (09-C through 09-G). Finally offer opt-in Studio integration. Replay each slice, compare CLI and Studio results and run the full suite. Document the legacy CLI limitation. Accept older revisions without inventing receipts. Reconcile pending requests before disabling new operations to roll back.

## Decision record

Recommend manual approval of the exact plan. Revisit delegated apply after the pilot. Record the maintainer’s decision, implementation links and observed outcomes here.
