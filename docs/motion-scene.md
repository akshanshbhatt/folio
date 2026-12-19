# Native motion scenes

A motion scene is an editable JSON description of a full-frame vector composition. A person, a coding assistant, or any model capable of returning text can author the same file. Rendering uses the installed Node canvas and FFmpeg. The renderer samples the scene on an absolute clock, so seeking, rerendering a proof and changing the export cadence keep the same choreography.

## First frame to finished plate

From the Folio checkout, save this scene as `pulse.json`. The composition is 1080p landscape. The dot departs, overshoots the centre, settles and holds. The halo remains behind the dot because the array is painted in order.

```json
{
  "version": 1, "width": 1920, "height": 1080, "duration": 2.4,
  "background": "#102a32", "palette": {"accent": "#ffbf82", "ring": "#438080"},
  "cues": {"arrival": 1.55},
  "layers": [
    {"id":"target","type":"circle","x":960,"y":540,"radius":96,"stroke":"$ring","strokeWidth":4,"fill":null},
    {"id":"signal","type":"circle","y":540,"radius":42,"fill":"$accent",
     "x":[{"at":0.1,"value":330},{"at":{"cue":"arrival"},"value":960,
           "ease":{"type":"spring","frequency":1.4,"damping":0.61}}]}
  ]
}
```

```sh
npm ci
node src/cli.mjs motion check pulse.json
node src/cli.mjs motion still pulse.json --at 0.65 --width 720 --out frame.png
node src/cli.mjs motion render pulse.json --width 640 --out proof.mp4
node src/cli.mjs motion inspect pulse.json --id signal --from 0.1 --to 2 --every 2
node src/cli.mjs motion render pulse.json --out master.mp4
```

The default uses the authored artboard and 60 fps. To target high-refresh playback, set `fps: 120` in the scene or pass `--fps 120`. The latter samples twice as many distinct instants as a 60 fps render. A still object can legitimately occupy identical frames. One frame is buffered for encoding at a time. A group fading through another group can require one additional temporary surface per nested transparency level. A small proof with the final cadence is useful when inspecting acceleration. An explicitly requested lower fps reduces rendering time. Export duration is `ceil(duration × fps) / fps`. Frame 0 is at zero and the last frame is one frame interval before the end of the encoded plate. To display a settled pose, land early enough for it to be visible. For a looping scene, make the pose and velocity at the cycle boundary continuous and omit a duplicated final frame.

The H.264 MP4 is an opaque, square-pixel BT.709 YUV420P picture plate. A transparent background renders over black in MP4. A PNG proof keeps alpha. Encode with installed FFmpeg including libx264 and ffprobe. Use [Folio sound mixing](sound-mix.md) for aligned narration, score and effects. For interactive browser animation, a Blender scene or previously rendered source footage, see [visual renderer adapters](renderers.md).

## Scene and clock

The [JSON Schema](../schemas/motion-scene.schema.json) can constrain a model's response or provide editor completions. `motion check` additionally loads the assets and resolves the actual keyframe times, font files and referenced symbols. Scene methods reject unknown drawing properties to expose a guessed API during preflight.

| Field | Meaning |
| --- | --- |
| `version` | Set to integer 1. An optional `$schema` string is ignored by the renderer. |
| `width`, `height` | Design dimensions in pixels. Use even dimensions for delivery. Supported design dimensions are 2–16,384. The output width must be even. A width override preserves proportions with the output height rounded to the nearest even pixel. |
| `duration`, `fps` | Positive seconds and optional integer frame rate from 1 to 240. Default 60. Encoder throughput depends on the installed machine and artwork. |
| `background`, `palette` | Default background `#101820`. Use a paint or null. Name solid colours in a palette for reuse. |
| `fonts` | Map a font-family name to the relative path of a local font. DM Sans ships with Folio. For other repeatable typography, include a font you can redistribute. An unregistered family uses system font lookup and can vary across machines. |
| `cues`, `timing`, `narration` | Named seconds or measured speech anchors. Timing may be inline or a relative JSON filename. |
| `camera` | Animated camera centre x/y, zoom and rotation in degrees. Defaults are the centre of the artboard, zoom 1 and rotation 0. Positive camera rotation rolls the view counterclockwise on screen. Zoom interpolates in log space, so the midpoint of 1× to 4× under linear timing is 2×. |
| `layers`, `symbols` | An ordered nonempty array of layers, and optional name-to-layer definitions for reusable components. |

Numeric properties accept a number or an array of keyframes. Each key has `at` and `value`, and may supply `ease`. Times can be absolute seconds or `{"cue":"arrive","offset":-0.12}`. Offsets are in seconds. Resolved times must fall in the scene and increase strictly; revise timing before rendering when retiming speech changes the order. The first value holds before the first key and the final value holds afterward.

