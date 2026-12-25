# 06 · Creative continuity across videos

**Proposal for implementation.** Help an editor answer three questions. Why does this shot look different? Should that difference stay local? What would change if we made it the new default?

## Product decision

Crews often solve a problem during review and then repeat that work in the next video. Copying the most recent scene also risks carrying forward fixes that only made sense in one frame. A reviewer might move a label to avoid a hand, approve the cut and later discover every new label has moved.

Offer two distinct actions. **Check continuity** compares a particular output with the choices accepted for it. **Propose a default** gathers creator-selected evidence for an intentional change. Review approval closes a review decision. Only explicit promotion changes a shared preference.

### People, value and evidence of success

- As a reviewer, I can see the precise frame, expected choice, observed result and reason a difference was flagged.
- As a director, I can keep an exception in one scene and see which shots would inherit a proposed rule.
- As a producer, I can reconstruct the guide used for an earlier release and correct a bad promotion without altering that release.

The business case is fewer repeat corrections, shorter investigations and more freedom to experiment safely. For the pilot, have two editors independently diagnose seeded differences in the same small corpus with today's tools and with the proposed report. Alternate task order. Record elapsed time, missed issues and incorrect escalations locally. The release gate is that all seeded violations are found, both valid layouts pass, every promotion has a current owner decision and no protected cut changes. Report timings as pilot observations, with the number of cases and participants.

### Workshop acceptance story

The `technical-drawing` look on Workshop's wide `gears` and Short `pulleys` uses the same axle marker `v2`. The `folio-label-placement` skill guides a callout that tries right, left and above in order and preserves space for captions. On the Short, the right side is outside the picture. Choosing the left is correct. A label covering captions is a defect even if it matches yesterday's position exactly.

The director likes blue label ink used in both axle shots. A warning panel deliberately uses amber. A useful proposal shows both supporting shots, the exception and the effect on other drawings. The owner can keep all three local or adopt blue as a series default. The warning panel retains its narrower choice.

## Lessons from established tools

