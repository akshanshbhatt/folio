# 08 · One local backend for project data

**Accepted · local operations over project files.** Keep the editable files authoritative. Share validation and recovery in the host process. Start with guarded text edits to an existing Script. No new daemon, database, migration or remote write access. The [identity pilot](#publish-a-private-identity-revision) extends publication to a private selection and its files. An index remains deferred.

[Implementation #35](https://github.com/akshanshbhatt/folio/pull/35) covers 08-A through 08-E for the local Script pilot. Follow the [Workshop recovery example](../studio-operations.md#recover-a-save-after-a-later-edit) to recover an interrupted save after a later edit.

## Business decision

An editor moves a label while a writer drafts a new script. A second agent searches prior work. All three need to know which version is current, what changed, and whether it is safe to try a save again. Nobody should have to run a database server to open a personal project. Nobody should lose the last accepted edit because a cached answer looked current.

Folio's value in this situation is the time from a change to a trustworthy next cut. A wrong revision can cost an entire render. A missed search result can cost minutes. Prioritize correct writes and recoverable reads, then reduce the time spent finding things.

- **Editor** — Open an existing project as is, inspect the files, restore an earlier revision as a draft and take a backup without exporting a proprietary format.
- **Agent** — Query a defined subset through a stable contract. Preview an edit and learn whether it committed, conflicted or requires inspection.
- **Maintainer** — Have one place to validate an operation and test recovery across CLI, Studio and future desktop clients. Avoid maintaining two writable copies of the same fact.

**Pilot targets.** Zero duplicate or lost draft revisions across the interruption and competing-writer tests below. Zero changes to a legacy folder on a read. Identical search membership, ordering and permission filtering with any optional index discarded. Count support steps to reopen and recover one copied project. Record the baseline before claiming a reduction. No hosting, service account, telemetry or new mandatory dependency for the first slice.

## Where decisions live

Folio already has a backend. The [CLI](../../src/studio-cli.mjs) and [server](../../src/studio-server.mjs) share [Studio operations](../../src/studio.mjs). The storage boundaries differ by operation.

| Fact | Current authority | Important limit |
| --- | --- | --- |
| Project and video settings | `studio.json`, `videos/<id>/video.json` and independent `standout.json` | Mutable files have their own revisions. A project setting can change while a script draft is open. |
| Stage or scene | Highest numbered `vN.json` in its target directory | An append uses a temporary file and an exclusive link. Comments are separate. A damaged latest file should surface an error. |
| Cut and notes | [Review store](../../src/review-engine.mjs), including each video's review project, versions and rounds | Registration touches multiple files. A cut version is distinct from a stage revision. |
| Workflow artifact | [Workflow revision](../../src/workflow.mjs) and its checked `current.json` pointer | A process can stop after publishing the revision directory but before advancing the pointer. |
| Job or provider result | [Queue and history](../../src/studio-queue.mjs) and [agent jobs](../../src/studio-agents.mjs) | Job progress cannot prove whether a remote service accepted a request. |

The [writer lock](../../src/integrity.mjs) coordinates cooperating processes. It cannot turn independent reads and writes into one project snapshot. The Studio server's in-process sequence also misses writes through other processes. Reading every file behind a new HTTP endpoint would preserve both problems.

### What changed during review

The [Script pilot](https://github.com/akshanshbhatt/folio/pull/13) already ships the [09 contract](09-agent-operations.md#apply-once-under-the-writer-lock). The [local command](../../src/studio-operations.mjs) supports read, plan and apply. [Traversal](../../src/studio-traversal.mjs) has separate bounded reads. The [assignment digest](../../src/studio-script.mjs) covers Script and Story content, relevant Topic inputs, titles, brief, compute constraints, format and projected discussion. An unrelated settings revision need not invalidate a plan.

The review found three risks. A text edit could discard an unrecognized output. A receipt could appear valid even if the saved draft had the wrong parent. A temporary filename could change hands during a failed save. Ordinary Studio saves, agent jobs, direct CLI edits and HTTP clients do not acquire approval or replay semantics by sharing the writer.

## Tradeoffs and decision gates

| Approach | Opening and editing | Search and concurrent work | Cost and trigger |
| --- | --- | --- | --- |
| Direct file access in each client | Easy to start. Each writer must reproduce validation and conflict checks. | Readers repeatedly walk folders. Indexes can disagree. | Reject for new clients. Preserve human inspection and import. |
| Shared local operations over files | Existing folders open directly. A command can run in process. | Fast targeted reads. One cooperating writer at a time for the protected resource. | **Start here.** Maintain the operation contract and failure tests. |
| Same operations plus derived SQLite index | Same authoritative saves. Search can recover from deleting just the index. | Useful for repeated cross-project queries. Every match still needs authorization and a valid source. | Add only if the benchmark below warrants invalidation and rebuild work. |
| SQLite as authoritative metadata store | Transactions can cover many related rows. External media still needs its own publication protocol. | Good fit for relational constraints and local concurrent readers. | Reconsider if related edits **must** commit as a unit. Requires versioned migration, backups, recovery and a supported export. |
| Shared server with a transactional database | Useful if multiple independent machines must write concurrently. | Network availability, identity, tenancy and conflict resolution become product features. | Defer until shared independent writers are a real requirement. A paired browser already uses one host. |

[SQLite's deployment guidance](https://www.sqlite.org/whentouse.html) covers both application files and the single-writer tradeoff. [Atomic commit](https://sqlite.org/atomiccommit.html) buys a database transaction within its storage assumptions. It cannot make an FFmpeg output or a provider call part of that transaction. [WAL](https://sqlite.org/wal.html) requires cooperating processes on one host. Avoid a shared live database in a synced project folder.

~~~mermaid
flowchart TD
  A[CLI or Studio] --> B[Local operations]
  B --> C{Intent}
  C -->|Find| D[Read view]
  D --> E[Check source]
  C -->|Edit| F[Guarded append]
  E --> G[Project files]
  F --> G
  G -. rebuild .-> D
~~~

The read view can be a projection in memory. Authority always returns to the selected project and target before a write. A host can reuse this module in a running process. Standalone commands keep working with no daemon.

## First engineering contract

The operator selects a trusted local folder and reviews the exact plan separately. The host binds the account and project and video directory identities. A copied project requires fresh review. A local digest cannot constrain a caller with unrestricted filesystem access. Apply the following rules to the existing Script pilot first, then require equivalent guarantees for each new client.

1. Resolve an authorized project handle to a trusted root. Accept stable video and target IDs. Never accept a client-selected absolute path as authority. Validate the operation version and allowed fields, reject duplicate keys and check permissions and relevant state. Validate dimensions and references before expanding the pilot to visual edits. Project data cannot assign privileges. Derive affected targets on the host.
2. Read the exact target and necessary inputs. For a cross-file preview, read a version and content fingerprint for each dependency, construct the response and recheck the set. Retry a changed read at most once, then return a conflict. Membership changes count, including a scene added during an assembly read. This bounds stale reads under cooperating writers. There is no global snapshot.
3. Preview and apply use the same validation. Only apply may write. For a draft, acquire the existing Studio lock with a cancellable three-second wait, then check current permission, prior receipt, target base, project and video constraints, upstream pins and output schema. Preserve the configuration. Refuse to read, preview or append against a current Script whose outputs cannot be carried through a text edit without loss. Never hold this lock across an agent turn, remote call or render.
4. Serialize a complete new revision in the same directory. An exclusive link to the final name is the **logical commit point**. Never replace an existing revision. Do not silently fall back to copying over an existing file on storage that lacks this primitive. Create the temporary file exclusively, close it before linking and verify ownership before cleanup. Leave a replacement untouched. Never undo the link on refresh or cleanup failure. A lost reply or version 1 writer error (`UNKNOWN_RESULT`) requires reconciliation with the original approved plan, even if the link may have failed. Never infer success or failure from temporary files.
5. Embed an optional `operation` object in that revision for guarded agent writes. It includes `operationId`, the trusted non-secret `actorId` and a `requestFingerprint` of the versioned canonical intent and preconditions. Exclude volatile fields, private paths, credentials and the operation ID. Scope lookup to the same actor, project, video and target. Search that target's retained revisions when no trusted lookup exists. Authorize before lookup. Return the original revision for an exact repeat even after a newer edit, once retained history passes validation. Reusing an ID for changed intent is a conflict. This adapts [AWS's retry pattern](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) to a local append.
6. Keep settings, comments, approvals and active cuts out of this first write. A compound change needs its own committed manifest or transaction, published last, and a recovery plan for unreferenced prepared outputs. Do not emulate all-or-nothing behavior by issuing several independent saves.

### What makes a retry safe

Scan the selected Script in order under the lock. Check contiguous versions, target ownership, parent links, Story pins and supported outputs. Ordinary revisions, including restores, need no operation. A present operation must have a valid UUID, actor identifier and fingerprint. Require one draft per actor and ID, a real predecessor, changed text, unchanged configuration and no restore marker. A matching fingerprint must also agree with the approved revision, text and pins. Check through the end before returning a receipt or permitting a fresh append. Avoid reading unrelated targets or requiring current Story to match a past save.

A gap, malformed record or ambiguous receipt means `UNAVAILABLE`. A well-formed ID reused by the same actor for another intent means `ID_REUSED`. Neither response authorizes a write. Preserve evidence for the owner. These checks cannot detect a removed tail, a stripped optional receipt or every plausible manual rewrite. Never assume absence after a restore or suspected data loss.

~~~mermaid
stateDiagram-v2
  [*] --> Verify
  Verify --> Prepared: Valid
  Verify --> Stop: Conflict
  Prepared --> Saved: Link
  Prepared --> Inspect: Interrupted
  Saved --> Inspect: Reply lost
  Inspect --> Saved: Match
  Inspect --> Verify: Absent
  Inspect --> Stop: Uncertain
~~~

**Worked recovery.** Follow the [Workshop guide](../studio-operations.md) on a disposable project. Suppose a writer saves Script v2 from v1 and loses the reply. Retry the exact plan and separate approval from the same account and project. A matching receipt in v2 returns v2 even if the editor has since produced v3. Only intact history with confirmed absence allows fresh validation against v1. An unreadable latest revision, missing history or ambiguous identity requires inspection. A new ID cannot establish whether the first attempt succeeded.

### Publish a private identity revision

For [02-D through F](02-creative-identity.md#acceptance-and-rollout), use one local CLI operation per video and shot. Follow the [save and recovery guide](../studio-identity.md#save-a-reviewed-selection). There is no agent or remote writer.

1. Plan without writing. Bind the reviewed selection digest, video and shot, current revision and previous receipt digest to the local account and project and video directory identities. Keep this approval separate from the portable identity digest.
2. Check access and take the Studio lock, then the series edit lock beside the resolved manifest. Share a three-second wait budget. Recheck the directories, mapping and permissions under lock. Reject a changed base or review. An exact retry can return the verified original revision after a later edit.
3. Stage only authorized bytes under the private shot folder in `.folio/identity`. Check the source, copied sizes and hashes. Install verified files by digest without replacing existing ones. Recheck the source selection, owner, history and stored files before publishing.
4. Link one closed manifest to the next unused `vN.json`. It contains the approved selection, the private approval digest for replay and a digest chain to the previous revision. This single exclusive link publishes all references. The highest contiguous revision is current. Ignore temporary files and unreferenced copies. Check the chain and requested bytes on read. Stop on ambiguity. Keep saved reads independent of live library access.
5. A relink needs the matching authorized live selection. It can add missing identical bytes only. A partial repair remains unverified until every required file checks out. Preserve damaged files for inspection. Never advance the revision during repair.

For 08-G, kill a disposable writer immediately before and after the manifest link. Check the prior revision, both stale locks and the original approval on restart. Expect one complete new revision after retry in either case. Also interrupt copying and reject a redirected dependency. Retain unreferenced files for owner inspection until the storage maintainer defines a retention policy. This protocol covers process interruption on one host only.

## When search justifies an index

In the [07 synthetic pilot](07-performance.md), at 300 videos an in-process project search took about 148 ms while a one-video search took under 1 ms. These queries answer different questions. Route scoped requests directly. Measure real cross-video queries including under load before paying for a second representation.

**Proposed gate.** If project-wide search still exceeds 200 ms at p95 on a maintained 300-video fixture after scoping and avoiding redundant reads, prototype one host-local SQLite index. Use at least 100 measured queries per condition, include misses, edited texts, Unicode, deleted entries and a concurrent render. Compare median, p95, first-open time, write cost, disk use and rebuild time. Require at least a 2× p95 improvement, exact parity and no more than 10% draft-save regression. Otherwise discard the prototype.

Only index authorized fields needed for the query. Keep private material out of shared folders, logs and public archives. Record source fingerprints, membership, schema and index generations. [Node file notifications](https://nodejs.org/api/fs.html#caveats) are hints. Reconcile at startup and after uncertain changes. A stale index can **omit** a matching entry. Checking only returned rows cannot repair this. Fall back to the authoritative scan whenever completeness is uncertain, then rebuild in a separate generation. Verify before swapping. [FTS5](https://www.sqlite.org/fts5.html) is a candidate for text search. Token matching alone changes the current substring semantics.

## Acceptance and failure review

| ID and fault | Required response and evidence |
| --- | --- |
| 08-A · Open legacy and read-only projects | No migration or file change. Compare paths and bytes before and after scoped reads. |
| 08-B · Two writers or changed inputs | At most one append. Return the saved revision or a conflict. Two copies of the same plan get one save and one replay. Preserve the draft for comparison. Test from separate processes. |
| 08-C · Disk full, denied link or interruption | Inject failures and process stops on both sides of the link. Before it, keep the prior revision with no new receipt. After it, keep the complete draft and receipt. Retry the same plan after resolving storage or access issues. Replace the temporary file and verify the replacement survives. |
| 08-D · Lost reply, changed intent or revoked actor | Restart and replay after a later edit. Assert one revision per operation. Recheck access under lock. Deny changed intent, malformed or duplicate receipts and revoked access without disclosure or mutation. |
| 08-E · Corrupt current record, redirected path or lock timeout | Check damaged parents, pins and outputs, including later edits during replay. Fail only the affected operation. Return a redacted code and at most a logical field. Never skip a revision, force-break another writer's lock or mutate an external path. |
| 08-F · Missed notification, stale index or interrupted rebuild | Direct reads and guarded saves still work. Verify an omitted result reappears and an unauthorized result stays hidden. |
| 08-G · Crash during multi-file publication | Inject failures before and after pointer change. Show the last verified selection or stop for inspection. Require this case before extending the protocol beyond drafts. |

**Residual risk.** Process interruption and sudden power loss are different. A link alone cannot promise persistence after power loss. The storage maintainer must verify file and directory synchronization and recovery on every supported filesystem before claiming that guarantee. Direct hand edits and independent sync clients bypass the lock. Restrict the pilot to one local host, work on a copy when importing and treat ambiguous changes as conflicts. No automated repair of authoritative data.

## Delivery and rollback

The [history checks](../../tests/studio-storage.test.mjs) cover legacy reads, malformed records, revoked access and restores. A restored draft must match its source’s agent, inputs and outputs. The [publication checks](../../tests/studio-storage-publication.test.mjs) and [interrupted writers](../../tests/studio-storage-interruption.test.mjs) exercise cleanup and process death on either side of the link. Run these alongside [two-process races and lost replies](../../tests/studio-operation-races.test.mjs), [approval and publication faults](../../tests/studio-operations.test.mjs) and [exact pin checks](../../tests/studio-operation-pins.test.mjs). Compare paths and file contents after refusal, verify old readers and check both the recovered receipt and latest draft.

The storage maintainer owns the remaining filesystem and retention risks. Revisit before extending write access beyond one host or promising durability. Keep 08-F deferred until the search gate is met. Repeat 08-G before extending compound publication beyond private identity revisions.

Rollback disables the new writer and preserves revisions and receipts. An old writer cannot safely resume a pending guarded request. Reconcile first. Only the host's derived index may be discarded. Test a restore on a disposable copy including review and workflow pointers before advertising project portability. Leave decisions about shared editing, retention of operation history and power-loss durability with the maintainer.
