# 09 · Let an agent revise one draft safely

**In progress.** The [stale Script pilot](https://github.com/akshanshbhatt/folio/pull/13) has merged. The active slice is [read-only traversal](../studio-traversal.md) under 09-A. These slices use existing local revisions and share the retry contract with proposal 08. They can ship independently of 07 and 08. Wider edits and delegated approval require separate decisions.

## Business case

### A stale script can look current

One editor briefs a writer on an axle demonstration. Another shifts the story to gear teeth. The writer finishes the axle script. Catching the mismatch now saves a wasted recording session.

At baseline `1c99b12`, [Studio context](../../src/studio.mjs) included every stage and scene even with `--target script`. The [save command](../../src/studio-cli.mjs) checked the script version but omitted the upstream versions the writer saw. Studio recorded current upstream versions at save time.

**Historical reproduction.** Use a disposable project from the baseline checkout. On a checkout with [the Script fix](https://github.com/akshanshbhatt/folio/pull/13), expect the final save to fail and the script to remain at v1, marked stale.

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

Keep the writer’s words separate. A manual comparison cannot close the race between checking and saving.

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
| Baseline context and base-only save | Entire video context | Target version only | Inspect history manually |
| Pass the input map through the CLI | Same disclosure | Direct upstream versions too | Inspect history manually |
| Scoped read, plan and apply | Authorized fields only | Effective brief and dependencies | Return original receipt |

Borrow discoverable operations, typed inputs and pagination from the [Model Context Protocol tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Local dispatch avoids operating another server.

Extend [RFC 9110’s If-Match condition](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) conceptually to the whole assignment. A script version alone misses changes to the brief, sources and discussion.

Follow [AWS’s guidance on safe retries](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) by saving an intent ID alongside the mutation. Identical prose can represent two deliberate edits.

## Example for the guide

**Script pilot.** For the [local walkthrough](../studio-operations.md), repeat the setup only through the first script save. See [Studio handoff](../studio.md#project-files-and-handoff) and `studio ops --help`.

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

The host controls access and saves. Reads and previews leave the project unchanged. Keep the proposed text and reread after either conflict.

~~~mermaid
flowchart TD
  A[Read] --> B[Draft text]
  B --> C{Current?}
  C -->|No| D[Keep draft]
  C -->|Yes| E[Inspect plan]
  E --> F[Host applies]
  F --> G{Current?}
  G -->|No| D
  G -->|Yes| H[Save draft]
~~~

An authorized retry recovers the original result even after another editor advances the script.

~~~mermaid
sequenceDiagram
  participant E as Editor
  participant H as Host
  E->>H: Apply A
  Note over H: Save v2 with A
  H--xE: Reply lost
  Note over H: New edit saves v3
  E->>H: Retry A
  H-->>E: A saved v2
~~~

## Engineering contract

### Discover and traverse

Share the assignment checks and revision writer between the CLI and the existing [draft adapter](../../src/studio-agent-tasks.mjs). The operator binds project, actor, videos, targets, permissions and CLI file paths. Model output controls none of them. The adapter retains its own request and provider workflow. Bind the complete Script assignment when queuing. Refuse a hidden Story or oversized required prompt before making a paid call, and prevent an oversized return from becoming a revision. Only the local plan path offers exact approval and receipt replay.

For full Script handoffs, pass the reviewed `assignment.digest` with `--if-assignment` and the original base. A base-only save refuses a stale Script but cannot identify changes to an unguarded first assignment or to the brief alone. A manual browser edit checks the base and direct input versions. These distinctions matter when choosing how to assign work.

`describe` lists allowed operations, limits and versioned JSON Schemas for requests, results and errors. Require explicit fields and close objects using [JSON Schema object constraints](https://json-schema.org/understanding-json-schema/reference/object). Reject unknown versions, extra fields, duplicate keys and invalid UTF-8. Breaking changes require a new version. The CLI sends version 1 by default. The traversal request below lists the first ten targets for Gears.

~~~json
{
  "version": 1,
  "operation": "list",
  "parent": {"kind": "video", "id": "gears"},
  "kind": "target",
  "limit": 10
}
~~~

#### One page per request

| CLI after `studio ops DIR list` | Parent | Result kind |
| --- | --- | --- |
| `videos` | `{"kind":"project"}` | `video` |
| `targets gears` | `{"kind":"video","id":"gears"}` | `target` |
| `inputs gears assembly` | `{"kind":"target","video":"gears","target":"assembly"}` | `input` |
| `consumers gears script` | Same shape with target `script` | `consumer` |
| `revisions gears scene/axle` | Same shape with target `scene/axle` | `revision` |

- Return only typed IDs, safe labels, revision numbers and available next operations. Use video and scene IDs as labels instead of free-form project text. Protocol `version` stays 1. An unsaved target has revision 0. Only positive saved numbers appear in history. Historical rows carry no edit authority.
- Follow the current Studio dependency rules. Story feeds Script. Visual ideas feeds Scenes and each individual scene. Assembly depends on Scenes, Audio and every current scene. Invert the same edges for consumers. These relationships show what to inspect next. They can differ from the input versions on a historical draft.
- Authorize a parent and both endpoints before reading or counting a relationship. The CLI acts for the local operator. A narrower host supplies a separate visibility policy for videos and targets. History inherits its target’s scope. Reject paths, wildcard and recursive selectors, linked records and unknown target types. A scene ID has exactly one `scene/` prefix. Missing and denied parents both return `UNAVAILABLE`. Edits to hidden records must leave the visible listing unchanged.
- Sort IDs by ASCII and revisions numerically. Default to 20 rows, maximum 50. The optional `--limit` and `--cursor` apply to one listing. Return a null next cursor at the end. Bind an opaque cursor to the local project, actor, policy scope, typed query, limit, position and ordered visible metadata. Reauthorize and rebuild every page. A cursor never grants access. Restart a changed listing on `STALE_CURSOR`.
- Keep traversal read-only. Request another hop explicitly. Use the same 128 KiB limit as other operations. A page reflects its own check. Separate calls do not share a snapshot. Stop on a conflict or the caller’s review budget and visibly mark an incomplete review.

#### Assignment reads

- `read` returns one assignment with video ID and format, target text, base, direct input versions and authorized text, project direction and assignment digest. Historical reads cannot seed edits. Follow [Studio dependencies](../../src/studio.mjs), including Assembly’s scenes. Omit review history, unrelated text, raw configuration, paths, private settings and skill examples.
- Limit the Script, Story and replacement to 12,000 UTF-16 units each. A saved Story with only private configuration requires manual review. A missing first Story has version zero. Limit direct source summaries to eight and recent target comments to five. Cap each UTF-8 request or result at 128 KiB including the final newline. Keep host-generated JSON files intact, including plain integer spelling. Flag omissions. Block replacement if required context is hidden or oversized. Never truncate the target.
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

Before editing Story, ask for its direct consumers. Return Script if it is in scope. With suitable permissions, continue from Script to Visual ideas and Audio. The caller tracks visited records by video, target and revision. Expand each once. Keep every distinct visible predecessor even when the record was seen before. For example, following Audio and Scenes produces one Assembly with both reasons. If Audio is hidden, only Scenes appears as a reason. Stop and reread on conflicting revisions of one target. A dependency is a reason to review an output, never permission to change it.

~~~mermaid
flowchart TD
  S[Script] --> V[Visual ideas]
  S --> A[Audio]
  V --> P[Scenes]
  V --> X[Scene axle]
  P --> M[Assembly]
  X --> M
  A --> M
~~~

In Workshop the scene plan, a single shot and Audio all feed Assembly. Follow the arrows one hop at a time to review the effect of a script change. Other consumers such as Thumbnail are outside this example. The [JavaScript walkthrough](../studio-consumer-review.md) reports the branches still to check.

## Failure modes and recovery

Report a stable code, safe field and next action. Return version numbers only for authorized results. Never log raw values, prompts, paths or credentials. Missing and unauthorized records look identical.

| Case and trigger | Protected outcome and recovery |
| --- | --- |
| 09-A · Invalid request or version | `INVALID_REQUEST` or `UNSUPPORTED_VERSION`. Caller corrects against `describe`. No write. |
| 09-A · Continuation invalidated | `STALE_CURSOR`. Discard accumulated pages for this query and restart. Never continue by guessing an offset. |
| 09-A · Damaged or misplaced revision, linked folder or missing input pins | `UNAVAILABLE`. Check the local video, target and version against retained records before proceeding. |
| 09-A/B · Project or video folder replaced during review, or access scope changes | `UNAVAILABLE`. Discard the review. Confirm the folder and permissions before restarting. |
| 09-A · Incomplete review | Stop at the row or hop budget. Report pending targets. Start again with a larger budget if needed. |
| 09-B · Hidden or oversized context | `UNAVAILABLE` or `CONTEXT_LIMIT`. Owner reviews manually. |
| 09-C, 09-D · Concurrent edit | `STALE_TARGET` or `STALE_INPUT`. No append. Editor retains wording and rereads. |
| 09-E · Busy lock or lost reply | After a three-second lock timeout (`BUSY`) or an uncertain result (`UNKNOWN_RESULT`), host retries the same local plan once the lock clears. Never repeat provider work. |
| 09-F · ID reuse or revoked access | Return `ID_REUSED` or `UNAVAILABLE` without a receipt. Operator checks permissions and history. |
| 09-G · Cancellation | A confirmed `CANCELLED` while waiting means no draft. An interruption during publication requires reconciliation with the same plan. Correct a committed edit with a new draft. |

Guarantees require cooperating writers and retained local history. After manual changes, copying, conflicting receipts or power loss, retrying could duplicate work. The operator must stop and verify history before resuming. Revisit before supporting shared or replicated storage.

## Acceptance and delivery

Write the guide example first for each slice, then add a failing case in `tests/studio-operations.test.mjs` or a focused companion suite. Use disposable projects and a fake writer. No account is required.

| ID | Reproduction and required result | Guide |
| --- | --- | --- |
| 09-A | Validate schemas and page across two videos. Follow inputs and consumers without duplicating Assembly or revealing a hidden branch. Reject unknown fields, invalid targets and stale cursors. | CLI discovery |
| 09-B | Put sentinel text in another stage and instructions in a comment. Return only allowed data. Attempt no tool calls. Block oversized text. | Assignment scope |
| 09-C | Replay the Story race before plan and before apply. Both reject, with no append. | Conflict recovery |
| 09-D | Change brief, discussion, scene membership or upstream source. Block. Edit a different video. Allow one draft and preserve config. | Preview |
| 09-E | Race two writers at one base. One succeeds. Lose its reply, advance history and retry. Return the original receipt. | Retry |
| 09-F | Alter approved text, reuse an ID with different intent or revoke access before retry. Refuse each without disclosing prior work. | Permissions |
| 09-G | Interrupt either side of publication and discard the index. Recover zero or one draft from authoritative files. | Recovery |

The first implementation combines scoped Script reads, preview and guarded apply. The next slice covers [one-page queries](../../tests/studio-traversal.test.mjs), [access and consistency](../../tests/studio-traversal-scope.test.mjs) and [shared consumers](../../tests/studio-consumer-review.test.mjs). It lists historical revision numbers only. Revisit wider assignments and opt-in Studio integration after those pilots. Replay each slice, compare CLI and Studio results and run the full suite. Document the legacy CLI limitation. Accept older revisions without inventing receipts. Reconcile pending requests before disabling new operations to roll back.

## Decision record

The maintainer selected [the Script pilot](https://github.com/akshanshbhatt/folio/pull/13) and then one-hop traversal. The Workshop replay refused an obsolete preview and kept Script v1 tied to Story v1. Applying the reviewed replacement twice produced one draft at v2. The scoped read was 339 bytes versus 3,688 for formatted full context in that fixture. These sizes include differences in JSON formatting.

In the [traversal replay](../studio-traversal.md), the first Script consumer page was 351 bytes including its newline. Assembly appeared once in the partial review with three reasons. The project tree hash stayed unchanged. The CLI rebuilds and compares visible metadata on each request. Page size bounds the response, while scan cost still grows with the listing and its history.

The maintainer should review disclosure, inconsistent listings and scan cost before authorizing larger workspaces or delegated clients. The operator must check retained history after a power loss or manual folder changes. Keep manual approval for each plan. No provider access or new write permission follows from discovery.
