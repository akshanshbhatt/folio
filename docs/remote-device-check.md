# Check recovery from a second device

Use the bundled wheel and a trusted laptop, phone or other physical computer on the same tailnet. Leave production projects closed. A browser on the host can exercise the application but cannot confirm the other device’s route or playback.

## Prepare a disposable project

On the host, use a clean checkout with the [local proof tools](../CONTRIBUTING.md#run-a-local-proof). Choose a free port that your two devices can already use. Leave the public network, firewall and Tailscale policy unchanged. Run in a temporary shell and keep the same folder and port throughout.

~~~sh
work=$(mktemp -d)
node src/cli.mjs studio demo \
  "$work/wheel" --format hd
node src/cli.mjs studio serve \
  "$work/wheel" \
  --tailscale --port 8766
~~~

Open the **local** Studio link on the host. Follow [Use Studio over Tailscale](studio.md#use-studio-over-tailscale) and choose **Keep paired until revoked** for this drill. Use a fresh browser profile on the second device. Verify that the entry under **Paired browsers** belongs to that device and has a different address from the host. Keep addresses, codes, paths, cookies and screenshots private.

## Keep one draft across a restart

1. On the second device open the wheel’s **Script**. Replace the text with “Watch the chalk mark.” Leave the editor open without saving.
2. On the host stop Studio with Control-C. Wait for the command to exit. Check that the open editor still holds the text. Restart on the same port using the Bun command below. Check the address on the host before continuing.
3. Let the original tab reconnect. Check the saved Script on the host. It should still be v1. Compare in a separate tab if prompted. Return to the draft and choose **Save revision** once. Verify exactly one new revision on the host.
4. Check playback as described below. Back in the original editor, type “Hold the final frame.” Leave it unsaved. Stop the Bun host and reopen the same project with the original Node command. Check that the host has v2, the browser is still paired and the editor still shows the unsaved words. Any unexpected pairing, changed project or uncertain save requires inspection before another write.

~~~sh
bun --no-env-file --no-install \
  src/cli.mjs studio serve \
  "$work/wheel" \
  --tailscale --port 8766
~~~

## Revoke and reconnect

Follow [the lost-session exercise](remote-recovery.md). Use **Revoke** on the host while a draft is open. Check that the rejected save leaves v2 intact and the queue empty. Pair again in another tab with a fresh code from the owner. Returning to the original tab must keep the draft and leave the saved revision unchanged. Only an explicit save may create v3.

## Check playback on each host

Open **Final review** and go to Review Desk in a new tab. Check that the picture plays, the labels remain legible and the narration is audible on the device. Seek, pause and step one frame with the arrow keys when a keyboard is available. After the return to Node, [recover a pin](remote-recovery.md#recover-a-review-desk-note) on that frame. Verify exactly one draft note and no jobs. Leave the review unsubmitted.

Revoke the test browser, turn off remote access and stop the server. Close the test profile. Inspect the disposable folder before removing it. If testing stops early, use the host to revoke any remembered grant on this same project and port.

## Evidence

Record the host OS and runtime versions, the other device’s OS and browser, whether access crossed devices, the result of playback and seeking, revision counts before and after recovery and any jobs admitted. Keep human observations separate from HTTP or decode checks. If the second device is unavailable, report the missing check. A failed connection is a reason to stop and check the route with the owner.

The [restart test](../tests/studio-remote-restart.test.mjs) repeats the host change with real CLI processes and a fresh browser on the host. It requires a running Tailscale connection, Bun and a browser with H.264 playback. This test enables remote access on the disposable project. The [same-host comparison](../CONTRIBUTING.md#check-remote-session-recovery) also opens temporary Tailscale listeners but rejects requests from other devices.

~~~sh
FOLIO_TAILSCALE_TEST=1 \
FOLIO_BUN_BIN="$(command -v bun)" \
node --test \
  tests/studio-remote-restart.test.mjs
~~~

### Use an existing device test setup

If you already control a separate Chromium test browser with Playwright, the same [restart exercise](../tests/fixtures/remote-restart.mjs) can drive it from a local Node test. Pass the connected browser, an absolute path to the chosen Bun executable and the expected Tailscale IPv4 address of that device. Keep the connection private. Use a disposable profile with no other sites or accounts open. From the repository root, import the exercise in your test before passing the three inputs.

~~~js
import {restartExercise} from
  './tests/fixtures/remote-restart.mjs'

const result = await restartExercise({
  browser, bun, deviceAddress
})
~~~

The exercise creates its own browser context and checks the paired address against both the expected device and the host. It checks a fresh byte range, playback, decoded audio, seeking and a one-frame step on both runtimes. Expect `separateDevice` to be true, revisions 1 through 3, one draft note and zero jobs. The caller closes the browser. A browser running on the host cannot supply this evidence.
