# Developing Folio through specifications

A proposal gives the maintainer a decision to make before implementation. A short example tells an editor what will change. A test makes that promise repeatable. The published guide explains what actually shipped.

## Why use this process?

A creator can ask to “keep the labels consistent” and reasonably expect both a reusable brand choice and the freedom to move one label. An engineer could implement fixed coordinates, a shared component, or a review rule. Discovering that mismatch after rendering a whole series costs rework and can put accepted edits at risk.

Use this process to separate those decisions, protect existing projects and let another contributor pick up work without the original chat. The maintainer chooses the order and accepts changes in scope. Contributors own the evidence for their changes. One person may do both jobs.

### Development, production and project decisions

| Question | Record it here | Example |
| --- | --- | --- |
| How do we build and maintain Folio? | This directory, [contributor guide](../../CONTRIBUTING.md) and repository instructions | Write the failure example first. Check diagrams at reading size. |
| How does a production work inside Folio? | [Product specifications](../specs/README.md), then the appropriate authoring guide, skill or renderer contract | Choose an alternate label position when the preferred side would cover captions. |
| What did one creator approve? | Their project files and receipts | This series uses one marker design. This particular shot uses a different position. |

Keep these boundaries during review. A development checklist cannot grant an agent permission to run a renderer. A project default cannot become a system-wide artistic requirement through a documentation example.

## Choose the smallest useful change

Use one specification PR for each independently decidable feature, contract change or reusable pattern. Split a proposal when a maintainer could accept one part and reject another. Keep a feature’s business decision, technical design and acceptance examples together. Document dependencies without bundling unrelated work. A request to brainstorm ends at options and tradeoffs.

A focused bug fix restoring documented behavior can start with a reproducer and a failing regression test in the fix PR. A typo or broken link needs a preview or link check. Escalate to a specification when the correction changes behavior, ownership or compatibility. Respect explicit requests for read-only work or a different Git workflow.

### Review failure modes throughout the change

Use the [failure review guide](failure-modes.md) for both development work and production features. Start with the effects a user would notice. Include failures in setup, migration, cleanup and rollback. Distinguish safe recovery that a test has demonstrated from an open question. A successful retry alone cannot prove that it avoided a duplicate side effect.

Tie each material risk to its acceptance case in the tests and PR. Link the relevant recovery instructions so creators can find them without knowing the case ID. If a risk has no fix yet, record its trigger, exposure, containment, owner and next check. Revisit the list when the implementation reveals a new dependency or failure window. For a small correction, record the check in the PR itself. Give a newly discovered failure its own ID if its recovery differs. A fix without a proposal can use a descriptive regression test name.

