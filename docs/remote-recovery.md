# Keep an edit when remote access ends

Use a [disposable wheel project](studio.md#try-a-real-revision) and [pair a second browser](studio.md#use-studio-over-tailscale). Only the host can grant access. Keep the original tab open throughout this exercise.

1. In the paired browser, open **Script** and type “Watch the chalk mark.” Leave it unsaved.
2. On the host, open **Remote access** and **Revoke** that browser. If you try to save the Script now, the host must keep its old version. The text in your open editor stays in place. A rejected render request must leave the queue unchanged.
3. Ask the owner for a fresh code. Choose **Pair again** in the editor. A separate Studio tab opens. Enter the code there using the same browser profile, then return to your original tab.
4. Wait for **Pair again** to disappear. Check that the Script still says “Watch the chalk mark.” Reconnecting never resends a save or a job. Check the current revision, then save deliberately. Verify one new revision on the host.

If the owner selected **Keep paired until revoked**, a reconnect can restore access after Studio restarts. A save sent during the restart may be rejected. Wait for **Reconnecting** to clear, check the host and your draft, then try again. To remove the remembered grant after saving, choose **Remote access** and **Forget this browser** in the paired tab.

If someone edited the Script while you were disconnected, choose **Open latest** to compare in a separate tab. The old editor keeps the original revision. Saving from there should report a conflict. Combine the changes in the current editor and check the result before closing the draft.

Finish or copy any unsent discussion, working title or cut registration before disconnecting. Studio keeps the tab open if it finds unfinished work. If access ends while you disconnect, use **Pair again** and check the draft before retrying.

## Recover a Review Desk note

Open **Final review** and follow the link to Review Desk. Pause on a frame, focus the picture and press **Shift + P** to place a pin. Enter “Check the contact point.” Revoke this browser on the host and try **Add note**. Pair in a new tab as above. Confirm the frame, mark and text in the original desk before adding the note. Check that the round contains one note and is still a draft. **Submit review** is a separate decision that may start an agent.

### Check an older draft before recovering it

Older versions knew the folder name but could not tell if the host had replaced that folder. If **Recover older draft** appears, compare the project, video and version with the owner. Open the prompt and choose **Keep separate** if unsure. This is the default. The browser leaves the old draft in place and does not display its text or marks.

Only after confirming the cut, choose **Move draft to this cut**. Review Desk saves a local copy for this project before removing the older entry. Check the frame, marks and text before choosing **Add note**. Recovery alone sends nothing to the review round.

## When to stop

- **No connection.** Keep the original tab open. Ask the owner to check Studio and Tailscale. With access restored on the same host, project and port, a remembered browser may reconnect without another code. Temporary sessions need a new code after a restart.
- **Different project at this address.** Studio and Review Desk block saves when they detect a different project. They also check the project on every remote media request. If a new project uses the same filenames, seeking or retrying playback in an older tab can fail. Wait for the owner to restore the original project before retrying. Keep your draft open until then or copy your changes somewhere private.
- **Reply lost.** Inspect the saved revision, review round or queue on the host before retrying. The host may have completed the action before the interruption.
- **Before closing a tab.** Studio keeps unsaved text in memory. Closing or reloading can lose it. Review Desk can also keep drafts in browser storage, which may be unavailable or cleared. Revocation stops new access. It cannot erase content already delivered to a browser.
