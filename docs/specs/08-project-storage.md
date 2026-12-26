# 08 · One local backend for project data

**Proposal for the maintainer.** Keep the editable project files, make one local service responsible for their meaning and earn any additional database with a measured need. Start with a single stage draft. The interfaces and guarantees below are design targets.

## Business decision

An editor moves a label while a writer drafts a new script. A second agent searches prior work. All three need to know which version is current, what changed, and whether it is safe to try a save again. Nobody should have to run a database server to open a personal project. Nobody should lose the last accepted edit because a cached answer looked current.

Folio's value in this situation is the time from a change to a trustworthy next cut. A wrong revision can cost an entire render. A missed search result can cost minutes. Prioritize correct writes and recoverable reads, then reduce the time spent finding things.

- **Editor** — Open an existing project as is, inspect the files, restore an earlier revision as a draft and take a backup without exporting a proprietary format.
- **Agent** — Query a defined subset through a stable contract. Preview an edit and learn whether it committed, conflicted or requires inspection.
- **Maintainer** — Have one place to validate an operation and test recovery across CLI, Studio and future desktop clients. Avoid maintaining two writable copies of the same fact.

**Pilot targets.** Zero duplicate or lost draft revisions across the interruption and competing-writer tests below. Zero changes to a legacy folder on a read. Identical search membership, ordering and permission filtering with any optional index discarded. Count support steps to reopen and recover one copied project. Record the baseline before claiming a reduction. No hosting, service account, telemetry or new mandatory dependency for the first slice.

## What exists at 1c99b12

Folio already has a backend. The [CLI](../../src/studio-cli.mjs) and [server](../../src/studio-server.mjs) share [Studio operations](../../src/studio.mjs). The storage boundaries differ by operation.

| Fact | Current authority | Important limit |
| --- | --- | --- |
| Project and video settings | `studio.json`, `videos/<id>/video.json` and independent `standout.json` | Mutable files have their own revisions. A project setting can change while a script draft is open. |
| Stage or scene | Highest numbered `vN.json` in its target directory | An append uses a temporary file and an exclusive link. Comments are separate. A damaged latest file should surface an error. |
| Cut and notes | [Review store](../../src/review-engine.mjs), including each video's review project, versions and rounds | Registration touches multiple files. A cut version is distinct from a stage revision. |
| Workflow artifact | [Workflow revision](../../src/workflow.mjs) and its checked `current.json` pointer | A process can stop after publishing the revision directory but before advancing the pointer. |
| Job or provider result | [Queue and history](../../src/studio-queue.mjs) and [agent jobs](../../src/studio-agents.mjs) | Job progress cannot prove whether a remote service accepted a request. |

The [writer lock](../../src/integrity.mjs) coordinates cooperating processes. It cannot turn independent reads and writes into one project snapshot. The Studio server's in-process sequence also misses writes through other processes. Reading every file behind a new HTTP endpoint would preserve both problems.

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

1. Resolve an authorized project handle to a trusted root. Accept stable video and target IDs. Never accept a client-selected absolute path as authority. Validate the operation version and allowed fields, reject duplicate keys, then validate actual role, state, dimensions and references. Project data cannot assign privileges. Derive affected targets on the host.
2. Read the exact target and necessary inputs. For a cross-file preview, read a version and content fingerprint for each dependency, construct the response and recheck the set. Retry a changed read at most once, then return a conflict. Membership changes count, including a scene added during an assembly read. This bounds stale reads under cooperating writers. There is no global snapshot.
3. Preview and apply use the same validation. Only apply may write. For a draft, acquire the existing Studio lock with a bounded, cancellable wait, then check current permission, prior receipt, target base, project and video constraints, upstream pins and output schema. Preserve fields outside the requested edit. Never hold this lock across an agent turn, remote call or render.
4. Serialize a complete new revision in the same directory. An exclusive link to the final name is the **logical commit point**. Never replace an existing revision. Do not silently fall back to copying over an existing file on storage that lacks this primitive. Close handles, verify identity and remove only the temporary file owned by this attempt. Report a committed operation even when subsequent refresh fails.
5. Embed an optional `operation` object in that revision for guarded agent writes. It includes `operationId`, the trusted non-secret `actorId` and a `requestFingerprint` of the versioned canonical intent and preconditions. Exclude volatile fields, private paths, credentials and the operation ID. Scope lookup to the same actor, project, video and target. Search that target's retained revisions when no trusted lookup exists. Authorize before lookup. An exact repeat returns its original result even after a newer edit. Reusing an ID for changed intent is a conflict. This adapts [AWS's retry pattern](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) to a local append.
6. Keep settings, comments, approvals and active cuts out of this first write. A future compound change needs its own committed manifest or transaction, published last, and a recovery plan for unreferenced prepared outputs. Do not emulate all-or-nothing behavior by issuing several independent saves.

