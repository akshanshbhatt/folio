<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/folio-ivory.svg">
    <img src="assets/brand/folio-ink.svg" width="196" height="52" alt="Folio">
  </picture>
</h1>

**Folio is an open-source studio for making videos across tools and episodes.** Keep the script, shot directions, recordings and review history in one local project. Choose who works on each stage and which tools they use.

[Run the demo](#local-setup) · [Choose your tools](#who-does-the-work) · [Examples](#choose-a-starting-point) · [Documentation](docs/README.md) · [Changelog](CHANGELOG.md)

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

To reopen the project, run just the last command. To work from another device, [pair a browser over Tailscale](docs/studio.md#use-studio-over-tailscale). In the guides, `folio` stands for `node src/cli.mjs`.

1. Open **One turn, zero distance → Visual ideas**. The sketch predicts where a dot on the rim lands after one turn.
2. Go to **Final review → Open Review Desk**. Pause when **0 cm** appears, [pin the measurement](docs/interactive-review.md) and enter **Hold the ending one second longer.**
3. Choose **Add note**, then **Submit review**. Folio saves the round locally, even if the agent is offline. [Run the demo worker](docs/studio.md#run-the-demo-worker) to make that one change and compare both cuts.

[Render a master and deliver it locally](docs/studio.md#render-and-deliver-the-demo) when you’re ready. The demo keeps its shot proof label. Delivery creates a folder on disk and never publishes the video.

## Who does the work?

You can write the script yourself, give one shot to an agent and record your own narration. When a line changes, a [measured cue](docs/renderers.md#hand-off-measured-action-times) can move an animation with the new take. The reviewer gets another cut and can check the exact frame.

![Folio brings writing, recorded or generated voices, sound mixing and picture renderers together for assembly, frame review and local delivery. The dashed line marks tools that require files or custom code.](docs/diagrams/production-routing.svg)

Folio ships workflow adapters for **Blender, HyperFrames and [Remotion](docs/renderers.md#set-up-remotion)**. For **Three.js or Manim**, bring rendered media or supply your own code. Free and paid tools can share a production. Each tool keeps its own project files and licensing terms.

[See the same wheel in four renderers, widescreen and vertical](docs/studio.md#compare-the-four-wheels) · [Tool connections](docs/production.md#choose-a-backend) · [How context travels](docs/production.md#follow-a-handoff) · [Folio vs. Remotion and HyperFrames](docs/renderer-comparison.md)

## Choose a starting point

| I want to… | Start here |
| --- | --- |
| Manage a channel | [Projects and videos](docs/studio.md) · [Render queue](docs/studio.md#set-priorities-and-reorder-jobs) · [Standouts](docs/studio.md#mark-standout-videos) |
| Develop a story | [Research desk](docs/research.md) · [History film](docs/history-edition.md) · [Workflow from a brief](docs/workflow-design.md) |
| Edit an interview | [See the edit](docs/architecture.md) · [Run it locally](examples/studio-session/README.md) · [Bring your own assistant](docs/subscriptions.md) |
| Animate a shot | [Motion graphics](docs/motion-studio.md) · [Maps](docs/map-studio.md) · [Camera cues](docs/cue-direction.md) |
| Bring in existing work | [Blender, HyperFrames, Remotion and footage](docs/renderers.md) · [Voice](docs/voice.md) · [Stereo mix](docs/sound-mix.md) |
| Assign agents by stage | [Use Codex or Antigravity for drafts and automatic review revisions](docs/agent-handoff.md) |
| Revise a cut | [Review your own MP4](docs/interactive-review.md#review-your-own-mp4) · [Compare revisions](docs/studio.md#search-and-compare) |
| Make a series | [Two-episode pilot](examples/kitchen-series/README.md) · [Reusable assets](docs/series/README.md) · [Offline catalog](docs/catalog.md) |

Keep private productions outside the checkout. Workflows and renderers can execute local code, so run only sources you trust. Check what files an adapter sends before connecting a remote service.

## Develop

Run `npm test` from the checkout. [Contributing](CONTRIBUTING.md) covers local proofs, optional renderers and focused tests. See the [architecture](docs/architecture.md) for how revisions work and the [roadmap](docs/studio-roadmap.md) for future plans.

[MIT license](LICENSE) · [Asset notices](NOTICE.md)
