# Production knowledge proposals

A creator should be able to give two people the same drawing assignment, let them choose different tools and still recognize the series. These proposals describe how Folio could do that. They are design records. Use the [current product guides](../README.md) for features available today.

The [performance decision](07-performance.md) keeps Node, the headless CLI, media workers and the current player. See the [measurement checks](../../tests/performance-measure.test.mjs) and [conditions for a native experiment](07-performance.md#pilot-budgets-and-escalation).

## Review and implementation order

The numbers link to the original review threads. Read each proposal independently. The sequence below is a suggested implementation order, starting with the smallest reusable contract. Review can happen in any order. The maintainer chooses the active proposal.

| Review | Decision to review | First useful result |
| --- | --- | --- |
| [01](https://github.com/akshanshbhatt/folio/pull/1) | Skill registry and traversal | Find a shared skill from two stages and explain every required dependency. |
| [02](https://github.com/akshanshbhatt/folio/pull/2) | Creative identity and asset library | Resolve a shot's exact rules, font and marker without changing an older cut. |
| [03](https://github.com/akshanshbhatt/folio/pull/3) | Production skills and tool guides | Prove one independent skill and qualify a tool for one operation. |
| [04](https://github.com/akshanshbhatt/folio/pull/4) | Look recipes and placement | Place the same callout on wide and vertical shots and diagnose a collision. |
| [05](https://github.com/akshanshbhatt/folio/pull/5) | Studio and workflow integration | Preview the effective guidance and give each recipient only the relevant inputs. |
| [06](https://github.com/akshanshbhatt/folio/pull/6) | Creative continuity | Inspect drift and promote a reviewed choice without changing released work. |

The [creative identity decision](02-creative-identity.md) connects an explicitly mapped Studio video to one private series library. Try the [Workshop identity preview](../studio-identity.md) and [save a reviewed selection](../studio-identity.md#save-a-reviewed-selection). See the [shared file checks](../../tests/studio-identity.test.mjs), [decision conflicts](../../tests/identity-decisions.test.mjs), [library validation](../../tests/studio-identity-boundary.test.mjs) and [CLI checks](../../tests/studio-identity-cli.test.mjs).

For 02-D through F, check [saves and relinking](../../tests/studio-identity-snapshots.test.mjs), [file copying](../../tests/identity-copy.test.mjs) and [publication failures](../../tests/studio-identity-publication.test.mjs). The [interruption tests](../../tests/studio-identity-interruption.test.mjs) cover 08-G at the private revision link.

For 02-G and H, [adopt a new marker on one shot](../studio-identity-handoff.md). The [adoption test](../../tests/studio-identity-adoption.test.mjs) verifies the old edition. Check the [recipient payloads](../../tests/studio-identity-handoff.test.mjs) and [source permissions](../../tests/studio-identity-edition.test.mjs) before connecting jobs.

The [production skill standard](03-skill-repertoire.md) separates a valid teaching example, a reviewed operation and a tool available on this host. For 03-A through C, [check stage coverage](../skills.md#check-stage-coverage) and see the [coverage tests](../../tests/skills-cli.test.mjs), [reference checks](../../tests/skill-files.test.mjs) and [native placement proof](../../tests/skill-placement.test.mjs).

For 03-D and E, [check a timed picture tool](../skill-qualification.md). Follow the [operation bindings](../../tests/skill-operations.test.mjs), [frame checks](../../tests/skill-pulse.test.mjs), [review history](../../tests/skill-reviews.test.mjs), [stale proofs](../../tests/skill-evidence.test.mjs) and [plan and catalog tests](../../tests/skill-qualification.test.mjs). For [Blender keyed motion](../blender-qualification.md), check the [two trajectories](../../tests/skill-slider.test.mjs) and [independent review](../../tests/skill-blender-cli.test.mjs). Layout and job handoffs remain [separate steps](03-skill-repertoire.md#sequence-and-recovery).

For 04-A through C, try the [Workshop placement preview](../look-placement.md) from the [look recipe decision](04-look-recipes.md). Check [request limits](../../tests/look-recipes.test.mjs), [lettering](../../tests/look-type.test.mjs), [placement across frames](../../tests/look-placement.test.mjs) and [Studio selections and recovery](../../tests/studio-look.test.mjs).

For the Workshop portion of 04-D and E, run the [Remotion and HyperFrames proofs](../look-proof.md) independently. See the [renderer tests](../../tests/look-renderers.test.mjs), [decoded frames](../../tests/look-decode.test.mjs), [pixel measurements](../../tests/look-pixels.test.mjs), [adapter cancellation](../../tests/scene-renderer-timeout.test.mjs) and [HyperFrames browser cleanup](../../tests/look-hyperframes.test.mjs). For tool qualification and 04-F, follow the [private review](../workshop-qualification.md) and check the [two-shot proof](../../tests/workshop-proof.test.mjs), [editorial evidence](../../tests/workshop-editorial.test.mjs) and [plan and withdrawal tests](../../tests/workshop-qualification.test.mjs). Actual reviewer decisions, finishing and registration remain separate.

The [skill registry decision](01-skill-registry.md) covers local discovery and assignment previews. Follow the [Workshop walkthrough](../skills.md) and check the [CLI examples](../../tests/skills-cli.test.mjs), [package validation](../../tests/skill-files.test.mjs), [traversal](../../tests/skill-index.test.mjs) and [plan tests](../../tests/skill-plan.test.mjs). Studio handoff remains a separate decision.

~~~mermaid
flowchart TD
    A[01 Registry] --> B[03 Skills and guides]
    B --> D[04 Looks]
    C[02 Identity] --> D
    D --> E[05 Studio]
    E --> F[06 Continuity]
~~~

Identity work can proceed independently of discovery. The shared pilot needs both before a complete look can be handed to Studio. This diagram describes implementation dependencies. A video can still start from an existing cut or a manual task.

## One pilot across all six decisions

Workshop is a synthetic series proposed for the tests. The first video, `gears`, uses a wide frame. The second, `pulleys`, is a Short. Each has a `scene/axle` assignment for the designer. The same marker v2 points to a different subject. The ordered label choices are right, left and above, with space reserved for captions.

1. Follow `folio-label-placement` from both Scenes and Thumbnail. Its example stays in the skill’s references. Only the scene needs the later plate check.
2. Resolve the series decisions and exact artist-approved assets. Keep a one-shot override local. Compare the result for the other video.
3. Inspect the proposed `technical-drawing` recipe. Choose Remotion for the wide shot and HyperFrames for the Short. Both paths require an FFmpeg check. A tool guide alone cannot authorize execution.
4. Show the designer why the callout moves left on the Short. Inspect the proof at shot-local frame 12. The label should be visible from frame 6 through frame 17 at 30 fps. A caption collision blocks acceptance.
5. Submit a frame note. An owner may use selected observations to propose a new default. Verify the before and after decisions, check exceptions, then attempt to replay the earlier accepted cut.

The open-source example must use redistributable fixtures. Real channel identities, reference cuts, tool credentials and private recipes remain in the creator’s workspace.

For future work, follow the [development process](../development/README.md). Link the decision, implementation PRs and verified guide as each proposal is adopted.

## Script revisions

The [local storage decision](08-project-storage.md) keeps project files authoritative. Guarded Script edits share the draft and receipt in one revision. Follow the [recovery example](../studio-operations.md#recover-a-save-after-a-later-edit) and check the [history](../../tests/studio-storage.test.mjs), [publication](../../tests/studio-storage-publication.test.mjs) and [interruption](../../tests/studio-storage-interruption.test.mjs) cases. See [remaining risks](08-project-storage.md#what-makes-a-retry-safe) before retrying a save.

The [Script pilot](https://github.com/akshanshbhatt/folio/pull/13) implements the guarded edit in [proposal 09](09-agent-operations.md). See the [Workshop walkthrough](../studio-operations.md), [CLI tests](../../tests/studio-operations.test.mjs), [agent input checks](../../tests/studio-agent-inputs.test.mjs) and [concurrent saves](../../tests/studio-operation-races.test.mjs).

The read-only portion of 09-A covers [listing videos, targets and revisions](../studio-traversal.md) and [reviewing shared consumers](../studio-consumer-review.md). See the [CLI checks](../../tests/studio-traversal.test.mjs), [permission checks](../../tests/studio-traversal-scope.test.mjs) and [review limits](../../tests/studio-consumer-review.test.mjs). Wider assignment reads and delegated approval remain proposals.

## Runtime qualification

[Decision 10 · Keep Node](10-bun-runtime.md#decision-record). Bun shortened agent assignments but exceeded the agreed latency limit during interactive editing. Continue using [Node and npm](../../README.md#local-setup). Existing projects need no migration.

## Review Desk’s look

[Proposal 11](11-review-desk-look.md) would make Review Desk easier on a first visit, with larger type, plain words, a film that stays in view on a phone and a summary before you submit. It leaves notes, drafts, exports and the API alone. It is waiting for a decision. Use the [current guide](../interactive-review.md) for the desk as it works today.

## CLI startup

The [CLI change](https://github.com/akshanshbhatt/folio/pull/15) implements 07-A from [the performance proposal](https://github.com/akshanshbhatt/folio/pull/10). Start with the [fresh Script read](../studio.md#read-a-script-from-a-fresh-process). The [startup tests](../../tests/studio-performance-cli.test.mjs) check what the command loads. The [recorded channel](../../tests/channel-brand.test.mjs) and [cut import](../../tests/studio-cuts.test.mjs) tests cover the media commands.

For the review part of a 07-A context read, [check one video for review work](../studio.md#check-one-video-for-review-work). The [review tests](../../tests/review-scope.test.mjs) count reads of the selected files, check access and verify that a new submission appears on the next request. They also check that Review Desk retains its waveform while Studio can read a Script without it.

The first checks for [proposal 10](https://github.com/akshanshbhatt/folio/pull/19) cover runtime identity and startup isolation (10-A and 10-I). [Run the pilot](../../CONTRIBUTING.md#check-a-runtime-before-comparing-speed) and see the [failure cases](../../tests/runtime-harness.test.mjs). Node remains the default.

For 10-B through 10-D, [continue a listing](../studio-traversal.md#check-a-cursor-across-runtimes) and [recover a lost Script receipt](../studio-operations.md#check-a-lost-reply-across-runtimes) across runtimes. The [numeric checks](../../tests/studio-operation-pins.test.mjs) protect version numbers. The [comparison](../../tests/fixtures/runtime-operations.mjs) exercises competing saves, cancellation and recovery on both sides of publication.

## Production workers

For 10-E and 10-F in [proposal 10](https://github.com/akshanshbhatt/folio/pull/19), [check an interrupted save](../studio.md#check-an-interrupted-save) and [compare both runtimes](../../CONTRIBUTING.md#check-interrupted-studio-jobs). The [recovery flow](../architecture.md#how-an-interrupted-job-settles) covers the queue, active cut and delivery folder.

- [Job controls](../../tests/studio-jobs.test.mjs), [browser recovery](../../tests/studio-jobs-browser.test.mjs), [queue consistency](../../tests/studio-queue-recovery.test.mjs) and [interrupted publication](../../tests/studio-interruption.test.mjs) cover disconnects and dispatcher loss.
- [Worker deadlines](../../tests/studio-worker-timeout.test.mjs), [FFmpeg pipes](../../tests/render-pipes.test.mjs) and [external renderers](../../tests/scene-renderer-timeout.test.mjs) exercise [stalled drawing](../registration-performance.md#if-drawing-stops) and [scene recovery](../renderers.md#recover-from-a-stalled-scene-render).

## Reusing pictures and recovering voice takes

For 10-G and 10-J in [proposal 10](https://github.com/akshanshbhatt/folio/pull/19), [edit a drawing between proofs](../registration-performance.md#editing-a-drawing-between-proofs), [review missing takes](../voice.md#review-missing-takes) and [check the provider after interruption](../voice.md#recover-an-interrupted-request).

- The [media comparison](../../CONTRIBUTING.md#check-render-reuse-in-both-directions) checks both directions on copies. The [harness controls](../../tests/runtime-harness.test.mjs) test whether it catches a changed frame result or file time.
- The [request states](../architecture.md#when-a-voice-request-can-run) explain [cache integrity and recovery](../../tests/voice-recovery.test.mjs), including a hard stop after admission. The [offline adapter](../../tests/elevenlabs-voice.test.mjs) checks the service boundary. The [render checks](../../tests/render-reuse-voice.test.mjs) keep accepted media intact.

## Remote access and recovery

For 10-L in [proposal 10](https://github.com/akshanshbhatt/folio/pull/19), [recover a draft](../remote-recovery.md) and [check playback on a second device](../remote-device-check.md). Compare [both runtimes](../../CONTRIBUTING.md#check-remote-session-recovery) separately from the physical device check.

- The [host checks](../architecture.md#recheck-access-before-saving) cover [pairing](../../tests/studio-pairings.test.mjs), [revocation](../../tests/studio-remember.test.mjs), [pending requests](../../tests/studio-remote-admission.test.mjs) and [media access](../../tests/studio-remote.test.mjs).
- The [browser exercises](../../tests/studio-session-recovery.test.mjs) preserve the original revision and review pin. The [restart check](../../tests/studio-remote-restart.test.mjs) keeps one editor open across Node → Bun → Node.

## Paired runtime trials and rollback

For 10-H and 10-K in [proposal 10](https://github.com/akshanshbhatt/folio/pull/19), use the [contributor procedure](../../CONTRIBUTING.md#run-paired-trials-and-rehearse-rollback) and the [decision rules](../runtime-trials.md). A local pass is evidence for review. Node remains the default.

- Measure [a Script assignment](../runtime-assignment.md), [editing during a render](../runtime-interactive.md), a [recorded proof](../../tests/fixtures/runtime-proofs.mjs) and [long cuts](../runtime-cuts.md). The [decision tests](../../tests/runtime-qualification.test.mjs) reject incomplete comparisons and enforce each limit independently.
- [Rehearse rollback](../runtime-rollback.md) with the [installation checks](../../tests/runtime-rollback.test.mjs). Stop before activating a partial install or switching while work is unresolved.

## Cut registration and render reuse

The [registration change](https://github.com/akshanshbhatt/folio/pull/16) covers the first part of 07-C and registration safeguards in 07-D. [Try a concurrent edit](../studio.md#keep-editing-while-a-cut-is-checked) and [measure reuse](../registration-performance.md) with the public wheel proof. See the checks for [media preparation](../../tests/review-preparation.test.mjs), [late results](../../tests/studio-registration.test.mjs), [cache integrity](../../tests/integrity.test.mjs) and [timing output](../../tests/measure-registration.test.mjs).

The [reuse change](https://github.com/akshanshbhatt/folio/pull/17) continues 07-C by checking for a [verified film](../registration-performance.md#what-makes-a-render-reusable) before painting. See the [render tests](../../tests/render-reuse.test.mjs), [bundle checks](../../tests/bundle-reuse.test.mjs) and [offline speech worker](../../tests/render-reuse-voice.test.mjs).

## Job status after reconnecting

For 07-B in [proposal 07](https://github.com/akshanshbhatt/folio/pull/10), [follow a single attempt](../studio.md#follow-one-job-across-a-reconnect) through an interruption. The [browser checks](../../tests/studio-job-reconnect.test.mjs) keep the open draft and the [CLI checks](../../tests/studio-job-status.test.mjs) read the same ID without starting work. After worker loss, [check the last save](../studio.md#check-an-interrupted-save) before trying again.

## Storage failures in the job queue

For 07-D, [check the queue after a disk or quota error](../studio.md#when-the-project-disk-fills-up). The [admission check](../../tests/studio-storage-admission.test.mjs) follows one request after handoff. The [queue checks](../../tests/studio-queue-storage.test.mjs) cover partial writes and the gap between recording a result and retiring a job. The [dispatcher checks](../../tests/studio-storage-dispatch.test.mjs) stop later work. The [browser check](../../tests/studio-job-storage-browser.test.mjs) keeps a warning and draft through a background update.

## Local production traces

For 07-E in [proposal 07](https://github.com/akshanshbhatt/folio/pull/10), [trace one CLI render or delivery](../studio-tracing.md). The [trace checks](../../tests/studio-trace.test.mjs) cover missing or replaced destinations, partial writes and limited coverage. The [browser checks](../../tests/studio-trace-browser.test.mjs) use a blank page. The [CLI exercise](../../tests/studio-render.test.mjs) checks the verified film against its receipt and completes delivery even when saving a trace fails.

For agent and audio timing, [follow one local request](../studio-tracing.md#follow-an-agent-or-audio-request). Check [queue and storage failures](../../tests/execution-trace.test.mjs), [agent protocols](../../tests/studio-providers.test.mjs), [retry without resubmission](../../tests/studio-agents.test.mjs) and [voice receipts](../../tests/voice-recovery.test.mjs). The [architecture decision](../architecture.md#performance-and-the-desktop-decision) keeps the current host and player. Paid service latency, device coverage and a desktop prototype remain separate decisions.

## Playback accuracy

For 07-F in [proposal 07](https://github.com/akshanshbhatt/folio/pull/10), [step through a cut in both qualities](../interactive-review.md#check-the-same-frame-in-both-qualities). The [browser test](../../tests/review-browser.test.mjs) reads frame numbers from the picture and checks a transcript cue, audio pulse, keyboard steps and a saved pin. Check [playback controls](../../tests/review-playback.test.mjs), [saved captures](../../tests/review-rounds.test.mjs) and [frame timing and range strips](../../tests/review-media.test.mjs) together. The [interactive check](../../tests/runtime-interactive.test.mjs) rejects a wrong picture even when its presentation time matches.

For 07-F, [seek in a new 4K master](../studio.md#seek-in-a-4k-master). The [output tests](../../tests/studio-resolution.test.mjs) inspect keyframes in the finished movie, including fitted pictures, and check reuse on a second render.

For the 4K playback trial, [measure a ten-minute timeline](../playback-performance.md). Check [interval lookup](../../tests/review-intervals.test.mjs), [the generated media](../../tests/playback-input.test.mjs), [seek and playback failure cases](../../tests/playback-probe.test.mjs) and [report completeness](../../tests/measure-playback.test.mjs). The short sample carries no release or player-selection decision.

For 07-E and 07-F, [play the 4K60 original to the end](../playback-performance.md#check-sustained-playback). Reconcile all ten minutes with the overall counters. Check the seek and frame drop targets independently. Other frame rates, repeat passes, proxies and devices need their own evidence.
