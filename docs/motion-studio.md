# Motion studio

Folio lets a director, animator or text model deliver editable scenes through the same CLI. The scene defines what moves, where a movement starts and what it responds to. A deterministic compositor samples those instructions at the requested cadence. The project holds creative direction and sound separately. You can perform, draw or replace any of them yourself.

## Set up locally

From the Folio checkout, install Node 22+, Python 3.9+ for skill packaging, FFmpeg and FFprobe on PATH. FFmpeg needs libx264, AAC, PNG and the standard audio/video filters. Run `npm ci` to install the locked Canvas, D3 and browser automation libraries. The native studio then renders offline. The optional browser and 3D lanes have their own setup. [Renderer setup](renderers.md) · [Anatomy Reveal setup](anatomy-reveal.md)

If `folio` is unavailable on PATH, use `node src/cli.mjs` in its place throughout this guide.

```sh
node src/cli.mjs motion init my-dial --template motion
node src/cli.mjs motion build my-dial --out renders/dial
node src/cli.mjs motion build my-dial --out renders/dial-120 --fps 120
```

Open `film.mp4`, then the twelve-frame `contact-sheet.png`. `review.json` reports the decoded dimensions, presentation clock, movement in the directed intervals, sustained holds and input hashes. `manifest.json` identifies the files in that export. Keep the editable project folder. Rebuilding into an intact Folio delivery replaces it after the new one passes. An altered delivery or unrelated directory needs a new output path. If a process was killed, confirm that the build has exited before removing that destination's `.folio-lock` directory.

To install the two local agent skills, run `python3 tools/motion-skills.py install`. Add `--dest /path/to/agent/skills` to choose another agent's discovery directory. Add `--bin-dir /path/on/PATH` to make `folio` available outside the checkout. These are links into this checkout, so keep it in place. For a plain chat, send the model the brief packet instead. ChatGPT also has [two self-contained video skills](chatgpt-video-skills.md).