[Frame.io's frame, range and anchored comments](https://help.frame.io/en/articles/9090684-getting-started-how-do-i-leave-comments) give an editor a precise location to investigate. Preserve that precision when evidence originates in Folio's [Review Desk](../interactive-review.md). A general comment about a film supplies context. It needs an explicit source and locator before it can support a shot preference.

[W3C PROV-O](https://www.w3.org/TR/prov-o/) separates source material, the activity that used it and the responsible party. Keep those relationships in local JSON by linking a proposal to its observations, an approval to the reviewed change and a decision to the proposal ID. This supports investigation without a graph database or a full ontology implementation.

[GitHub can dismiss approvals when a reviewed change becomes stale](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches). Bind approval to the exact proposed default, scope and impact. A changed target requires a fresh preview even when the suggested color stays the same.

[Playwright's visual comparison guidance](https://playwright.dev/docs/test-snapshots) explains why screenshots vary with OS, fonts and rendering conditions. Prefer measured constraints for placement. Use reference images for compatible environments and visual judgment. Automatic pixel matching across renderers would penalize legitimate differences.

### Existing foundations and limits

[Series preferences](../series/preferences.md) already support creator-labeled observations, frequency or an optional writer, counterexamples, receipts and explicit promotion. [Series commands](../series/commands.md) support asset impact, adoption and historical inspection. The missing pieces are a shared impact preview for preference edits, a link between reviewed work and those observations, and a comparison against accepted inputs.

Keep the existing command path available. This proposal excludes automatic training, mining every review comment, guessing style rules from a frame, scoring creative quality and rewriting released work. A creator can still author a deliberate default directly without collecting examples. The evidence requirement applies to suggestions.

## Engineering contract

### 1. Diagnose against the right baseline

Use the accepted role selection from specification 02, the placement evidence from 04 and the revision recorded by 05. Compare three distinct records for each shot. The accepted selection establishes intent. The renderer's report describes the produced result. Today's resolved identity shows available updates.

```mermaid
flowchart TD
  A[Reviewed cut] --> B{Proof present?}
  B -->|No| C[Unchecked]
  B -->|Yes| D[Compare to pins]
  D --> E[Report findings]
  E --> F[Show guide updates]
```

An editor checks the cut against its saved choices first. Later guide changes appear separately. Missing measurement remains visible.

Propose a read-only `checkContinuity({accepted, actual, current})` function. Each input identifies series, episode, shot and role. Verify the cut and saved records before comparing them. Emit a version 1 report keyed by cut version, media SHA-256, `identityDigest` and the accepted recipe’s `renderDigest` when present. Use zero-based shot-local frames with a recorded cut offset when linking a note to a shot. Each finding has a rule ID, outcome, expected and observed values, reason, and a frame or range when available. Example finding for the Short, at shot-local frame 12 of the proposed cue on frames 6 through 17 at 30 fps. For a continuous edit at this rate, add the shot’s first cut frame to the local frame. Preserve the actual edit mapping when retiming or trimming.

```json
{
  "episode": "pulleys",
  "shot": "axle",
  "role": "designer",
  "rule": "callout.order",
  "shotFrame": 12,
  "expected": ["right", "left", "above"],
  "observed": "left",
  "outcome": "pass",
  "reason": "Right exceeds the frame. Left clears captions."
}
```

- **Pass** requires supporting measurements. For a fallback, verify why earlier candidates failed, the chosen bounds and caption clearance over the measured interval. Report coverage. One sampled frame cannot establish an entire shot.
- **Exception** names an applicable, unlocked, narrower decision with provenance. A fallback already allowed by the rule is an ordinary pass.
- **Violation** identifies a measured breach such as the wrong marker digest, overlapping captions or a violated lock. An invalid receipt stops verification. A damaged baseline cannot prove compliance.
- **Unchecked** covers missing reports, unsupported measurements and inconclusive visual comparisons. Surface these to a human. A fresh guide digest alone can create an update notice, never a violation.

Check only comparable values. Compare actual file stamps to accepted file stamps, and layout geometry to the rule for the rendered dimensions. Keep renderer, version, font files, output size and frame position alongside any optional image comparison. Defer enforcement of aesthetic similarity.

### 2. Preserve selected evidence

Extend the existing [suggestion implementation](../../src/series-suggestions.mjs). Let the owner select a locator and label one decision for one role. Store a small local evidence record under the series root. For a Studio cut outside that root, have the authorized host write a private record of the reviewed choice and source digest. Reject arbitrary paths from a browser or model.

One row in the existing version 1 observations array could read as follows.

```json
{
  "episode": "gears",
  "shot": "axle",
  "role": "designer",
  "key": "label.ink",
  "value": "#205A8A",
  "source": "evidence/gears-v1.json",
  "locator": "axle / shot frame 12"
}
```

Keep the original cut version, video SHA-256, shot, frame or range, and optional round and comment IDs in that source record. Verify the original against the host registry when creating evidence and again at promotion. A stream and a remapped time in a newer cut refer back to the original observation. A new cut needs fresh selection. For variable-rate media retain presentation time and the declared frame convention.

Require two or more distinct episode-and-shot pairs and distinct source locations. Reject duplicate underlying citations even through separate receipt files. For Workshop add `pulleys/axle` in blue and `gears/warning` in amber. Count one vote per shot. The resulting two-to-one proposal displays its counterexample. A tie in local counting remains undecided. Keep the optional writer opt-in, constrained to observed choices and the currently documented limited inputs.

### 3. Preview and promote

```mermaid
stateDiagram-v2
  [*] --> Proposed
  Proposed --> Previewed
  Previewed --> Stale: Change
  Previewed --> Applied: Approve
  Previewed --> Declined
  Stale --> Proposed: Retry
```

Preview is reversible. An outdated approval cannot apply. A declined proposal leaves the guide untouched.

Add a host operation `previewPromotion(proposalId, target)` alongside the existing CLI. Load the local receipt, validate the proposed value against the identity key and simulate the normal scoped edit in memory. Run the same resolver on the original and proposed guide for every affected shot and role, including Studio overrides. List changed values, narrower choices retained, locked conflicts, affected jobs and known pinned editions separately. Name the coverage of the scan. Unknown external consumers stay unknown.

Compute `previewDigest` with Folio's [digest helper](../../src/common.mjs) over a stable ordering of the proposal, target selectors, evidence stamps, affected input revisions, current and proposed decisions, impact and exceptions. Save the preview privately. The owner action `applyPromotion(proposalId, target, previewDigest)` must recheck under the existing series edit lock and revalidate affected Studio revisions before writing. For cooperating writers, acquire the Studio project lock before the series edit lock, release in reverse order and never wait for a provider while holding either. A CLI-only series edit must release its own lock before notifying Studio. A stale preview returns a conflict and a reason. Conflicting locks and occupied keys reject promotion. A replacement requires a separate authored edit.

Reuse [atomic JSON replacement](../../src/project-file.mjs) for the one changed document. Preserve the proposal ID as the decision revision. Keep a private receipt with actor, target, preview digest and before and after document digests. Write a pending receipt first. On interruption reconcile it against the target digest and revision before allowing a retry. An already applied request returns its receipt. An unexpected third state requires inspection.

A successful promotion affects future resolutions. Flag affected drafts for review and leave accepted selections, jobs already pinned and delivered editions intact. Reverting creates a new reviewed edit with its own impact preview. Use the [asset adoption workflow](../series/commands.md#review-a-redesign) for a marker redesign.

### Access and migration

Only the local owner may promote through Studio. Agents may suggest within their assigned role. Keep proposal evidence, private source notes, raw media and performer identities out of shared skill packages, remote summaries and delivery receipts. Local filesystem editors retain existing authorship. Old proposals retain existing CLI behavior. Require a fresh preview for the new owner action. Older cuts missing a saved selection show unchecked. Never infer historical intent from today's defaults.

## Test and documentation sequence

Document each expected decision in the preferences guide first. Add a failing fixture, implement the smallest passing change, then run the existing series suggestion, context, asset and Studio review suites and the full suite.

| ID | Scenario | Expected evidence |
| --- | --- | --- |
| 06-A | Right on wide and left on Short | Two passes with distinct geometry and one rule. |
| 06-B | Caption overlap, missing report, newer guide | Violation, unchecked and separate update respectively. |
| 06-C | Same shot through stream, original and newer time mapping | Duplicate observation rejected. |
| 06-D | Two blue, one amber, then a tie | Named exception visible. Tie yields no automatic choice. |
| 06-E | Preview a series change with one locked conflict | Exact conflict shown and no production writes. |
| 06-F | Edit evidence or a dependent shot after preview | Stale response and no new default. |
| 06-G | Concurrent approval, interruption and retry | One applied decision and recoverable receipt. |
| 06-H | Remote promotion attempt and later owner approval | Remote request denied. Historical edition still verifies. |

**Slice 1** ships the read-only report and A–B. **Slice 2** adds local evidence capture and C–D. **Slice 3** introduces owner-only preview and application behind explicit project opt-in with E–H. Disable new actions independently of historical inspection.

Before extending the pilot, determine whether teams need delegated approvers, which unsupported checks should block a particular delivery profile and how long to retain locally cited source records. Keep unsupported checks visible throughout that evaluation.
