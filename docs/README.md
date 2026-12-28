<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/folio-ivory.svg">
    <img src="../assets/brand/folio-ink.svg" width="128" alt="Folio">
  </picture>
  documentation
</h1>

For a first run, follow [local setup](../README.md#local-setup), then [open a narrated shot in Studio](studio.md#try-a-real-revision). The demo includes an editable project, source material and an example worker for one precise change. You can try the review loop without a subscription.

For a production that spans several tools, [choose a backend](production.md), [see which instructions reach each contributor](production.md#trace-an-exception) or [compare Folio, Remotion and HyperFrames](renderer-comparison.md).

## Choose where to start

| Goal | Entry point | What you get |
| --- | --- | --- |
| Plan several videos in one folder | [Studio](studio.md) · [Project and video commands](studio.md#manage-projects-from-the-cli) | A browser workspace, calendar, sketches, discussions and versioned stage and scene files |
| Give feedback on a finished cut | [Review Desk](interactive-review.md) · [Review your own MP4](interactive-review.md#review-your-own-mp4) | A local register of cuts, frame drawings, time ranges, comments and revision rounds |
| Render saved work and deliver it | [Render inputs](studio.md#stage-fields-the-renderer-reads) · [Project queue](studio.md#browser-jobs) · [Delivery checks](studio.md#delivery-checks) | A verified review cut or master and a separate local delivery folder |
| Find a production skill | [Skill registry](skills.md) | Browse by stage, tool or look and check the prerequisites before an assignment |
| Repeat a production process | [Design a workflow](workflow-design.md) · [Run, revise and review it](workflows.md) | A graph of jobs with declared owners, inputs, outputs and approvals |
| Inspect a shot’s look | [Creative identity](studio-identity.md) | Compare the rules, font and artwork shared by two Studio videos |
| Place a callout | [Workshop preview](look-placement.md) | Find a side that fits every frame and trace a collision back to its cause |
| Verify a callout | [Encoded Workshop proof](look-proof.md) | Check Remotion or HyperFrames placement on every decoded frame and inspect four boundary crops |
| Hand off a scene | [Checked Workshop plate](look-handoff.md) | Approve a readable label, check the encoded frames and keep a receipt for assembly |
| Check the finish | [FFmpeg qualification](finish-qualification.md) | Verify the silent video stream, format, frame count and timing |
| Qualify a Workshop renderer | [Private playback and editorial review](workshop-qualification.md) | Watch both formats at normal speed and check whether the selected tool can be used in a plan |
| Keep continuity across episodes | [Series guide](series/README.md) · [Commands](series/commands.md) | Reusable assets, performance settings, story context and a way to trace affected shots |
| Animate a diagram or map | [Motion studio](motion-studio.md) · [Map studio](map-studio.md) | Editable direction, timed tracks, rendered footage and decoded frame checks |

Studio and the workflow engine have different units of work. In Studio you save revisions of a video's stages. In a workflow you run a graph and accept the outputs of a stage. You can [import a finished text output or register a rendered cut](studio.md#bring-in-an-existing-workflow-or-render). A Studio project also has its own Review Desk registry. To see the demo's cuts from the checkout, run `node src/cli.mjs review list --store .folio/studio-demo/.folio/review`.

## From source to screen

- **Story and evidence.** [Research and source records](research.md), [channel authoring](authoring.md) and [the history film](history-edition.md) cover the path from a question to a sourced script and performance.
- **Picture.** [Cue direction](cue-direction.md) links camera and object moves to the take. The [motion scene format](motion-scene.md) and [JSON schema](../schemas/motion-scene.schema.json) describe editable scenes. [Renderer contracts](renderers.md) cover native plates, Blender, HyperFrames, Remotion and imported footage.
- **Sound and captions.** [Voice and timed recordings](voice.md) covers recorded takes, open-source voice models and hosted text-to-speech services. [Word captions](word-captions.md) and [stereo mixing](sound-mix.md) cover on-screen emphasis and finishing a locked picture.
- **Checks.** Use [motion review](motion-review.md) to inspect the encoded result, [Review Desk](interactive-review.md#leave-notes) for human decisions and the [viewing catalog](catalog.md) to browse local productions.

## Work with an editor or agent

Start with the [subscription walkthrough](subscriptions.md) for a manual exchange. To inspect a project locally, [trace dependencies](studio-traversal.md) and [preview a Script edit](studio-operations.md). For automation, read the [Studio handoff files](studio.md#project-files-and-handoff), [review worker contract](studio.md#review-worker-contract), [workflow adapter contract](workflows.md#connect-a-program-or-agent) and [provider configuration](models.md).

Submitting a review saves it locally. A watcher reports pending work. For automatic revisions, [assign Codex or Antigravity to a stage](agent-handoff.md) or run a trusted worker. An agent name in a project records a preference. It does not sign in to a service or start a process.

## Examples and specialist tools

| Example | What to inspect |
| --- | --- |
| [Interview](../examples/studio-session/README.md) | Select a passage, preserve source timing, make a cover and approve the cut |
| [Kitchen series](../examples/kitchen-series/README.md) | Share props and performances across two episodes and trace a redesign |
| [Motion exercises](motion-recipes/principles.md) | Try [a product demonstration](motion-recipes/launch.md), [a loop](motion-recipes/loops.md) or [a multi-stage handoff](motion-recipes/studio-tools.md) |
| [Specialist selection](motion-recipes/specialists.md) | Compare [tools and references](motion-references.md) or try the optional [Anatomy Reveal scaffold](anatomy-reveal.md) |
| [Standalone ChatGPT skills](chatgpt-video-skills.md) | Build the two ZIPs from source and inspect their examples and prerequisites |

## Development

[Propose and implement changes](development/README.md) · [Review feature specifications](specs/README.md) · [Start a specification](development/spec-template.md)

[Architecture](architecture.md) explains revision tracking and the boundaries between tools. [Studio roadmap](studio-roadmap.md) separates working features from proposed ones. See [recent changes](../CHANGELOG.md), [contributor setup and tests](../CONTRIBUTING.md) and [asset notices](../NOTICE.md).
