# Choosing and connecting studio tools

Choose the owner and the output of a shot before choosing software. A designer can deliver SVG geometry, an author can supply a seekable HTML composition, and a director can supply a timed edit. The same downstream editor accepts the resulting plate and recording.

## Run a three-stage example

Use Node 22+, Python 3, FFmpeg and ffprobe with the Folio checkout. Run `npm ci` for a new checkout. The native route uses the installed project dependencies.

```sh
node src/cli.mjs motion tools HyperFrames
node src/cli.mjs workflow plan examples/renderers/workflow.json --stage native-cut
node src/cli.mjs workflow run examples/renderers/workflow.json --stage native-cut
node src/cli.mjs workflow export examples/renderers/workflow.json --stage native-cut --dir studio-cut
```

The timing stage measures a phrase in the recorded take. The `native` stage reads the selected shot and draws the moving meter. The `native-cut` stage edits it with the same take and captions. Each stage has an independently editable command and input file. An approved person can supply an existing plate through a manual owner or workflow override. [Workflow and overrides](../workflows.md) · [Worked graph](../../examples/renderers/workflow.json)

## Configure the handoff

| When the creator supplies | Choose | Contract to preserve |
| --- | --- | --- |
| A vector diagram with measured motion | Native scene JSON with `folio-visual native` | Artboard, local assets, chosen shot and cue names. |
| A working web UI or GSAP timeline | HyperFrames running the authored HTML | Stage CSS, fonts, scripts and images as referenced assets. Bind time to the shared shot clock. |
| A depth-dependent rig or physically occluded subject | Blender through the Blender adapter | Units, view, named controls, cue frames, camera and render settings. |
| A recorded or externally generated plate | OpenScreen or another capture/source tool, followed by `folio-visual import` | Source resolution, rights, in/out points, playback rate, and separately supplied audio. |

Set `owner.settings.shot` to the selected shot ID. Under `owner.settings.assets`, map declared input roles to the local filenames the renderer expects. To try the HTML implementation, install a compatible HyperFrames executable, configure `FOLIO_HYPERFRAMES_BIN`, and run the same graph with `--stage html-cut`. Optional tools have their own upstream dependencies and licenses. [Backend setup](../renderers.md)

## Repeatable check

Inspect `studio-cut/captions.vtt` and `studio-cut/timeline.json`. Play `studio-cut/native-cut.mp4`. The meter starts with the recorded phrase “Room test.” and finishes its traverse as directed. A replacement renderer passes when its plate shares the same frame count, coordinates and action times, and the final edit preserves the recording and captions. Use `node src/cli.mjs motion tools --json` to inspect each candidate's role, handoff, provenance and upstream entry.

The complete 18-entry shortlist covers authoring, capture, reusable motion, rendering, design critique, studio interfaces and delivery. [Full source guide](../motion-references.md#2-choosing-studio-components) · [Source shortlist](https://x.com/eluchocha/status/2125741618435101096)
