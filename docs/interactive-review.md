# Interactive Review Desk

Review a local video in the browser, mark the picture or sound, and hand the saved notes to an editor. Folio keeps each round with its original cut. After a revision, you can jump to the same scene on the new cut, read the editor’s reply and approve or reopen each note.

![Folio Review Desk with a pin beside the 0 cm reading on frame 397 and a draft request to hold the ending one second longer](diagrams/review-frame.png)

For a [Studio](studio.md) video, choose **Final review → Open Review Desk**. The desk runs on Studio’s port and uses the video ID as its project ID. Studio keeps the shared registry in `<studio-folder>/.folio/review` and each video’s review files in `<studio-folder>/videos/<id>/review/`. Pass the registry path to standalone review commands with [`--store`](studio.md#review-worker-contract).

## Try the desk with a bundled recording

From the checkout, install the [development prerequisites](../README.md#local-setup) and run these commands. The first command renders a short shot with the supplied voice take.

```sh
node src/cli.mjs proof rolling-wheel --shot fixed-axle \
  --recordings channels/starter/reference-takes --subs both
node src/cli.mjs review register \
  --bundle renders/shot-proofs/fixed-axle/rolling-wheel/review \
  --project wheel-proof --version v1
npm run review
```

To review from another device, [pair a browser in Studio](studio.md#use-studio-over-tailscale) and choose **Final review → Open Review Desk**. This shares the project’s cuts and review rounds. Only pair a device you trust with full editing and job access.

The standalone server listens on `127.0.0.1:8765` by default. Use `npm run review -- --port 8766` to choose another port. Run registration, serving and watcher commands from the same directory so they share `.folio/review`. To use another directory for the registry, set `FOLIO_REVIEW_STORE` or pass `--store DIR` to each command. Select **Refresh** to find cuts registered after opening the desk.

### Review a full Folio render

Pass a profile directory such as `renders/rolling-wheel/review` or the exact revision directory printed by `folio render`. Folio resolves `latest.json` once and records that revision’s video, shots, captions, source paths and rebuild commands. For a standard render the project root is `renders/rolling-wheel`. Its review files stay outside the sealed revision directory so `folio verify` continues to work.

### Review your own MP4

```sh
node src/cli.mjs review register \
  --project my-film --title "My documentary" \
  --root /path/to/episode --version v1 \
  --video renders/v1.mp4 --manifest renders/v1.json
```

Use a separate project root for each film. Put the video inside that root. Relative video and manifest paths resolve there. Omit `--manifest` for a single scene covering the entire video, or supply [scene timings and transcript cues](#custom-manifest) for finer navigation. Use a browser that can play the video and audio codecs in your cut.

Keep each version’s media file intact. Give a changed cut a fresh path and version such as `renders/v2.mp4` and `v2`. An identical registration can be repeated. The project ID `projects` is reserved for the project list.

### Play a cut over a slower connection

Prepare a smaller copy once on the host. For the wheel proof above, run this in a second terminal while the desk is open.

```sh
node src/cli.mjs review stream \
  --project wheel-proof --version v1
```

For a Studio video, use the video ID as the project and add `--store /path/to/studio/.folio/review`. The command defaults to the active version. It uses FFmpeg to create a fast-start H.264 MP4 at up to 960 × 540 (540 × 960 for vertical video), with frequent keyframes for seeking and AAC stereo when audio is present. The original file and its embedded tracks remain available. Folio checks the timing before attaching the copy. Running the same command again verifies and reuses it.

When a host has prepared a streaming copy, **Playback quality** appears beside the frame number. A paired browser starts with **Stream**. The host starts with **Original**. Change quality at any point to inspect fine detail or reduce bandwidth. Both choices use the same timeline, annotation coordinates and review round. For example, a note on frame 397 of a streaming copy of `v1` goes to frame 397 of `v1`.

If the first frame hasn’t appeared yet, click the picture or press **Play**. A stream that fails to load switches to the original cut at the same position. If playback stays stuck or the connection drops, choose **Retry playback** to reconnect at the playhead without clearing your draft. If the desk asks you to pair again, use another Studio tab in the same browser, then return here and retry.

For long cuts, [measure local playback](playback-performance.md) on disposable 4K inputs. Review Desk waits to build the transcript until you open it.

### Check the same frame in both qualities

Use the [wheel proof](#try-the-desk-with-a-bundled-recording) with its [streaming copy](#play-a-cut-over-a-slower-connection). Pause on **Original**, focus the picture and use **←** and **→** around frame 397 near the end. Note the frame number and a visible detail. Switch to **Stream**, step back and forward, then return to **Original**. Expect the same moment, caption or transcript cue and draft marks at each stop. Compression can change fine details.

For a cut at 60000/1001 fps (about 59.94), a saved note on frame 111 can read `1.8518` seconds. That rounded time must bring you back to frame 111. A transcript cue starting exactly on that frame belongs to the saved note even if the transcript uses more decimal places. A range ending at frame 15 excludes frame 15. Its strip ends on frame 14. Frame numbers start at zero.

If a picture, cue or saved capture disagrees, pause and choose **Original**. Keep the draft open and verify the cut and frame before submitting. Check sound in motion around the edit. Folio keeps existing notes and captures as saved. If an older note landed one frame early, check the original and add a corrected note on the intended frame. A browser without frame presentation callbacks can still play a cut. It cannot confirm presentation timing in the automated check.

## Leave notes

Press **Space** or use the play button to play and pause. Drag the ruler or either track to scrub. Use **←** and **→** to step one frame and zoom up to 10× for short intervals. For variable frame rate video, the controls step along the nominal frame rate, so more than one step can show the same picture. Use a constant frame rate proxy when frame numbers must match an edit exactly.

| Note type | How to target it |
| --- | --- |
| **Frame** | Pause and type or mark a region on the picture. Save a second note on the same frame to keep its marks separate. Click a grouped marker to cycle through the notes. |
| **Range** | Shift-drag the video track in either direction, or use Set In (`I`) and Set Out (`O`). The out point is exclusive. A five-picture filmstrip shows the selected interval. |
| **Audio** | Choose narration, music, SFX or mix. Shift-drag the sound track for an interval or open Transcript and click Note next to a line. |
| **Global** | Give feedback about the whole cut, such as pacing or typography. |

If remote access ends while you have a pin on the picture, [keep the note open and pair again](remote-recovery.md#recover-a-review-desk-note). Check the frame, mark and draft round before adding the note. A lost reply can mean the note is already there.

### Review with the keyboard

Press **?** outside a field or use the **?** button beside Transcript for a shortcut list. **Tab** and **Shift + Tab** move between controls. On a focused button or note card, **Enter** or **Space** activates it. On the picture, **Space** controls playback.

1. Press **N** to pause and focus the note box. **Enter** on the picture also works. To pinpoint a detail first, press **Shift + P** to place a centered pin, nudge it with **Shift + arrow keys**, then press **Enter**.
2. Type your note. **Enter** adds a line. **Esc** returns to the picture and keeps the unfinished draft. Press **N** to resume.
3. Press **⌘ + Enter** on Mac or **Ctrl + Enter** to add or update the note and return to the picture. You can step to the next frame immediately. The round stays editable until you choose **Submit review**.

To review an interval, press **I** at the start and **O** at the end, then **N**. Choose **Audio** and press **Esc** before setting the interval to target the sound track.

### Mark one frame

- **Pin** (`P`) places a point. **Freeform** (`L`) lets you trace around an area. Release to close the outline and shade the selection. **Draw** (`D`) leaves the stroke open.
- **Select** (`V`) picks a mark or draws a rectangle when you drag on empty space. Drag a mark to move it. **Box** (`R`) and **Arrow** (`A`) let you draw over existing marks.
- Press **Delete** or click **Remove** to remove the selected mark from the current note. **Clear** removes all marks from that note. **Undo** reverses a move or mark change.
- Press **Enter** after drawing to write your note. **Add note** or **⌘ / Ctrl + Enter** saves it to the project. Click a saved mark with **Select** to find its note. To reposition it in a draft round, drag it on the original cut and click **Update note**.

Pins and other marks appear only when paused on their frame. The timestamp above the text box returns you to the note. If you step away before saving, click the frame number under **Unfinished** to resume. Unfinished text and marks stay in browser storage for that project and version. Return to the same browser and port to recover them.

**Submit review** locks the saved notes for revision. Further notes go into a separate draft on the version you are viewing. Use the round selector to inspect an earlier round while checking a newer cut.

## Hand off a round and check the revision

The editor needs access to the source project. Choose **Copy resume prompt** to share its review package path, or let an editor run a watcher from a second terminal. These examples use the **my-film** MP4. For the bundled proof, use `--project wheel-proof`.

```sh
node src/cli.mjs review watch \
  --project my-film
```

The watcher reports the next submitted round as JSON and exits. For a one-time check, run `node src/cli.mjs review inbox --project my-film`. Both commands read the shared registry and skip other projects’ review folders. Omit `--project` to include every project. For a Studio video, [use its Studio registry](studio.md#check-one-video-for-review-work).

If a shell variable supplies the ID, check that it has a value. For example, `review watch --project ""` stops before advertising a listener. Supply the registered ID and try again.

**Agent listening** in the standalone desk or **Listener active** in Studio can indicate a watcher. In Studio, [Stage agents](agent-handoff.md) can route new submissions to Codex or Antigravity. The [optional Studio worker](studio.md#review-worker-contract) can instead run a trusted custom editor.

For example, an editor can start the round, rebuild the cut, then register the result and reply to each note.

```sh
node src/cli.mjs review start --project my-film --round round-001

# After the editor renders the revised cut and its updated manifest
node src/cli.mjs review register --project my-film \
  --root /path/to/episode --version v2 \
  --video renders/v2.mp4 --manifest renders/v2.json
node src/cli.mjs review address --project my-film --round round-001 \
  --comment c001 --version v2 --reply "Held the opening shot for another second."
```

For a native cut, follow the instructions in `REVIEW.md` to copy the packaged source into a working directory before editing it. Keep the new render under the same episode root and register it with the same project ID and `--bundle`.

Choose **Check in v2** on an addressed note. Stable scene IDs let Folio map each endpoint to its scene in the revised cut while preserving the original times. If a scene is missing, check the approximate position manually. Choose **Approve** to accept the change or **Reopen** to return the note to the inbox with optional feedback. Round approval records the review decision. It does not publish the film.

## Review files

Each `<projectRoot>/review/rounds/round-NNN/` contains the following files.

- `REVIEW.md` lists instructions, scene sources, rebuild commands, previews and replies.
- `round.json` records note IDs, drawings, timestamps, remapped positions and decisions.
- `manifest-snapshot.json` preserves the reviewed version’s scene data.
- `frames/` contains the original and annotated JPEGs, SVG overlays and range filmstrips.

## Custom manifest

Use seconds for timestamps, unique scene IDs across a cut, and the same ID for a scene across revisions. The example describes a six-second opening scene. Add the following scene with its own time interval when using a transition.

For `review register`, write relative source and asset paths from the project root (`--root`). For [`studio register`](studio.md#bring-in-an-existing-workflow-or-render), write them from the manifest’s directory. The commands below are examples for the editor. Review Desk records them without running them.

```json
{
  "is_proxy": true,
  "master_time_offset_sec": 0,
  "master_time_scale": 1,
  "assembly_cmd": "python3 assemble.py --version v2",
  "scenes": [
    {
      "scene_id": "s01_intro",
      "label": "01 Opening Orbit",
      "t0": 0.0,
      "t1": 6.0,
      "local_t0": 0.0,
      "local_t1": 6.0,
      "renderer": "blender-eevee",
      "sources": ["scene01.py", "scene01_config.json"],
      "assets": ["build/s01.mp4"],
      "audio_cues": ["a01-1"],
      "dependencies": ["global_style.json"],
      "elements": ["Camera", "Terrain"],
      "transition_out": { "type": "xfade", "to_scene": "s02_map", "t0": 5.5, "t1": 6.0, "duration": 0.5 },
      "rebuild_cmd": "blender -b --python scene01.py"
    }
  ],
  "transcript": [
    { "cue_id": "a01-1", "t0": 0.25, "t1": 3.57, "text": "Opening narration sentence." }
  ]
}
```
