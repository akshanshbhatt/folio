# Choosing a specialist for a shot

Choose a specialist when the shot requires a concrete capability such as joint deformation, depth occlusion, a fluid field or offline alignment. Name its incoming assets, editable output, rendered output and shared clock. That small contract lets another model or a human take the next job.

## Set up a reference and a tool comparison

From the Folio checkout, install the locked Node 22+ dependencies with `npm ci` and have FFmpeg and ffprobe on the path. This exercises the native reference and inspects three catalogue entries. It does not install the external programs.

```sh
node src/cli.mjs motion tools ThorVG
node src/cli.mjs motion tools Blender --json
node src/cli.mjs motion tools Vosk
node src/cli.mjs motion render examples/motion-studio/loop.json --width 320 --fps 120 --out rotor-specialist-reference.mp4
ffprobe -v error -select_streams v:0 -show_entries stream=width,height,avg_frame_rate,nb_frames -of json rotor-specialist-reference.mp4
```

The reference is a 320 × 180, 240-frame rotor. A shaft-mounted mark moves in a circle with constant angular velocity; the housing is stationary. A specialist reimplementation can be compared against a specific path, material silhouette and clock. [Editable motion reference](../../examples/motion-studio/loop.json)

## Match capability to handoff

| Requirement | Examples from the catalogue | What the next stage needs |
| --- | --- | --- |
| Reusable animated illustration or a mathematical construction | ThorVG for vector/Lottie rendering, Nemo for drawings/inbetweens, ManimGX for GPU-backed mathematical animation | Original vectors or editable project, named paths, coordinate system, timed plate, and alpha declaration. |
| Articulated characters, real shadows or occluded 3D parts | DragonBonesJS for a 2D skeleton, Blender for the rig and lighting, Three.js with N8AO for browser scenes and ambient occlusion | Rig units, constrained joints and rest transforms; camera and focal point; exact fps and baked clips or a plate. |
| Simulation, live data or a GPU field | openFrameworks, TiXL, ofxFlowTools | Fixed seed or baked cache, sample clock, simulation units and a deterministic frame export. |
| Transcription, sound design or post | Vosk, Elementary, Signalsmith Stretch, OpenFX Misc or Flowblade | Reviewed word intervals in seconds, uncompressed stems or effect passes, channel layout, sample rate and offsets. |
| Delivery or a fallback handoff | FFmpeg, `folio-visual import` | Decodable source movie, in/out, fps, agreed dimensions, original project and rights. |

Open `node src/cli.mjs motion tools NAME` for the real upstream entry and expected handoff. Pin the tested release in the producing stage. Confirm the target platform, license and render backend from that project's current documentation. Browser runtimes need an absolute-time seek or a cached clip to export repeatable frames; a browser preview alone establishes neither cadence nor frame count.

## Repeatable check

Render the same pose twice from cold starts and compare it. Check a second pose at the fastest part and seek backward once. For sound, verify the first audible transient against the action rather than assuming the stem starts at the effect onset. If the tool produces a flattened plate, preserve the editable source beside it for late camera or pose changes. If setup exceeds the shot budget, keep the stable native timing and ask the specialist only for the affected asset or pass. The full source guide gives all 21 entries with upstream links and the adjacent orchestration tools. [Verified specialist catalogue](../motion-references.md#6-specialty-tools-from-the-21-entry-catalogue) · [Machine-readable tool list](../motion-tools.json) · [Source article](https://x.com/renproton/status/2125715296845807846)
