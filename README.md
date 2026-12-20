<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/folio-ivory.svg">
    <img src="assets/brand/folio-ink.svg" width="196" height="52" alt="Folio">
  </picture>
</h1>

**Folio is an open-source video studio that runs on your computer.** Sketch a shot, time the camera move to a line of narration and pin feedback to the exact frame. The browser and the CLI work on the same project files.

[Run the demo](#local-setup) · [Explore examples](#choose-a-starting-point) · [Documentation](docs/README.md) · [Changelog](CHANGELOG.md)

![Folio Studio’s Visual ideas board. A director and animator discuss when to zoom in on the wheel’s contact point.](docs/diagrams/studio-storyboard.png)

## Local setup

You’ll need Git, Node.js 22+, Python 3.9+, FFmpeg with `ffprobe`, libx264 and AAC, and a browser that plays H.264 and AAC. The demo includes a recorded voice and runs without API keys.

```sh
git clone https://github.com/akshanshbhatt/folio.git
cd folio
npm ci
node src/cli.mjs studio demo .folio/studio-demo
node src/cli.mjs studio serve .folio/studio-demo --open
```

To reopen the project, run just the last command. In the guides, `folio` stands for `node src/cli.mjs`.

1. Open **One turn, zero distance → Visual ideas**. The sketch predicts where a dot on the rim lands after one turn.
2. Go to **Final review → Open Review Desk**. Pause when **0 cm** appears, [pin the measurement](docs/interactive-review.md) and enter **Hold the ending one second longer.**
3. Choose **Add note**, then **Submit review**. Folio saves the round locally, even if the agent is offline. [Run the demo worker](docs/studio.md#run-the-demo-worker) to make that one change and compare both cuts.

[Render a master and deliver it locally](docs/studio.md#render-and-deliver-the-demo) when you’re ready. The demo keeps its shot proof label. Delivery creates a folder on disk and never publishes the video.

## Who does the work?

You choose an owner for each [workflow stage](docs/workflows.md). A person can supply a file, a local command can build it, or a [configured agent](docs/models.md) can take that step.

In the [interview example](examples/studio-session/README.md), the host asks why the guest kept a take. “Listen to the space after the knock,” the guest says. Trim the pause between the guest’s lines and both knocks disappear.

![The interview edit keeps both knocks between 1.40 and 8.52 seconds. You or an agent select the passage, local tools build the cut and cover, and you approve that version.](docs/diagrams/interview-edit.svg)

The example uses a supplied edit. You can [ask ChatGPT or Claude to propose another](docs/subscriptions.md). Folio cuts the original audio, times the captions and draws the cover from the recording. Approval applies to the exact revision you reviewed.

## Choose a starting point

| I want to… | Start here |
| --- | --- |
| Manage a channel | [Projects and videos](docs/studio.md) · [Render queue](docs/studio.md#set-priorities-and-reorder-jobs) · [Standouts](docs/studio.md#mark-standout-videos) |
| Develop a story | [Research desk](docs/research.md) · [History film](docs/history-edition.md) · [Workflow from a brief](docs/workflow-design.md) |
| Animate a shot | [Motion graphics](docs/motion-studio.md) · [Maps](docs/map-studio.md) · [Camera cues](docs/cue-direction.md) |
| Bring in existing work | [Blender, HyperFrames and footage](docs/renderers.md) · [Voice](docs/voice.md) · [Stereo mix](docs/sound-mix.md) |
| Revise a cut | [Review your own MP4](docs/interactive-review.md#review-your-own-mp4) · [Compare revisions](docs/studio.md#search-and-compare) |
| Make a series | [Two-episode pilot](examples/kitchen-series/README.md) · [Reusable assets](docs/series/README.md) · [Offline catalog](docs/catalog.md) |

Keep private productions outside the checkout. Workflows and renderers can execute local code, so run only sources you trust. Check what files an adapter sends before connecting a remote service.

## Develop

Run `npm test` from the checkout. [Contributing](CONTRIBUTING.md) covers local proofs, optional renderers and focused tests. See the [architecture](docs/architecture.md) for how revisions work and the [roadmap](docs/studio-roadmap.md) for future plans.

[MIT license](LICENSE) · [Asset notices](NOTICE.md)