~~~mermaid
stateDiagram-v2
  [*] --> Checked
  Checked --> Prepared: Valid
  Checked --> Refused: Conflict
  Prepared --> Saved: Link
  Prepared --> Inspect: Interrupted
  Saved --> Inspect: Reply lost
  Inspect --> Saved: Match
  Inspect --> Checked: Absent
  Inspect --> Stop: Uncertain
~~~

**Worked recovery.** A writer saves script v4 from v3 and loses the reply. Reopen with the same operation ID. A matching receipt in v4 returns v4 even if the editor has since produced v5. A confirmed absence allows a fresh validation against v3. An unreadable latest revision, missing history or ambiguous identity requires inspection. A new ID cannot establish whether the first attempt succeeded.

## When search justifies an index

In the proposal 07 synthetic pilot, at 300 videos an in-process project search took about 148 ms while a one-video search took under 1 ms. These queries answer different questions. Route scoped requests directly. Measure real cross-video queries including under load before paying for a second representation.

**Proposed gate.** If project-wide search still exceeds 200 ms at p95 on a maintained 300-video fixture after scoping and avoiding redundant reads, prototype one host-local SQLite index. Use at least 100 measured queries per condition, include misses, edited texts, Unicode, deleted entries and a concurrent render. Compare median, p95, first-open time, write cost, disk use and rebuild time. Require at least a 2× p95 improvement, exact parity and no more than 10% draft-save regression. Otherwise discard the prototype.

Only index authorized fields needed for the query. Keep private material out of shared folders, logs and public archives. Record source fingerprints, membership, schema and index generations. [Node file notifications](https://nodejs.org/api/fs.html#caveats) are hints. Reconcile at startup and after uncertain changes. A stale index can **omit** a matching entry. Checking only returned rows cannot repair this. Fall back to the authoritative scan whenever completeness is uncertain, then rebuild in a separate generation. Verify before swapping. [FTS5](https://www.sqlite.org/fts5.html) is a candidate for text search. Token matching alone changes the current substring semantics.

## Acceptance and failure review

| ID and fault | Required response and evidence |
| --- | --- |
| 08-A · Open legacy and read-only projects | No migration or file change. Compare paths and bytes before and after scoped reads. |
| 08-B · Two writers or changed inputs | One append at most. Return the winning base or a conflict. Preserve the draft for comparison. Test from separate processes. |
| 08-C · Disk full, denied link or stop before publication | Prior version remains usable. No completed receipt. Surface the storage error. Only an owned temporary file may need cleanup. |
| 08-D · Lost reply, changed intent or revoked actor | Restart and replay the example. Assert one revision per operation, deny changed intent and reveal no receipt to a revoked caller. |
| 08-E · Corrupt current record, redirected path or lock timeout | Fail only the affected operation. Report a safe relative slot. Never skip a revision, force-break another writer's lock or mutate an external path. |
| 08-F · Missed notification, stale index or interrupted rebuild | Direct reads and guarded saves still work. Verify an omitted result reappears and an unauthorized result stays hidden. |
| 08-G · Crash during multi-file publication | Inject failures before and after pointer change. Show the last verified selection or stop for inspection. Require this case before extending the protocol beyond drafts. |

**Residual risk.** Process interruption and sudden power loss are different. A link alone cannot promise persistence after power loss. The storage maintainer must verify file and directory synchronization and recovery on every supported filesystem before claiming that guarantee. Direct hand edits and independent sync clients bypass the lock. Restrict the pilot to one local host, work on a copy when importing and treat ambiguous changes as conflicts. No automated repair of authoritative data.

## Delivery and rollback

Start with [Studio's guide](../studio.md) and a failing two-process replay in a proposed `tests/studio-storage.test.mjs`. Extend [existing revision tests](../../tests/studio-project.test.mjs). Introduce the guarded draft operation in the local module, then route callers through it one at a time. Check old readers against the optional receipt before enabling writes. If incompatible, stop for a versioned migration decision. Defer the index and multi-file protocol to their own measured decisions.

Rollback disables the new writer and preserves revisions and receipts. An old writer cannot safely resume a pending guarded request. Reconcile first. Only the host's derived index may be discarded. Test a restore on a disposable copy including review and workflow pointers before advertising project portability. Leave decisions about shared editing, retention of operation history and power-loss durability with the maintainer.
