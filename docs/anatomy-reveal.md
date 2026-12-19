# Animate the inside of an object

One editable object can supply a rotating exterior, a working mechanism, an exploded diagram and an interactive viewer. Folio's optional Anatomy Reveal tool scaffolds the geometry and camera system from Ann Nguyen's public project. The included worked example is their dual-boiler espresso machine with 82 convex parts and 44 separable assemblies. The camera shown in the author's post is a different object. Use the public example to study the controls, or model a different object from references. [Original demonstration](https://x.com/ann_nnng/status/2125833816875123098) · [Pinned project and license](https://github.com/annnguyentt/anatomy-reveal-skill/tree/dd01e1c04559d79002da07862e26f8a5c2a07644) · [Underlying Anatomy kit](https://github.com/wheresryan22/anatomy)

## Local setup

Start in the Folio checkout. Use Node 22 or newer, Folio's packages from `npm ci`, a local Chromium-family browser, FFmpeg, ffprobe and tar. The renderer uses Folio's existing Playwright and canvas dependencies. If browser discovery fails, set `FOLIO_BROWSER` to the executable. One browser process renders the local composition. The render works offline once the scaffold exists.

```sh
node tools/anatomy-reveal.mjs init ../espresso-study
node tools/anatomy-reveal.mjs render ../espresso-study --out ../espresso-study/reveal.mp4
```

Initialization downloads one archive for commit `dd01e1c04559d79002da07862e26f8a5c2a07644` and verifies its complete SHA-256 before extraction. The destination must be new. For an offline workstation, download the same archive on a connected machine, transfer it, then run the following from Folio. [Pinned archive](https://codeload.github.com/annnguyentt/anatomy-reveal-skill/tar.gz/dd01e1c04559d79002da07862e26f8a5c2a07644)

```sh
node tools/anatomy-reveal.mjs init ../espresso-study --archive /path/to/upstream.tar.gz
```

The command copies the editable template, upstream instructions, reference manuals, commit and notices. It leaves the archive, showcase media and package installations out of the created project. The archive checksum is `2d50c779ee42f633c8866f8a6466d3582616bff44d964da0ad9f5577ac632dce`. A mismatched archive stops initialization. Generated projects include executable JavaScript. Render your own or otherwise trusted source.

## What to change

| File inside the new project | Creative decision |
| --- | --- |
| `object/geometry.mjs` | Shape, proportions, construction, material, groups, pivots and separation vectors. Attach labels to named anchors in the model's world coordinates. |
| `object/film.mjs` | Object title, plate text, camera radius, bounds, feature channels, mechanism travel and camera targets. Update bounds and anchors together when replacing the object. |
| `object/shots.mjs` | Capture tool for inspecting explicitly specified poses from different sides. |
| `motion/timeline.mjs` | Shot order, turn, close-up, mechanism, travel and settle. Inspect the mechanism at rest before setting up the next move. |
| `motion/look.css` | Outlines, stage, plate, labels, lighting treatment and background. Use `--no-plate` to render without the decorative border and corner readouts. |
| `SKILL.md` and `references/` | Upstream modeling, directing, views, assembly checks and style guidance that can be given to a person or a model. |

Start with an overall reference and an exploded or sectional source for the same variant. Record where a dimension or interior is inferred. Block out the outer silhouette with broad parts; give a mechanism its actual pivot before adding the fine shapes seen in the closer shot. Render one turn, compare the top, side and rear against references, then check the object again with its shell removed. For narration, copy the desired shot-relative seconds from Folio's resolved timeline into the editable film timing. The standalone tool does not read Folio cue files automatically. [Cue direction](cue-direction.md)

## Choose the output

The default film is 10 seconds, portrait 1080 × 1920, a 60 fps output clock, and up to eight shutter samples on quickly moving frames. Supported ratios are `9:16`, `4:5`, `1:1` and `16:9`. Landscape defaults to 1920 × 1080. `--width` must produce an exact aspect ratio with even pixel dimensions, `--duration` takes 3–60 seconds, `--fps` takes 1–120 integer fps and `--samples` takes 1–40. An intentional hold can repeat pixels.

```sh
# Inspect the complete shot sequence quickly.
node tools/anatomy-reveal.mjs render ../espresso-study --out ../espresso-study/proof.mp4 --ratio 9:16 --width 540 --duration 8 --fps 30 --samples 1

# Sample the geometry on a 120 fps clock for an explicitly requested high-cadence deliverable.
node tools/anatomy-reveal.mjs render ../espresso-study --out ../espresso-study/square.mp4 --ratio 1:1 --width 1080 --duration 12 --fps 120 --samples 12
```

Each invocation regenerates these files beside the editable project inputs. The H.264 MP4 has a silent video track ready to import as a Folio plate. Source geometry remains in the project.

- `object/test-light.html` contains the geometry test scene.
- `object/figure-light.html` is the standalone interactive figure for exploring the object's moving features.
- `motion/motion.html` is the seekable standalone film with `window.frame(seconds)`.
- The file given to `--out` is the rendered result. A successful render replaces an existing MP4 at that path atomically after stream verification.

Monitor terminal diagnostics on stderr. Capture stdout in a separate file with `> render-report.json` to keep the validated width, height, frame count, fps, source revision, total subframes, peak samples per frame and the frame numbers that raised a geometry warning. Edit generated HTML through its JavaScript/CSS sources because the next render rebuilds the pages. Import the final plate through Folio's [visual adapter](renderers.md).

## Motion, quality and cost

Upstream's supplied blur/export sequence uses a 30 fps clock, Puppeteer and ImageMagick to average numbered files. The Folio tool drives the same geometry at the chosen timestamps. It measures projected travel in output pixels; fast intervals receive more samples, up to the user cap. Samples cover a centered half-frame shutter, clipped at the film boundaries. The renderer blends samples in image space and streams RGBA frames to one FFmpeg process. Each move can therefore be inspected at its real export cadence, with no on-disk frame sequence. Browser rasterization and screenshot latency dominate on a modest computer. Run a small proof to judge the shot before raising resolution or shutter sampling.

Use the author’s geometry tests and the frame list in the render report to review overlaps. A `forced` flag concerns painter-order resolution; `unseparated` concerns geometry for which the separation solver found no valid separation. A clean list covers sampled poses and those two solver checks. Also view the film at full speed for clipping, line shimmer, readability and whether a move reveals the intended part. For upstream's broader multi-angle and separation scans, follow its own `npm install` and `npm run check` instructions inside the scaffold, including its documented browser setup. The Folio rendering commands above require neither that separate package install nor ImageMagick. [Upstream checks and dependencies](https://github.com/annnguyentt/anatomy-reveal-skill/blob/dd01e1c04559d79002da07862e26f8a5c2a07644/SKILL.md)

The generated project contains Ann Nguyen's MIT license, its third-party notices and the underlying kit license in `kit/LICENSE`. Keep these with redistributed templates or substantial code. Supply your own rights-cleared references for a new subject. [Third-party notices](https://github.com/annnguyentt/anatomy-reveal-skill/blob/dd01e1c04559d79002da07862e26f8a5c2a07644/THIRD_PARTY_NOTICES.md)
