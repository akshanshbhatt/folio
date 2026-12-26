# Stage agents and automatic review handoff

Use **Stage agents** in a Studio video to choose who drafts the script, who handles picture notes and who adjusts sound. With automatic handoff on, **Submit review** sends a new round to the assigned agents. Studio renders one review copy locally. You compare it with the original and decide which changes to keep.

Automation starts **off for each video**. A contributor name on a stage is a credit. It grants no account access. The [offline demo worker](studio.md#run-the-demo-worker) still works without a subscription.

## Connect on the production computer

Use an official client already signed in on the machine running Studio. Check the account, quota and overage settings in that client first. Choose **Default** speed to avoid requesting a faster tier. Providers control plan usage and any charges.

- **Codex** uses [Codex App Server](https://developers.openai.com/codex/app-server/) through the local `codex` executable. Check `codex login status` for ChatGPT sign-in. If necessary, follow the [authentication guide](https://developers.openai.com/codex/auth/).
- **Antigravity** uses [Google’s Agent Client Protocol server](https://antigravity.google/docs/ide/extensions/acp/). Check that `agy acp --help` works and `agy login --status` shows Google OAuth. Follow the [official setup](https://antigravity.google/docs/install/?tab=cli) if the helper is missing. Studio checks the host’s PATH, then `~/.local/share/folio/antigravity/bin/agy`.

Start Studio with the clients available to its process. Studio never asks for a password or API key. It checks the client’s current sign-in type and available models. It cannot pin a specific account identity. If you change accounts, turn off automation first and recheck your assignments. Opening a connection starts a local client session to discover capabilities. Each actual request starts a fresh session. Studio does not resume the original desktop chat.

## Assign a stage

1. On the host, open a video and choose **Stage agents** in the top bar. The current stage or individual scene is selected.
2. Choose **Codex** or **Antigravity**. Pick a model, reasoning level and speed from the controls the client reports. Some models offer only **Default** speed. Changing renderers or queue priority is independent of these choices.
3. Choose **Save agent settings**. Repeat for another stage. Choose **Manual** to clear an assignment.
4. To automate reviews, turn on **Send new reviews automatically on Submit**. This switch and the review destination apply to the whole video. Save again. Only enable this for projects and paired reviewers you trust.

<img src="diagrams/stage-agents.png" width="460" alt="Final review assigned to Antigravity with medium reasoning, default speed and automatic routing by scene and note type">

In this example Final review handles any note without a more specific assignment. You can also send the entire round to one assigned stage using **Route review notes to**.

| With routing by scene and note type | First choice | Fallback |
| --- | --- | --- |
| Frame or range | Individual scene, then Scenes | Final review, then Assembly |
| Audio | Audio | Final review, then Assembly |
| Whole video | Final review | Assembly |

Studio groups notes by assigned stage. A single note spanning different scene assignments needs one explicit destination. If a destination is missing, the round stops before any agent call. Studio never silently chooses another model. A saved assignment stays in effect until you change it. Older versions do not automatically restore their original producer.

## Try one round with two agents

Open the [wheel demo](studio.md#try-a-real-revision) without starting the command-line worker. Assign **Antigravity** to the fixed-axle scene and **Codex** to Audio. Select **By scene and note type** and enable automatic handoff. Only proceed if you want to use both plans.

1. In Review Desk, pin the picture and enter “Hold the ending one second longer. Only extend the final frame with silence.”
2. Add an **Audio** note asking “Set the mixed audio gain to 50 percent from 0.5 to 1.5 seconds only.”
3. Choose **Submit review** once. Keep Studio running. The browser can close while the computer works.
4. Watch the job under **Handoff** or in Review Desk. Open the returned version. Look for one reply per note with the responsible agent and model. Compare the 14.1-second original with the expected 15.1-second review copy. Listen to the changed interval and inspect the ending.
5. **Approve** or **Reopen** each change. Reopening returns a note to the inbox. For an existing submission, use **Final review → Send to agent** and confirm. Enabling automatic handoff alone never processes the backlog.

Agents propose bounded edits. Studio checks the instructions, runs FFmpeg locally, verifies the streams and decodes the new video. Both agents can extend the final frame, adjust brightness, contrast, saturation or mixed volume over an interval, zoom about the center or add a top or bottom text line. A round can contain up to 24 edits. The same operation cannot overlap itself. The input must be an unrotated constant-rate MP4 up to 4096 pixels per dimension with one video track and at most one audio track.

**The result is a review copy.** The original scene programs, recordings and master stay intact. This path cannot replace footage, rewrite the voice track, isolate music, regenerate arbitrary animations or publish a video. Apply approved changes to production sources before rendering a release master. For other edits, use [manual handoff](subscriptions.md) or a [trusted custom worker](studio.md#review-worker-contract).

## Request a text draft

Save any current stage changes. Choose **Request a draft** under Handoff and describe the change. Studio passes the stage text, project direction, recent discussion and relevant upstream text to its assigned agent. It appends the returned text as a draft version and keeps existing drawing and configuration fields. Check those fields against the new text. If newer inputs arrive, the job stops to protect your work. Use manual handoff for target text over 12,000 characters.

### Request a Script draft

Studio checks the assignment when you queue a Script request, before contacting the writer and again inside the save lock. For example, a new comment while the request waits stops the job before the provider call. A brief change while the writer works leaves your previous script in place, but the call may count toward usage. Review the updated assignment and make a new request. Queued Script jobs from an earlier version also need a new request if their saved assignment no longer matches.

You can start without a Story. If you have saved one, check that it is current and includes text. The writer cannot read configuration fields. Studio stops before sending a Script request if the text would be cut short. The limits in UTF-16 units are 12,000 each for Story and Script, 6,000 for the project brief, 2,000 for compute constraints and 1,500 per comment for the five most recent Script comments.

Studio keeps the previous version if the writer returns malformed text or a Script over 12,000 units. Check the job and account usage before trying again. Use [manual handoff](studio.md#project-files-and-handoff) for longer material. To review the exact change before saving a draft, use the [local script walkthrough](studio-operations.md).

## Recovery and privacy

- The Studio server runs one agent job at a time in its own queue. Rendering and delivery jobs have a separate queue. Keep only one dispatcher for a given video. A standalone watcher reports submissions and cannot make edits.
- **Cancel** stops queued or running work before the final save. Check the cut, account usage and job history before **Retry**. A retry can send a new request with the current assignments. If the validated instructions and inputs still match after a render failure, Studio reuses the saved edit. If registration succeeded and replies stopped, it checks the registered version and finishes only the missing replies.
- Restarting Studio resumes waiting jobs. An interrupted running job needs inspection and explicit retry. An unsupported request, lost sign-in, stale cut, conflicting edits or unavailable model leaves the original available. Check the latest cut before starting another review.
- Assignments and job checkpoints live in a private host folder under `~/.local/share/folio/studio-agents` bound to the project and video directories. Moving or copying a project requires new assignments. Replies, drafts and rendered revisions are part of the project. Connections rely on installed software and its policies, history, permissions and local customizations.
- Review requests can include the project brief, compute constraints, video title and dimensions, saved target text, recent comments, round summary, assigned notes and up to six marked images or filmstrips per group. Studio omits unrelated stages, configuration objects, the full movie and account secrets from the request. Check free text and images yourself for private information. The provider processes what you send.
- Only the host can change connections, run drafts or manage agent jobs. [Paired browsers](studio.md#use-studio-over-tailscale) can see assignments and submit notes. **A paired reviewer can consume the host’s plan when automatic handoff is enabled.** Turn it off before sharing access if you prefer to inspect each request.

Claude Code remains available through the [personal workflow](subscriptions.md#use-a-personal-cli-instead-of-the-browser). Automatic Claude Code jobs, account switching, model-specific conversation resumption and delegated access to additional tools remain [future work](studio-roadmap.md).