For Claude Code on the same workstation, run `python3 tools/motion-skills.py install --dest ~/.claude/skills`. In a local session, invoke `/folio-motion-studio` or `/folio-map-studio` and describe a film. In Codex, request the installed skill by name. For example, “Use folio-motion-studio to show a dial clicking one notch. Let me approve the pose at contact before rendering the full shot.” Your signed-in coding assistant can write the source and run the local renderer. [Claude Code personal skills](https://code.claude.com/docs/en/skills) · [Subscription walkthrough](subscriptions.md)

## Choose the film’s appearance

Give the brief an actual material, lighting reference or channel color specification. For a filmed instrument, identify which parts are bare steel, painted metal or rubber, where the strongest reflection falls, and how an index mark can be seen against the bezel. Keep lighting and surface texture tied to the object as parts move. For a recorded interface, use the product's own controls and colors. Select an accent when it identifies the action or a measurable variable. In the built-in rotary dial, the housing is graphite, the steel highlights are neutral, the index is white, and the background is a plain studio sweep. The cartography starter has a separate chart palette.

Every paint in the generated motion starter, including gradient stops, points to a named role in `scene.json.palette`. You can amend that object by hand. To start several productions with the same colors, pass a flat JSON object to `init --palette`. The following example changes the sweep and the index marking.

```sh
printf '%s\n' '{"surface":"#eeeeee","index":"#eeb600"}' > product-colors.json
folio motion init lens-study --palette product-colors.json
```

When a channel already has a Folio `brand.json`, pass its path to `--brand`. Theme paper, ink, muted, line and accent set the motion starter's surface, ink, annotation, rule and index colors respectively. Optional `--palette` values take precedence. The other motion roles control the graphite, polished steel, recesses, highlights and engravings. Initialization copies the resolved palette into the scene. A staged project renders offline after its source brand file moves. To give a model a color-only edit, run `folio motion direct lens-study --focus /palette`. Preserve the substance of an approved production when reviewing a color revision. [Map color roles](map-studio.md#map-colors)

## Choose a production path

| Material | Direction and configuration |
| --- | --- |
| Motion study, typography, UI, diagram or character gesture | [Twelve animation principles](motion-recipes/principles.md) and [native scene API](motion-scene.md) |
| Product launch built around an actual interaction | [Product action, reading hold, sound and delivery](motion-recipes/launch.md) |
| Physical object to take apart and reassemble | [Pinned Anatomy Reveal project, interactive figure and high-FPS export](anatomy-reveal.md) |
| Time-locked film, periodic loop or music-led beat | [Loop and film direction](motion-recipes/loops.md) |
| A team choosing its animation stack | [Studio components](motion-recipes/studio-tools.md) and [specialist GPU, rigging and audio tools](motion-recipes/specialists.md) |
| A region, route or distribution | [Separate cartography setup and configuration](map-studio.md) |

Use `folio motion --help`, `folio motion help-scene`, `folio motion guide` or `folio motion tools` without loading the drawing library. A successful lookup confirms that the guide is available. Check the local drawing tools before running a writer or building a scene.

`folio motion tools` lists each upstream project in the supplied catalogs and the Anatomy skill. `folio motion tools sound --json` filters entries. The inventory distinguishes native adapters, trusted external commands, imported artwork and authoring aids. Each entry links to its upstream and a suitable handoff. Install only the software required by the chosen shot. A third-party skill's installation instructions and software license belong to that project. [Seven-source research handbook](motion-references.md)

## Make a model or person the director

1. Edit `brief.md` in the initialized project. Specify the viewer's opening image and what changes by the end. Give the reference one job, such as the wrist motion, the acceleration into a landing or the look of the metal. Name the actions, audible events, evidence and parts a revision must preserve. Define a camera subject, framing and hold time in seconds. A small model can direct one change at a time.
2. Edit `scene.json` directly or use `folio motion direct my-dial --out brief-packet.json`. Give the packet to a model in the interface you already use. It contains the brief, scene, format and render checks. Imported assets and recordings stay local. The packet does include the scene and selected brief text. Ask for one JSON object. Save it as `answer.json`, then run:

   ```sh
   folio motion direct my-dial --reply answer.json --out candidate.json
   folio motion build my-dial --source candidate.json --out renders/candidate
   ```

   The reply can replace a full scene, or contain `{"edits":[{"path":"/cues/first","value":3.28}]}` to replace an existing value. Arrays or entire groups can be replaced at their own JSON Pointer. An empty edit list preserves the scene. The candidate must validate against actual local inputs and is written alongside the current source. Use a fresh candidate name for each take. To adopt one for subsequent direction, change `project.json`'s `source` field.
3. For focused changes, pass the same scope to both packet creation and import. Example: `folio motion direct my-dial --focus /cues --out cue-brief.json`, then `folio motion direct my-dial --focus /cues --reply updated.json --out timing-pass.json`. This sends only the selected subtree, timebase, brief and review context. Supply the aesthetic or technical reference separately when it matters. Scoped replies can change only existing paths inside the specified subtree.
4. A model on a command line accepts the same packet on stdin and writes one JSON object to stdout. Save this `writer.json` in the **Folio checkout root** for a local Ollama server. Replace the model value with one already installed. The worker makes one request to localhost. `FOLIO_OLLAMA_URL` can select another loopback host port or endpoint.

   ```json
   {"model":"your-installed-model","command":["node","tools/motion-local-model.mjs"],"timeoutMs":250000}
   ```

   ```sh
   folio motion direct my-dial --focus /cues --writer writer.json --out local-pass.json
   ```

   To use an API-backed model, change the command array to `["node","tools/workflow/model.mjs","anthropic","--max-output-tokens","8192"]`, or choose `google` or `openai`. Provide that provider's model ID and environment credentials. Commands resolve relative to the writer config. Other runtimes can supply an executable implementing the same stdin/stdout protocol. The visual engine runs identically with a hand-authored scene and no model connection. [Model configuration](models.md) · [Subscription and manual-file workflows](subscriptions.md)

## Direct a shot

Place important objects in named groups and repeated parts in symbols. Put the object being manipulated, its immediate response and any reflection or follow-through on separately editable tracks. Stage the dominant action first. Give an important word time to be read at the final viewing size. Reveal material, mechanism or evidence when it changes the viewer's understanding. A master can include sustained stillness.

Record timing in seconds or resolve a measured spoken phrase, cue or music event onto that same clock. At 60 fps an event 18 frames after contact is 0.30 s. At 120 fps it is 36 frames later. Keep that interval in seconds unless the artist explicitly wants a stepped cadence. Stage a small counter-move before an impulse. Follow a curved guide if the object's path curves. Use a critically damped or slightly underdamped movement for a returning mechanism, with overshoot chosen for the material. The native scene guide specifies spring frequency and damping, Bézier easing, constant-distance path travel, transforms, blending, text halos, masks, camera and named cue syntax. [Scene specification](motion-scene.md) · [JSON Schema](../schemas/motion-scene.schema.json)

```sh
folio motion check my-dial/scene.json
folio motion still my-dial/scene.json --at 3.31 --out contact.png
folio motion inspect my-dial/scene.json --id instrument/cam --from 2.6 --to 3.6 --every 3
```

For a finished recording, set `project.json.audio` to a project-relative audio file. The build starts it at scene time zero and encodes stereo AAC at 48 kHz. Preserve any desired initial silence in the recording. Extend the composition to include the recording's tail, or explicitly choose `audioTrim: true`. Optional `accents` reference a named scene cue and specify a short synthesized strike with `hz`, `level` and `duration` in seconds. For orchestration, stereo stems, overlapping voices or rights-managed sound, use [Folio's sound mixer](sound-mix.md). For narration word-follow and subtitles use [timed captions](word-captions.md). The motion build outputs a picture and any configured mix. Caption burning and subtitle files belong to the larger edit.

