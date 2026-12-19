---
name: folio-motion-studio
description: Direct, build and revise editable high-frame-rate motion graphics using the local Folio CLI, including product demonstrations, controlled mechanical reveals, UI and seamless loops. Use with any model, file-based writer or human editor when a reproducible master is wanted.
---

# Direct motion in Folio

From a configured terminal use `folio`. From the Folio checkout the equivalent command is `node src/cli.mjs`. Read `folio motion guide motion` for prerequisites, provider handoffs and the full studio workflow (`docs/motion-studio.md` in the checkout). Use `folio motion guide scene` for the actual native scene vocabulary. Preserve the user’s approved brief, brand, takes, assets and choices about which stages they own.

**Begin with the change the viewer should see.** Capture the actual starting pose, initiating event, reaction, landing, hold and ending. Give important events seconds, name the focal object and specify what its secondary parts do after contact. For an app workflow use the real control and the real result. For a physical product establish the exact version, scale, material and joint; mark an inferred interior as illustrative. If the user only needs one change in an existing film, isolate the relevant layer or scene. Record intentional holds and where motion must be visible.

**Set the art direction from this subject.** Identify its material finish, light source, actual brand or reference and the one detail a viewer must track. Use that evidence to choose the surface, contrast and any accent. A dial study can use neutral metal and a white witness mark. A character, recording and product UI can each warrant different color and lighting. For a color revision, keep the approved pose and timing; review a real frame at viewing size. Initialize with `--brand brand.json` or `--palette named-colors.json` when available. In an existing project edit `scene.json.palette` or hand off only `--focus /palette`.

Choose the specific direction manual for the shot:

| Need | Folio command |
| --- | --- |
| Readable weight, staging, arcs, anticipation, follow-through or overlap | `folio motion guide principles` |
| Reference-driven UI states, cursor action, typography, pacing, sound and edit feedback | `folio motion guide launch` |
| Exploded geometry or working object with separate editable assemblies | `folio motion guide anatomy` |
| Seekable simulation, musical clock, dynamics, loop seams, compute budget | `folio motion guide loops` |
| Find the right renderer or creative tool among the source catalogues | `folio motion guide studio-tools`, `folio motion guide specialists`, `folio motion tools <search>` |
| Original source links, caveats, other implementations and trade-offs | `folio motion guide sources` |

**One local build.** Give the editable project and review package separate locations. Replace the template's brief and original demo assets with the user's actual subject. Retain staged cues and directed motion windows only when they still match the new film.

```sh
folio motion init product-film --template motion
folio motion build product-film --out product-proof --width 960 --fps 60
folio motion build product-film --out product-master
```

Use native symbols for repeated parts, group them by pivot, and drive transitions with frame-indexed keyframes on a common clock. Separate the spatial path, the timing ease and the camera. Tune spring frequency and damping against displacement and settle time. Apply overshoot to the part with physical permission to overshoot. Anchor changes in picture and Foley to the same named event, or derive named cues from actual word times when a narrator supplies the clock. Reference/B-roll, audio and an external Blender/HTML/HyperFrames plate can enter through the wider Folio workflow. The renderer guide in the checkout describes the required inputs and outputs for each adapter.

**Use any collaborator.** Edit the source yourself, let an agent edit it, or generate a narrow model-neutral prompt using `folio motion direct product-film --focus /layers/0 --out request.json` (choose the actual layer path). A browser-only model can receive that request as an attachment and return JSON edits against existing properties. Bring the reply back with `folio motion direct product-film --focus /layers/0 --reply reply.json --out candidate.json`. Render with `folio motion build product-film --source candidate.json --out product-variant`. The candidate sits beside the original. An installed model or command-line wrapper that accepts the documented JSON on stdin and returns JSON on stdout can be selected with `--writer writer.json`. Distinguish an exported reply from a locally executed film if the current host lacks a terminal.

**Quality and review.** Start from the authored full resolution and true 60 fps. Test a dense moving passage or a smaller proof with the same temporal cadence, budget the whole master, then use the highest useful output the real hardware and display can support. Test 120 fps for rapid readable action; an explicit smaller or slower export takes precedence. Reduce expensive off-screen geometry, cached paint and optional subpixel effects before changing the viewer's needed information. Review the contact sheet, consecutive frames around contact/overshoot, normal-speed playback, loop boundary and the encoded soundtrack. Verify readable labels and actual media duration. Deliver the actual movie and review bundle, the editable project, and any source or compute limitation that affects the result.