The ease on the **destination** key governs the incoming segment. Supported values are `linear`, `smooth`, `smoother` (default), `out-cubic`, `hold`, four CSS cubic Bézier coordinates, or `{"type":"spring","frequency":2.5,"damping":0.7}`. Bézier x controls stay in [0,1]; y controls may overshoot. Spring frequency is cycles per second and damping is a ratio. Values below 1 can ring, 1 is critically damped, and larger values are overdamped. The analytical response eases its remaining displacement to zero over the final fifth of the interval so an authored end pose lands cleanly. Use `hold` on the arriving key for a cut at that key. Opacity and trim saturate at [0,1] even if the easing overshoots. Widths and radii saturate at zero. Translation and rotation remain free to overshoot.

For example, a sound editor may provide:

```json
{"words":[{"text":"The","start":0.12,"end":0.23},{"text":"valve","start":0.25,"end":0.52},
          {"text":"opens.","start":0.54,"end":0.92}],"marks":[{"id":"latch","start":1.45,"end":1.51}]}
```

Save that as `performance.json`. Set `"narration":"The valve opens."`, `"timing":"performance.json"` and `"cues":{"move":{"quote":"valve"},"click":{"mark":"latch","edge":"end"}}`. A graphic can anticipate `move` by 100 ms with `{"at":{"cue":"move","offset":-0.1},"value":1}`. The engine reuses Folio's measured quote resolver. Use the exact spoken punctuation and case for the quote. If a phrase appears twice, set its 1-based `occurrence`. The measured text must cover the narration, with word or phrase boundaries for that exact quote. When alignment is unavailable, a human can place a named mark at the observed time. A cue derived from words is only as accurate as the supplied recording alignment. [Narration cue reference](cue-direction.md)

## Layers, transforms and artwork

IDs may contain letters, digits, underscores and hyphens. Unnamed layers use their sibling index. `inspect` reports slash-separated paths, e.g. `arm/tip`; the summary from `check` lists them. Later siblings paint above earlier siblings.

| Layer | Geometry and paint |
| --- | --- |
| `group` | `children` is an array of layers in the group's coordinate system. Opacity and blend composite the group as a unit so overlapping children dim together. |
| `instance` | `symbol` references a layer in `symbols`. Each instance has its own transform and can stagger the symbol with `delay` in seconds. A symbol can reference another symbol. Cycles raise an error. |
| `rect` | Local top-left at 0,0. `width` and `height` required. `radius` rounds the corners. |
| `circle` | Local centre at 0,0 and a required `radius`. Stretch via scaleX/scaleY for an ellipse. |
| `path` | SVG path `d` or a `file` containing only the path data. Uses compound paths, cubic curves and holes. Default `fillRule` is `evenodd`; `nonzero` is also available. |
| `line` | `points` is a list of at least two [x,y] points. Strokes have round joins/caps. Add a closed path with `Z` for controlled polygon outlines. |
| `image` | `file` is a local image. It paints from the top-left at native dimensions, with optional animated `width` and `height`. Supply matching aspect ratios to avoid stretching. |
| `text` | `text`, fontSize (36), fontFamily (DM Sans), fontWeight (500), lineHeight (1.18 times font size). `align` is left/center/right and `baseline` is alphabetic/top/middle/bottom. Supply line breaks as newlines. Local origin is the chosen horizontal anchor and baseline. A stroke paints first to give visible letterforms a halo. |