## Choose the highest useful quality the machine can finish

The starters default to 1920 × 1080, native 60 fps, H.264 CRF 16, BT.709 and a readable final hold. Width and cadence are independent. Request 120 fps for rapid parallax, long camera glides or fine mechanism travel, and check playback on the target display. The renderer computes each sample anew. A film authored on twos or a hold can intentionally contain identical frames. For high-resolution detail, prepare vectors or source imagery large enough for the closest crop. A larger output cannot restore missing source detail.

- **Small laptop or short execution window.** Inspect boundary frames and proof the full shot at `--width 640` or `960`. Keep final cadence during motion evaluation. Reduce a user's proof to `--fps 30` when the timing budget calls for it. The next master command still uses its original source dimensions and cadence.
- **Local CPU master.** Render the expensive interval first using stills or the standalone scene workflow. The renderer streams frames to FFmpeg under backpressure. Each extra temporal sample, pixel and simultaneous encoder has a cost. One 1920 × 1080 RGBA frame is about 8 MB before intermediates. Doubling both dimensions multiplies the work per frame by four. Doubling FPS doubles the frames. Judge smoothness on moving edges and readability at a phone-sized preview. If one part strains the machine, lower proof resolution, simplify geometry, or render it separately as a plate before lowering master quality.
- **GPU or specialist shot.** Use authored HTML/HyperFrames, Blender, Remotion or a native specialist as appropriate. Seek the external scene by absolute time or pass an identical measured timeline. Preserve editable rigs, native assets, frame range, seeds, license notes and tool version. Render reusable plates once, then import them. Film, footage, and externally produced assets can join the same Folio graph. [Adapters and actual tested backends](renderers.md)
- **Limited model context.** Separate reading, direction, motion programming and visual review. Pass named layers, frames, measured timing and the specific problem to each stage. Render pixels with the computer. Use images/short clips for a model that can inspect them, and exact traits such as position, velocity, coverage or occlusion for one that cannot. A timeout or invalid model reply leaves the accepted source in place.

Watch transitions at 1×, inspect the anticipation, apex, contact and settle at native cadence, and compare the contact sheet at the target display size. For a music-led shot, anchor to the onset in the decoded sound rather than the beginning of its file. Inspect each seam and read the smallest label in the actual export. [Technical review](motion-review.md) · [Review principles and source examples](motion-references.md)
