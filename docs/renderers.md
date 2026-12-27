# External visual renderers

Folio can send an authored scene to Remotion, HyperFrames or Blender and use its rendered MP4 as the picture in a narrated shot. The native vector renderer shares that same shot clock. An import adapter accepts a local movie or still from a camera, drawing program, or video generator. Folio can also use a compatible local media file directly in a `media` shot.

[Compare four wheel renders in Studio](studio.md#compare-the-four-wheels) · [Compare Folio, Remotion and HyperFrames](renderer-comparison.md) · [Choose models, voice, sound and picture tools separately](production.md#choose-a-backend)

## Run a renderer workflow

The example lights a contact in HTML and moves a mechanical slider in Blender. Its timing stage resolves a phrase in the supplied performance against its alignment. The native example draws a signal moving along a rail. All three renderers read that one shot clock. The [Remotion workflow](#set-up-remotion) reads the same performance in a separate run. The final edit stages combine the selected picture with the performance and captions. From the repository root, run the stage you want.

```sh
node src/cli.mjs workflow run examples/renderers/workflow.json --stage native-cut
node src/cli.mjs workflow run examples/renderers/workflow.json --stage html-cut
node src/cli.mjs workflow run examples/renderers/workflow.json --stage blender-cut
node src/cli.mjs workflow run examples/renderers/workflow.json --stage extract
node src/cli.mjs workflow status examples/renderers/workflow.json
```

The `contacts` and `slider` stages report their silent plates at `stages[].artifacts.video.path`. The finished cuts expose the voiced film under `artifacts.movie` alongside captions and timing. The `extract` stage demonstrates a trim of the HTML plate. Running the workflow without `--stage` builds all cuts. The example's relative adapter command assumes the repository layout. In your own workflow, use the installed `folio-visual` executable or an executable path appropriate for your checkout. [Example workflow](../examples/renderers/workflow.json)

All adapters use FFmpeg and FFprobe on the local PATH. Install the optional tool for the scenes you produce.

| Scene | Local renderer | Adapter command |
| --- | --- | --- |
| [Native vector scene](motion-scene.md#use-a-native-scene-in-a-workflow) | Folio with its installed Node dependencies | `folio-visual native` |
| React composition | [Remotion](#set-up-remotion) with React and a local browser | `folio-visual remotion` |
| HTML composition | HyperFrames CLI and its supported headless Chromium runtime | `folio-visual hyperframes` |
| Blender project or scene-building script | Blender executable | `folio-visual blender` |
| Existing movie or still image | FFmpeg | `folio-visual import` |

The integration tests have run with HyperFrames **0.9.97** and Blender versions **4.5.11 LTS** and **5.3.1**. To pin the HTML renderer locally, install `hyperframes@0.9.97` in your tool directory and set `FOLIO_HYPERFRAMES_BIN` to its executable. `FOLIO_BLENDER_BIN` can point at the binary inside an installed Blender app. You can also specify `settings.executable` for either renderer. Each call runs a local CLI. Use local composition assets to keep the render self-contained. The example needs no account, remote script, or stock image. [HyperFrames CLI](https://hyperframes.heygen.com/packages/cli) · [Blender background rendering](https://docs.blender.org/manual/en/latest/advanced/command_line/render.html)

For the [HyperFrames Workshop proof](look-proof.md#inspect-the-vertical-shot), set `FOLIO_HYPERFRAMES_BIN` and `HYPERFRAMES_BROWSER_PATH` to the absolute paths of the installed CLI and headless browser. The [HTML composition](../examples/looks/workshop.html) reads the staged layout, marker and typeface. You can verify this path independently of Remotion.

## Recover from a stalled scene render

Suppose Studio is rendering the [wheel](studio.md#compare-the-four-wheels) with Blender. You press **Cancel** while Blender is drawing. Studio checks for pause and cancellation before launching an external scene and again when the adapter returns. Wait for the job status before starting another render. Leave temporary output alone during a pause. Folio rejects a plate changed while the job was parked.

Each Remotion, HyperFrames or Blender scene in a Folio render has one hour to finish and a combined 32 MiB limit on standard output and error. If the adapter times out, exceeds that limit or fails, Folio rejects the plate even if the tool wrote a playable movie. The active cut stays in place. Check the local tool, scene complexity and logging before [retrying the job](studio.md#recover-from-changes-or-failure). Standalone adapter invocations and workflow commands have separate execution paths.

On macOS and Linux, Folio stops the adapter’s process group on failure. On cancellation or timeout, Remotion and HyperFrames have up to three seconds to close their browsers before Folio forces the group to stop. On Windows it stops the direct child. If the host cannot confirm cleanup, the adapter keeps the original failure and adds a warning to check local processes. Check for tools that launched separately or survived a host crash before retrying. Stopping local processes cannot undo a request a remote service already accepted.

## Set up Remotion

Remotion is optional. The [React example](../examples/renderers/remotion.json) runs separately so the original workflow still works with its existing tools. The following commands install a matching set of packages and the Remotion browser outside the Folio checkout. For an existing installation, point `FOLIO_REMOTION_ROOT` at the directory containing its `node_modules` instead.

```sh
export FOLIO_REMOTION_ROOT="$HOME/.local/share/folio/remotion"
mkdir -p "$FOLIO_REMOTION_ROOT"
(
  cd "$FOLIO_REMOTION_ROOT" &&
  npm init -y &&
  npm install --save-exact remotion@4.0.550 @remotion/renderer@4.0.550 @remotion/bundler@4.0.550 react@19 react-dom@19 &&
  node -e "require('@remotion/renderer').ensureBrowser().then(console.log)"
)
```

The adapter checks the configured root first. Without that variable it uses a checkout installation if present, then the default directory above. It never installs packages or a browser during a render. To choose an existing compatible browser, set `FOLIO_REMOTION_BROWSER_BIN` to its executable. Use only trusted code and assets. An entry point can import code and request network resources.

Check [Remotion’s license](https://www.remotion.dev/docs/license/faq) for your use. Supply a key when applicable through `REMOTION_PRIVATE_LICENSE_KEY` in the operator’s environment. Keep it out of project files. The adapter uses production mode by default. The following [development render](https://www.remotion.dev/docs/telemetry) uses the supplied recording and writes a local MP4, captions and timeline.

```sh
FOLIO_REMOTION_TEST=1 node src/cli.mjs workflow run examples/renderers/remotion.json --stage remotion-cut
```

Find the voiced movie in the last stage’s `artifacts.movie.path`. The [React contact](../examples/renderers/pulse.jsx) lights up on frames 6 through 17 at 24 fps, just like the [HTML version](../examples/renderers/pulse.html). Run `node --test tests/remotion.test.mjs` with `FOLIO_REMOTION_ROOT` set to exercise the optional integration.

For the [Remotion Workshop proof](look-proof.md#prove-the-wide-shot), the [React composition](../examples/looks/workshop.jsx) receives the planned layout as props. Check the label, marker and leader on every decoded frame or [compare the same shot across both renderers](look-proof.md#check-the-same-shot-with-both-tools).

### Pass a React composition to a stage

| Field | Value |
| --- | --- |
| `inputs.composition` | A trusted `.jsx`, `.tsx`, `.js` or `.ts` entry calling `registerRoot()`. Folio stages it as `index` with the original extension. |
| `settings.compositionId` | The exact registered composition ID. |
| `inputs.props` | Optional JSON object file. Folio reserves the top-level `folio` property. |
| `inputs.cues`, `settings.shot` | A timeline and the ID of one shot. Required to synchronize the composition with that take. |
| `settings.assets` | Map declared input roles to relative destinations. For example, map a stylesheet to `art/style.css` for a relative import or an image to `public/photo.png` for `staticFile('photo.png')`. |
| `settings.width`, `settings.height`, `settings.fps` | Optional expected dimensions in even pixels and expected frame rate. The shot clock takes precedence and conflicting rates fail. |
| `outputs.video` | A new MP4 path. The adapter mutes composition audio. Mix sound in the edit stage. |

The composition receives the supplied props plus `folio`. With cues this includes `id`, `fps`, `frames`, `duration`, `startFrame`, `objects` and `actions`. Width, height and motion settings are included when supplied. Use [calculateMetadata](https://www.remotion.dev/docs/calculate-metadata) to set `durationInFrames`, frame rate and dimensions. Use `useCurrentFrame()` to evaluate actions in shot-local frames, including `startFrame` and excluding `endFrame`.

The adapter checks composition metadata before rendering and verifies the encoded stream afterward. A missing runtime, wrong composition or timing mismatch fails the stage. Fix the issue and run it again. Bump the workflow owner’s `version` when changing the installed toolchain so the workflow refreshes its cached output.

## Use an adapter on its own

A workflow command passes a JSON request over stdin. From a terminal, `--request` reads that same object from a file. Paths in that file resolve relative to the file. For example, place this request beside `pulse.html` and `timing.json`.

```json
{
  "inputs": {"composition": "pulse.html", "cues": "timing.json"},
  "outputs": {"video": "plates/contacts.mp4"},
  "settings": {"shot": "contacts"}
}
```

```sh
folio-visual hyperframes --request contacts-request.json
```

In a checkout you can substitute `node adapters/visual.mjs` for `folio-visual`. The adapters inspect the returned stream before publishing. An existing standalone output is preserved. Workflow runs use fresh output paths for new revisions.

## Hand off measured action times

Pass a Folio `timeline.json` as `inputs.cues`. Set `settings.shot` to the shot ID when the timeline contains multiple shots. The standalone request uses a small resolved fixture. The workflow instead compiles the timing from `performance.wav`, `alignment.json` and `direction.json`. A proof rendered from a recording supplies the same interface. New speech can change the resolved times; list the timeline as an input to make the workflow rebuild its visual. The output must match the shot's total frame count and duration.

In a HyperFrames composition, numeric tokens bind named actions to native clip timing or to your own local animation code.

| Token | Value |
| --- | --- |
| `{{shot.duration}}`, `{{shot.fps}}`, `{{shot.frames}}` | Shot duration in seconds, frame rate, frame count |
| `{{shot.motionStart}}`, `{{shot.motion}}` | Start and length of the object motion in seconds, supplied by Studio for scene renders. A standalone timing file must supply these fields if used. |
| `{{cue.pulse.start}}`, `{{cue.pulse.end}}` | Shot-relative seconds for the action named `pulse` |
| `{{cue.pulse.duration}}`, `{{cue.pulse.remaining}}` | Action duration, or time from action start through shot end |
| `{{cue.pulse.startFrame}}`, `{{cue.pulse.endFrame}}` | Zero-based shot-relative frame boundaries |

The example turns on a light for the cue interval. On its 24 fps clock, frame 5 shows the unlit contact, frames 6 through 17 show orange, and frame 18 returns to the unlit state. Plain HyperFrames HTML works without a timeline. Local images, scripts, CSS and nested compositions can be declared as input roles and mapped to the paths your HTML uses, for example `"inputs":{"composition":"demo.html","texture":"swatch.png"}` with `"settings":{"assets":{"texture":"images/swatch.png"}}`. The adapter stages only the declared files. [HTML scene](../examples/renderers/pulse.html) · [Timing fixture](../examples/renderers/timing.json)

For Blender, provide `inputs.scene` as a packed `.blend` or a trusted scene-building `.py`. A script can read the selected shot from the path in `FOLIO_CUES_FILE`. The Studio [wheel script](../channels/starter/components/fixed-axle.py) uses `motionStart` and `motion` for the turn, then reveals the measurement on the `read-zero` cue. Add `scene.frame_start` to the zero-based cue frame before keyframing a Blender property. The example reads the numeric `position` property and its destination from the `slide` cue and uses native Blender interpolation between those positions. The slider also works with a `slide` cue alone. [Check the decoded motion](blender-qualification.md) on your host. The adapter preserves the scene's camera, render settings, frame range and frame rate, renders a temporary PNG sequence, and encodes a silent H.264 MP4. Each numbered frame is included. For unpacked images and other dependencies, use the same role-to-path mapping and preserve their relative paths. [Blender scene](../examples/renderers/slider.py)

The common handoff carries timing, object definitions and action data. The external scene defines appearance, camera behavior and interpolation. A flattened MP4 contains the resulting pixels. To change the motion or a camera inside that image, edit the external scene and render it again. Folio can still composite, position, caption and narrate the resulting plate.

## Bring your own generated media

Export the asset from the service or tool you use, then declare it as a workflow input. An import stage normalizes the picture to H.264, discards its audio, and optionally trims it. A still image needs a positive duration. Use `settings.start` and `settings.duration` in seconds and an optional numeric `settings.fps`.

```json
{
  "inputs": {"media": "owned-footage.mov"},
  "outputs": {"video": "plates/trim.mp4"},
  "settings": {"start": 1.5, "duration": 2}
}
```

This integration starts at the exported file. Keep the original generator project or request wherever you manage its regeneration. Place the chosen plate in your channel and credit the actual source and rights in the media shot.

```json
{
  "component": "media",
  "params": {
    "file": "media/contacts.mp4",
    "credit": "Your studio",
    "rights": "Original local composition"
  }
}
```

The episode's `refs` document the factual claim. A complete export packages the media input and source credits. Keep the renderer project and workflow alongside your channel if you want collaborators to reopen the 3D scene or HTML composition.

To run the optional integration tests, set `FOLIO_HYPERFRAMES_BIN` and `FOLIO_BLENDER_BIN`, then run `node --test tests/adapters.test.mjs tests/performance-handoff.test.mjs`. The tests inspect frames on both sides of the HTML cue and locate the moving slider in a decoded render of a saved Blender file.

The [performance handoff test](../tests/performance-handoff.test.mjs) runs both final edits twice. The second recording has a quarter-second of additional silence before the same line. At 24 fps the HTML light moves from frames 6–17 to 12–23. The Blender slider follows the same trajectory six frames later. The test decodes the pictures and compares each delivered audio track to the selected source samples.
