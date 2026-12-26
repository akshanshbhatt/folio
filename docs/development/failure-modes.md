# Reviewing failure modes

A creator sees **Failed** after sending a review to an agent. Has the agent used the account? Did Studio save the new cut? Will **Retry** post the same reply twice?

Before changing a workflow, answer those questions for the person who will have to recover it. A failure mode describes a particular way a step can go wrong and what that means for the user. The purpose of this review is to prevent lost work, unexpected costs and misleading success reports while keeping ordinary changes easy to review.

## Review the change

Apply this check to features, fixes, refactors, migrations, development tools, automation and instructions. Start with the action someone takes. Follow it through validation, work, saving and reporting the result. Include anything a dependency can do on the caller’s behalf.

A failure is **material** when it could change a decision, damage work, expose information, consume significant resources, block recovery or give someone false confidence in the result. Consider likelihood, severity and how easily someone would notice and reverse the effect. Include severe consequences even if rare. Group causes that leave the same state and need the same recovery.

~~~mermaid
flowchart TD
    A[Trace one action] --> B{Material risk?}
    B -->|Yes| C[Describe recovery]
    C --> D[Check the failure]
    B -->|No| E[Check the change]
    D --> F[Record evidence]
    E --> F
~~~

A broken link can usually be checked by following it. A command in a guide that could replace an existing project deserves the same scrutiny as the code that performs the write.

### Ask where the outcome can change

- **Before work starts** — What if an input is missing, malformed or stale? What if the person lacks permission, an optional tool is absent or a dependency changed? Which effects must still be zero?
- **While work runs** — What if two editors act together, storage fills, a tool stalls, a provider returns a partial answer or someone cancels? Check resource limits, timeouts and ownership of temporary files.
- **After a side effect** — What if the process stops after the first write, a service accepts the request but the reply is lost, or a late response arrives after an edit? Check what survives restart.
- **When reporting success** — Could a technically valid file have the wrong timing, missing audio or an unreadable label? Could a skipped check appear to pass? Could diagnostics expose private material?

