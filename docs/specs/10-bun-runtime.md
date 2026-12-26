# 10 · Qualify Bun as Folio’s primary runtime

**Decision · Keep Node.** The trial is complete. Bun started agent commands faster, but several interactive operations exceeded the agreed latency limit. Promotion is deferred. Continue using the [Node and npm setup](../../README.md#local-setup). Existing projects need no migration. See the [decision record](#decision-record) for results and limits.

## Business case

A writer reads the Story, checks the Script, previews a change and submits the approved draft. Each short command starts a new process. If the last reply disappears, the writer needs to know which draft was saved before doing more work. Losing that answer could cost another edit, render or paid take.

- **Agent operator.** Finish a sequence of short local commands faster with the same output, permissions and retry behavior. Measure fresh command time and the entire assignment separately.
- **Editor.** Keep editing during rendering. Open old projects, resume review and recover a saved draft even after reverting the runtime. Count edits lost, duplicate requests, wrong frames and unresolved jobs.
- **Maintainer.** Support one default with a tested way back. Budget for another binary, dependency checks, test machines, tool integration and each runtime update. End the experiment if those costs buy only a faster synthetic launch.

The baseline is [main at 212f70b](https://github.com/akshanshbhatt/folio/tree/212f70bb9287a38301db448a6b354fd0a63a63e6). Build on the [performance proposal](https://github.com/akshanshbhatt/folio/pull/10), preserve the file boundaries in the [storage proposal](https://github.com/akshanshbhatt/folio/pull/11) and enforce [09’s agent contract](09-agent-operations.md). Reconcile those open proposals and [job reconnects](https://github.com/akshanshbhatt/folio/pull/18) against the chosen commit. No database, language, package manager, desktop shell or renderer migration is required.

## Recover a Script save across runtimes

**Optional experiment for maintainers.** For normal use, follow the [Script guide](../studio-operations.md). To reproduce this trial, use a clean trusted checkout, [local setup](../../CONTRIBUTING.md#run-a-local-proof) and a separately installed Bun. Run both blocks in the same disposable POSIX shell without provider keys, personal startup files or project overrides. This exercise edits a new synthetic project. The shell exits on error. Keep the working directory printed below for inspection.

~~~sh
set -eu
d=$(mktemp -d)
echo "$d"
p="$d/Workshop"
studioNode() { node src/cli.mjs studio "$@"; }
studioBun() {
  bun --no-install --no-env-file src/cli.mjs studio "$@"
}
studioNode init "$p"
studioNode add "$p" gears --title Gears --format hd
printf 'Show the axle.\n' > "$d/first"
for stage in story script
do
  studioNode save "$p" gears --target "$stage" \
    --base 0 --file "$d/first"
done
studioNode ops "$p" read gears script > "$d/read.json"
studioBun ops "$p" read gears script > "$d/check.json"
cmp "$d/read.json" "$d/check.json"
printf 'Watch the axle stay still.\n' > "$d/draft"
studioNode ops "$p" plan --read "$d/read.json" \
  --text-file "$d/draft" > "$d/plan.json"
cat "$d/plan.json"
~~~

Verify Story 1, Script base 1, the exact replacement and predicted draft 2. Paste the reviewed `planDigest` when prompted. Simulate a lost response by discarding the first receipt. Use the same project, actor, plan and approval on Node.

~~~sh
printf 'Reviewed plan digest > '
read -r approved
studioBun ops "$p" apply --plan "$d/plan.json" \
  --accept "$approved" > /dev/null
studioNode ops "$p" apply --plan "$d/plan.json" \
  --accept "$approved"
studioNode ops "$p" list revisions gears script
~~~

Expect only v1 and v2 and this replay receipt (10-C).

~~~json
{"version":1,"target":"script","revision":2,"replayed":true}
~~~

**Conflict.** Repeat in a fresh folder. Before the first apply, save a different Story against base 1. Expect `STALE_INPUT`, Script v1 intact and the draft still in `$d/draft`. Read the new assignment and review a new plan. If an apply may already have committed, preserve the original plan and check its receipt first. A mismatched read or rejected approval on an unchanged project blocks the switch. Never loosen the identity check to make a replay pass.

## What we measured

An exploratory comparison used [2eaf3fc from PR #18](https://github.com/akshanshbhatt/folio/tree/2eaf3fca83ee2857884bef2e35e54540a438efb4) on one Apple M6 Mac, arm64, FFmpeg 9.1. All figures are median elapsed milliseconds. The columns use Node 26.15.1, Bun 1.4.5 and Deno 2.9.10 respectively.

| Operation | Node | Bun | Deno |
| --- | ---: | ---: | ---: |
| Fresh Script context | 42.71 | 13.32 | 26.56 |
| Fresh guarded read | 39.29 | 12.78 | 22.87 |
| In-process context | 0.538 | 0.530 | 1.107 |
| Search one video | 0.409 | 0.396 | 0.904 |
| Search 300 videos | 133.33 | 130.45 | 292.87 |
| First wheel proof | 1,215.23 | 1,128.44 | 1,193.34 |
| Repeat with verified film | 242.42 | 194.68 | 186.30 |

The same 300 videos each had ten stages and four scenes with one short revision each. We rotated runtime order, ran 100 samples per read or query and used separate directories for six fresh proofs per runtime, each followed by a repeat. The 18 new movies were byte-identical and decoded successfully. Every repeat retained its movie. Both CLI reads and both proof rows include process startup. The in-process context and searches exclude it. Disk caches may be warm throughout.

Bun saved about 29 ms per fresh context, less than 0.01 ms per in-process context and 87 ms per first proof. That makes batching a serious alternative. These results do not predict long-cut speed, provider latency, memory use or the proportion of a real assignment spent launching Folio.

### Compatibility observations

- Node and Bun produced identical Script packets. Each applied the other’s approved plan and recognized its receipt on replay. Both completed a small offline Studio render, registration, local delivery and reopen. A second exercise checked the worker runtime, pause, resume, cancellation, retry and stale inputs.
- Deno exposed different directory birth-time precision on this host. [Project binding](../../src/studio.mjs) changed, and cross-runtime apply with Node correctly refused the approval. The Deno column is diagnostic only. The benchmark must compare identity fields even when the displayed text matches.
- On the PR #18 checkout, Node passed 45 focused tests. Bun passed 42 unmodified. Three checks in [Studio operations](../../tests/studio-operations.test.mjs) missed simulated changes during reads, cleanup failure after publication and a full volume during linking. A disposable test bridge that forwarded the three filesystem calls to the patched methods yielded 45 passes. **The unmodified failures still count.** The bridge was discarded.
- On the proposal base the following five files reproduce 40 passes under Node and 37 passes with the same three failures under Bun. PR #18 adds five job status tests. These runs cover only part of Folio.

~~~sh
set -- tests/studio-operation-races.test.mjs \
  tests/studio-operations.test.mjs \
  tests/studio-traversal-scope.test.mjs \
  tests/review-playback.test.mjs \
  tests/review-stream.test.mjs
node --test "$@"
bun --no-install --no-env-file test --timeout 24000 "$@"
~~~

### Reproduce the comparison

After [local setup](../../CONTRIBUTING.md#run-a-local-proof), use a clean checkout with trusted Node, Bun, FFmpeg and ffprobe on `PATH`. Keep credentials, project overrides and startup hooks out of the environment. Run the [proposal probe](10-measure.mjs) on an idle machine. It accepts no project path. It creates its own Workshop, uses the bundled take and removes its temporary files on normal exit.

~~~sh
node docs/specs/10-measure.mjs --quick
node docs/specs/10-measure.mjs
~~~

The smoke run uses one sample per case. Use the second run for comparison. The Node driver alternates Node and Bun, drops three warmups per CLI case and runs four batches of 25 in-process samples after two warmups per batch. It uses a separate cache and output per runtime and trial. Each of six trials times the [423-frame wheel](../registration-performance.md) twice. Receipt checks, full decode and movie comparisons happen outside the CLI timer. Deno is excluded.

Expect one local JSON report with `quick`, `versions`, `platform`, `arch` and `results`. Under `node` and `bun` look for `cliContext`, `cliRead`, `context`, `scoped`, `global`, `render` and `reuse`. Compare `samplesMs`, `medianMs` and nearest-rank `p95Ms`. With six renders the last statistic is the slowest run.

The probe checks identity in the version query and in-process batches. A launcher could still redirect a CLI script. Case 10-A requires independent evidence for each process. A mismatch, setup error or interruption invalidates the run. Keep stderr local, inspect the failed stage and restart with fresh paths. A smoke pass alone supplies no speed evidence.

**Replay on 212f70b.** The full probe on the same Mac (macOS 27.3, same runtime versions) produced the following milliseconds. The driver verified matching packets, query results and all 12 new films. Each repeated proof kept the original file.

| Operation | Node median / p95 | Bun median / p95 |
| --- | ---: | ---: |
| Fresh context | 43.21 / 44.42 | 12.47 / 12.90 |
| Guarded read | 40.12 / 41.31 | 12.06 / 12.52 |
| In-process context | 0.586 / 0.642 | 0.559 / 0.750 |
| One-video search | 0.456 / 0.545 | 0.438 / 0.471 |
| Project search | 151.55 / 155.45 | 146.63 / 156.68 |
| First proof | 1,208.95 / 1,232.04 | 1,136.10 / 1,208.08 |
| Verified reuse | 233.22 / 245.06 | 184.87 / 189.20 |

The startup gain clears the proposed 30% floor in this run. In-process context p95 was about 17% higher on Bun, outside the proposed 10% limit. The absolute gap was 0.108 ms. Repeat before interpreting it. The probe omits the full assignment, process memory, mixed load and platform matrix. This is insufficient for promotion.

## Prior art and decision

- **Keep Node and batch reads.** Share import costs while retaining today’s toolchain. Check permissions and freshness per request. One-shot clients still pay startup.
- **Qualify Bun.** Reduce fresh command latency while preserving assignment semantics. Pay for native module, worker, test harness and rollback checks on each host.
- **Maintain both indefinitely.** Choosing a runtime by task multiplies receipt, cache and support combinations. Prefer one default after a bounded trial.
- **Replace the engine or adopt Deno.** Deno failed the identity check. A rewrite would also need media and tool parity without evidence of a larger gain here.

Follow [Node’s release policy](https://nodejs.org/en/about/previous-releases) for the reference build. Use [Bun’s compatibility inventory](https://bun.com/docs/runtime/nodejs-compat) to choose tests for IPC, workers, Node-API and test coverage. Passing an import says little about cancellation or publication. Keep [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/) and the checked-in npm lock. [Render fingerprints](../../src/render.mjs) read package versions from it. Changing installers would confound this trial.

Use installed runtimes for the pilot. Review [Bun’s redistribution notices](https://bun.com/docs/project/licensing) and the licenses of bundled components before shipping binaries. A future [Electron shell](https://www.electronjs.org/docs/latest/) already embeds Node. Any extra engine needs its own size, update and lifecycle review.

~~~mermaid
flowchart TD
    A[Verify runner] --> B{Parity?}
    B -->|No| C[Keep Node]
    B -->|Yes| D{Faster?}
    D -->|No| C
    D -->|Yes| E{Restorable?}
    E -->|No| C
    E -->|Yes| F[Review]
~~~

Missing evidence counts as an open gate. Only a reviewed decision can make Bun primary.

## Engineering contract

**Primary** means the documented entry points, agent operations, HTTP host, dispatcher, workers and built-in render path run on the selected runtime. Node may still run a third-party tool, setup or a reference test harness. Identify those exceptions explicitly. No permanent service is required.

1. **Select once.** The local operator chooses the candidate before launching a process tree. Pin the executable and version for that run. Clients, project data and remote requests cannot select an executable, install a package or grant trust. Check [Bun identity](https://bun.com/guides/util/detect-bun) in every participating process. `process.version` alone can report a Node compatibility value. Exercise both [CLI](../../src/cli.mjs) and [visual](../../adapters/visual.mjs) entry points, all four [bin aliases](../../package.json), shebangs, commands copied from Studio and Review Desk, and invocation from paths with spaces.
2. **Preserve the protocol.** Keep operation version 1, JSON on the correct stream, exit status, exact integer pins, ordering, cursors, limits and redaction. Compare the same project in place. A copy has a different identity. Keep duplicate-key and UTF-8 checks in the [validator](../../src/studio-operation-schema.mjs). Recheck authorization, revision and the full [assignment](../../src/studio-script.mjs) under the existing lock. Share one approved plan across runtimes. Independently generated plans have distinct IDs. Validate each digest against its own ID. Never ignore a mismatched receipt.
3. **Control side effects.** Keep Folio’s [host](../../src/studio-jobs.mjs) in charge of admissions and [dispatcher](../../src/studio-dispatch.mjs) in charge of claims and checkpoints. Confirm forks, messages, shared waits, signals, FFmpeg backpressure, bounded queues and shutdown. Keep [preparation](../../src/review-preparation.mjs) off the host request path. At publication recheck ownership, current inputs, cancellation and the selected cut. Preserve active work during client disconnect. A runtime change cannot transfer a running job.
4. **Keep trust local.** Disable [automatic environment loading](https://bun.com/docs/runtime/environment-variables) and [implicit installs](https://bun.com/docs/runtime) on candidate launches. Control [preloads and configuration](https://bun.com/docs/runtime/bunfig) before application startup. Test inherited settings and descendants with fake secrets and a sentinel program. Preserve explicit provider configuration and restricted [adapter environments](../../src/studio-providers.mjs). The trial uses offline fakes, temporary profiles and loopback by default. Remote checks require a disposable paired project. Never include private paths, credentials, prompts, media or raw tool errors in evidence.
5. **Protect saved media.** Start isolated. Exercise intentional cross-runtime reads in both directions on copies. Compare source, fonts, tool versions, receipts and decoded results. If identical keys can yield different pictures, isolate new cache entries by renderer compatibility version before sharing. Keep old bundles readable. A cold cache must never authorize another speech request. Preserve user-supplied commands exactly. [Speech caching](../../src/speech.mjs) includes worker configuration in its identity.

~~~mermaid
stateDiagram-v2
    [*] --> Approved
    Approved --> Saved: Bun saves v2
    Saved --> Uncertain: Reply lost
    Uncertain --> Check: Node reopens
    Check --> Recovered: Same plan
    Check --> Stop: Conflict
~~~

The saved revision owns the Script receipt. A restart checks permission and matches the same intent before returning it. Follow the [AWS retry guidance](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) on caller identity, request IDs and changed intent. A local receipt cannot establish whether an external service charged the account.

## Qualification gates

**Proposed thresholds.** Before the trial, the maintainer records supported OS, CPU and filesystem combinations and exact versions. Start on macOS arm64 and Linux x64, using local storage. Include every other supported combination before a global change. Test the oldest supported Node release and a maintained LTS reference alongside one pinned Bun build. If a platform cannot be tested, record it as unqualified and retain the default. Recheck upgrades before extending the qualified range.

### Correctness comes first

- Run `npm test` on Node. Inventory every test by file, case and assertion purpose. Run equivalent cases under an explicit candidate process. [Bun’s runner](https://bun.com/docs/test) and a Node harness driving Bun children are acceptable if the tested paths actually execute on Bun. Record exceptions by process. `bun run test` alone calls the [current Node script](../../package.json).
- Verify the harness with **positive controls**. A forbidden import must trip the [loader guard](../../tests/fixtures/cli-import-guard.mjs). Each filesystem fault must be observed at the intended operation. [Node’s built-in export synchronization](https://nodejs.org/api/module.html#modulesyncbuiltinesmexports) explains the reliance on updated bindings. If a mock misses its target, inject the fault through a shared test adapter. Keep every original state assertion.
- Require zero unexplained differences, missing cases, failures, cancellations or unexpected skips. Run the [optional tool matrix](../../CONTRIBUTING.md#test-a-change) on equipped hosts. A local skip names the missing prerequisite and the machine that must supply the result. A missing mandatory result blocks promotion even if Node also fails. Check one real remote device separately. No paid credentials are required.

### Measure the benefit to a creator

Record source and lock revisions, runtime and tool builds, CPU, OS, storage, power mode, cache state, fixture, order, raw elapsed samples, peak memory of the process tree, bytes, failures and external request counts. Keep a local redacted report per host and workload. Include commands, case IDs, expected and actual effects, skips with reasons, human observations and the rollback result. Reject partial reports and rerun the entire affected pair after diagnosing a failure.

| 10-H · matched trials | Proposed decision rule per reference host |
| --- | --- |
| Fresh context and guarded reads | At least 30% lower median for each on Bun. Use 100 paired trials, alternating order after warmups. |
| One complete agent assignment | Time context, downstream listing, guarded read, preview, approved save and receipt replay on new projects. Require at least 20% lower median elapsed time over 100 pairs with identical resulting drafts. Compare batched Node reads separately. |
| Interactive work | Repeat 100 scoped and project searches, edits and paused seeks per condition, idle and during one render. Require local save p95 under 150 ms and proxy seek p95 under 100 ms with exact pictures. |
| Media and resource limits | Run at least six isolated proof pairs, then three paired ten-minute 4K30 and 4K60 cuts with identical recordings, effects and proxies. Inspect playback drops (under 1%), captions, sound and output parity. |

Pair equal cache states and alternate which runtime goes first. Keep empty and warm results separate. On each of two runs, allow at most 10% regression against Node in peak process-tree memory and p95 time per workload. With fewer than 100 samples apply the same limits to median time and peak memory, and inspect every outlier. Keep elapsed-time judgments outside shared CI. Record provider waits separately with deterministic fakes. Do not count a skipped verification, lower quality or extra paid attempt as a gain. If batching meets the same user goal at lower maintenance cost, prefer Node and record the tradeoff.

## Failure modes and recovery

Apply the [failure review](../development/failure-modes.md) before every slice. These are acceptance cases to prove. The pilot observations above cover only a subset. Each case names the owner who must resolve any gap before the corresponding gate can pass.

### Startup and saved work

**10-A · Wrong executable, missing package, ineffective test hook.** Stop before work. Identify the process or check by role. Restore the pinned toolchain and repeat. The test maintainer captures runtime identity in CLI, server, child and worker. A deliberately intercepted operation must fail.

**10-B · Malformed, hidden, replaced or stale input.** Reject the request without a write or disclosure. Retain the draft and reread with permission. The agent maintainer compares raw packets, errors and tree hashes for Unicode, duplicate keys, lossy numbers, symlinks, changed cursors and revoked access.

**10-C · Concurrent saves, changed Story or lost reply.** One winning revision. Recover only the authorized matching receipt. Reject any change to the plan or reuse of its ID for different intent. The storage maintainer runs the example both ways, two simultaneous processes, a later edit and restart. Inspect actual revision files.

**10-D · Full disk, denied link, cleanup error or cancelled lock wait.** Before publication keep the previous state. After a possible commit report uncertainty and reconcile the original operation. Never break another writer’s lock. The storage maintainer interrupts both sides of publication, checks owned scratch files, preserved neighbors and zero duplicate revisions after retry.

### Production and interruption

**10-E · Client loss, stuck child or late result.** Follow the same job after reconnect. Bound memory, output and time, stop owned descendants on timeout and refuse late publication. The worker maintainer exercises disconnect, pause, resume, cancellation, backpressure and shutdown. Count starts, children, active cuts and deliveries.

**10-F · Dispatcher dies after a cut or delivery lands.** Treat completion as uncertain. Inspect the active cut, destination, job and verified receipts before allowing retry. Preserve conflicting evidence. The worker maintainer stops the dispatcher before and after completion recording. After reopening, prove one output and either verified success or an explicit unknown outcome that blocks automatic retry.

**Observed on Node (10-F).** A disposable fault injection on both the base and PR #18 stopped the [dispatcher](../../src/studio-dispatch.mjs) after successful registration and before `complete`. The film decoded, v1 was active and the reopened queue reported failure. The current warning advises inspection. Require explicit reconciliation before changing the default. Track the recovery work under 07-D separately. A faster runtime cannot settle a missing receipt.

**10-G · Stale cache, corrupt take or changed renderer.** Reject the affected hit. Rebuild only safe local work. Preserve accepted media and check voice authorization before a miss. The renderer maintainer swaps files and edits a component and helper in a warm process. Assert bytes, timestamps, frame count, captions and voice calls on cold, warm and cross-runtime paths.

### Measurement and access

**10-H · Slow, noisy or incomplete comparison.** Keep Node. Separate startup, work and verification. Discard a partial run, correct the cause and repeat both sides. The performance maintainer compares the paired reports above, including a forced failed sample and a missing optional dependency.

**10-I · Startup settings change the account, path or available tools.** Refuse unintended loading or installation. Keep the project untouched and credentials out of outputs. Restore trusted settings. The host maintainer supplies conflicting fake environment files, preload markers and missing modules. Assert no marker, external request, private log or lockfile change.

**10-J · Service accepts work then drops the reply.** Mark the outcome unknown. Check provider history before another request. A retry needs confirmed safety or a new informed decision by the operator. The adapter maintainer counts fake service admissions across timeout, stop and rollback. One accepted request, no automatic resubmission. Test refusal before acceptance separately.

**10-K · Rollback with outstanding work or a partial install.** Stop admissions. Reconcile old jobs before switching. Preserve projects and receipts. Use a verified backup on a separate copy if necessary. The release maintainer rehearses clean setup, upgrade, failed startup and rollback with old and new projects. Reopen, compare and save a fresh draft.

**10-L · Remote access expires while editing.** Deny a stale session without dropping the open draft or admitting a job. Pair again through the owner. The Studio maintainer exercises [pairing](../../tests/studio-pairings.test.mjs), [revocation](../../tests/studio-remember.test.mjs), request forgery checks and byte-range playback on an isolated project. Inspect the draft and count writes after denial.

## Delivery and rollback

Use the [development sequence](../development/README.md) for each separate implementation PR. Start with the guide and a failing case. Preserve already demonstrated behavior with regression checks.

1. **Runner and containment (10-A, 10-I).** Document the isolated invocation in [Contributing](../../CONTRIBUTING.md). In a proposed `tests/runtime-harness.test.mjs` make a disguised Node child and an inert fault hook fail the evidence check. Add the smallest identity and fault probes. Replay the five files above, then verify the import guard.
2. **Agent operations (10-B through 10-D).** Extend [the Script guide](../studio-operations.md) and [traversal](../studio-traversal.md). Exercise [competing writers](../../tests/studio-operation-races.test.mjs) and [scope](../../tests/studio-traversal-scope.test.mjs) under both executables. Fix only demonstrated differences. Replay the lost response and stale Story on disposable projects.
3. **Production parity (10-E through 10-G, 10-J, 10-L).** Document interrupted work in [Studio](../studio.md), cache handling in [registration](../registration-performance.md) and uncertain charges in [Voice](../voice.md). Verify the [remote guide](../studio.md#use-studio-over-tailscale). Start with the dispatcher failure. Extend [jobs](../../tests/studio-jobs.test.mjs), [render reuse](../../tests/render-reuse.test.mjs) and [offline speech](../../tests/elevenlabs-voice.test.mjs). Check browser review, background workers, all eight wheel cuts, Blender, HyperFrames, Remotion, custom commands and offline agent adapters. A reviewer checks picture, labels, audio, keyboard controls and remote reconnection.
4. **Paired trial and rollback (10-H, 10-K).** Publish the proposed measurement and restore steps in the contributor guide. Require a missing sample and an interrupted upgrade to block a simulated switch in `tests/runtime-qualification.test.mjs`. Rehearse the steps below and submit the evidence to the maintainer.

### Operator migration plan

- **Before trial.** Keep `npm ci`, Node entry points and old projects intact. Verify a backup of project files, media, reviews and receipts by reopening a disposable copy. Confirm old read-only projects stay byte-identical. A restored copy needs new approval where directory identity changed.
- **Opt in.** Start with isolated projects and explicit Bun commands. Record which process owns each job. Never run competing dispatchers on a live project for comparison. No automatic conversion, second lockfile or rewrite of stored worker commands. A failed launch stops with instructions for returning to Node.
- **Promote only after review.** In a separate PR update [setup](../../README.md#local-setup), help, aliases, examples, adapter requirements and troubleshooting together. Record the supported versions, known exceptions and an end date for dual validation. Keep a tested Node recovery path for at least one release cycle. Retiring it requires another decision.
- **Roll back.** On integrity, privacy, resource or compatibility failure, stop admissions and let safe work settle. Record IDs, reconcile outputs and uncertain provider calls, then stop the candidate and verify its children have exited. Restore the pinned Node checkout and dependency tree separately. Reopen the same project read-only first. Compare revisions, active cut, receipts and media. Resolve uncertain operations before enabling writes. Never replay the queue, overwrite newer work with a backup or clear original caches as a recovery shortcut.

## Decision record

**26 December 2026 · Defer Bun promotion.** Keep Node for the CLI, Studio, dispatcher and workers. Retain npm and the existing lockfile. The trial ends here. Routine development does not require another runtime comparison.

For example, a six-command Script assignment took about 84 ms on Bun and 171 ms on Node 24 at the median. During a render, the slowest 5% of saves began around 6.3–6.6 ms on Bun and 5.2–5.3 ms on Node 24. Both met the 150 ms budget. The increase exceeded the separate 10% regression limit on both runs. Idle proxy seeks and scoped searches during a render also missed that limit against both Node references.

The [paired results and rollback evidence](https://github.com/akshanshbhatt/folio/pull/25) cover standalone Node 22.0.0 and 24.24.0 against Bun 1.4.5 build `a7733435c` on macOS arm64 at [69694f5](https://github.com/akshanshbhatt/folio/commit/69694f531443e4e1f338ec4f90333ac902801140). Registration and proxy preparation took about 29 seconds for 4K30 and 52 seconds for 4K60 on both engines. Both rollback drills passed. The 48 ten-minute cuts repeated a public wheel shot. Playback checks sampled three windows per cut.

The supporting work covers [runtime isolation](https://github.com/akshanshbhatt/folio/pull/20), [Script recovery](https://github.com/akshanshbhatt/folio/pull/21), [interrupted jobs](https://github.com/akshanshbhatt/folio/pull/22), [render reuse and voice recovery](https://github.com/akshanshbhatt/folio/pull/23) and [remote sessions](https://github.com/akshanshbhatt/folio/pull/24). Those safeguards apply to Node independently of promotion.

Reopen the decision only for a concrete creator need. For command startup, the measured Node 24 batch took about 30 ms for three reads. That experiment leaves the public CLI unchanged. A future promotion would require the performance maintainer to resolve the interactive regressions and the release maintainer to verify Linux x64, the full candidate suite and continuous playback on a varied edit.
