# Motion direction and component handbook

Select components by the actual shot and available environment. The packaged Python path works offline. Other renderers described here are optional alternatives when available in the active workspace.

Use the [machine-readable tool catalogue](tool-catalog.json) to look up a component by task, runtime, or upstream repository. It lists optional handoffs; check the actual environment and ownable output before adopting one.

## 1. Directing movement with the twelve principles

Choose the format first. A UI insert needs a readable resting state, a logo sting needs a memorable change of shape, and a character needs convincing contact with its environment. Select a few principles for the hardest shot and give each a measurable consequence. The following exercises apply the classic principles discussed in the article to an original example, a hinged instrument case. [Motion principles article](https://x.com/cryptowluha/status/2125490835286278324)

| Principle | A decision an animator can test |
| --- | --- |
| Squash and stretch | Let the rubber foot flatten on impact. Compensate on its side axes so it appears to keep its volume. |
| Anticipation | Ease the clasp back slightly before it releases. |
| Staging | Light the clasp, hold the dial steady and keep the camera still through the release. |
| Straight-ahead and pose-to-pose | Key the shut, unlatched and open poses. Simulate the loose strap and cache its trajectory for seeking. |
| Follow-through and overlap | Let the lid reach its stop before the strap settles. Offset the rebound from the primary contact. |
| Slow in and slow out | Ease the case onto the table. Use constant speed when the shot is actually measuring a motor. |
| Arcs | Constrain the lid handle to its circular hinge path and show the hinge in frame. |
| Secondary action | A slight shift in the foam lining can support the main impact. |
| Timing | Give the loaded case more time to lift than the empty lid. |
| Exaggeration | Increase the small clasp's travel until the action reads on a phone. Document any departure from mechanical accuracy. |
| Solid drawing | Check the same depth, hinge axis and silhouette in the wide and insert shots. |
| Appeal | Choose a recognizable contour and a coherent material treatment that survive a thumbnail-size preview. |

For preproduction, name the viewer, the one change they should see, dimensions, runtime, ratio, usable assets, palette, fonts, shot clock, camera and the subject's final state. Break a sting into object, transformation and identity. For UI, stagger dependent elements in reading order. For characters, keep planted feet fixed during load-bearing poses. For a busy scene, hold a reliable visual anchor while the camera moves. A push, pull, track, orbit, whip, focus pull, match cut or static hold earns its place when it reveals something else about the subject.

Prototype the difficult few seconds. Run distinct passes for weight/contact, overlap and staging. Inspect consecutive frames around impact as well as a sparse film-wide contact sheet. Play at presentation speed, muted and at the intended display size. Reuse the measured movement and original assets when studying another creator. The article gives a starting brief for a square six-second logo transformation and compares browser-rendered motion with script-driven Blender. Its numerical settings are examples for specific materials and formats.

## 2. Choosing studio components

The 18-entry shortlist mixes rendering engines, applications, agent instructions and source-asset tools. These roles can be replaced independently. The attached clip tours the catalogue. [Original shortlist](https://x.com/eluchocha/status/2125741618435101096)

| Job | Upstream projects and their roles |
| --- | --- |
| Topic and launch development | [Huashu Motion](https://github.com/alchaincyf/huashu-motion) develops launch films and scores. [Anything2Explainer](https://github.com/Vincentwei1021/anything2explainer) authors narrated lessons with TTS, captions and chapters. |
| Demonstrations and continuity | [OpenScreen](https://github.com/getopenscreen/openscreen) records and edits screen demonstrations. [Onetake](https://github.com/feitangyuan/onetake) develops shots that share a continuous camera move. |
| Art direction and effects | [Lemo-Opuscar](https://github.com/lemomo-ai/lemo-opuscar) provides style studies and demonstrations. [EffectCraft](https://github.com/storytold/effectcraft) is a motion-graphics compositor. |
| Motion primitives | [GSAP](https://github.com/greensock/GSAP) schedules and seeks timed property changes. [Three.js](https://github.com/mrdoob/three.js) supplies 3D cameras, lighting and meshes for a browser scene. |
| Specialist asset creation | [MCP for Blender](https://github.com/ahujasid/mcp-for-blender) connects a compatible agent to a running Blender scene. [ComfyUI](https://github.com/Comfy-Org/ComfyUI) provides node graphs for generated media when the creative brief calls for it. |
| Compositions | [HyperFrames](https://github.com/heygen-com/hyperframes) renders HTML compositions. [Remotion](https://github.com/remotion-dev/remotion) authors video in React. [Remotion Skills](https://github.com/remotion-dev/skills) supplies agent-specific implementation guidance. |
| Design review | [Impeccable](https://github.com/pbakaus/impeccable) provides design critique and refinement. [Taste Skill](https://github.com/Leonxlnx/taste-skill) guides art direction and review. [Hallmark](https://github.com/Nutlope/hallmark) addresses formulaic UI/design choices. Each offers editorial advice to test against the actual film. |
| Studio and delivery | [Open Design](https://github.com/nexu-io/open-design) provides a visual authoring workspace. [FFmpeg](https://github.com/FFmpeg/FFmpeg) encodes, muxes and transforms media. |

## 3. Anatomy Reveal for physical subjects

The attached ten-second film shows a camera. The upstream scaffold demonstrates an 82-part espresso machine. A single geometric model supports a drag-and-inspect dissection page and an authored reveal film. A photo supplies proportions and visual detail. For named products, establish the exact variant, dimensions, materials, moving joints and internal assemblies from credible references. Mark inferred dimensions or an illustrative interior. [Ann Nguyen's post](https://x.com/ann_nnng/status/2125833816875123098) · [Author's skill and example](https://github.com/annnguyentt/anatomy-reveal-skill) · [TypingMind listing](https://www.typingmind.com/skills/annnguyentt-anatomy-reveal)

Build a shell from panels, group convex parts into assemblies and give each active feature its pivot, travel range and camera anchor. Preserve occlusion order as the assembly opens. The upstream kit uses directional tones and drawn outlines. Its shot rhythm combines an establishing turn, fast moves to macro details, a real control operating, a pullback, separation, inspection, reassembly and a final hold. Longer cuts can show additional mechanisms. Stretch the reading holds before stretching the whip. Check front, back, top, underside and side views, then collision-scan the animated separation. Inspect small labels at full speed and motion blur around rapid travel. [Upstream geometry, shot and look instructions](https://github.com/annnguyentt/anatomy-reveal-skill/tree/main/references)

To use that implementation, follow its scaffold and dependency versions. It requires Node, a Chromium-family browser, FFmpeg and ImageMagick 7. Its supplied film path has a 30 fps clock, four aspect ratios, a ten-second default and a configurable 3–60 second length. For a 60/120 fps variation, re-evaluate its geometry and blur samples at each new frame time and retest the duration, collision checks and final freeze. Upsampling an existing MP4 cannot establish the positions between its frames. Credit Ann Nguyen and preserve the MIT and underlying Anatomy kit notices when adapting upstream code. [Author's setup and license](https://github.com/annnguyentt/anatomy-reveal-skill)

## 4. Directing seekable films under a budget

The playbook's nine lessons cover model effort, quantified briefs, springs, motion-only defects, completion criteria, instructing the model, scripted Blender, team organization and cost. Its piano film uses a note schedule as the common input for characters, keys, cameras and sound. Other clips demonstrate different damping ratios, costumes on a recurring actor and events arriving on or off a metronome. Actual viewer readability depends on a performance and composition in motion. [Playbook and demonstrations](https://x.com/flxrnc/status/2120207374250049675)

Practical translation for a provider-independent production:

1. Cost the work in stages. Use an economical model or a human for rough layouts, then a stronger model only for the shot that needs it. Pin the selected provider/model when invoking metered jobs. Distinguish subscription entitlement, API charges, generation cost and local rendering time.
2. Write down the job of the shot and parameterize the details that affect it. Specify a safe area, hero width, focal distance, path, reading window and contact time. Retain room for art direction. Test the subject size after a vertical or square crop.
3. Use natural frequency and damping ratio for a spring. For a unit step starting at rest, an underdamped response may overshoot, a critically damped one returns without overshoot, and an overdamped one responds more slowly. Frequency changes how long the action lasts. Specify a settling tolerance. A damping ratio alone does not guarantee a fixed count of visible rebounds.
4. Let the renderer seek any time directly. Use a closed-form trajectory, seeded geometry or a cached simulation. Test a cold seek against sequential playback at the same time. Sample scene state and decoded pixels during planned motion. Record legitimate holds separately from freezes.
5. Record the timing/edit first. Music can supply note events, voice can supply aligned words, and recorded screen actions can supply a measured click. Preserve local-to-global time offsets. For constant tempo, frames per beat equal FPS × 60 / BPM. At changing tempo, integrate the tempo map or use note timestamps. Compare loop seam position, orientation, count, velocity and sound. Export frames zero through N−1.
6. Give the agent a short brief, explicit editorial scope, the deliverables and a definition of success. Preserve accepted states between changes. Give feedback with a shot, time, observed defect and a single change. Avoid large generic prompt rulebooks.
7. For recurring 3D subjects, share units, pivots, rest pose and attachment points between Blender and the GLB consumer. Put each attachment on a normalized control with limited travel. Review its closed and open states from several views. Focus the camera on the moving subject's depth.
8. Assign individual responsibilities for timing, look, geometry, motion and review when a team helps. Give an independent reviewer real film intervals and vary the test frames to discourage optimizing only the thumbnails. For a small machine, a single author and sequential independent checks can handle the same handoffs.
9. Benchmark representative geometry, cache assets, cap render workers and stream frames to the encoder. Check a still early and a moving interval before spending on a full render. Temporal blur costs approximately one scene evaluation per shutter sample. Use more samples only where motion benefits. Encode at the agreed frame rate and inspect integrated loudness and peak on the final AAC mix. Provider pricing and social-network upload limits change. Verify current terms for a job rather than budgeting from the post.

## 5. Launch films built from real product states

The concrete example uses a supplied report, an export action and a visibly finished file. Capture the opening state, action and outcome with a real product or an explicitly identified demonstration. Measure the fitted button location after cropping and layout. Assign global events for approach, press, acknowledgement, result and first fully readable frame. Store the incoming/outgoing transform and product state at cuts. Carry a card, cursor or highlighted control through the boundary intentionally. [Launch-film article](https://x.com/beamnxw/status/2108616740846420354)

For studying a reference, use roughly two overview samples per second to find the event, then examine consecutive source frames at the actual frame rate. Separate measured positions, visual estimates and design choices. Set a maximum line count and test the longest real headline with the loaded font. Track whose movement should own the eye. Keep a readable hold clear of trails. Pick stills for setup, evidence and payoff, inspect both neighboring transitions, and play the export at normal speed. Place a sound by the first audible transient even when there is leading silence. Retain editable stems, cue sheet, approved still or cover, brief, master and versioned sources. For a client job, agree rights, revision scope, deadlines and output variants. The example pilot price is the author's illustration. [Remotion timing](https://www.remotion.dev/docs/the-fundamentals) · [Still selection](https://www.remotion.dev/docs/cli/still) · [Sequence offsets](https://www.remotion.dev/docs/sequence)

## 6. Specialty tools from the 21-entry catalogue

Choose a tool for its input, output and host platform. A renderer can hand off a lossless image sequence, an audio stem, a transparent asset or a finished plate even when the authoring program is unavailable on the editing machine. The attached clip displays a catalogue of tools. Real-time previews, scripting APIs and reusable runtimes have different integration costs. [Original catalogue](https://x.com/renproton/status/2125715296845807846)

| Job | Upstream projects and their roles |
| --- | --- |
| Web composition and 2D | [Remotion](https://github.com/remotion-dev/remotion) for frame-indexed React, [Anime.js](https://github.com/juliangarnier/anime) for timelines and stagger, [PixiJS](https://github.com/pixijs/pixijs) for accelerated 2D, [GiveMotion](https://github.com/givemotion/givemotion) for HTML-to-video production. |
| Vector, drawing and scientific motion | [ManimGX](https://github.com/academa-labs/manimgx) for math/3D via a GPU-backed Python workflow, [Nemo](https://github.com/mysteropodes/nemo) for authored 2D drawings and inbetweens, [ThorVG](https://github.com/thorvg/thorvg) for native vector and Lottie rendering. |
| Procedural visuals | [openFrameworks](https://github.com/openframeworks/openFrameworks) for C++ creative coding, [TiXL](https://github.com/tixl3d/tixl) for real-time audiovisual graphs, [ofxFlowTools](https://github.com/moostrik/ofxFlowTools) for optical flow and GPU fluid fields. |
| Characters and 3D | [DragonBonesJS](https://github.com/DragonBones/DragonBonesJS) for 2D skeletal playback, [Blender](https://github.com/blender/blender) for models, rigs, scene lighting and rendering, [Polygonjs](https://github.com/polygonjs/polygonjs) for procedural WebGL graphs, [N8AO](https://github.com/N8python/n8ao) for ambient occlusion, [Three.js](https://github.com/mrdoob/three.js) for camera, lighting and meshes. |
| Post and sound | [OpenFX Misc](https://github.com/NatronGitHub/openfx-misc) for compatible compositing hosts, [Elementary](https://github.com/elemaudio/elementary) for synthesized tones and DSP, [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) for pitch/time processing, [Vosk](https://github.com/alphacep/vosk-api) for offline speech recognition. Review the actual alignment before using recognized words as graphic cues. |
| Editing and encoding | [Flowblade](https://github.com/jliljebl/flowblade) for multitrack finishing on Linux, [FFmpeg](https://github.com/FFmpeg/FFmpeg) for media conversion and delivery. |

### Other components mentioned in the long-form articles

- **Timing and shapes.** [Motion](https://motion.dev/), [Motion Canvas](https://motioncanvas.io/) and [Manim](https://www.manim.community/) offer different scene authoring models. [Rough.js](https://github.com/rough-stuff/rough), [Flubber](https://github.com/veltman/flubber) and [lottie-web](https://github.com/airbnb/lottie-web) cover hand-drawn lines, shape interpolation and vector playback.
- **3D and simulation.** [React Three Fiber](https://github.com/pmndrs/react-three-fiber) can host Three.js in React, with [react-postprocessing](https://github.com/pmndrs/react-postprocessing) for effects and [three.quarks](https://github.com/Alchemist0823/three.quarks) for particles. [Matter.js](https://github.com/liabru/matter-js) is an option for 2D rigid-body simulation and [tsParticles](https://github.com/tsparticles/tsparticles) for particle fields. Cache a simulation before random-access frame rendering.
- **Speech, music and inspection.** [WhisperX](https://github.com/m-bain/whisperX) and [faster-whisper](https://github.com/SYSTRAN/faster-whisper) can recover speech timing. [librosa](https://librosa.org/) helps locate musical events. [Tweakpane](https://github.com/cocopon/tweakpane) exposes artistic parameters. [Mediabunny](https://mediabunny.dev/) is a browser-side media I/O option.
- **Guidance and upstream examples.** [Motion Design Skill](https://github.com/LottieFiles/motion-design-skill), [GSAP Skills](https://github.com/greensock/gsap-skills) and [Blender Skills](https://github.com/EL4CTEO/blender-skills) can guide their corresponding tools. [motion2code](https://github.com/lovisdotio/motion2code) inspects reference motion, [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) supports browser inspection, and [claude-video](https://github.com/bradautomates/claude-video) extracts reference frames and transcript. [AI Portals](https://github.com/emollick/ai-portals) is a large collaborative scene-authoring example. Tripo and Unreal appear in character-production anecdotes. Choose them if their asset or real-time requirements match the job.

For installation, enable the renderer you intend to use and check its license, assets, version and GPU support. The two authors' software lists do not imply common licensing, commercial rights, identical platforms or zero compute cost. For example, [Remotion publishes its terms](https://www.remotion.dev/license). For a command that launches a renderer, pin the binary or package version used for the successful export.

## Independent engineering references

Treat source timestamps as rational seconds when moving between timelines. For a Bézier ease, solve the curve's **x** coordinate for the desired time, then use its **y** value as progress. Evaluating y at time as if x were linear changes the timing. Keep the ease separate from a spatial path and from the camera projection. For intentionally held frames or stop-motion textures, use an explicit stepped timing function. [W3C easing functions](https://www.w3.org/TR/css-easing-1/) · [Web Animations timing model](https://www.w3.org/TR/web-animations-1/)

For a frame-indexed React shot, derive animated values from its frame hook. A wall-clock CSS transition can show different states on a preview and a render farm. For a baked 3D shot, preserve source FPS, camera, frame range and seed, then check the decoded handoff. Use FFprobe on the final container for frame count, timestamps, frame rate, audio codec and dimensions. Text and hairlines need to survive the chosen delivery encoder. [Remotion animation guidance](https://www.remotion.dev/docs/animating-properties) · [FFmpeg filters](https://ffmpeg.org/ffmpeg-filters.html) · [FFprobe](https://ffmpeg.org/ffprobe.html)