This follows [Microsoft’s failure mode analysis guidance](https://learn.microsoft.com/en-us/azure/well-architected/reliability/failure-mode-analysis) by tracing important flows and their dependencies. A generic promise to handle errors hides the point where recovery changes. A separate scoring system would add maintenance work to every patch. Use the existing acceptance cases and PR evidence.

### Record one row per distinct recovery

Reuse the relevant acceptance ID. A short paragraph works just as well as a table. In a specification, describe the expected result and planned check. In an implementation, link the test or human observation, state what happened and identify remaining uncertainty.

| Question | Record |
| --- | --- |
| What failed? | Trigger, affected person and last confirmed effect. Mark unknown effects explicitly. |
| What must remain true? | Protected data, allowed changes and anything that must never be repeated or disclosed. |
| What happens next? | Visible status, safe diagnostic, recovery owner and whether to resume, retry, undo or stop. |
| How do we know? | Fixture, assertion or inspection, result and residual risk. |

For a low-risk correction, one sentence can cover the review. For example, “A copied template could send contributors to the wrong guide. I followed the link from both directories and reached the development guide.” Only claim a check you performed.

## Decide whether to retry

~~~mermaid
stateDiagram-v2
    [*] --> Check
    Check --> Stop: Refused
    Check --> Inspect: Uncertain
    Check --> Verified: Same intent
    Verified --> Return: Complete
    Verified --> Assess: Pending
    Assess --> Review: Unsafe
    Assess --> Resume: Safe
~~~

Check permission before inspecting or returning prior work. Verify the operation identity and intent. Return a confirmed matching result without running the work again. If the outcome is unknown, inspect before taking another action.

For unfinished work, recheck the inputs and authority. A permanent refusal, stale draft, expired retry guarantee or conflicting intent requires review, even if nothing was written. Retry a transient failure only within a defined limit. Resume partial work only when you can identify the missing steps and repeat them safely. Cancellation can stop local waiting after the service has accepted work.

The [AWS Builders’ Library on idempotent requests](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) explains how a service can recognize repeated attempts at the same operation. Rely on that guarantee only within its documented scope and time limit. A local job ID by itself gives no guarantee about remote charges. If the result cannot be established, explain the potential duplicate effect to the person authorized to decide whether to try again.

## Test the recovery

Write the recovery step into the guide and a failing case for new behavior. Use the [development sequence](README.md) for existing behavior and corrections. Start with a small disposable project and one injected fault. Predict the result, set a time or resource limit, and stop if the fixture reaches outside its intended scope. This adapts [AWS fault injection planning](https://docs.aws.amazon.com/fis/latest/userguide/getting-started-planning.html) to local tests. Use fake providers and synthetic media. Keep real accounts and active projects out of the experiment.

### Worked example from Studio

[Studio’s review worker](../../src/studio-worker.mjs) registers a revised cut before posting replies. The [agent handoff](../../src/studio-agent-tasks.mjs) stores a prepared result. When that prepared version is still active, the Studio job checks the registered version, relative file name, recorded hash, job ownership and notes before finishing missing replies. This compares metadata. It does not rehash the movie.

| Failure | Evidence and remaining risk |
| --- | --- |
| First reply fails after v2 registers | **Verified** in the [one-note test](../../tests/studio-agents.test.mjs). An explicit host retry marks the round addressed, pending owner review. The test sees one fake provider request and two versions total. It does not restart Studio. |
| Second reply fails after the first persists | **Proposed test.** Use two notes in one assignment with a fake provider that answers both. Interrupt the second post, restart Studio and retry. Expect one provider turn, one render, one v2 and one reply per note. Leave approval to the owner. The one-note case cannot establish this. |
| An unanswered note changes before retry | **Proposed test.** Require a visible conflict, preserve the change and post no further replies until the owner inspects the round. |

Count external calls and inspect saved files and replies after recovery. A passing exit code alone cannot establish those results.

### Other boundaries worth checking

- The [voice adapter](../../adapters/elevenlabs-voice.mjs) disables automatic retries. In 10-J, [offline transport tests](../../tests/elevenlabs-voice.test.mjs) distinguish a local refusal from a dropped response. The [recovery tests](../../tests/voice-recovery.test.mjs) count one admission across process loss and runtime changes. Restarting must keep the old approval unusable. A hard stop may leave a partial file. [Check provider history](../voice.md#recover-an-interrupted-request) even if no file exists. Local cleanup cannot settle billing.
- The [export tests](../../tests/export-files.test.mjs) cover revoked approval and a competing destination. The [exporter](../../src/export-files.mjs) cleans up on exceptions. A hard stop between reserving a directory and renaming the staged copy could leave both an empty reservation and a complete staging folder. A stop after renaming may leave a valid delivery. Inspect the destination and verify ownership before cleanup or another export. Test that interruption separately before promising crash recovery.
- For a development tool that checks Markdown, try a deliberately broken relative link in a disposable fixture. Confirm the tool names the page, reports failure and leaves the original untouched. Inspect diagram readability separately under the [visual standard](../../CONTRIBUTING.md#documentation-visuals).

### A successful command can still fail the user

A script based on Story v1 can arrive after Story v2. Check that a stale submission leaves the saved script and its input versions unchanged, preserves the writer’s text and tells the writer how to compare the new Story. Test a fresh submission too. Inspect the saved inputs alongside the output. A successful command that silently attributes old work to Story v2 would hide the conflict.

## Adoption and review

Use this review within the existing proposal and implementation process. It changes contributor guidance only. It adds no production switch, project migration or release authority. If a material risk remains, name the consequence and the decision needed from the maintainer. Narrow the change or document a deliberate deferral. Keep unverified behavior out of success claims.

| Case | Adoption check |
| --- | --- |
| FM-A | Copy the spec outline into the proposals directory and follow both development links. Paste the default or either dedicated PR outline and find the review guide from the repository root. The [documentation tests](../../tests/documentation.test.mjs) check these paths. |
| FM-B | **Manual.** Review a provider change. A dropped reply after acceptance should have its own recovery instructions and verification status, separate from a refusal before submission. |
| FM-C | **Manual.** Review a link fix. A reviewer can identify the failure and the check without filling out a risk table. |

During the first two implementation reviews, check whether each material case has recovery guidance and evidence or an explicit limitation. Record the manual review outcome in the PR when the case applies. If a failure surfaces after merge, update the guidance and add a reproducer to the fix. Record any missed failure that changed a review decision. Keep the smallest useful form of the guidance and revise repeated prompts if they add work without clarifying a decision.
