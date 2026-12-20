<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/folio-ivory.svg">
    <img src="assets/brand/folio-ink.svg" width="196" height="52" alt="Folio">
  </picture>
</h1>

Folio is an open-source video production studio that runs on your computer. Plan a series, direct a shot, render a cut, collect feedback on the exact frame and export a local delivery package. Work in the browser or use the command line to inspect and edit the same project files.

You choose who does each job. A creator can write the story, ask an agent to research it and hand individual shots to an animator. Reuse stages and brand rules across a series. A new take can move a camera cue. A changed source can reopen a script review.

[Documentation](docs/README.md) · [What's changed](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

![The Visual ideas stage in Folio Studio with a wheel sketch, the production stages and a handoff panel](docs/diagrams/studio.png)

## Local setup

Use Node.js 22 or newer, Python 3.9 or newer and FFmpeg with `ffmpeg`, `ffprobe`, libx264 and AAC. Use a browser with H.264 and AAC playback for Studio and Review Desk. The demo includes a recording and needs no model account, API key or voice download.

```sh
git clone https://github.com/akshanshbhatt/folio.git
cd folio
npm ci
node src/cli.mjs --help
```

Run the examples from the checkout. The manuals use `folio` as shorthand for `node src/cli.mjs`. Optional renderers, speech tools and model adapters have their own [setup guides](docs/README.md).

## Open a production project

[Folio Studio](docs/studio.md) keeps multiple videos, sketches, stage and scene revisions, feedback and release plans in a folder you choose. Try a narrated, captioned shot with its own Review Desk.

```sh
node src/cli.mjs studio demo .folio/studio-demo
node src/cli.mjs studio serve .folio/studio-demo --open
```

Run the first command once in a fresh folder. Use the second to reopen it. Open **One turn, zero distance → Final review → Open Review Desk**. Pause on a frame, pin a detail and add a note. **Submit review** saves the round locally, even while the agent is offline. The [demo revision exercise](docs/studio.md#try-a-real-revision) takes one specific request through a local re-render. General creative revisions require a person or a compatible command you supply.

In **Assembly**, [render the demo](docs/studio.md#render-and-deliver-the-demo) as a master. Open **Release** to copy a local delivery package. Render only trusted channels and bundles because they can run code. The demo keeps its shot proof label. Delivery never uploads or publishes the video.

The [project queue](docs/studio.md#set-priorities-and-reorder-jobs) runs one browser job at a time across videos. Drag a waiting render or delivery to change its priority and position in one move, or use the priority selector and arrow buttons. You can also pause, resume, cancel and retry work.

When a video performs better than usual, mark it as a [Standout](docs/studio.md#mark-standout-videos). Add observations and compare recurring tags across your strongest videos by format.

The CLI also supports rendering, delivery, [project settings](docs/studio.md#manage-projects-from-the-cli), [search and revision comparison](docs/studio.md#search-and-compare). [Studio roadmap](docs/studio-roadmap.md)

Keep real productions outside the source checkout. The example uses the ignored `.folio/` folder. A project can contain private scripts, review comments, recordings and source paths. Review what an adapter receives before connecting a paid or remote service.

## Make your first video with an existing subscription

Use ChatGPT or Claude to edit a short interview, then render the MP4, captions and cover locally. The guide includes a ready-to-send brief, browser and signed-in CLI instructions, and a prompt for creators who want their assistant to operate Folio for them. [Follow the subscription walkthrough](docs/subscriptions.md)

## Direct and render motion graphics

Start with an editable scene, a recording or a geographic question. Animate named objects against exact speech cues, draw a measured route, or coordinate a camera and a mechanical assembly. A person or a text model can revise one track while the other tracks retain their timing. The local renderer evaluates the scene at each output frame. The same scene can supply a plate to a larger Folio edit with footage, narration and captions.

```sh
node src/cli.mjs motion init .folio/my-film --template motion
node src/cli.mjs motion build .folio/my-film --out renders/my-film
```

Use `--template map` for an editable regional atlas, or add `--style engraved` for etched coastlines and land hatching. Both starters default to 1080p60. Use `--fps 120` on the build for high-refresh delivery. The manuals cover human and model handoffs, directed motion, geographic sources, specialist renderers, and review of the encoded result. Two independent ChatGPT skill packages include their own renderer and examples. [Motion studio](docs/motion-studio.md) · [Map studio](docs/map-studio.md) · [ChatGPT installation and usage](docs/chatgpt-video-skills.md) · [Research and component catalog](docs/motion-references.md)

## Try a production

After [local setup](#local-setup), try the workflow engine with an interview. The interview and history examples run locally with the included material.

```sh
node src/cli.mjs workflow graph examples/studio-session/workflow.json
node src/cli.mjs workflow run examples/studio-session/workflow.json
```

The first run locates a selected passage in the session notes and pauses for the story editor. Submit the supplied edit or change it yourself. The next run cuts the recording, preserves the guest's pause and the two knocks inside it, makes captions and artwork, then waits for review.

```sh
node src/cli.mjs workflow override examples/studio-session/workflow.json --stage story --file examples/studio-session/editorial/story.json
node src/cli.mjs workflow run examples/studio-session/workflow.json
```

Open the movie and cover at the paths in the output. The [interview walkthrough](examples/studio-session/README.md) shows how to approve and export the cut and its editable sources.

## Choose a starting point

| What you have | What you can try |
| --- | --- |
| An idea and a preferred set of tools | [Design a workflow from a brief](docs/workflow-design.md). Supply a human proposal or have your own writer propose stages. Inspect the generated graph before running it. |
| A research question | [Run a history desk](docs/research.md). Discover sources, locate passages and carry unresolved questions through review. [Build a 49-second film](docs/history-edition.md) from two catalog records, an original performance and a timed animation. |
| A recorded conversation | [Edit a two-speaker session](examples/studio-session/README.md). Select by source time, retain the actual sound, commission a cover independently and deliver a reviewable cut. |
| A script and a performance | [Direct a shot by phrase](docs/cue-direction.md). Pan to an object, zoom during the move, reveal a measurement on the next line or keyframe a custom rig property with a Bézier curve. Replacing the take retimes the picture. |
| A 3D scene, web composition or generated clip | [Render with HyperFrames or Blender, or import media](docs/renderers.md). Two native scenes share one measured performance and export voiced cuts with captions. |
| Two or more episodes with shared props, voices or story history | [Run the two-episode animated pilot](examples/kitchen-series/README.md). Trace the camera, preserve a silent reaction and preview a prop redesign across working and released shots. |
| Picture lock and separate sound stems | [Mix dialogue, effects and music in stereo](docs/sound-mix.md). Place or fade a recording at a sample-accurate time, retain the picture and check loudness after AAC encoding. |
| A rendered cut ready for human feedback | [Open the Interactive Review Desk](docs/interactive-review.md). Pin a single frame, select a freeform or rectangular area, mark timeline or audio ranges and hand a revision round to an editor or configured worker. |
| A channel with a visual identity | [Author a channel and reusable components](docs/authoring.md), [record or synthesize narration](docs/voice.md), and [build a local viewing catalog](docs/catalog.md). |

## Who does the work?

![Folio production architecture showing creator, brand, owners, handoffs, picture, sound and delivery](docs/diagrams/production.svg)

[Current architecture and an example revision](docs/architecture.md) · [Recurring series, reusable assets and shot-level creative control](docs/series/README.md)

Every stage names its inputs, outputs and owner. Set a stage to `manual` to wait for a file, `command` to run a program, or `agent` to use a model-backed adapter. Each agent can have its own model, instructions and provider command. The included client supports Anthropic, Google Gemini and OpenAI. A producer can run a single branch, inspect its artifacts, request another pass, or take over a stage. A review gate belongs to the exact revision someone approved. Independent stages can share a brand file or opt out of it. [Workflow format and commands](docs/workflows.md) · [Set a model for each stage](docs/models.md)

For picture, choose how much control the source exposes. A native component can animate an individual object. An authored HTML composition or Blender scene can drive its own objects from Folio's resolved cue times. A supplied movie can be trimmed, edited and captioned. Its internal objects remain editable in the original tool. An exported clip from a video-generation service uses the media input. A direct service call requires a configured adapter. [Renderer contracts](docs/renderers.md)

The CLI, [project workspace](docs/studio.md) and [Interactive Review Desk](docs/interactive-review.md) run locally. The architecture describes where a full graphical timeline, multi-user collaborative review, multitrack editor interchange and hosted workers would attach. The default workflows run without model credentials.

## Develop

```sh
npm test
node src/cli.mjs workflow --help
node src/cli.mjs validate rolling-wheel
node src/cli.mjs proof rolling-wheel --shot fixed-axle --recordings channels/starter/reference-takes --subs both
```

The proof renders a complete voiced shot from the bundled reference take. Install the optional local voice with `python3 tools/setup_voice.py` before rendering the full starter with synthesized narration. See [Contributing](CONTRIBUTING.md) for test dependencies, focused checks and the contribution process.

The software is available under the [MIT license](LICENSE). See the [asset notices](NOTICE.md) for bundled typefaces and sample media.