The [default PR outline](../../.github/pull_request_template.md) prompts a brief recovery check even for a change without a specification. For a proposal or implementation, use the appropriate [dedicated outline](../../.github/PULL_REQUEST_TEMPLATE/) in place of the default. [GitHub's template instructions](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/creating-a-pull-request-template-for-your-repository) explain how to select one. A custom PR body should include equivalent evidence.

### 1. Propose the decision

Check the working tree, tracking branch, related proposals and actual owning code. Preserve unrelated changes. Copy the [specification template](spec-template.md) into `docs/specs/NN-short-name.md` for a product proposal. Check both the [index](../specs/README.md) and open proposals before choosing the next available number. A proposal about development itself belongs under `docs/development/` and can use a descriptive name.

- State who encounters the problem, the current workaround, consequences, intended result and a practical way to measure it. Mark targets as proposed. Do not fabricate baselines.
- Check primary industry sources and existing Folio paths. Explain what to borrow, what to reuse locally, what to defer and what each rejected alternative would cost.
- Sketch the user-facing procedure, one failure and recovery, the engineering contract and the test plan. Include both a Mermaid decision flow and a second view of state, ownership, data or timing when those distinctions matter.
- Use a synthetic or redistributable example. Describe data access, permissions, failure recovery, old projects, migration and rollback. Identify open decisions with a recommended starting choice.

Open a topic branch against the authorized base and use the [proposal PR outline](../../.github/PULL_REQUEST_TEMPLATE/specification.md). A specification PR contains design material, illustrative contracts and checks for the documents themselves. Keep production features for subsequent PRs. Use stable IDs in the document, PR and tests so reviews can refer to individual promises.

~~~mermaid
flowchart TD
    A[Problem and example] --> B[Spec PR]
    B --> C{Decision}
    C -->|Revise| B
    C -->|Defer| D[Record reason]
    C -->|Accept| E[Choose one slice]
    E --> F[Guide and test]
    F --> G[Implementation PR]
~~~

Deferral ends the current attempt. Acceptance selects a design. An implementation still needs its own evidence and review.

### 2. Decide and sequence

Record the maintainer's decision in the PR and reflect it in the document when adopted. **Proposed** means open for discussion. **Accepted** means the scope and acceptance cases have been agreed. **In progress** identifies the active slice. **Delivered** requires a merged implementation, verified instructions and evidence for every in-scope case. **Deferred** records the unresolved constraint. **Superseded** links to a replacement while preserving the rationale. Keep unmerged decisions in their review thread.

The maintainer can explicitly direct work on a specific proposal while its PR is open. That direction authorizes implementation of the named scope only. In the separate implementation PR, link the proposal and its exact commit, list the acceptance IDs in scope and identify any remaining cases. Keep the proposal branch intact. Use a plain PR link so merging the implementation cannot close the proposal. Before merging, reconcile any changes since that revision with the maintainer. Each merge still requires its own decision.

Work through authorized proposals one at a time in the order chosen by the maintainer. Check dependencies against the current base before starting. If an interface or outcome must change, update the example, neighboring contracts and acceptance cases in a reviewed amendment before relying on the new behavior. Avoid silently expanding the implementation through a failing test.

### 3. Drive a slice with documentation and tests

Choose one end-to-end behavior small enough to review. Start a fresh topic branch from the current integration base. Update the relevant guide in the branch with the desired action, observable result, limits and a way out of failure. Include the matching CLI help or field descriptions when applicable. Keep proposed commands clearly identified until they work.

~~~mermaid
stateDiagram-v2
    [*] --> Example
    Example --> Red
    Red --> Green
    Green --> Refactor
    Refactor --> Replay
    Replay --> Red : Gap
    Replay --> Review : Verified
    Review --> [*]
~~~

A failed example can reveal a missing test. A test that passes before implementation calls for checking what the existing code already does.

1. **Red.** Write a focused test that fails for the intended reason on the base behavior. Record the command and observed difference. A missing dependency, broken fixture or unrelated timeout is poor evidence. If behavior exists, document and protect it instead of manufacturing a failure.
2. **Green.** Implement the smallest coherent change that satisfies the example. Cover invalid inputs, denied actions and preservation of previous work. Prefer a real small fixture to production data or a large mock.
3. **Refactor.** Improve ownership and naming while tests stay green. Prove unchanged behavior where legacy projects or manual work matter. Never merge a deliberately broken intermediate state.
4. **Replay.** Follow the documented procedure in a fresh disposable project. Check the result using the same inputs a creator would use. For creative output, inspect actual frames, cues or audio and name what still needs human review.
5. **Review.** Run focused tests and `npm test` following [the test guide](../../CONTRIBUTING.md#test-a-change). Report pass, failure, skip and cancellation counts, reasons and unverified environments. A missing optional renderer leaves its integration unverified. Resolve unexpected failures or explain the outstanding blocker before claiming readiness.

Use the [implementation PR outline](../../.github/PULL_REQUEST_TEMPLATE/implementation.md). Include the example, acceptance IDs, red and green evidence, replay outcome, compatibility, limitations and rollback. Record tests and documentation alongside the implementation in logical commits. Check the staged diff for private projects, secrets, media, generated artifacts and unrelated edits. Push normally, verify the remote tip and leave the merge decision with the maintainer unless instructed otherwise. Publication, deployment and release require separate direction.

### Worked example of a single slice

In the [Workshop walkthrough](../look-placement.md), a label that crosses the right margin moves to the left of the axle. Acceptance case [04-B](../specs/04-look-recipes.md#placement-and-timing) supplies a frame 1080 pixels wide, a right limit of 1026, an anchor at x = 900, a 24 pixel gap and a label 240 pixels wide.

| Evidence | What a reviewer should see |
| --- | --- |
| Before | `node --test tests/studio-look.test.mjs` failed because Studio did not recognize `--request`. |
| After | The [placement test](../../tests/look-placement.test.mjs) checks that a right edge at 1164 rules out that side. The label spans [636, 876) on the left. |
| Regression | The same rule on the wide drawing still chooses the right. |
| Guide replay | Repeating the two drawings reproduced the expected boxes and left the series default intact. A forced clash identified the badge on frame 12. |

Run `node --test tests/look-placement.test.mjs tests/studio-look.test.mjs` to check both the geometry and the command. A coordinate assertion can prove bounds. A person still has to judge whether the rendered lettering is readable.

## Check the specification itself

- Trace every acceptance ID to a behavior, an input or setup, an expected result and the guide a contributor will write. Check that sample values agree across diagrams, data and tests. Verify relative links and parse complete JSON blocks. Label fragments when they require surrounding data.
- Render each [Mermaid fence on GitHub](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams) or with a compatible local renderer. Inspect light and dark pages at about 390 and 820 pixels. Confirm branches, labels and arrow directions, including failure paths. Explain the diagram in prose. Keep the editable source in the page. Follow the [visual standard](../../CONTRIBUTING.md#documentation-visuals) for separate artwork.
- Include a local index link in the specification PR before merging. For an open proposal, link its review thread until the file exists on the base branch. Link the tests and maintained guide from the index in the implementation PR. Keep the historical decision. Remove contradictory claims from live instructions.

### How we will judge this process

For the first two feature implementations, review the PR histories manually. Count in-scope acceptance cases with test or named human evidence, examples a second reader can replay, and changes returned because a documented outcome was missing. Target evidence for every case, at least one replay per slice and no unlabeled proposals in live guides. If repeated fields add work without changing a decision, simplify the template in the next process proposal. No telemetry service or extra test framework is required.

## Why these practices

- The [Rust RFC template](https://github.com/rust-lang/rfcs/blob/main/0000-template.md) separates motivation, user guidance, technical detail, alternatives and open questions. Folio keeps these together in a reviewable proposal and uses a smaller path for corrections.
- [Write the Docs](https://www.writethedocs.org/guide/docs-as-code/) treats documentation as reviewed source. [Diátaxis](https://diataxis.fr/) distinguishes tasks, learning, reference and explanation. Start with the reader’s task and put detailed field contracts in reference material.
- [Test-driven development](https://martinfowler.com/bliki/TestDrivenDevelopment.html) starts with a list of examples and iterates through a failing case, working behavior and refactoring. Folio adds a guide replay to catch promises that automated tests missed.
- [Google’s review guidance](https://google.github.io/eng-practices/review/developer/small-cls.html) favors small, cohesive changes. A proposal can span several independently useful implementation PRs. One giant branch for all six features would make partial adoption and rollback much harder.
