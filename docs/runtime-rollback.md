# Rehearse a return to Node

Start with a test project called **Gears**. It has a one-second cut, a review note and two Script revisions. While preparing the Bun trial, npm stops before it finishes installing dependencies. The old Node installation must still open the project. After a clean retry, use Bun to create a second project. Return to Node and check that both projects still open, each review note is present and the v2 receipt still refers to the approved draft. Only a new, deliberate save may create v3.

## Try the rehearsal

Use the [local proof setup](../CONTRIBUTING.md#run-a-local-proof) on a trusted POSIX host with Bun and the npm cache from a successful `npm ci`. The command accepts an absolute Bun executable. If your cache is outside the default npm folder, set `npm_config_cache` to its absolute path. It creates its own temporary source and project folders. It needs no provider keys or live project.

~~~sh
node tools/check-runtime.mjs \
  --rollback "$(command -v bun)"
~~~

The driver keeps a working Node install and stages the Bun trial twice, once with an interruption and once in a new folder. All three use the same source and npm lock. It copies only matching package archives from the local npm cache and runs `npm ci` offline with lifecycle scripts and the update notifier disabled. npm runs on Node. Bun uses the resulting packages. This exercises a change of runtime on one source revision. It does not install Bun or change the default.

Expect both runtime versions, the npm version, `registryRequests` equal to zero and `upgrade` equal to `verified`. The drill must block a real interrupted install, a failed candidate startup, outstanding or uncertain work, a damaged backup and a copied approval. Check the two project histories for revisions 1, 2 and 3, two recovered receipts and two verified cuts. A missing result, unexpected network attempt or nonzero exit invalidates the rehearsal.

The [rehearsal](../tests/fixtures/runtime-rollback.mjs) stops the real npm child when it starts writing the dependency tree, then checks that a missing native package blocks candidate startup. The job records are synthetic. The drill tries to activate a working installation with an uncertain job outcome and again with a running job. Both attempts must stop without changing the project. Studio then reconciles a completed job whose queue entry still needs removal. The [worker checks](../CONTRIBUTING.md#check-interrupted-studio-jobs) cover actual processes.

After saving v3 on each project, the drill checks the stored worker command and compares checksums for every other file. This includes the two earlier revisions, the cut, review notes, queue and job history.

If the installer cannot find an archive, check that the trusted checkout and lock match your local npm cache. Repeat [local setup](../CONTRIBUTING.md#run-a-local-proof) in a new checkout before rerunning the trial. Keep the previous working install intact.

Run the [focused tests](../tests/runtime-rollback.test.mjs) with `FOLIO_ROLLBACK_TEST=1` and `FOLIO_BUN_BIN` set to the absolute Bun executable. For a report that can participate in the switch decision, use the [paired trial procedure](../CONTRIBUTING.md#run-paired-trials-and-rehearse-rollback).

## Before changing a runtime

1. Record the source revision, lockfile, runtime and tool versions. Keep the working Node executable, checkout and installed dependencies together. Stage the candidate separately.
2. Stop new submissions, agent handoffs and automatic retries. Record active and queued job IDs. Let safe work settle. If a worker disappeared during a save, [inspect the cut or delivery](studio.md#check-an-interrupted-save). Check provider history for [uncertain voice requests](voice.md#recover-an-interrupted-request). Wait for the owner to reconcile every uncertain result.
3. Verify a separate backup by comparing the project files, review folders, receipts and media, then reopen the copy read-only. Check the active cut and one saved note. A copied folder has a new identity. Obtain fresh approval for writes there. Do not assume a path in a copied registry points to the copy.
4. Start the candidate only on disposable projects. A partial install or missing dependency means stop and retain Node. Repeat setup in an empty staging folder. A successful rehearsal still requires maintainer review before any change to the default.

## Return to the previous install

Stop admissions and reconcile outstanding work again. Stop the candidate and verify that its workers have exited. Start the retained Node installation. Open the current project **read-only first**. Compare its newest revisions, review notes, active cut, stored worker commands, media and receipts with the last verified state. [Recover an interrupted save](studio-operations.md#check-a-lost-reply-across-runtimes) only with the original approved operation on its original project.

Keep new edits made during the trial. If the project differs unexpectedly, preserve both copies and ask the owner to reconcile them. Never overwrite the current project with an older backup, replay a queue or clear caches to force a retry. If recovery needs a backup, open it separately and verify references before using it. Re-enable writes only after the owner approves the comparison. Save a fresh draft on a disposable copy to check the recovered installation.
