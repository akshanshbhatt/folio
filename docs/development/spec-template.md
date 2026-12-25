# NN · Name the outcome

Copy this outline to a new file. Replace the prompts with decisions and verifiable examples. Link related proposals by stable ID. See [how to develop a change](../development/README.md) for the review sequence.

**Status** Proposed. Name the decision owner, scope, prerequisite proposals, current implementation baseline and next decision. Label future behavior, commands and file formats explicitly.

## Business case

### Problem and evidence

Who encounters the problem? What can they do today? Describe a real workflow and the cost, risk or lost opportunity. Distinguish observed facts, assumptions and user requests. State the cost of maintaining the proposed capability.

### Outcomes and scope

Write the key stories from the perspective of the people doing the work. Define pilot inputs, baseline collection, success thresholds, failure signals and a stop or revise decision. Include constraints and non-goals. Explain who can override defaults and how existing projects remain usable.

## Prior art and decision

Cite primary sources beside the practices they support. Compare the existing Folio implementation, the simplest alternative and the proposed solution against the same criteria. Say what can be reused, what differs in Folio and which tradeoff justifies new code. Record unresolved decisions and recommended defaults. Name any new dependencies, licensing or operating costs.

## Example for the guide

Write one short procedure before implementation. Give safe inputs, steps, expected output and recovery from a likely error. Identify the permanent guide, help text or skill reference that will own each example. Keep private data outside fixtures.

### Flow and ownership

Replace the two sample diagrams with the actual flow and a complementary state, sequence or data view. Use short labels and describe what a reader can decide.

~~~mermaid
flowchart TD
    A[Requested edit] --> B{Current version?}
    B -->|Yes| C[Preview edit]
    B -->|No| D[Keep draft]
~~~

The creator retains the draft after a conflict.

~~~mermaid
sequenceDiagram
    participant E as Editor
    participant H as Host
    E->>H: Save against v1
    H-->>E: Conflict at v2
    E->>H: Read v2
~~~

The host reports the newer revision before the editor decides how to reconcile.

## Engineering contract

Describe inputs, output shape, versioning, identifiers, units and invariants with a minimal valid example. Assign ownership of validation, writes and retries. Show where current modules change. Define deterministic ordering and conflict handling where relevant.

List permission and data boundaries. State what remains local, what leaves the process and who can authorize it. Cover invalid inputs, concurrency, resource limits, cancellation, partial failure and recovery. Explain how an operator diagnoses a problem without exposing private data.

## Failure modes and recovery

Follow the [failure review guide](../development/failure-modes.md). Trace each material failure from its trigger through the last confirmed effect to recovery. Include the worst plausible consequence and how to recognize it. Add rows where a retry changes the risk. Replace this illustrative row.

| ID and trigger | What must remain true | Detection and recovery | Evidence and remaining risk |
| --- | --- | --- | --- |
| NN-C · Reply lost after a save | Preserve prior revisions and create at most one new revision for this operation | Report the unknown outcome. Reconcile the saved operation before retrying. Stop if the result cannot be established. | Restart test planned. Maintainer must decide how long the operation record survives. |

Link each row to its acceptance case. Name who owns any unhandled risk and when to revisit it. A change without a meaningful new failure mode can say why.

## Acceptance and delivery

Map one stable ID to each observable behavior. Separate human judgment from automated assertions. Name the planned test location and any optional tools.

| ID | Starting condition and action | Expected evidence | Documentation |
| --- | --- | --- | --- |
| NN-A | Save an edit against the current version | One new revision, prior version readable | Editing walkthrough |
| NN-B | Repeat with a stale base | Conflict, preserved draft and no write | Conflict recovery |
| NN-C | Lose the reply after commit and retry the same operation within its retention window | Return the original revision ID, with exactly one new revision and all prior revisions intact | Interrupted saves |

Order the implementation slices by dependency. For each, name the first guide change, the failing test to write, the smallest useful change and how to replay the example. Specify the rollout, old project behavior, migration and rollback. Record actual results only after running the checks.

## Decision record

On acceptance, record the decision and reason, unresolved constraints, links to implementation PRs and final evidence. Mark superseded advice and link its replacement.
