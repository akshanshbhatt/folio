# Folio, Remotion and HyperFrames

**Use Folio when one production spans several tools, people or episodes.** A creator can keep the project brief, shot directions, recordings, revisions and review decisions together while choosing a different renderer for each job.

All three products can help make a finished video. They overlap in code-driven animation, timing, agent-assisted work and review. The clearest way to choose is to ask **what you expect to change next**.

| Next request | Where to start | Why |
| --- | --- | --- |
| “Make a version for every region, with its own data, layout and runtime.” | **Remotion** | Pass data to a React composition, [calculate its duration and dimensions](https://www.remotion.dev/docs/calculate-metadata) and [embed a live preview](https://www.remotion.dev/docs/player) in a React app. |
| “Move this headline in the HTML scene. Keep the other titles where they are.” | **HyperFrames** | An editor or agent can [target a source element](https://hyperframes.heygen.com/packages/sdk) and keep [instance edits separate from the base design](https://hyperframes.heygen.com/sdk/guides/embedded-override-mode). |
| “Use a new take, keep the Blender move on the same word, and send the revised cut back to the reviewer.” | **Folio with a renderer** | Pass [measured cues](renderers.md#hand-off-measured-action-times) to the scene, assemble the cut and [compare revisions](interactive-review.md#hand-off-a-round-and-check-the-revision). The artist keeps the scene source. |
| “Use the repaired prop in this episode, except in the flashback. Who needs a new file?” | **Folio series workflows** | Resolve the drawing by [story time](series/context-format.md#track-story-time-and-character-knowledge), inspect the role and shot, then [trace the consumers](series/commands.md#review-a-redesign). |

## Where the products overlap

| Question | Folio | Remotion | HyperFrames |
| --- | --- | --- | --- |
| What do I author? | A project of videos and stage revisions, a runnable workflow, or a [native motion scene](motion-studio.md). | [React compositions](https://www.remotion.dev/docs/parameterized-rendering) with props, code and assets. | [Timed HTML compositions](https://hyperframes.heygen.com/concepts/compositions) with CSS, scripts, media and nested scenes. |
| How do I reuse work? | Channel and series defaults, role-specific assets, episode exceptions and shot locks. | Reusable components, [motion design systems](https://www.remotion.dev/docs/design-systems) and per-render input props. | [Variables](https://hyperframes.heygen.com/concepts/variables), reusable compositions and local overrides. |
| How can an agent help? | Give an assistant a [video assignment](studio.md#project-files-and-handoff), or run a [declared stage command](workflows.md#connect-a-program-or-agent). | [Agent skills](https://www.remotion.dev/docs/agents/skills) teach composition authoring. Agents can read markers in source. | The [SDK](https://hyperframes.heygen.com/packages/sdk) can patch HTML. The [CLI](https://hyperframes.heygen.com/packages/cli#history) can record and undo named turns. |
| What happens to feedback? | [Review Desk](interactive-review.md) attaches frame, region, range and audio notes to a cut. A configured worker can return another MP4 and per-note replies. A person approves or reopens each item. | [Studio markers](https://www.remotion.dev/docs/studio/markers) store timed comments as elements in the project’s code. | The [Studio app](https://hyperframes.heygen.com/studio-app/edit-with-the-agent) lets a reviewer draw, pin and queue several edits for an agent. |
| How does it render? | Local native rendering, FFmpeg assembly and optional external scene commands. [Studio jobs](studio.md#browser-jobs) share a local project queue. | [Server rendering](https://www.remotion.dev/docs/renderer), [Lambda](https://www.remotion.dev/docs/lambda) and other [rendering options](https://www.remotion.dev/). | The [CLI and SDK](https://hyperframes.heygen.com/developers/overview) support local workflows, embedded playback and separate cloud rendering options. |

For a self-contained React video app, start with Remotion. For a single HTML project with visual feedback and agent edits, try HyperFrames Studio directly. Folio earns its place when the next edit crosses those project boundaries. It adds setup, local files and adapter maintenance. It has no hosted render fleet or general-purpose multitrack editor.

**For Folio, keep both renderers optional.** Keep existing HTML scenes in HyperFrames. Try Remotion first on a title or chart that needs many variants from structured data. Use the same recording, shot IDs and review process for both so the director can judge the edit in context.

Folio’s [MIT license](../LICENSE) covers Folio. Check [Remotion’s license options](https://www.remotion.dev/docs/license/faq) for the intended use. HyperFrames publishes its [engine under Apache 2.0](https://github.com/heygen-com/hyperframes). Its Studio and hosted services are separate offerings. This comparison covers documented capabilities, without ranking speed, cost or output quality.

## HyperFrames as a backend

**Available in Studio and the workflow CLI.** Choose HyperFrames for a [wheel scene in Folio Studio](studio.md#switch-and-compare-scene-renderers) or supply a timed HTML project to a workflow. The [visual adapter](../adapters/visual.mjs) copies declared assets, substitutes shot timing and cue tokens into the HTML and runs a local HyperFrames executable. Folio checks the returned picture against the expected timing. The edit stage adds the recording and captions. The adapter uses a full render. HyperFrames Studio’s editing queue, SDK and history stay in HyperFrames.

In the [renderer example](../examples/renderers/workflow.json), “Room test.” starts at 0.25 s. At 24 fps the HTML light switches on at frame 6. A separate Blender scene starts a slider on the same cue. Delay the recording **and its alignment** by 0.25 s and both actions move six frames later. The [integration test](../tests/performance-handoff.test.mjs) decodes both alternate cuts and checks the sound, picture and captions. It exercises the installed renderers. It does not combine the scenes or transcribe a new take.

With [both tools configured](renderers.md#run-a-renderer-workflow), run the examples from the checkout.

```sh
w=examples/renderers/workflow.json
node src/cli.mjs workflow run "$w" --stage html-cut
node src/cli.mjs workflow run "$w" --stage blender-cut
```

## Remotion as a backend

**Working today with a separate installation.** The [Remotion adapter](renderers.md#set-up-remotion) stages the React entry point and declared assets. It passes the same props, including Folio’s resolved shot clock, to [`selectComposition()`](https://www.remotion.dev/docs/renderer/select-composition) and [`renderMedia()`](https://www.remotion.dev/docs/renderer/render-media). It checks dimensions, timing and a silent picture before accepting the result. The artist keeps the React source. [Studio can compare the same scene across rendered cuts](studio.md#switch-and-compare-scene-renderers), including a native and a React version. Playback in Folio uses rendered movies. The Remotion Player and hosted rendering services remain separate.

The [React example](../examples/renderers/remotion.json) and HTML example illuminate the same contact for 12 frames. The [test](../tests/remotion.test.mjs) checks each decoded frame and the timing of the caption.

| At 24 fps | Interval covering frames 6 through 17 |
| --- | --- |
| Folio cue boundaries | Start 6, stop before 18 |
| [HyperFrames 0.9.97 frame window](https://github.com/heygen-com/hyperframes/blob/v0.9.97/packages/producer/src/services/render/frameWindow.ts#L4-L47) | 0.25 s to 0.75 s, end excluded |
| [Remotion render range](https://www.remotion.dev/docs/renderer/render-media#framerange) | `[6, 17]`, both endpoints included |

These are equivalent time windows. Both adapters render the full shot. Folio supplies the cue within it. Neither adapter requests a partial export.

## What would prove the next step?

Consider a map film with a rendered mountain pass, a title and recorded narration. Keep the title separate from the landscape. Then ask for three independent revisions.

| Request | Source to reopen | What to check |
| --- | --- | --- |
| Lift a label | The named HTML element or React prop | Keep the landscape render, verify new bounds and compare neighboring text. |
| Move behind a ridge | The original camera and geometry | Rebuild visibility and any labels projected from 3D coordinates. |
| Replace a word | The voice take and timing data | Check captions, dependent actions and notes near the changed interval. |

Folio can already track declared stage dependencies, source references and review notes. A stronger cross-tool workflow would bind each use of a scene to its source revision, object ID and local time range, then verify what stayed unchanged. **Automatic object selection from a pin and selective undo across arbitrary renderer projects remain future work.**

[Production and tool choices](production.md) · [Renderer setup](renderers.md) · [Studio roadmap](studio-roadmap.md)