Shapes and text accept `fill`, `stroke` and `strokeWidth`. Shapes other than lines default to a white fill, and lines default to a white stroke. Use null to omit a paint. `trim` on a line/path reveals the stroke from 0 to 1 along its length. A filled path always keeps its complete fill, so set `fill:null` for a writing-on effect. Use a separate layer per branch for independent reveals. A solid paint is a hex string (#RGB, #RGBA, #RRGGBB or #RRGGBBAA), `transparent`, or a palette name prefixed with `$`. Linear gradients use local design coordinates.

```json
{"type":"linear","from":[0,0],"to":[300,140],"stops":[[0,"#ffffff"],[0.6,"#c2d2dc"],[1,"$accent"]]}
```

Each layer supports x/y, scale (uniform), scaleX/scaleY, rotate (degrees clockwise in screen coordinates), pivotX/pivotY, and opacity. The transform first puts the layer's pivot at x/y in its parent, then rotates and scales around it. A local `clip` SVG path masks the drawing and its descendants. `blend` accepts source-over, multiply, screen, overlay, lighten, darken, difference or lighter. Positive `delay` shifts a subtree's entire local clock later; negative values advance it. Optional `in` and `out` are local times or cue anchors with an inclusive start and exclusive end. Add a root `space:"screen"` for fixed overlays. A world root with `screenSize:true` follows its world anchor while its art and local offsets retain screen size and orientation. Shape `nonScalingStroke:true` holds line width in design-screen pixels under uniform camera zoom. Under nonuniform scaling the stroke compensation uses the geometric mean scale.

For limited animation, set `"poseFps":15` on a layer or group. Its pose tracks and children hold the sample at the start of each 1/15-second interval, measured from local zero after the layer delay. The layer's own visibility bounds still use its incoming clock, while a child inherits the held parent clock. A 60 fps output shows four frames of each 15 fps pose. The world camera, other layers and a smooth ancestor transform retain their original cadence. Cadences without an integer ratio produce alternating hold lengths. An independently animated element belongs outside the held subtree.

For a drawable component and its second delayed appearance:

```json
{
  "version":1,"width":640,"height":360,"duration":2.8,
  "symbols":{"station":{"id":"pin","type":"group","children":[
    {"type":"circle","radius":10,"fill":"#ffffff"},
    {"type":"circle","radius":[{"at":0,"value":12},{"at":0.7,"value":28}],"stroke":"#8dc8d1","strokeWidth":2,"fill":null}
  ]}},
  "layers":[{"id":"first","type":"instance","symbol":"station","x":220,"y":180},
            {"id":"second","type":"instance","symbol":"station","x":420,"y":180,"delay":0.25}]
}
```

For object movement along a curved route, add this field to the moving layer. `progress` controls distance traversed along the guide, so linear progress gives approximately constant travel speed even when authored control points are uneven. Set `orient:true` for an object such as an arrow that follows the tangent. The guide is evaluated in the parent coordinate system, added to x/y. Each additional cubic segment uses three more points (two controls and the endpoint). `curve:"polyline"` joins waypoints directly.

```json
{"follow":{"curve":"cubic","points":[[0,0],[50,-80],[190,-80],[240,0]],"orient":true,
           "progress":[{"at":0.12,"value":0},{"at":1.45,"value":1,"ease":"smoother"}]}}
```

## Review, integration and limits

`check` reports the resolved anchor times, output dimensions, cadence and actual frame count. `still` samples any time from zero up to, and excluding, duration. `inspect` draws the actual transform tree and reports a layer's origin in artboard screen pixels, effective opacity, scale, and finite-difference speed over the requested frame step. A layer outside its visibility interval is marked hidden. Occlusion by another object and legibility of colour or text require picture review. Seek to the first motion, the fastest displacement, the largest overshoot and the settled state. Step by one frame to inspect a stutter and play at delivery cadence to judge timing. A correctly encoded 120 fps file can still contain poor choreography.

For shots beyond a single plate use Folio's existing workflow to join authored stages, accept manual recordings and produce an edit. This native backend supports numerical tracks, vector/raster composition and a planar camera. Use a physics-capable adapter for rigid bodies, a narration stage for speech and the map compiler for geographic projection. Stage external sources as local files. Existing adapter workflows can replace a plate with an imported movie, HyperFrames composition, or a Blender render. Keep the chosen coordinate space and motion timing attached to the plate. A fast camera over a small raster will expose its resolution. Change to vector data, enlarge the original source, or adjust the camera when this happens.

### Use a native scene in a workflow

A command stage can run `folio-visual native` or `node adapters/visual.mjs native` with `inputs.scene` and `outputs.video`. Set `inputs.cues` and `settings.shot` to use an upstream resolved shot. The selected timeline owns the plate duration and fps. Its action IDs become scene anchors such as `{"cue":"pulse"}` and `{"cue":"pulse.end"}`. An authored cue of the same name must agree with the timeline. Tracks still need to fit the new duration when the take changes. A standalone scene without a cue sheet uses its own duration, fps and named cues.

For scene-relative files, declare each as an input and map the role to the authored name, for example `"settings":{"assets":{"texture":"art/metal.png","words":"timing.json"}}`. The workflow snapshots and fingerprints those inputs. Use a declared role for each font or asset. The standalone adapter takes the same JSON request with `--request FILE.json`.

```sh
node src/cli.mjs workflow run examples/renderers/workflow.json --stage native-cut
node src/cli.mjs workflow export examples/renderers/workflow.json --stage native-cut --dir native-delivery
```

The included graph resolves a recorded phrase, moves a signal along a rail, and combines picture, the supplied performance and a VTT caption sidecar. Export into a new directory. [Source scene](../examples/renderers/contacts.motion.json) · [Shared renderer workflow](../examples/renderers/workflow.json)

Geometry and type are sampled at the requested output resolution with antialiasing and no inter-frame blending. Start with an inspectable low-resolution proof, then evaluate a final-resolution detail frame before a long master render. This renderer outputs each delivered frame directly and stores no PNG sequence. Processing time increases with pixel count, frame count, compound geometry and isolated group area. If render time or memory is tight, lower proof width first, limit full-screen transparency nesting and simplify geometry at the scale where the viewer sees it. Choose a lower final rate or resolution explicitly when your delivery calls for it.
