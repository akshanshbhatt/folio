# Folio changes

## Unreleased

These notes cover the source changes since [f7fe077](https://github.com/akshanshbhatt/folio/commit/f7fe0775d196b60b512832a2b4203e83ea1e46fa).

### Studio and review

- [Update the artwork in one video](docs/studio-identity-handoff.md) while preserving earlier editions. Prepare separate agent and renderer instructions, then review any editable files before export.
- [Save the look of one shot](docs/studio-identity.md#save-a-reviewed-selection) from a private series library. Verify the selected artwork, typeface and dependencies offline, recover an interrupted save or relink identical files after a move.
- [Trace agent handoffs and audio requests](docs/studio-tracing.md#follow-an-agent-or-audio-request) with `--trace-dir` on `studio serve` or `studio render`. Check queue time, first response, validation and saving. See which attempts might use a provider account before retrying.
- [Read Script context and review notes](docs/studio.md#check-one-video-for-review-work) without loading the audio waveform. Studio reads the selected review records once per request and picks up new submissions on the next read.
- [Check one video for review work](docs/studio.md#check-one-video-for-review-work) without opening other projects’ review folders. Studio context reads and worker polls do this automatically. Use `--project` to limit inbox and watch commands to one video.
- [Check sustained 4K60 playback](docs/playback-performance.md#check-sustained-playback) with one ten-minute run. See which minutes lost frames and whether paused seeks reached the intended pictures.
- [Review long cuts](docs/playback-performance.md) with less work on each frame. Review Desk indexes ordered scenes and cues and builds transcript rows on first open. An optional local tool checks 4K playback and proxy seeking.
- [Seek in new 4K masters](docs/studio.md#seek-in-a-4k-master) with at most half a second between keyframes. Closer keyframes can make files larger. Existing cuts stay unchanged.
- [Check the same frame in both playback qualities](docs/interactive-review.md#check-the-same-frame-in-both-qualities). Review Desk keeps rounded frame notes and captures on the intended picture at fractional frame rates. A range strip stops before the first excluded frame.
- [Trace a local render or delivery](docs/studio-tracing.md) to see which phases ran and whether Folio reused a verified film. Tracing is optional and reports gaps separately from production errors.
- [Recover when the project disk fills up](docs/studio.md#when-the-project-disk-fills-up). Studio keeps the last confirmed job state, warns before another submission and stops a worker's dispatcher on a storage failure.
- [Return to one browser job](docs/studio.md#follow-one-job-across-a-reconnect) from its bookmarked address, even when another render is queued. Agents can read the same attempt by ID with `studio jobs` while Studio is stopped.
- [Keep a draft when remote access ends](docs/remote-recovery.md). Pair again in a second tab, check the saved version and return to the open Script or Review Desk note. Studio rejects pending changes and render requests if the browser loses access while waiting to save.
- [Keep editing while a cut is checked](docs/studio.md#keep-editing-while-a-cut-is-checked). Studio prepares the media in a worker and checks for edits again before switching versions. A late response leaves an open draft on its original revision.
- [Check an interrupted save](docs/studio.md#check-an-interrupted-save). Studio drops completed attempts from the queue and blocks retries when a cut or delivery may already have landed. Stalled workers, [FFmpeg pipes](docs/registration-performance.md#if-drawing-stops) and [external scenes](docs/renderers.md#recover-from-a-stalled-scene-render) have time limits.
- [Read a Script from a fresh process](docs/studio.md#read-a-script-from-a-fresh-process) without starting the renderer, loading native drawing tools or initializing the Studio server.
- [Trace which work depends on a Script](docs/studio-traversal.md) with `studio ops DIR list`. Follow one relationship at a time and see why several routes lead to the same cut.
- [Preview a Script edit and save one reviewed draft](docs/studio-operations.md). If Story changes, keep the proposed wording and compare the new assignment. A plain CLI save now refuses a stale Script. Full handoffs can pass the reviewed `--if-assignment` digest.
- [Assign Codex and Antigravity by stage or scene](docs/agent-handoff.md). Request text drafts or opt into automatic handoff on Submit. Studio combines supported edits in one review copy and leaves approval to the reviewer.
- [Pair a browser over Tailscale](docs/studio.md#use-studio-over-tailscale) to watch cuts, edit a project, submit reviews and control jobs on the host. Studio refreshes saved changes across browsers and protects open drafts. Remote access is off by default. Choose a 24-hour session or remember a trusted browser across Studio restarts. Revoke browsers individually from the host.
- [Switch a scene’s renderer](docs/studio.md#switch-and-compare-scene-renderers) in Studio or the CLI, render a new cut and compare up to four pictures at the same scene time. [Wheel studies](docs/studio.md#compare-the-four-wheels) renders the same take in Folio, Remotion, HyperFrames and Blender, in both 16:9 and 9:16.
- Studio and Review Desk share the Viewfinder logo and a [favicon](assets/brand/favicon.svg) that adapts to the browser theme. The desk keeps the logo beside the link back to Studio.
- [Keyboard controls](docs/studio.md#keyboard-controls) cover forms, action search, storyboard drawing and job submission. [Review Desk](docs/interactive-review.md#review-with-the-keyboard) adds keyboard pins, note shortcuts and help. Newly generated viewing catalogs support keyboard search.
- [Standouts](docs/studio.md#mark-standout-videos) lets you mark videos that performed better than usual. Record notes and tags in Studio or the CLI, then compare recurring tags across marked videos in the browser.
- Studio's [upload package](docs/studio.md#prepare-an-upload-package) previews artwork, copies publishing text and links local video, caption and metadata files.
- [Studio](docs/studio.md) groups videos into a project with settings, a production calendar, scripts, sketches, scenes, comments and release details. The CLI and browser share the same files. Discover projects, search, edit settings, compare revisions and restore earlier work as a new draft.
- [Review Desk](docs/interactive-review.md) registers local MP4s and native bundles. Pin one frame, select a region freehand or by rectangle, annotate a range or audio track, submit a round and approve or reopen individual replies on a later cut.
- The [worker interface](docs/studio.md#review-worker-contract) can hand submitted notes to an explicit local command. The included example handles one timing request. Unattended creative edits require an adapter supplied by the operator.

### Rendering and delivery

- [Review missing takes](docs/voice.md#review-missing-takes) before a custom speech command starts. Add `--approve-voice` only after checking the proposed requests. Older custom WAVs without receipts need review. If a request was interrupted, [check provider history](docs/voice.md#recover-an-interrupted-request) before accepting another possible charge.
- [Editing a drawing](docs/registration-performance.md#editing-a-drawing-between-proofs) refreshes the component between proofs. Earlier drawing keys can require a first repaint on both runtimes. A changed helper may require a fresh process. The [offline comparison](CONTRIBUTING.md#check-render-reuse-in-both-directions) checks reuse in both directions with Node still the default.

- [Reuse a verified film](docs/registration-performance.md#what-makes-a-render-reusable) even when its cached shots are gone. An unchanged recorded proof can skip drawing and assembly. The first run after this update may assemble a new revision because the renderer changed.
- [Measure render reuse](docs/registration-performance.md) with the recorded wheel example. Cached shots now require a receipt matching the requested shot and its bytes. Older entries rebuild once on use. Allow room for the new shot and the retained original. Verified output bundles keep their existing format.
- Render a review cut or master from [saved production inputs](docs/studio.md#render-from-saved-stages). Studio checks the selected source, stage revisions and active cut before registration. Masters can use the video's target dimensions.
- The [browser queue](docs/studio.md#browser-jobs) runs one render or delivery per project at a time. Track progress, pause, resume, cancel and retry. Drag waiting jobs across priorities in a single operation or use the selector and arrow controls. A server restart can reconnect to the local dispatcher. A lost dispatcher requires a manual retry.
- [Local delivery](docs/studio.md#delivery-checks) verifies a current master and packages available captions, artwork, metadata, rights notes, checksums and warnings. Workflow exports and Studio deliveries share the verified copy path. Publication remains a separate human decision.

### Production tools and examples

- [Hand off a checked Workshop plate](docs/look-handoff.md) for assembly. The 1.1.0 label uses larger type and a longer cue. Review both formats again and [qualify FFmpeg](docs/finish-qualification.md) separately. Earlier approvals stay in history and existing cuts stay in place.
- [Qualify a Workshop picture tool](docs/workshop-qualification.md) for planning. Watch both encodes locally and record legibility, timing and stability for each shot. The new Remotion and HyperFrames guide pins require fresh timing reviews.
- [Check an encoded Workshop callout](docs/look-proof.md) with `studio prove-look`. Inspect a four-frame contact sheet or [compare measured bounds](docs/look-proof.md#check-the-same-shot-with-both-tools) from independent Remotion and HyperFrames runs.
- Remotion and HyperFrames now get time to close their browsers on POSIX cancellation and timeout. The shared adapter change can require a fresh tool review.
- [Preview Workshop callouts](docs/look-placement.md) with `studio look`. Check wide and vertical layouts, follow a moving anchor and see which frame rules out a side before rendering.
- [Check Blender keyed motion](docs/blender-qualification.md) with a slider and a delayed reverse move. Review the decoded positions before selecting Blender. The example scene now accepts a slide cue on its own.
- [Check a timed reveal](docs/skill-qualification.md) on Remotion and HyperFrames. Verify the encoded frame clock and contact cue, record a local review, and see when a changed or unavailable tool blocks a new plan.

- [Check stage coverage](docs/skills.md#check-stage-coverage) with `skills coverage`. See which stages have drafts and which still need skills. Local examples now require sections for input, method, expected result and check.

- The [skill registry](docs/skills.md) checks local packages, finds shared guidance by stage and previews assignments with exact content pins. The example for each skill stays in its local references.

- The optional [Remotion adapter](docs/renderers.md#set-up-remotion) renders a named React composition from declared assets, props and measured cues. The [example](examples/renderers/remotion.json) combines a verified silent plate with narration and captions.

- [Motion and maps](docs/motion-studio.md) add editable scenes, camera and animation tracks, geographic data, native workflow plates, a tool catalog and decoded movie checks. The [map starter](docs/map-studio.md) includes a narrated Gulf of Finland study.
- [Mixing](docs/sound-mix.md), [word-level captions](docs/word-captions.md) and an [optional ElevenLabs voice worker](docs/voice.md#connect-elevenlabs) extend the sound and text tools. The interview editor uses an integral frame clock and brand-aware waveform markers.
- Briefs carry channel colors and an optional viewer plan. The starter uses a grayscale palette. Existing productions can keep their own theme.
- Local agent skills and [two standalone skill archives](docs/chatgpt-video-skills.md) ship as source. The archive builder includes only the declared files, software license and bundled font notice.

### Updating an existing checkout

Use [local setup](README.md#local-setup) to refresh dependencies from the lockfile. This change adds D3 Geo, the ElevenLabs JavaScript SDK and the YAML and Marked parsers for skill metadata and references. Voice service calls are optional. Keep your projects, takes and credentials outside version control. Older queue records without a priority default to Normal. Finish or cancel active jobs before replacing a running checkout.
