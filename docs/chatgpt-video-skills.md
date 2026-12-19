# Create a video entirely in ChatGPT

The two independent skills include instructions, source notes, an editable scene, font, and a small Python renderer. The motion package contains an original exploded product dial with synchronized sound. The map package measures the gap between the southern European and northern African mainland shorelines in the Strait of Gibraltar from a bundled vector dataset. Each can render its sample with no network, model API, account token, Folio checkout or separate local app. A chat that can execute Python and produce downloadable files is needed to deliver a finished movie.

## Install in ChatGPT

1. [Build the two archives](#rebuild-the-zips) from the checkout. Pick **chatgpt-motion-studio.zip** for product shots, motion identities, UI and loops, or **chatgpt-map-studio.zip** for maps. Upload each separately. Leave the named directory inside each archive intact.
2. In ChatGPT, open **Plugins → Skills → Add → Upload from your computer**, select the ZIP and complete the account’s scan/review and installation if prompted. Availability and permissions depend on your account and workspace. In a new chat, type `@` and select the installed skill. [OpenAI's Skills guide](https://help.openai.com/en/articles/20001066-skills-in-chatgpt) · [OpenAI's skill-building guide](https://learn.chatgpt.com/docs/build-skills)
3. If an account has file uploads and Python execution but no Skills menu, attach the ZIP directly to one chat, ask ChatGPT to extract it in its writable file environment and follow the included `SKILL.md`. This is a per-conversation workflow. A plain text chat can author the scene and directions. A finished MP4 needs a renderer in the session.
4. Include the target display, any assets you own or can reuse, and optional narration, timestamps and audio requirements. The skills can also design original procedural art. Tell the chat which stages you want to control, e.g. pause after a draft camera board, preserve an existing voice verbatim, or go straight to the best master the session can render. [How ChatGPT uses skills](https://openai.com/academy/skills/)

### Product example

> @chatgpt-motion-studio Make a six-second film of this controller’s rotary dial. Use the attached product views for the shape; mark any unverified internal parts as illustrative. Let the finger turn unlock it, separate the pieces enough to see the bushing, then seat the cap and time one click to contact. Use a 1080p60 landscape master if feasible. Return the movie, the approved proof, and editable scene.

For a product-screen walkthrough, attach actual start/pressed/result states, tell the model which transition proves the action and how long the result needs to remain legible. A target-specific device or UI usually needs new original scene code. The packaged scene is a starting implementation for learnable edits.

### Map example

> @chatgpt-map-studio Give me a standalone 1080p60 map film of the packaged strait measurement. Start wide enough to locate both shores, hold the African endpoint as the European one comes into focus, then reveal the distance measured on these coastlines. Use only vector-drawn cartography. Return the actual MP4, script or scene direction, editable coordinates, and the source.

For a new geography, attach the dataset or provide an accessible primary source. The sample includes a regional coastline. A different location needs different data. If you supply narration, ask for a specific camera change at a spoken phrase. Include desired subtitle style (sidecar, burned in or off). When word timings are inferred the guide calls for marking them approximate.

### Direct color and material for each film

For a real object, attach the reference that shows its finish and specify the lighting or surface if it matters. For a map, name the feature the viewer should notice first and attach any required brand or legend. Each package has a different working example. The mechanism uses a graphite cap, machined plate, specular edges and a ceramic index. The geographic study uses a pale-blue strait, light land, a quiet graticule and a single ink for the distance. The rendered pixels, project color roles and QA receipt can be compared during approval.

Supply a partial or complete project palette. The included scenes read their named defaults from JSON; a model or editor can replace roles without touching the camera or clock. For example, a dial project can save `{"cap":"#48382F","index":"#F9F5E8"}` as `controller-colors.json` and run `python scripts/render.py assets/dial.py controller.mp4 --palette controller-colors.json`. A map project accepts the same flag with its own roles, for example `{"measurement":"#5C2596","water":"#D2E6F2"}`. A brand manual can travel with the scene and its project colors. Keep a named historical reference treatment as a separate, deliberate choice. [Motion material roles](../skills/chatgpt-motion-studio/assets/dial-colors.json) · [Cartographic color roles](../skills/chatgpt-map-studio/assets/strait-colors.json)

### Revise the film

> Keep the finished soundtrack. At the words “the contact ring,” have the camera start its move. Let the cap settle 0.15 seconds before the label appears. Preserve the other beats, rerender that interval at final FPS, then deliver the updated master.

## Rebuild the ZIPs

From the Folio checkout, run the packer with Python 3.9 or newer. This writes two local archives and prints their paths.

```sh
python3 tools/motion-skills.py pack --out .folio/skill-archives
python3 -m zipfile -l .folio/skill-archives/chatgpt-map-studio.zip
python3 -m zipfile -l .folio/skill-archives/chatgpt-motion-studio.zip
```

The [packer](../tools/motion-skills.py) selects named scripts, examples, assets and references, and includes the [MIT license](../LICENSE) and the original DM Sans license. It leaves unrelated files out, including personal renders beside the scripts. Inspect the ZIP contents and any changes to the named files before sharing. Use a fresh output folder to keep previous ZIPs. Only run scenes and tools you trust.

## Run the same sample locally or in ChatGPT’s Python environment

Extract each ZIP into a working folder outside the repository. From the extracted motion skill directory, with Python 3.9+, Pillow and FFmpeg available, render a storyboard and a movie.

```sh
python3 scripts/render.py assets/dial.py dial-board.jpg --board
python3 scripts/render.py assets/dial.py dial.mp4
```

Run the equivalent commands from the extracted map skill directory.

```sh
python3 scripts/render.py assets/strait.py strait-board.jpg --board
python3 scripts/render.py assets/strait.py strait.mp4
```

Use `--start 1 --end 2 --size 960x540 --fps 60` for a measured cost probe over a representative second. `--size`, `--fps`, `--supersample`, and `--audio` are independent. Defaults are 1920×1080 in the sample, 60 fps, 1.5× spatial supersampling and H.264 CRF 17. Both samples derive their camera and object poses from absolute seconds at each output frame. For fast motion, test 120 fps when capacity and display support justify it. Reduce the proof resolution before trading off the final master. With scarce resources, allocate the budget to the most important move, stream frames or render on one unchanged clock in blocks; if further reduction is necessary, disclose actual dimensions and FPS. The full lesson and reference choices are inside each package. [Motion skill](../skills/chatgpt-motion-studio/SKILL.md) · [Map skill](../skills/chatgpt-map-studio/SKILL.md)

For a Python session with Pillow alone, run `python scripts/render.py assets/dial.py proof.webp --animated-preview` (substitute the map scene as appropriate). It returns a silent, moving proof without FFmpeg. Use a .gif suffix when WebP is unavailable.

The emitted QA JSON includes the decoded clock, frame count, evolving frame hashes and soundtrack presence. Inspect motion and listen to supplied sound at normal speed wherever the chat supports playback. The scripts make portable masters under the tested local dependencies. ChatGPT controls its own session libraries and resource limits. The packages were exercised from fresh ZIP extractions locally. A signed-in ChatGPT installation or a specific hosted render profile is not part of that verification.
