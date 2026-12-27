# Folio Studio

Use a project for a channel, a series or a niche. Each video keeps its own creative work, source references and review rounds. The project brief, production constraints, default contributor and audio preference apply across the slate. The browser and CLI share local files. Only open trusted projects. Native channels can run JavaScript modules and plugins with your permissions. Inspect the source, including code bundled with a cut, before you render. A worker you choose may send data to a service or incur charges.

## Try a real revision

From the Folio checkout, install the [local prerequisites](../README.md#local-setup). Choose a new or empty demo directory. The demo uses a bundled synthetic recording and local rendering.

```sh
node src/cli.mjs studio demo .folio/studio-demo
node src/cli.mjs studio serve .folio/studio-demo --open
```

Open **One turn, zero distance**. Look at the topic, script, visual sketch, fixed-axle scene, measured cues and assembly. This is one 14.1-second shot from the longer rolling-wheel starter. Folio renders the existing shot and seeds the stage records from it. The sketch and the editable stage notes are planning material. Editing them alone does not regenerate the picture.

The Short has a delivery target of 1080 × 1920. Its review proxy is 720 × 1280 at 30 fps. The native pipeline verifies the encoded movie, checks audio and picture durations, burns captions and writes SRT and WebVTT sidecars. The demo checks the three caption cues against the supplied script. Listen for timing and read the captions on the actual picture before signing off.

For a subscription-backed revision, use [Stage agents](agent-handoff.md). You can assign one agent to the scene and another to Audio, then submit both notes together. The following offline example uses a separate worker.

### Run the demo worker

Run the following in another terminal from the same checkout. If you already submitted the note in the [README demo](../README.md#local-setup), skip to step 3. The command runs the bundled [single-purpose adapter](../examples/studio/hold.mjs) once using the current shot's packaged code and assets. Use a POSIX shell and only run it with your trusted demo.

```sh
node src/cli.mjs studio worker .folio/studio-demo rolling-wheel --once \
  --command "$(node -p 'JSON.stringify([process.execPath,require("node:path").resolve("examples/studio/hold.mjs")])')"
```

1. Choose **Final review → Open Review Desk**. Pause on a frame. Place a pin or outline a region with **Freeform**.
2. Enter exactly **Hold the ending one second longer.** Choose **Add note** and **Submit review**. The example accepts just this one request in the round.
3. The worker starts the round, renders a new version with a longer hold, checks its duration, registers it and replies. The first revision takes the cut from 14.1 to 15.1 seconds. The original remains selectable.
4. Choose **Check in v2**, watch the ending and **Approve** or **Reopen**. A reopened item goes back to the inbox. Start a suitable worker for another pass. Use **← Studio** to see the checklist. Refresh it to pick up later changes.

The example has no language model. A different request stops it with a diagnostic. For a creative revision use a capable adapter or give the review package to an editor. A submitted round waits on disk even if the worker starts later.

## Render and deliver the demo

Keep the demo server open or restart it with the same `studio serve` command. The untouched demo uses v1 as its source. After the hold exercise, the active v2 bundle includes the extra second. Both have a channel and aligned takes.

1. In **Assembly**, save any stage edits. Choose **Master** under **Render profile**. Check the displayed source. If you trust it, check **I trust this source to run local code.** Choose **Start render**.
2. Watch the job status. When it shows **Completed**, open the **Review** link for the new version. Check the picture, narration and captions in Review Desk.
3. Return to Studio and open **Release**. Check the proposed folder beside the project and choose **Start delivery**. After completion, choose **Copy delivery path** and open that folder.

Open `film.mp4` and read `delivery.json`. Expect 1080 × 1920 at 60 fps, SRT and WebVTT captions, a poster and warnings about the draft review, thumbnail and release stages. **The demo keeps its visible “Shot proof” label even in the master.** Delivery creates a local copy. It grants no approval and publishes nothing. See [delivery checks](#delivery-checks) before sharing files.

You can also run the same exercise from the checkout with the CLI. To see where the time goes, [trace one render or delivery](studio-tracing.md). Check `review.active` and `review.versions` first. Replace both occurrences of `v3` if that version already exists. Choose a new destination outside the project.

```sh
D=.folio/studio-demo
node src/cli.mjs studio context "$D" rolling-wheel
node src/cli.mjs studio render "$D" rolling-wheel --version v3 --profile master
node src/cli.mjs studio deliver "$D" rolling-wheel --version v3 --dir .folio/wheel-handoff
```

## Create your own project

```sh
node src/cli.mjs studio init "$HOME/Movies/Field Notes" --title "Field Notes" \
  --brief "Short visual explanations for first-time viewers" \
  --compute "One local render at a time" --agent "Human"
node src/cli.mjs studio add "$HOME/Movies/Field Notes" sunrise --title "Sunrise" --format short
node src/cli.mjs studio serve "$HOME/Movies/Field Notes" --open
```

Start the server again to reopen the folder. Use a separate port with `--port` for another simultaneous project. Studio defaults to 8766. Standalone `npm run review` continues using its own registry and port 8765.

### Manage projects from the CLI

Run these POSIX shell examples from the checkout in another terminal. They assume the new project above, with no intervening settings edits. Run `node src/cli.mjs studio --help` for all options.

```sh
P="$HOME/Movies/Field Notes"
node src/cli.mjs studio discover "$P"
node src/cli.mjs studio list "$P"
node src/cli.mjs studio edit-project "$P" --base 1 --brief "Explain one observation per film."
node src/cli.mjs studio rename "$P" --base 2 --title "Daylight studies"
node src/cli.mjs studio edit-video "$P" sunrise --base 1 --format hd \
  --finish 2028-04-02 --release 2028-04-05 --voice "Recorded"
node src/cli.mjs studio rename "$P" sunrise --base 2 --title "First light"
```

- `discover` walks one or more supplied roots recursively. It skips symbolic links, `.git` and `node_modules` subfolders and stops at each project. Inspect both `projects` and `errors` in its JSON result. A scan can succeed with unreadable or invalid folders.
- `list` returns the project, videos, stage definitions, statuses and active cuts. Use `project.revision` or the matching video's `revision` as `--base`. Each settings edit increments its own counter. A conflict means you should reload and compare the changes. Renaming changes the display title. Folder paths, IDs, previous cuts and history stay in place.
- Only supplied settings change. Use `--finish ""` or `--release ""` to clear a date. Set `--format unset`, `hd`, `uhd`, `short` or `custom`. Switching to custom requires both `--width` and `--height`. Planning accepts integers from 1 through 16384 per side. [Master output](#render-from-saved-stages) has tighter limits.
- Data commands print JSON on stdout. Add `--json` for a JSON error on stderr with `error` and `code` fields and a nonzero exit status. A conflicting edit has code `409`. For `serve`, `--json` prints the local URL and root at startup.

To [inspect the look of a shot](studio-identity.md), run `studio identity DIR VIDEO --target scene/ID` locally. It previews the designer’s rules and selected files. A video without a library mapping returns `null`. Follow the [save and recovery guide](studio-identity.md#save-a-reviewed-selection) to pin a reviewed selection separately from the scene draft.

To [preview a Workshop callout](look-placement.md), use `studio look` with a shot request and a local guide inventory. Check the marker, leader and label on every visible frame before rendering. The preview reads the current designer choices and leaves saved cuts alone. To [check the encoded drawing](look-proof.md), run `studio prove-look` with the preview digest for the selected renderer. Switching between Remotion and HyperFrames requires a fresh preview.

### Read a Script from a fresh process

An agent needs the current Script assignment before drafting. Run this example from the checkout in a POSIX shell. Setup creates a disposable project. The context command starts a new Node process and reads the project without opening Studio or loading the browser, drawing library or movie renderer.

~~~sh
d=$(mktemp -d) || exit 1
p="$d/Workshop"
node src/cli.mjs studio init "$p" --title Workshop
node src/cli.mjs studio add "$p" gears --title Gears --format hd
printf 'Watch the axle.\n' > "$d/script.txt"
node src/cli.mjs studio save "$p" gears --target script \
  --base 0 --file "$d/script.txt"
node src/cli.mjs studio context "$p" gears --target script > "$d/context.json"
node -p 'const a = require(process.argv[1]).assignment;
  [a.target, a.base, a.inputs.story].join(" ")' "$d/context.json"
~~~

Expect `script 1 0`. The saved Script is at version 1 and Story has no saved version. Repeat the last two commands to read again. A fresh process can still benefit from cached files. Keep full context private. It contains other work in the video. Use the [scoped handoff](studio-operations.md) to share less.

If the read fails, discard its output and check the project, video and target before retrying. A successful read does not test the drawing, browser or encoding tools. Check the [renderer setup](renderers.md) before making a proof. Keep existing projects and cuts intact when repairing an installation.

If the drawing library is unavailable, you can still open the gallery, read assignments and correct the wording of an existing note that can reuse its saved images. New frame or range captures need the library. Studio checks label support before claiming review notes for an agent edit. Repair the local installation and check the round status before retrying a failed handoff.

If `studio serve` or `studio register` reports that the project changed during startup, check which folder is now at the requested path. Confirm the project and video before retrying.

## Use Studio over Tailscale

Work from another device while your project and render queue stay on the host. The browser sends edits straight to the same files. Studio starts with access limited to this computer.

![Studio’s Remote access dialog starts on This computer only. Enable Tailscale allows paired browsers to edit and run jobs on this computer.](diagrams/remote-access.png)

1. Connect both devices to Tailscale. On the host, check that [`tailscale status`](https://tailscale.com/docs/reference/tailscale-cli) works in the terminal that starts Studio. Keep the host awake and Studio running.
2. Open your project on the host with `folio studio serve DIR --open`. In the top bar, choose **Remote access** (the devices icon beside the keyboard), then **Enable Tailscale**.
3. Choose how long to pair the next browser. Leave the box empty for up to **24 hours**. For your own travel laptop, check **Keep paired until revoked**. Changing the option replaces the one-time code immediately.
4. On the laptop, open the displayed **Studio address** in your usual browser profile. Enter the new code and choose **Connect to Studio**. The code expires after ten minutes, one use or eight incorrect attempts. The next pairing defaults to 24 hours again.

<img src="diagrams/remember-browser.png" width="482" alt="Keep paired until revoked checked in Remote access. This issues a new one-time code.">

**Before you travel**, bookmark the address, close the browser and reopen it. On the host, the laptop should appear under **Paired browsers** with **Until revoked**. Try the [wheel demo](#try-a-real-revision) and save a topic edit on the laptop. The new text should appear in the idle host tab within a few seconds.

- **Revoke** removes an individual browser on the host, even with Tailscale access turned off. Check the device, browser and pairing time to distinguish profiles. You can also choose **Forget this browser** on a remembered device or **Disconnect this browser** on a temporary one.
- **Turn off** disconnects everyone and ends temporary sessions. Remembered browsers can reconnect when you enable access on the same host, project folder and port. Stopping Studio has the same effect. Disconnecting leaves queued and running jobs in place.
- Folio sets no time limit on remembered access. Use a regular window and retain site data. Folio renews the browser cookie during use. [Browsers can expire or remove cookies](https://developer.chrome.com/blog/cookie-max-age-expires), including after a long absence. A missing cookie, changed Tailscale device identity or address, or a different browser profile requires another code. Revoke any unused entries on the host.

**After upgrading**, check **Paired browsers** on the host. An entry marked **Pair again** cannot connect. Older grants lack the folder identity needed to distinguish a replacement project at the same location. Revoke unused entries. For a device you still trust, issue a fresh code and pair in its usual profile. Select **Keep paired until revoked** again if you want access after a restart.

Before returning to an older Studio build, turn off remote access and revoke saved browsers on the host. Older builds can still recognize their original credentials. Switching between Node and Bun on the same build preserves remembered access to the same project and port.

**Who can edit?** Pair only trusted devices. A paired browser can read project data including paths, stream and download available files, edit stages, submit reviews and run jobs on the host. When [automatic handoff](agent-handoff.md) is enabled, a paired browser can submit notes that consume the host’s subscription. A running review worker may also act on submissions. There is no viewer-only role. Only the local browser can issue codes or manage access.

**What syncs?** Active Studio tabs check for saved changes on this server every two seconds. If you’re editing, Studio keeps your draft and offers **Open latest** in another tab. Compare your changes there before saving again. There’s no live co-typing or offline write queue. Refresh for changes made directly on disk, through the CLI or by another server. Review Desk checks for saved rounds separately.

For lower-bandwidth playback, [prepare a streaming copy on the host](interactive-review.md#play-a-cut-over-a-slower-connection). On paired browsers, **Final review** and Review Desk use the copy when available and otherwise play the original cut. Release downloads still use the original files.

**Connection details.** Studio uses HTTP over [Tailscale’s encrypted connection](https://tailscale.com/docs/concepts/tailscale-encryption). Browsers may show an HTTP warning or require manual copying. Use the exact address shown. Studio needs a directly assigned [Tailscale IPv4 address](https://tailscale.com/docs/concepts/tailscale-ip-addresses) and a visible peer. Allow the chosen TCP port (default 8766) between these devices in your Tailscale policy and host firewall. Keep the port private. Avoid port forwarding, public proxies and untrusted services on the same address. Studio periodically rechecks Tailscale status and disables access if the check fails or the address changes.

To start with remote access enabled for this run, use `folio studio serve DIR --tailscale --open`. The terminal prints both addresses. Get the code from **Remote access** in local Studio. For remembered browsers, reuse the same port on restart. Avoid `--port 0`, which picks a free port each time. The standalone `npm run review` server stays local.

### If the session ends during an edit

Keep the draft tab open. Ask the host for a new code. Choose **Pair again** to open a separate tab in the same browser profile. Enter the code there. When the draft tab reconnects, check the latest saved version before choosing **Save revision**. If the last reply was lost, look for the revision, review note or job on the host first. Pairing never replays these actions.

[Recover a Script or Review Desk draft](remote-recovery.md) · [Check a second device with the wheel demo](remote-device-check.md)

## Working in Studio

Choose a title in **Videos** to open its production stages. For a registered cut, the preview opens **Final review**. On the host, Studio samples nearby preview frames in your browser. Over Tailscale, cards show the cut version and duration so browsing the gallery uses no video bandwidth. Switch between grid and list views with the controls next to **New video**.

**Videos** starts with the earliest planned release. Choose either direction for release date, production due date or title. Dates with the same value are ordered by title. Videos without the selected date always appear last.

To find the next Short to release, choose **Shorts** and **Upcoming**. This includes today in your browser’s time zone. Choose **With a cut** instead to see Shorts available for review, or **Unscheduled** to find those without a release date. Search by title or folder ID to narrow the results further. **Clear filters** restores the full list in your chosen order. The calendar and render queue keep their own order.

Studio remembers the sort order, filters and layout for each project in this browser. Search text stays in the current tab. These choices leave project files and other editors’ views unchanged.

### Keyboard controls

Press **?** outside a text field or choose the keyboard icon in the header to see shortcuts. Use **⌘** on Mac or **Ctrl** on Windows and Linux. The first **Tab** on a newly opened page reveals a shortcut to the project content or stage editor.

| Keys | Action |
| --- | --- |
| **Enter** | Confirm a single-line text field. In a text area, insert a line break. |
| **⌘/Ctrl + Enter** | Submit the form you're editing, including project and video settings, a scene, a stage revision, a discussion comment, performance notes or a cut registration. In the handoff prompt it copies the text. |
| **⌘/Ctrl + S** | Save a changed stage. Inside project, video, scene or performance dialogs, save the open form. |
| **⌘/Ctrl + K** | Search videos, IDs, stages and actions. Use **↑** or **↓** to choose a result and **Enter** to open it. Try `Edit stage text`, `Add comment`, `Project queue` or `New video`. |
| **Tab** / **Shift + Tab** | Move forward or back through controls. Press **Space** to toggle a checkbox or activate a focused button. |
| **←** / **→**, **Home** / **End** | Move focus along the project tabs, stage links, scene links or tag choices. The stage list also takes **↑** and **↓**. Press **Enter** to open the selection. |
| **Esc** | Close the current dialog or exit **Focus mode**. The focus button beside **Video settings** hides the side panels. |

For instance, while drafting a script, press **⌘/Ctrl + K**, search for `Add comment` and press **Enter**. Type a comment and press **⌘/Ctrl + Enter** to post it. Your script stays unsaved. You can return with `Edit stage text` and save the revision separately.

**Sketching.** Tab to the storyboard canvas in **Visual ideas**. The arrow keys move the pen by 1% of the picture. Hold **Shift** for 10% steps. Press **Space** or **Enter** to start a stroke, move and press again to finish. **Esc** cancels the current stroke. Leaving the canvas or saving finishes it. Use **⌘/Ctrl + Z** to undo and **⌘/Ctrl + Shift + Z** to redo.

**Local jobs.** From render profile, trust, job priority or delivery suffix, **⌘/Ctrl + Enter** activates the displayed start, queue or retry action. Plain **Enter** in the delivery suffix also starts delivery. For renders, use **Space** to explicitly confirm trust first. See [queue reordering](#set-priorities-and-reorder-jobs) and [keyboard review](interactive-review.md#review-with-the-keyboard).

### Project and stage controls

- **Project settings** holds creative identity, audience, compute limits and contributor and audio preferences. Keep private work and provider credentials out of a public checkout. The demo path is ignored by Git.
- **New video** creates a folder. For video and scene IDs, use up to 80 lowercase letters and digits with single internal hyphens. The ID `projects` is reserved. Delivery formats are undecided, 1920 × 1080, 3840 × 2160, 1080 × 1920 and custom. Registering a cut preserves its actual resolution.
- **Calendar** displays production due dates and planned releases. Set dates in **Video settings**. It does not schedule an upload.
- **Topic → Story → Script → Visual ideas → Scenes → Audio → Assembly → Final review → Thumbnail → Release** is an editable sequence. You can start anywhere. Draw and undo pen strokes on the sketch board. A board holds up to 400 strokes and 20,000 points.
- **Scenes** includes a shot-order note and independent scenes. Enter the visual identity, on-screen action and reconstruction recipe. Include lighting, materials, camera, frame range, Blender steps, dependencies, versions and seeds when applicable. Use the JSON object for reusable elements and tool-specific configuration.
- **Discussion** adds named comments to the version being discussed. Names are supplied by contributors. Refresh to read other writers' changes. **Save revision** explicitly persists the editor. Leaving with unsaved work triggers the browser's confirmation where supported.
- **Compare** displays two saved revisions side by side. Restore any earlier version as a new draft of that item. It retains the source revision's input references. Changed upstream stages flag downstream work for inspection. Review renders can continue with warnings. Master renders require current production inputs.
- **Release** records planned title, description, tags and separate notes on assets, music and voice rights. The thumbnail stage holds direction and file references. People remain responsible for approvals, rights checks and publication.
- **Assembly** and **Release** run [local jobs](#browser-jobs). Their **CLI** sections also let you copy commands. The render command includes the server's selected channel, episode and recordings where supplied, or the active bundle version when available. Check the paths and replace any placeholders before running it from the checkout. Reload Studio after a CLI render to see the active cut.

## Prepare an upload package

Save a video-relative path such as `assets/cover.png` in **Thumbnail** to preview and download your artwork. In **Release**, save the title, description, tags and pinned comment to get individual **Copy** buttons. The package shows the saved revision. Check the version and [delivery checks](#delivery-checks) before sharing anything.

Studio links the registered active cut even when it is a review proof. To supply separate files, use the Release configuration fields `master_file` (MP4), `cover_file` (PNG, JPEG or WebP), `captions_srt`, `captions_vtt` and `release_json`. Put these files under the video's `assets/` or `cuts/` folder and use relative paths without symbolic links. A saved Thumbnail takes precedence over `cover_file`. Optional `ab_titles` accepts a list of title variants.

These are local shortcuts. A supplied master path or `ready_to_upload` flag does not verify a master, change the delivery receipt or publish anything.

## Mark standout videos

When a video does better than usual for your project, click **Standout** beneath its title in the grid, list or video editor. A green check confirms the mark. Click again to remove it and keep the notes. You decide which videos qualify. The mark is independent of stage completion, review approval and publication.

1. Choose **Add notes** to record what you noticed. For example, compare first-week views with your last ten Shorts. Give a specific technique a reusable tag such as `cold open`, `single subject thumbnail` or `split screen`.
2. Open **Standouts** in the project. When the collection spans formats, choose one to compare similar videos. **Repeated tags** shows tags shared by at least two marked videos in the selected group. Each video counts once per tag, ignoring capitalization and extra spaces.
3. Select a tag to see its videos together. Follow **Thumbnail**, **Topic**, **Script** or **Scenes** to inspect the current work. A mark belongs to the video across revisions. Mention the exact cut or thumbnail in your note if it matters.

If `cold open` appears on 3 of 5 standouts, check how often you used it on other videos before choosing your next experiment. The counts describe your marked set. Folio does not fetch YouTube analytics or establish why a video succeeded.

### Standouts from the CLI

Use `performance.revision` from `studio context` as `--base`. Start with `0` if `performance` is `null`. These examples assume no previous mark or notes.

```sh
P="$HOME/Movies/Field Notes"
node src/cli.mjs studio performance "$P" sunrise --base 0 --standout yes
node src/cli.mjs studio performance "$P" sunrise --base 1 \
  --tags "Cold open, Split screen" --note "Twice our usual first-week views."
node src/cli.mjs studio list "$P"
node src/cli.mjs studio context "$P" sunrise
```

`list` includes a `performance` object keyed by video ID. Filter on `standout: true` because unmarked records can still have notes. Use `--standout no` to remove the check, `--tags ""` or `--note ""` to clear individual fields. Each record holds up to 12 tags of 60 characters each and a 2,000-character note. A conflicting save returns code 409.

Studio creates `videos/<id>/standout.json` on the first edit. It holds the latest observation with its own revision counter. Edits leave queued jobs, saved stages and delivery metadata alone. Notes are included in video context shared with a configured review worker. Keep sensitive analytics out of notes if you share that context.

## Browser jobs

### Choose the render source

Use `studio serve DIR [--port 8766] [--open] [--tailscale] [--channel DIR [--episode ID]] [--recordings DIR]`. The server resolves external paths at startup. Its choices apply to every video it serves. To change them, restart the server with the new flags and reopen the video.

- **Picture.** A startup `--channel` takes precedence over the active cut. Use `--episode` with that channel to select a template. Otherwise Studio looks for the video ID in the channel. Without a channel flag, the active cut must have a local Folio bundle with its packaged project and receipt. An imported MP4 alone cannot supply a render source.
- **Sound.** Studio uses startup `--recordings` first, then Audio's saved `config.recordings`, then the `takes/` folder in the selected channel or bundle. Provide aligned recordings for the selected shots. See [stage fields](#stage-fields-the-renderer-reads) for the required layout and transcript checks.
- **Trust.** Inspect the channel or bundle, components and plugins before each render. They run with your local permissions. The trust checkbox confirms your choice and provides no sandbox. The page can request the fixed pipeline with a review or master profile. It cannot supply a shell command, speech worker or arbitrary external path. Use the [render CLI](#render-from-saved-stages) to select a different source version, override subtitle settings or explicitly run a voice worker.

### Start and monitor

Save your stage edits before starting. In **Assembly**, select **Review** or **Master**, confirm the displayed source and choose **Start render**. Studio reserves a cut number and registers that version in Review Desk on success. In **Release**, a current Studio master enables **Start delivery**. When the project already has work, the buttons say **Queue render** or **Queue delivery**. [The demo](#render-and-deliver-the-demo) walks through both operations.

Browser delivery always creates a new folder **beside** the project. For example, project `/work/study`, video `axle` and master `v2` give `/work/study-axle-v2`. An optional **Delivery suffix** of `client-2` gives `/work/study-axle-v2-client-2`. Use up to 48 ASCII letters, digits or hyphens. Check the displayed path before starting. Existing folders are preserved. Use a fresh suffix for another copy. Delivery never uploads the files.

- Open **Project queue** on the project page or inside any video to see unfinished work across the project. Select a video title in the queue to open its Assembly or Release stage.
- Follow the current operation and elapsed time on the video's stage page. The shot count includes cached shots and shots already present in a [verified film](registration-performance.md#what-makes-a-render-reusable). An unchanged recorded cut can go straight from checking the bundle to verification and registration, even if the shot cache is empty. While drawing an uncached shot, the frame count tracks pictures sent to the encoder for that shot. A hold can reuse one drawing across many playback frames, so the count can be much smaller than the finished film's frame count.
- During delivery, file counts advance after checksum verification. Phases without a known count, such as decoding the movie, show activity without an estimated percentage. Review the warnings on completion.
- In **Assembly** or **Release**, expand **Recent jobs** to see up to four other finished attempts. Studio keeps the last 12 finished browser attempts per video, across both operations, in `.folio/studio-jobs/VIDEO.json`.

### Set priorities and reorder jobs

**One browser job runs at a time per project**, even across videos and multiple servers. Renders and deliveries share the same **Project queue**. The active job stays first until it finishes or you cancel it. Direct CLI renders, deliveries and review workers run separately. Check the queue before using the CLI so you avoid a reserved cut number or delivery path.

In **Assembly** or **Release**, set **Job priority** to **High**, **Normal** (default) or **Low** before submitting. Studio runs eligible High jobs first, then Normal, then Low. Within each priority, jobs start in submission order unless you move them.

Expand **Project queue** and drag a waiting job by its grip with a mouse, pen or finger. You can move a job paused before it started. Once a job starts, its position and priority stay fixed, even while paused.

- **Choose a position.** Drop on the upper half of another waiting row to place the job before it, or the lower half to place it after. The amber line marks the insertion point. The moved job takes the other row’s priority.
- **Join the end of a group.** Drop on **High**, **Normal** or **Low** above the queue. Each target shows its waiting count and accepts drops even when the group is empty.
- **Use the keyboard.** Changing **Priority** in the row puts the job at the end of the new group. Tab to **Move up** or **Move down** and press **Enter** or **Space** to swap neighbors within that group.

Press **Escape** or release away from a valid target to cancel a drag. If the waiting order in either group changes during the drag, Studio rejects the move. Check the updated queue and try again.

Studio reserves each cut number when you submit the job. Reordering keeps that number and the selected source. **The last render to finish successfully becomes the active cut for its video.** For example, if you move a v2 review ahead of a v1 master, the master becomes active when it finishes. A queued delivery stops if another render replaces its selected master before it starts. Check the new cut before starting a separate delivery in **Release**.

### Pause, resume or cancel

| Job in Project queue | What the controls do |
| --- | --- |
| **Queued** | **Pause** skips this job while others run. **Resume** makes it eligible again in its current position. **Cancel** removes it immediately. |
| **Running** | **Pause** or **Cancel** takes effect at the next checkpoint. A long encode or file operation can keep the job in **Pausing** or **Cancelling** for a while. |
| **Paused** after starting | The job holds the active slot. **Resume** continues the same attempt. **Cancel** ends it and frees the slot once the worker stops. |
| **Finalizing** | The final save has begun. Controls are disabled so cut registration or delivery can finish. |

Each video can have one unfinished render per profile. Multiple deliveries of one active master need distinct suffixes. Changing only the capitalization still counts as a duplicate. The project can hold up to 128 unfinished browser jobs, including paused jobs. If the queue is full, wait for a slot or cancel an unwanted job. Existing jobs keep their places. Choosing another priority does not bypass these limits.

If a worker goes two hours without a checkpoint or result, the dispatcher stops it. Time parked at a pause does not count. Individual media commands have shorter limits. If a trusted component hangs while drawing v2, check that v1 is still active and fix the component before retrying. Check for a surviving external tool or scratch files if the machine or dispatcher stopped abruptly.

### Reconnect to a project

You can change stages, close the tab or stop the Studio server. A separate local process keeps the submitted work, including queued and paused jobs, while it stays alive. Reopen the same project to monitor or control it. Restarting the server with new source flags affects future submissions. To stop work, use **Cancel** and wait for **Cancelled**.

#### Follow one job across a reconnect

In the [wheel demo](#render-and-deliver-the-demo), start a Review render in **Assembly**. Bookmark the page after Studio confirms the start. The address now includes `job=` and the attempt's ID. **Project queue** and **Recent jobs** also link to individual attempts.

Try pausing the review and queuing a master in another tab. Reopen the bookmark. You should still see the paused review, its reserved version and the last confirmed step. Resume it from **Project queue**. The same link follows the review to its result even if the master starts.

~~~mermaid
flowchart TD
    A[Reopen job link] --> B[Read video history]
    B --> C{Same job ID?}
    C -->|Yes| D[Show saved status]
    C -->|No| E[Check the queue]
~~~

Reconnecting only reads job status. While offline the open tab keeps the last confirmed progress and your unsaved stage edits. Save drafts before closing or manually reloading a tab. **Show latest** leaves the selected attempt without starting work. For a historical delivery, check the new suffix and priority before retrying. If an ID is missing, expired or belongs to a different video, check the project, video and recent jobs before deciding what to do.

An agent can read the same browser jobs with Studio stopped. Run the first command to list the video's attempts. Set `JOB` to the full ID of the review, then run the second command.

~~~sh
D=.folio/studio-demo
node src/cli.mjs studio jobs \
  "$D" rolling-wheel

node src/cli.mjs studio jobs \
  "$D" rolling-wheel --id "$JOB" --json
~~~

Look for one entry in `jobs` with the same `id`, `version`, `status` and last reported `phase`. The list includes active attempts, the 12 most recent finished browser jobs and any older jobs with an unresolved outcome. The command omits paths, worker errors and media. A completed job is a historical record. Check the current cut before delivery.

A bookmark showing **Outcome unknown**, or a CLI status of `unknown`, means the last save may have finished. [Inspect the cut or delivery](#check-an-interrupted-save) before considering another attempt. If you need a separate delivery after inspection, choose a fresh suffix. The command never retries a job.

With `--json`, an unknown ID returns code 404 on stderr. Check the video and list its jobs again. For code 409, check for a replaced project or conflicting records. For code 400, check the ID and local files. Preserve damaged records for inspection. Do not edit a live queue.

If a start response was lost, inspect **Project queue** and **Recent jobs** before submitting again. Once a job has a recorded result it leaves the queue, even if Studio stopped between saving that result and removing the queue entry. Restarting Studio never replays work from disk. Keep the project in place until the queue is empty. Copying a project back to the same path cannot transfer a pending job to the copy. If a folder moves, inspect both locations and reopen the original before submitting any work.

### Check an interrupted save

Suppose **Master render v2** disappears from the queue after the computer restarts. Reopen the original project and check **Assembly**. For a delivery, open **Release** and check the suffix too.

- **Completed** means Studio recorded the result. Open the existing cut or delivery. Starting again could create a second copy.
- **Failed** before the final save means the worker stopped without publishing the job. Check the error and the saved inputs before [retrying](#recover-from-changes-or-failure). A verified render bundle may still be reusable.
- **Outcome unknown** means the final save started and Studio cannot confirm how it ended. There is no **Retry** for this attempt. Keep the job record, the original files and any partial folders. An empty queue alone tells you nothing about publication.

For an unknown render, check the active version and the list of cuts in Review Desk. In project `study`, open `videos/axle` and look for `review/versions/v2/manifest.json`. Follow its `video_rel` from the video directory to the registered movie. Set `BUNDLE` to the folder containing that movie and `receipt.json`. From the Folio checkout, verify the bundle and decode the movie.

~~~sh
node src/cli.mjs verify "$BUNDLE"
~~~

Look for `fullDecode` set to `true`, compare the revision and movie hash with the manifest and play the film with sound. A verified bundle alone does not establish registration.

For a delivery with suffix `client-2`, inspect `study-axle-v2-client-2/delivery.json` beside the project. Compare its version, revision and receipt with the registered master and verify the listed file hashes. A folder name alone cannot prove success.

If the files agree, use the existing output. If evidence conflicts, stop and have the project owner check it. Only start a separate job after inspection, with a new cut number or a fresh delivery suffix. Reload an older page before starting another job. Studio keeps unknown attempts alongside the 12 most recent jobs so their cut numbers and delivery paths stay reserved. Studio also recognizes older **Failed** records that still carry the final save flag. For other interruptions recorded by an older version, apply the same checks before retrying.

### When the project disk fills up

Suppose you start a Review render for `rolling-wheel` and Studio reports that it cannot confirm the queue update. Stop submitting work. Check free space and the project owner's storage quota. A remote browser may only say **Check Studio on the host**. Leave the queue, history, receipts and output folders in place.

The warning stays visible and queue controls stay disabled in the open page, even if only the storage error status arrived. A background update cannot clear it. After freeing space, select **Refresh job settings** or reopen the project after saving your draft. Check **Project queue** and **Recent jobs**. From the project host you can also [read the saved attempts](#follow-one-job-across-a-reconnect) without starting a worker.

~~~sh
node src/cli.mjs studio jobs \
  .folio/studio-demo rolling-wheel --json
~~~

- If the attempt is still queued or running, follow that ID. A failed pause or cancel can leave the previous state in force.
- If the result is complete, use the existing output. If the outcome is unknown, [inspect the cut or delivery](#check-an-interrupted-save) before doing anything else.
- If no matching attempt was admitted, check the destination and submit once when ready. A storage error never authorizes an automatic retry.

If a worker reports a full disk or quota error, its dispatcher stops before starting the next job. Once the host receives that warning it refuses new submissions to the stopping dispatcher. Check every waiting attempt from that dispatcher. Unfinished jobs appear as interrupted once the dispatcher exits. Other Studio processes can still have work in progress.

Studio discards its own incomplete queue writes when it can verify ownership. If a full disk prevents releasing a lock, Studio rechecks ownership before one more cleanup attempt. It never repeats the operation. A stopped process or persistent storage error can leave a temporary file or lock behind. If writes stay blocked after freeing space, check running jobs and restart the affected Studio host when safe. Leave lock files in place for automatic recovery.

### Recover from changes or failure

Studio checks the source selection, video settings, saved revisions, review state and active cut at submission and when work starts. A new saved revision can make a waiting job fail even if the text is identical. Renders queued together for one video can follow each other in either order if the other saved inputs still match. Registering an unrelated cut can invalidate waiting work. Keep the trusted source files available and unchanged while work is queued.

If inputs changed, finish or save open edits, choose **Refresh job settings** when offered and check the new source and version. A background refresh leaves unsaved stage edits and unfinished comments in place. Save drafts before manually reloading or closing a tab.

For a **Failed** job, read the error and correct the cause. Save any changes. You can also retry a **Cancelled** job.

- In **Assembly**, select the same profile, check the source and confirm trust again, then choose **Retry render**.
- In **Release**, check the destination, change the suffix if needed and choose **Retry delivery**.

The retry option applies to the latest failed or cancelled attempt for the selected render profile or current delivery version. A newer attempt can supersede it. Check **Job priority** before retrying. A retry gets a new queue position, current saved inputs and its own history entry. Studio never automatically retries a stopped job.

## Project files and handoff

```text
studio.json
videos/sunrise/
  video.json
  standout.json
  stages/script/v1.json
  stages/script/comments.json
  scenes/opening/v1.json
  components/
  assets/
  cuts/
  review/
.folio/review/
.folio/studio-jobs/.queue.json
.folio/studio-jobs/sunrise.json
```

Stage folders and review data appear as used. The registry indexes video folders by absolute local path. Stage JSON uses video-local IDs and relative references. Keep external sources available. Moving the whole workspace to another machine and relocating review registry paths is still manual.

Each revision is a new JSON file. For example, the following script record depends on story version two.

```json
{
  "schema": 1, "video": "sunrise", "target": "script", "version": 1,
  "parent": null, "created": "2026-12-01T10:00:00.000Z",
  "agent": "Writer A", "status": "draft", "summary": "Opening pass",
  "inputs": {"story": 2}, "outputs": {"text": "Watch the clock's shadow."}
}
```

The optional output fields are `config` and, for visual ideas, `board`. The board stores normalized pen strokes. An input of zero means that work had no saved revision yet. Studio writes new files exclusively, serializes project edits and rejects a mismatched base. Project settings, schedules and discussions are mutable. Files are ordinary local files, so preserve the originals outside Studio too.

To find what needs another look before changing a Script, [follow inputs and consumers](studio-traversal.md). The local CLI can list videos, stages, scenes and revision numbers without returning draft text.

For a text edit to an existing Script, try the [guarded script walkthrough](studio-operations.md). It checks the Story twice, preserves configuration and gives you a receipt you can recover after a lost reply.

**Prepare handoff** gives a contributor a prompt with a command to retrieve the project brief, video settings, all current records, comments, review references, target, inputs and base version. The contributor needs local file access. Only share that full context with someone authorized to see the video. Keep credentials out of prompts and records.

```sh
P="$HOME/Movies/Field Notes"
T=$(mktemp -d)
printf '%s\n' "Watch the clock's shadow." > "$T/script.md"
printf '%s\n' "A shadow crosses the dial." > "$T/rewrite.md"
node src/cli.mjs studio context "$P" sunrise --target script
node src/cli.mjs studio save "$P" sunrise --target script --base 0 --file "$T/script.md" --agent "Writer A"
node src/cli.mjs studio note "$P" sunrise --target script --base 1 --author "Director" --text "Open on the shadow."
node src/cli.mjs studio context "$P" sunrise --target script > "$T/assignment.json"
cat "$T/assignment.json"
guard=$(node -p 'require(process.argv[1]).assignment.digest' "$T/assignment.json")
node src/cli.mjs studio save "$P" sunrise --target script --base 1 \
  --if-assignment "$guard" --file "$T/rewrite.md" --status ready
node src/cli.mjs studio search "$P" shadow --video sunrise
node src/cli.mjs studio compare "$P" sunrise --target script --from 1 --to 2
node src/cli.mjs studio restore "$P" sunrise --target script --base 2 --from 1
```

For a Script handoff with full outputs, keep `assignment.digest` from the context you actually reviewed. Pass it as `--if-assignment DIGEST` alongside the same `--base` on `studio save`. On conflict, keep your draft and compare fresh context before trying again. Without that guard, a save refuses an already stale Script but cannot detect a changed brief, discussion or a Story edit before the first Script. Other targets still check only their base on CLI save. Manual edits in the browser keep their existing base and direct input checks.

Use `--target scene/opening` for one shot. Read `assignment.base` from `context --target` for a save, comment or restore. This is the target's latest version, initially zero. A comment leaves that counter unchanged. The restore above creates script version 3 as a draft. Supply a complete output object with `--outputs file.json` to keep structured configuration or a drawing. A save replaces the entire output of that target. The previous contributor or model label carries forward. Set `--agent` to change it. A new target falls back to the video and then project preference. The labels carry intent, without authenticating an identity, choosing a provider account or launching a session.

The statuses are `draft`, `requested`, `working`, `failed` and `ready`. Include `--summary` for a request or failure. To resume a stage, read the latest context and save against its new base. Recording a request does not enqueue a model call.

### Search and compare

`search` returns `{root, query, results}`. A case-insensitive substring matches video titles and IDs, scene IDs and the latest saved `outputs.text`. With `--video ID`, matching stage names and labels also appear, even for empty stages. Each hit identifies its kind, video and title. Stage and scene hits add the target, label and version (null for unsaved work), with an excerpt around the first text match. Comments, older revisions, configuration, sketches, review notes and media are outside the search.

`compare` takes positive revision numbers for one stage or scene. Omit `--to` for the latest version. The JSON contains both full records in `from` and `to`, plus a `changes` summary.

- `metadata` lists changes to agent, status, summary or restore origin. `inputs` and `config` list changed top-level keys.
- `text` describes one replacement with a one-based `startLine` and arrays of `removed` and `added` lines. Unchanged lines between edits stay in the block.
- `board` gives the old and new stroke counts and zero-based indices of changed strokes. Unchanged text or board entries are null. This command compares saved records only. Use Review Desk to inspect movies.

### Bring in an existing workflow or render

The [workflow engine](workflows.md) still owns execution, approval and integrity checks. Import a complete text artifact by replacing `--file` on a save with `--workflow PATH --stage STAGE --role ROLE`. Studio checks freshness, required approval and SHA-256, and records the workflow revision and digest. This is a snapshot of UTF-8 text up to 1 MB.

For an existing movie, choose one of the two registration forms below. The CLI resolves `--file`, `--manifest` and `--bundle` from your working directory. In the browser, you can also place an MP4 directly in the video's `cuts/` folder and use **Final review → Refresh cuts and requests**.

```sh
node src/cli.mjs studio register "$P" sunrise --version v1 --bundle /path/to/folio/render/review
node src/cli.mjs studio register "$P" sunrise --version v2 --file ./revised.mp4 --manifest ./revised.json
```

An external MP4 is copied into the video's cut folder. A video already within the video directory is registered in place. Keep each registered file intact. Native bundles supply scene IDs, source links, captions and rebuild recipes. External source files stay where they are. A [custom manifest](interactive-review.md#custom-manifest) resolves source references relative to its own directory. Without it, the cut is a single scene. Stable IDs allow Review Desk to map notes to the same scene in a revised version.

### Keep editing while a cut is checked

Place a finished MP4 in the video's `cuts/` folder, refresh **Final review** and register the file under a new version. While Folio reads the movie, you can keep working on the current review. A short-lived worker checks the media, hashes local sources and prepares the waveform. Only the host can publish the result. It rechecks the files, permissions and active cut before saving.

For example, register v2 and start a draft before the response arrives. The editor keeps the draft on the revision you saw. Finish or copy the draft before refreshing the cut list. If another editor saved a change, compare the two versions before saving again. A saved note on v1 stays with v1.

Leave the project, candidate, source files and local assets in place until registration finishes. If another cut wins, the source changes or access expires, check the active version and refresh the list. Reconnect if necessary. Review the intended inputs before registering again. If a connection drops or a folder moves, check the original project for a saved version, worker lock and replies. Confirm the worker has stopped and inspect the agent history before retrying. A second submission could repeat a paid request.

Use the [local measurement guide](registration-performance.md) to compare registration with reuse of an already verified render.

## Switch and compare scene renderers

A scene ID follows a shot across cuts. Give one scene two implementations, keep the same narration, and compare both at the same moment. Folio can run its own component, a [Remotion composition](renderers.md#set-up-remotion), a HyperFrames HTML project or a Blender script or file. Each visual needs an implementation for the renderer you choose. Folio does not translate one scene language into another.

### Compare the four wheels

In one take, the wheel turns once while its axle stays fixed. Each artist’s choice changes how clearly you can follow the mark back to the same spot.

![Four synchronized widescreen cuts at frame 55 in Studio. Clockwise from top left, Folio outlines six spokes, Remotion draws a wire wheel, Blender models an enamel flywheel in 3D, and HyperFrames animates a blue rotor.](diagrams/compare-renderers.png)

The [default demo](../README.md#local-setup) renders just the native Short. Add `--format hd` to make a standalone 16:9 demo instead. To render **all four versions**, prepare [Remotion and its browser](renderers.md#set-up-remotion), [HyperFrames and Blender](renderers.md#run-a-renderer-workflow). The Blender example uses Workbench and needs graphics support even in background mode. Use a new or empty folder.

```sh
node src/cli.mjs studio demo .folio/wheel-studies --renderers
node src/cli.mjs studio serve .folio/wheel-studies --open
```

This builds two separate videos with four registered review cuts each. The 16:9 video uses 1280 × 720 and the 9:16 Short uses 720 × 1280. Each gets its own camera layout, storyboard and caption wrapping. To build just one set, add `--format hd` or `--format short` to the first command. Use the second command to reopen saved work. Viewing cuts requires only the local Studio and a browser with H.264 support.

Open either video, then **Scenes → fixed-axle → Compare renders**. Scrub to frame 55 during the turn and frame 260 for the measurement. All four use the same recording, 30 fps clock and camera cues. Review the styles as separate designs. This example does not measure renderer quality or speed.

| Cut | Picture | Look for |
| --- | --- | --- |
| v1 | [Folio](../channels/starter/components/wheel.mjs) | The black dot on the six-spoke outline |
| v2 | [Remotion](../channels/starter/components/FixedAxle.jsx) | The wire spokes, tread and orange patch |
| v3 | [HyperFrames](../channels/starter/components/fixed-axle.html) | The blue rotor and animated dimension arrows |
| v4 | [Blender](../channels/starter/components/fixed-axle.py) | The depth of the tyre, metal hub and stand |

Choose **2 cuts**, **3 cuts** or **4 cuts** in the comparison header. Picking a version that is already visible swaps the two panes. Changing the pane count keeps the playhead at the same elapsed time when possible. A direct link can also open the comparison. Append `&compare=4&frame=55` to a scene URL.

Comparison plays muted videos aligned to each cut’s own scene boundary. The slider and arrow keys step at the highest frame rate. Shorter scenes hold their last frame. If a cut lacks this scene ID, choose another cut. Use **Compare** in the revision header for text and configuration differences, and **Review Desk** for notes and audio.

### Try the fixed axle

To change just one renderer in the ordinary demo, start with the original v1 and prepare only the engine you want to use.

1. In **One turn, zero distance → Scenes → fixed-axle**, choose **Remotion**, **HyperFrames** or **Blender** under **Scene renderer** and **Save revision**. This changes only the selected scene.
2. Open **Assembly**. Choose **Review**, inspect the indicated source, confirm you trust it, and **Start render**. The [project queue](#browser-jobs) registers the next cut when the checks pass. A failed render leaves the previous cut active. A pause or cancellation may wait for an external render to finish.
3. Return to **fixed-axle → Compare renders** to inspect v1 and v2. Repeat for the next renderer. If a tool fails during `--renderers`, fix its setup and retry the saved scene from Assembly. Completed cuts remain available. Use a new directory for a fresh demo.

To go back, select **Folio**, save, and render a new version. Existing cuts stay available. Assembly rebuilds the cut and reuses matching cached pictures. An edit to narration, timing, theme, dimensions or a shared dependency can affect more than one shot. Before mastering, review and resave any stale stages, including Assembly.

### Connect your own implementation

In the scene editor, choose **Connect renderer**, select the engine and enter a source path relative to the trusted channel. For Remotion, include the registered composition ID and optionally a JSON props file. **Use renderer** updates the draft. **Save revision** persists it. The picker lists the implementations declared for this shot. Installing an engine alone cannot supply missing artwork.

Files must already be present in the channel or packaged source. To add files to an existing production, use a working copy of the channel, then [start Studio with that channel](#choose-the-render-source). Keep prior render bundles intact. Older demos can use the new starter channel with `--channel channels/starter --episode rolling-wheel --recordings channels/starter/reference-takes` after selecting just `fixed-axle` in `scenes.config.order`. A fresh demo includes all four sources without this step.

The same declaration can live in an episode shot or in the scene editor’s portable JSON under `shot`. This example refers to files you supply.

```json
{
  "shot": {
    "renderer": "remotion",
    "renderers": {
      "remotion": {
        "file": "graphics/clock.jsx",
        "compositionId": "Clock",
        "props": "graphics/clock-props.json",
        "assets": {"public/dial.svg": "art/dial.svg"}
      },
      "hyperframes": {"file": "graphics/clock.html"},
      "blender": {"file": "graphics/clock.py"}
    }
  }
}
```

- An existing `component` supplies the Folio option. For an external-only shot, supply a selected renderer, its implementation, and the [usual shot details](#stage-fields-the-renderer-reads). A supplied `renderers` map replaces the template map. Declare only the options you have.
- Each asset key names its destination in the render directory. The value names a channel file. This differs from a [workflow request](renderers.md#pass-a-react-composition-to-a-stage), which uses named input roles. All declared files travel in the bundle, including inactive choices. Only trusted code should run. Renderer paths cannot point outside the channel, and the browser cannot set executables.
- The adapter draws the central illustration. Folio fits it inside its 1000 × 820 drawing area and retains the outer camera, transition, proof label, voice and captions. Author object animation in each implementation. Avoid applying the same camera move twice.
- Studio passes the resolved shot-local cues and requires the correct frame count and duration. Remotion receives the requested drawing size, frame rate, frame count, motion timing and actions in `props.folio`. The [other adapters](renderers.md#hand-off-measured-action-times) have their own cue formats. The registered scene names the selected renderer and links back to its source files.

### Use the CLI

For a fresh demo at `.folio/studio-demo`, start from scene revision 1 and cut v1. Use the current scene revision as `--base` and an unused cut version on later runs. Add `--channel DIR` and optionally `--episode ID` to context, renderer and render commands when using an external channel as the template.

```sh
p=.folio/studio-demo
node src/cli.mjs studio context "$p" rolling-wheel --target scene/fixed-axle
node src/cli.mjs studio renderer "$p" rolling-wheel --target scene/fixed-axle --base 1 --use remotion
node src/cli.mjs studio render "$p" rolling-wheel --version v2 --profile review
node src/cli.mjs studio compare "$p" rolling-wheel --target scene/fixed-axle --from 1 --to 2
```

The renderer command writes a draft scene revision. Context lists template options under `sceneRenderers` and the current override under `items["scene/fixed-axle"].current.outputs.config.shot`. CLI comparison shows saved revisions. Use Studio to play the rendered cuts side by side.

To render only this shot directly from the starter channel without changing any Studio project, run a proof. Replace `remotion` with `folio`, `hyperframes` or `blender` to try another implementation.

```sh
node src/cli.mjs proof rolling-wheel --shot fixed-axle --renderer remotion \
  --recordings channels/starter/reference-takes --subs both
```

If the proof reports `Source changed`, check the episode and `brand.json` before trying again. Folio rechecks both files after loading the renderer. Confirm the selected shot and recording still match the intended edit. Keep the last verified proof until its replacement passes verification.

## Render from saved stages

Both **Assembly** and `studio render` compile the latest saved production records into a [native Folio episode](authoring.md), run the renderer, verify the movie and register a new active cut in Review Desk. Stage records stay intact, including any old Assembly notes.

### First render from a trusted channel

This independent example uses a fresh project, the starter episode as a template and the one shot with a bundled timed take. It selects a single shot and changes its final hold to 1.8 seconds. Run from the checkout with the [local prerequisites](../README.md#local-setup).

```sh
T=$(mktemp -d)
P="$T/study"
node src/cli.mjs studio init "$P" --title "Wheel studies"
node src/cli.mjs studio add "$P" axle --title "Pinned wheel" --format short
node -p 'require("./channels/starter/episodes/rolling-wheel.json").shots.find(s => s.id === "fixed-axle").voice' > "$T/script.txt"
printf '%s\n' '{"config":{"order":["fixed-axle"]}}' > "$T/order.json"
printf '%s\n' '{"config":{"shot":{"hold":1.8}}}' > "$T/shot.json"
node src/cli.mjs studio save "$P" axle --target script --base 0 --file "$T/script.txt" --status ready
node src/cli.mjs studio save "$P" axle --target scenes --base 0 --outputs "$T/order.json" --status ready
node src/cli.mjs studio save "$P" axle --target scene/fixed-axle --base 0 --outputs "$T/shot.json" --status ready
node src/cli.mjs studio render "$P" axle --version v1 --channel channels/starter \
  --episode rolling-wheel --recordings channels/starter/reference-takes
```

For the [browser controls](#browser-jobs), replace the last command with the following and open **Pinned wheel → Assembly**.

```sh
node src/cli.mjs studio serve "$P" --open --channel channels/starter \
  --episode rolling-wheel --recordings channels/starter/reference-takes
```

Choose the source for each render.

- `--channel DIR` uses that trusted channel's brand, components and assets. With `--episode ID`, `episodes/ID.json` must exist and its ID must match. Otherwise Studio looks for `episodes/VIDEO.json`. If absent, supply the question, sources and shots entirely through Studio. Keep a valid native channel even without an episode template.
- Without `--channel`, Studio uses the active registered cut or a specific `--source-version v1`. Its `film.mp4`, receipt and packaged native project must remain together inside the video directory. A plain MP4 or an external bundle whose movie alone was copied into `cuts/` needs a trusted channel. Never edit a sealed bundle in place.
- The chosen template supplies any fields a stage leaves out. For example, if v2 changed a hold and you restore a scene revision without a hold, use `--source-version v1` to inherit the original timing. Choose the same template when comparing the effect of two stage edits.

### Stage fields the renderer reads

Each row describes the stage's `outputs`. In the browser enter only the contents of `config` in **Portable JSON object**. With `--outputs`, include the outer object as in the example. A sketch, prose recipe or contributor label alone cannot generate an animation or voice.

| Target | Native input |
| --- | --- |
| `idea` | Nonempty `text` supplies the viewer question. Otherwise the template must provide it. The video title becomes the episode title. |
| `story` | `config.sources` replaces the template ledger. Each entry needs a unique `id`, `title`, HTTP(S) `url`, `locator` and `support`. At least one source is required. |
| `script` | Required narration in `text`. For multiple shots use one paragraph per shot, separated by blank lines, in scene order. A single shot uses all the text. |
| `visuals` | `config.theme` can override `paper`, `ink`, `accent`, `second`, `muted` or `line` with six-digit hex colors such as `#137f77`. |
| `scenes` | `config.order` is an array of distinct shot IDs. It selects and orders the shots. The default is template order or a single new scene. Give an explicit order for multiple new scenes or to include or omit scenes added to a template. |
| `scene/ID` | The ID identifies the shot. Nonempty `text` supplies direction. `config.shot` overrides matching template fields, replacing each supplied field in full. New shots need direction, `heading`, a component or external implementation, source IDs in `refs` and any required component parameters. |
| `audio` | `config.recordings` names a directory relative to this video. The default is the channel's `takes/` folder. CLI audio options take precedence. |
| `assembly` | `config.subs` selects `both` (default), `burn`, `sidecar` or `none`. Override it with `--subs`. |

Use [`renderer` and `renderers`](#connect-your-own-implementation) to change the picture source. Other supported `config.shot` fields are `params`, `objects`, `actions`, `motion`, `motionAt`, `motionStart`, `curve`, `camera`, `lead`, `hold`, `speaker`, `spoken`, `audioAfter`, `transition`, `section` and `continuous`. Keep shot IDs stable across revisions so recordings, cues and review references still resolve. Recheck measured anchors after changing narration.

For recorded speech, supply `EPISODE/SHOT.wav` and `EPISODE/SHOT.json` under the recordings directory for **every** selected shot. Use ordered, nonoverlapping `{start, end, text}` spans in seconds, as an array or under `spans`. Joined span text must match Script after normalizing whitespace, including case and punctuation. Supply updated takes and timing when the words change. Choose either `--recordings DIR` or a trusted [speech worker](voice.md#connect-a-speech-worker) via `--voice-worker FILE`. For a worker, [review the missing takes](voice.md#review-missing-takes) first. Only after checking provider history and cost, repeat the CLI command with the printed `--approve-voice` value. The active cut stays unchanged while you decide. The worker cache lives under the video’s `.folio/render-cache/voice` directory. The browser cannot approve voice charges.

### Profiles and freshness

- `--profile review` is the default. It produces 1280 × 720 or 720 × 1280 at 30 fps. `--profile master` renders at 60 fps using the video target. With dimensions unset, native masters use 2560 × 1440 or 1440 × 2560 according to the episode format.
- Masters require positive even dimensions up to 8192 per side and 33,177,600 pixels total. Taller frames use a 9:16 composition. Others use 16:9. Different aspect ratios get a fitted picture with black padding. Portrait shorts have a three-minute limit.
- A failed production stage blocks both profiles. Stale inputs warn on review and block mastering. Check and save affected stages in dependency order. Other non-ready production stages generate warnings. All saved scenes count toward freshness, even when omitted from the chosen order.
- Use a new cut version for each registration. Studio checks that the video title, format, dimensions, production revisions and active cut still match before registration. The JSON result gives the bundle and movie paths, size, timing, caption count, input versions and warnings. In `context`, check `review.build.stale` for the active Studio render. Changes to external source files alone do not update this indicator.

### Seek in a 4K master

For a widescreen video set to **4K**, render a new **Master** in Assembly. Open that cut in Review Desk, choose **Original** if a quality selector appears and jump near the end of a long scene. Step backward and forward with the arrow keys. Check the frame number, picture and caption before saving a note.

To try it with the recorded wheel example, choose a new demo directory. The settings revision starts at 1. Open **Final review → Open Review Desk** on v2. The desk uses the original by default on the host.

```sh
D=.folio/wheel-4k
node src/cli.mjs studio demo "$D" --format hd
node src/cli.mjs studio edit-video "$D" rolling-wheel --base 1 --format uhd
node src/cli.mjs studio render "$D" rolling-wheel --version v2 --profile master
node src/cli.mjs studio serve "$D" --open
```

Pause at **0:12.50**. Expect frame **750**, the wheel touching the floor above **0 cm** and the caption about rolling without slipping. Step back to 749 and forward to 750. The picture and caption should agree with the first stop.

New 3840 × 2160 and 2160 × 3840 masters have a keyframe at least every 30 frames. At 60 fps, the player can start decoding within half a second of the target. For example, to display frame 179 in a shot that starts at frame zero, the player can start at frame 150 or later. This limits the number of pictures to decode. Actual seek time depends on the computer, browser and media.

On one Apple M6 Mac, two ten-minute 4K60 encodings of the [test chart](playback-performance.md#how-the-fixtures-work) used the same H.264 quality setting and 100 jump targets. With keyframes 240 frames apart, paused seek p95 was 320.9 ms. With 30 frames between keyframes, it was 52.8 ms. Both reached all 100 requested pictures. The second file was 9.8% larger.

More keyframes can increase the file size, especially during long holds. Allow space for the new render and its cache. A change to encoder code can also make earlier cached shots ineligible for reuse. If a render fails, keep the previous cut, check free space and inspect the job before retrying. Existing files and imported cuts keep their original encoding. For slower connections or older cuts, [prepare a streaming copy](interactive-review.md#play-a-cut-over-a-slower-connection).

## Delivery checks

**Release** and `studio deliver` require the active version to be a current master rendered by Studio. Both verify the bundle, movie and output hashes and check for changes before finishing. The browser uses a [sibling folder](#start-and-monitor). The CLI accepts `--dir` pointing to any **new directory outside the project**. A new production revision or video title or format change requires another master. You can update dates, review, thumbnail and release records separately.

- For custom artwork, set Thumbnail `config.file` to a video-relative file such as `assets/cover.png`. Use an actual PNG, JPEG or WebP under `assets/`. Missing artwork leaves the movie poster available and raises a warning. An invalid supplied file stops delivery.
- Release `config` accepts `title`, `description`, `tags` and rights notes in `assets`, `music` and `voices`. The release title defaults to the video title. `delivery.json` includes these fields, planned dates, technical details, the selected version, stage versions, file hashes and warnings.
- The copy includes the movie, poster, any caption sidecars and optional thumbnail, script, direction, sources, timeline and technical report. Inspect these files for private information before sharing. Keep the original project for editable sources, takes and discussion.
- Outstanding review notes produce warnings. So do missing, stale or unfinished Final review, Thumbnail and Release stages. A copy can therefore contain unapproved work. Check the actual movie, captions, artwork, permissions, release details and warnings with the owner. Studio has no upload or publication step.

## Review worker contract

### Check one video for review work

Before starting an editor, check the active cut and pending rounds for the same video. From the checkout, use the wheel demo you created at the top of this guide.

```sh
D=.folio/studio-demo
STORE="$D/.folio/review"
node src/cli.mjs studio context \
  "$D" rolling-wheel --target script
node src/cli.mjs review inbox \
  --store "$STORE" \
  --project rolling-wheel
```

On a fresh demo, look for `review.active` set to `v1` and an empty `pending` array. In **Final review**, open Review Desk, save a note and select **Submit review**. Repeat the inbox command. The round appears as `submitted`. Reading it leaves it available for the worker.

Run the context command again before starting the worker. The Script base stays at 1, the active cut stays at `v1` and `review.rounds[0].status` now reads `submitted`. Check the note under `review.rounds[0].notes`. A new request reads the registry, project record and inbox once each. It keeps no cached copy between requests.

Studio can read the assignment and notes without loading the cut’s audio waveform. Review Desk still loads it for playback. If the desk reports a damaged waveform, keep the cut and rounds intact and restore the matching waveform from a backup. A successful context read alone cannot verify playback.

Studio context, worker polls and the [inbox and watch commands](interactive-review.md#hand-off-a-round-and-check-the-revision) for one video still read the shared registry. They skip other videos’ review folders. Each poll reads the selected inbox afresh. Omit `--project` from the inbox command to see all pending rounds.

An empty inbox alone cannot confirm that a video is registered. If the expected cut or round is missing, check the folder and video ID with `node src/cli.mjs review list --store "$STORE"`. A missing or unreadable project can be absent from the list. A damaged queue can look empty. Check the saved round in **Final review** before submitting again.

If Studio reports that a review belongs to another folder, stop the worker and check the Studio root and video ID. A moved project can still have a registry pointing to its old location. Open the original project or restore the matching registry and video folders together. Confirm the active cut and round before restarting the worker.

If a new cut registers or the review folder changes during a context read, discard the result. Wait for registration or the move to finish and repeat the read. Check the active version before acting on the notes. Repeating the read does not register another cut.

### Run a trusted editor

Standalone `review watch` reports a submission and exits. **Listener active** can mean either a watcher or a worker.

Explicitly start a trusted adapter with `studio worker DIR VIDEO --command '["executable","/absolute/path/to/adapter"]'`. Programs run directly with your user permissions, environment and video folder as their working directory. They are unsandboxed and can spend money or send data if configured to do so. Only the CLI can launch a custom command as a review worker. Never use review text as shell code.

- The worker claims one video, waits for a submitted round and marks the round in progress. It sends one JSON document on stdin with `task`, `context`, `video`, `activeVersion`, `round`, `outstanding` and `reviewPath`. The editor can inspect the original frames, marked images, filmstrips and source recipes locally.
- The command writes a fresh MP4 under that video directory. It returns a single JSON document on stdout, for example `{"version":"v2","file":"renders/v2.mp4","manifest":"renders/v2.json","replies":{"c001":"Held the shot longer."}}`. The manifest is optional. Send logs to stderr. The default time limit is one hour and the stdout limit is 2 MiB.
- Folio requires a fresh version and path and a reply for every outstanding comment. It checks for concurrent review changes, registers the cut, posts replies and leaves the decision to the reviewer. It cannot judge creative correctness. Registration and replies are separate writes. Inspect the returned cut and remaining replies after interruption.
- The listener continues after success unless started with `--once`. A failure stops the worker. Check the terminal and refresh **Final review** for the failed step. The round stays in progress. After inspecting the files, repeat the command with `--resume round-001` in place of `--once` to retry just that round. If a cut was registered already, check it before rendering again. You can finish replies with the [review CLI](interactive-review.md#hand-off-a-round-and-check-the-revision).

A compatible command can automate this return path. The worker does not discover or wake an existing Codex, Antigravity or Claude Code conversation. A stage's preferred contributor and voice label are separate from the executable chosen by the operator. For built-in Codex and Antigravity connections, see [Stage agents and automatic review handoff](agent-handoff.md).
