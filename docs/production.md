# How Folio runs a production

A creator has a week to make the next episode. The writer changes a line, a voice actor records it again, and a camera move in Blender now lands too early. Who needs the new take? Which shots can stay as they are? Which cut did the producer see?

**Folio keeps the answers with the production.** Each stage names the files it depends on. A revised take can move a camera cue, update the captions and leave an unrelated shot alone. Keep the series and change the tool or contributor for a single job.

[Choose a backend](#choose-a-backend) · [Follow a handoff](#follow-a-handoff) · [Trace an exception](#trace-an-exception) · [Compare Remotion and HyperFrames](renderer-comparison.md)

![Folio production routing. A brief leads to a shot plan and an owner for each stage. Recordings, text-to-speech services or open-source voice models supply narration. Assembly brings the script, sound and pictures together for review, revision and local delivery.](diagrams/production-routing.svg)

Solid lines show paths Folio ships, including adapters that need a separate installation or account. The dashed line shows examples that need an export or code of your own. This is a production plan across Folio’s tools. The Studio render button runs the [Folio pipeline](studio.md#render-from-saved-stages) with the [selected renderer for each scene](studio.md#switch-and-compare-scene-renderers).

## Choose a backend

**Ownership and execution are separate choices.** An editor can direct a Blender shot. An agent can write its scene script. Blender renders the frames. Switching the writer’s language model leaves the renderer and narrator alone unless their inputs change.

Free and paid tools, open-source projects and proprietary services can participate wherever they allow a compatible handoff. Each supplier sets its own terms and fees. A tool that only exports a movie can still contribute a shot. Automating it requires a usable command or API and an adapter.

### Direction and models

Take the job of writing a scene. **Writer** is the role. **Claude Code** is one possible assistant. For an automated writing stage, **Anthropic** is one possible API provider and **Claude** is a model family. Calling the API and handing a file to an assistant are independent ways to do the work.

| Decision | Available today | What crosses the boundary |
| --- | --- | --- |
| Who owns the job? | [Workflow owners](workflows.md#declare-inputs-owners-and-outputs) are `manual`, `command` or `agent`. | A person supplies an artifact, or a trusted executable reads a request and writes named outputs. |
| Which assistant operates Folio? | Give a capable assistant such as Codex, Claude Code or Antigravity the [project instructions and CLI](studio.md#project-files-and-handoff). A [manual chat exchange](subscriptions.md) works too. | The assistant needs access to the files or the material you choose to share. A contributor label cannot contact a chat session. |
| Which model writes or reasons? | The [optional model client](models.md) calls OpenAI, Anthropic or Google Gemini. A [local model example](../examples/kitchen-series/agent-owner.json) uses a separate Ollama command. | Choose a model and settings per stage. The adapter chooses the input material it submits. A local workflow can still call a paid remote API. |

### Sound

| Job | Available today | What comes back |
| --- | --- | --- |
| Bring a voice take | Record a performance or export speech from any model or editor as a [WAV](voice.md#use-recorded-takes). | A file per shot. Studio also needs aligned text spans. |
| Generate narration from the script | Use an [open-source voice model](voice.md#install-the-local-voice) or a text-to-speech (TTS) service. Choose a [compatible speech worker](voice.md#connect-a-speech-worker) with `--voice-worker`. The [ElevenLabs adapter](voice.md#connect-elevenlabs) is one example. | The worker writes a 24 kHz mono PCM16 WAV for each request. A model or service without a compatible worker needs a custom one or a WAV export. |
| Time words and captions | Supply a [timed transcript](voice.md#use-recorded-takes) from a person or an external transcription tool. | Folio splits a continuous take against the script. [Spans, words and marks](cue-direction.md) can drive captions and visual cues. |
| Add music, ambience or effects | Supply separate tracks from a recorder, audio editor or generator. Use a custom command for direct generation. | Individual source files. Keep the credits and usage rights with them. |
| Mix the soundtrack | A [mix sheet](sound-mix.md) sets placement, fades and gain. | Folio mixes stereo audio against a locked picture and checks the encoded result. |

### Picture

| Job | Connection | What stays editable |
| --- | --- | --- |
| Motion graphics, maps, diagrams | **Built in.** [Folio scenes](motion-studio.md), [maps](map-studio.md) and authored browser components. | Local scene data, named objects, camera tracks and cues. |
| 3D scenes | **Bundled adapter.** [Blender](renderers.md#hand-off-measured-action-times) runs separately on a trusted scene or script. | The Blender source owns geometry, animation and lighting. The script can read Folio’s cue file. |
| Timed HTML | **Bundled adapter.** The [HyperFrames CLI](renderers.md#run-a-renderer-workflow) renders HTML with declared assets. | The HTML project owns its elements. Folio can supply numeric cue times and frame boundaries. |
| React compositions | **Bundled adapter.** The [Remotion adapter](renderers.md#set-up-remotion) renders a named composition with input props and measured cues. | Keep JSX, assets and input props in the Remotion project. |
| Browser 3D | **Authored code or file.** A [Three.js](https://github.com/mrdoob/three.js) scene could run inside a [local web component](../src/webplate.mjs) with bundled dependencies and a time-driven `drawPlate()`, or supply a rendered clip. | Your scene code owns the camera and materials. The local web renderer blocks HTTP and HTTPS requests. |
| Mathematical animation | **File or custom command.** Render a [Manim scene](https://docs.manim.community/en/stable/tutorials/quickstart.html) separately. | Keep the Python scene and data beside the render. |
| Shot from a generator, editor or camera | **Import.** Supply a compatible [movie or still](renderers.md#bring-your-own-generated-media). Direct service calls need your own adapter. | Keep prompts, model settings, original assets and project files where possible. A movie alone exposes pixels. |

There is no dedicated Three.js or Manim adapter in this checkout. The visual import adapter makes a **silent** picture for assembly. To review an already mixed movie, [register the MP4](studio.md#bring-in-an-existing-workflow-or-render) directly. A scene manifest adds source links and stable scene IDs.

## Follow a handoff

Folio has two ways to organize work. In Studio, a contributor gets a specific assignment and can read the rest of the video. In a workflow, you choose which inputs travel to each stage.

![Two separate examples. Studio sends the Small experiments brief and video history with a fixed-axle scene assignment. The Window Seat workflow sends a shared story to an animator and a mixer, whose pictures and audio meet at the cut.](diagrams/stage-handoffs.svg)

**Studio** groups videos in a project folder. The project holds the brief, audience, identity, compute limits and preferences. Each video owns its script, scene revisions, discussion, assets and review rounds.

Shared defaults belong to a project or channel. For example, one video can set a different accent color in its [Visual ideas configuration](studio.md#stage-fields-the-renderer-reads). One shot can [change the speaking speed](voice.md). Neither edit changes the channel defaults or a sibling video.

After [creating the demo](../README.md#local-setup), inspect the opening scene.

```sh
node src/cli.mjs studio context .folio/studio-demo rolling-wheel --target scene/fixed-axle
```

1. The response includes the current video’s stages and review history. In the fresh demo, the scene assignment starts at revision 1 and depends on Visual ideas revision 1. A recipient can read the broader video context even when assigned one scene.
2. Choose the contributor explicitly with `--agent` or inherit the previous author of that target, then the video preference, then the project preference. The label describes intent. You still choose how to run the work.
3. Read the discussion and [save against the supplied base](studio.md#project-files-and-handoff). A conflicting save requires fresh context. A new revision preserves the prior one. A different contributor can now inspect the result and continue.

**Workflows** run a declared set of dependencies. In the [kitchen example](../examples/kitchen-series/workflow-flashback.json), the writer supplies `story.json`. The animator consumes it to make two picture files. The mixer consumes the same story to make `mix.wav`. A cover stage uses the first shot. The cut stage combines these outputs. Local commands play the roles in this example.

A [command or agent](workflows.md#connect-a-program-or-agent) receives a JSON request on standard input with its purpose, input snapshots, output paths, model and settings. A stage can bind a particular episode, shot and role through `seriesContext`. Its request then points to the resolved decisions in `inputs.seriesContext` and selected assets under `seriesRoot`. The full brand file defaults off for these stages. Explicit inputs still travel. Local commands run with your permissions. Review the files before granting access.

Agents exchange work through **declared files**. Their chat histories stay separate. [Re-running](workflows.md#resume-revise-and-review) reuses current results and follows changed dependencies. Approvals attach to specific revisions. To cross into Studio, [import an accepted text output or register a cut](studio.md#bring-in-an-existing-workflow-or-render). Studio does not automatically run a series workflow on save.

## Trace an exception

In *Window Seat*, the channel uses 24 fps. The series usually frames both characters together. This episode skips its opening hook and holds on Kit’s reaction for eight seconds. Then the camera returns to the usual wide view.

![Window Seat. The channel sets 24 fps, the series prefers wide shots, the season explores repairs and this episode skips its hook. A scene locks the doorway camera and a shot raises Kit’s eyebrow. The next scene returns to wide.](diagrams/scene-context.svg)

The top row gives one example per scope. These are different decisions. For any **one key and recipient**, Folio reads channel → series → season → episode → scene → shot. The narrowest applicable value wins unless an earlier choice is locked. Omit a key to inherit it. A lock rejects a conflicting override. The [script’s omitted hook](../examples/kitchen-series/flashback.json) is a separate beat decision.

- **Writer** sees the season’s repair theme and this episode’s opening decision.
- **Animator** gets the camera, pose and the right drawing of the mug. The chip and repair follow story time, even when episodes air out of order.
- **Mixer** gets the room recording and a silent-dialogue instruction for the reaction. The next scene permits dialogue again. The actual soundtrack uses room tone in both shots.

Inspect both camera decisions in the checkout. The first names the animatic and records the displaced wide view. The second inherits the original series choice.

```sh
s=examples/kitchen-series/series.json
node src/cli.mjs series why "$s" --episode flashback --role animator --shot doorway-hold --key camera
node src/cli.mjs series why "$s" --episode flashback --role animator --shot return-wide --key camera
node src/cli.mjs series inspect "$s" --episode flashback --role mixer --shot doorway-hold
```

[Inspect role-specific files](series/commands.md#give-the-right-material-to-a-stage) · [Trace a prop change](series/commands.md#review-a-redesign) · [Run the two episodes](../examples/kitchen-series/README.md)

## Close the review loop

A reviewer pins a frame or marks an interval in [Review Desk](interactive-review.md). **Submit review** saves the round locally. A person can take the notes. With [Stage agents](agent-handoff.md), Codex and Antigravity can each propose edits for their assigned notes and Studio can apply them to one review copy. A running [Studio worker](studio.md#review-worker-contract) can also send the active version, video context, round and outstanding note IDs to a configured command. The command returns a fresh MP4 and a reply per note. Folio registers the cut and the reviewer approves or reopens each item. The demo worker handles one specific timing request.

A scene ID helps follow a note into a new cut. A pin alone cannot tell which Blender object, HTML element or React prop produced a pixel. Keep the editable source and check the revised shot.

Finish the artwork, captions, credits and metadata before [local delivery](studio.md#delivery-checks). Studio packages a current Studio master and reports unresolved review items as warnings. A workflow can instead require an approval before [export](workflows.md). Publication remains a human decision outside Folio.
