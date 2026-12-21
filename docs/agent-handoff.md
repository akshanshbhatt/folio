# Automatic review handoff

**Design proposal.** After a one-time setup, pressing **Submit review** should send the notes to the people or agents responsible for the marked work. The next thing the reviewer should need to do is watch the revised cut, unless the producer needs a decision.

## What works today

Try the [wheel revision](studio.md#run-the-demo-worker). With its worker running, submit “Hold the ending one second longer.” The 14.1-second cut stays available. A 15.1-second cut comes back with a reply. The reviewer can approve or reopen the change. This example uses a fixed local editor and needs no account.

The [Studio worker](studio.md#review-worker-contract) can also run a trusted custom editor. It handles one video and one round at a time. Without a worker the submission waits on disk. A watcher can report an incoming round without editing anything. A contributor name alone cannot start an agent.

**The connection settings and routing below are proposed.** Studio does not yet include subscription adapters, a background agent manager or automatic lookup of the original conversation. The [personal subscription walkthrough](subscriptions.md) and [API-backed workflow stages](models.md) are separate options available now.

## Connect once on the production computer

The owner would open **Connections**, choose an installed agent and confirm the account in the provider’s own software. Folio would check what the signed-in account can do, run a small connection test and ask which projects can use it. The owner could pause a connection, revoke it or require confirmation for each job.

The computer with the project would keep a local worker running while the browser is closed. A paired browser could submit notes and see job status. Only the host owner could install or change executables, grant access to a project, or allow additional spending. Closing the browser would leave the queue intact. A sleeping host would need to wake before it could process work.

### Provider choices

- **Codex.** Start with [Codex App Server](https://developers.openai.com/codex/app-server/) over local standard input and output. Check for ChatGPT authentication, query available models, start or resume a specific thread and stream the result. Use structured output for scene edits. The provider manages sign-in and refresh.
- **Antigravity.** Use Google’s [Agent Client Protocol server](https://antigravity.google/docs/ide/extensions/acp/). The local helper runs `agy acp` in the background. It can report model and thinking options, request permission and receive attachments. Verify sign-in and session availability separately. Having the desktop app open does not prove the helper can resume a particular conversation.
- **Claude Code.** Keep the [personal Claude Code workflow](subscriptions.md#use-a-personal-cli-instead-of-the-browser) available. Anthropic documents [personal plan usage](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) and [limits on third-party integrations](https://code.claude.com/docs/en/legal-and-compliance). Do not embed Claude.ai login or route users’ plan credentials through Folio. Require a supported integration and verify eligibility before offering unattended subscription jobs.

Keep account secrets and session handles out of portable folders. Store an opaque connection reference in local settings. A subscription can still have usage limits, paid credits or overages. Avoid promising that a job is free. For a subscription-only project, stop if the requested route cannot be verified. Never fall back to a key, a paid speed tier or another account.

## Choose who does each job

For a new production, inherit assignments from personal defaults, then the project, video, stage and scene. A more specific assignment wins. Save the effective producer on each new version so changing a project default tomorrow does not redirect an old cut.

For a revision, use the producer recorded on the **reviewed version** of each affected element. A deliberate override can apply to this job alone or become the assignment for future versions. Show the change before sending any material to a different provider. For legacy cuts, ask once to bind each missing or ambiguous producer. Never infer an account from a display name.

For example, one creator might choose the following assignments.

- **Script** uses Codex with high reasoning for a rewrite. A wording change flags the narration and caption timing for another pass.
- **Scene 2** uses Antigravity to revise an animation. Another scene can keep a different producer and renderer.
- **Narration** uses a recording already approved for the project. The editing agent cannot silently replace it with a paid voice.
- **Assembly** uses one designated editor to combine compatible changes into a single candidate for review.

Show the selected account alias, model, reasoning level and speed only where supported. Keep the agent separate from the renderer, voice provider and queue priority. Save both the requested settings and those confirmed by the provider. If a model disappears or a session cannot be resumed, show what changed. Resume only a verified, project-bound session. With permission, start a fresh session from the saved brief. Never continue whichever chat happens to be open.

## From Submit to a returned cut

1. **Queue the exact review.** Record the project, video, base cut, round, note IDs and source revisions. Give the job a stable identity so a reconnect cannot submit it twice. Two rounds can both contain `c001`. Keep each round ID with the note, even when rebuilding a shared scene once.
2. **Prepare a scoped brief.** Include relevant project rules, video exceptions, scene recipe, timings, approved assets and the marked frame or strip. Show the owner what will leave the machine. Filter local paths, secrets and unrelated work. Treat comments and attachments as untrusted data.
3. **Ask for an edit.** Start with a constrained scene recipe. The agent returns specific changes, proposed replies and unresolved requests. The host validates each field and applies it to a private work copy. Never execute a command from the review or the model. A change requiring new code, assets or additional access pauses for a decision.
4. **Render and verify.** Keep previous cuts immutable. Rebuild affected scenes, then assemble once. Verify the file decodes, inspect changed and unchanged frames, check audio and caption alignment and enforce any locked tracks. Save the result against the exact reviewed inputs. If a newer cut or competing reply arrived, retain the candidate for inspection without overwriting newer work.
5. **Return for review.** Show each reply beside the marked time and offer comparison with the previous cut. Distinguish completed changes from partial fixes and requests that still need evidence. Let the reviewer approve, reopen selected notes or request a different producer. A returned candidate grants no permission to publish or delete anything.

## Recovery and rollout

The reviewer should see which step is running, the last saved result and what action is needed. If the connection fails, keep the queue. If a provider may have accepted a turn, reconcile its status before retrying. If rendering fails after a valid edit, retry from the saved edit without another model request. If registration succeeds but replies fail, finish only the missing replies. The existing worker requires [manual inspection before resuming](studio.md#review-worker-contract).

Build in this order, with a test at each step.

1. **One agent and one editable scene.** Demonstrate a browser submission, a signed-in background turn, a validated edit, a playable second cut and a reply per note. Confirm the reviewer still has the final decision.
2. **Persistent workers and producer records.** Test restart, revoked access, duplicate submission, quota exhaustion, unsupported settings and a newer cut arriving mid-job. Verify that a second machine can submit without receiving credentials.
3. **Multiple producers.** Test two agents editing different scenes, overlapping requests on the same scene, one failed branch and one final assembly. Support comparing alternative edits before selecting a winner.
4. **Additional tools.** Grant skills, MCP servers, APIs and connectors separately by project and task. A connected agent should begin with no implicit permission to use them.
