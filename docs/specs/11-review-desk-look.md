# 11 · Make Review Desk easy on a first visit

**Proposed.** The Folio maintainer decides. This covers how [Review Desk](../interactive-review.md) looks, what it says and how it fits a phone. The baseline is [main at f467500](https://github.com/akshanshbhatt/folio/tree/f467500500f04d39c0a084f3f50d6b07fc51da9a). It needs no other proposal first. Studio keeps its current look until a separate decision. Nothing described as proposed below exists in the product yet.

![A sketch of Review Desk on an ivory page with white panels. The wheel film sits on neutral grey with pin 1 beside 0 cm. The note reads Hold the ending one second longer. Submit review is the only dark button.](../diagrams/review-desk-modern-sketch.png)

*A sketch of the proposal, drawn over the real desk in a throwaway copy. It is not a shipped screen. It still shows `f397` and a clipped round name, which the [new words](#words) would fix. The logo is in documentation ink.*

## Business case

### A friend opens the link

You finish a wheel film and ask a friend to look. They have never edited anything. They open Review Desk on a phone and see `round-001 · v1 · 2`, `f397`, **Set In**, **Global** and **No listener** in small grey type. To write a note they scroll past the drawing tools and the timeline. The film leaves the screen just as they try to describe it. Then **Submit review** locks the round on the first press. The warning that it may use a paid plan is hidden in a tooltip, and a phone has no hover.

The desk already does the hard parts well. It keeps drafts, pins exact frames and separates a reply from an approval. The people we ask for an opinion have to learn its vocabulary first.

These figures come from the public [wheel proof](../interactive-review.md#try-the-desk-with-a-bundled-recording) with two notes, paused on frame 397 in Chromium.

| Observed at the baseline | 1440 × 900 | 1120 × 850 | 390 × 844 |
| --- | ---: | ---: | ---: |
| Pieces of text under 13 px | 70 of 83 | 60 of 73 | 56 of 65 |
| Controls under 44 px on a side | 43 of 44 | 43 of 44 | 43 of 44 |
| Controls filled with amber | 4 | 4 | 4 |
| Height of the film area | 598 px | 507 px | 281 px |

On the phone the note box starts 847 px down an 844 px screen. The line around it has a contrast of 1.2:1 against the panel. An automated accessibility scan reported no violations, so a clean scan alone cannot show that this problem is fixed.

That newcomers struggle with the words is an assumption from reading the screen. Nobody has been timed yet. The first slice collects that baseline.

### Outcomes and scope

- As a first-time reviewer, I can leave a note on a moment without learning editing terms.
- As someone on a phone, I can see the film while I type about it.
- As the person pressing **Submit review**, I know which cut I am locking and who will hear about it.
- As a regular, I keep my shortcuts, drafts, rounds and exports exactly as they were.

**Trial.** Ask three people who have never edited a film to use the current desk and three others to use the new one. Each pins a note beside **0 cm** on frame 397, asks for the sound from 0.5 to 1.5 seconds at half the level, submits, then says who will be told. Record time, help given and wrong turns. Proposed target: all three finish on the new desk without help and name the right recipient. Six people can reveal confusion. They cannot prove a rate.

**Stop or revise** if anyone submits by accident, takes a reply for an approval, loses a draft or finds it harder to judge the picture.

**Out of scope.** Studio’s look, side-by-side or flip comparison, a “needs source update” state, separate routes for picture and sound notes, new note types and any change to the API, review files or CLI. The first four would each need their own proposal. Upkeep is one stylesheet of named colours, two font files and a second theme to check with each visual change.

## Prior art and decision

| Approach | First visit | Risk to saved work | Upkeep |
| --- | --- | --- | --- |
| Keep today’s desk | Unchanged | None | None |
| Enlarge the type and stop | Readable, same vocabulary, less room for the film | Low | Low |
| Restyle and reword the same page | Addresses every problem above | Moderate, held by existing tests | Moderate |
| Rebuild with a component framework | Same result | High. Drafts and playback get rewritten | High. Adds a build step and a dependency |

**Recommended: restyle the same page.** The sketch above changed styles, labels and two font files and left the desk’s logic alone. Of the 18 existing tests in the four files that cover the desk and remote recovery, 17 passed unchanged. The other one waits for the words `round-002`, which this proposal rewrites. An earlier version of the sketch hid the scene name and a test caught it, so the name stays.

The first sketch used bright tape, chunky buttons and a hand-lettered face. It looked childish beside somebody’s film. This one keeps the same words and layout in a quieter, more modern look.

What we borrow, and what we leave:

- **Size and contrast.** [WCAG 2.2 asks for targets of at least 24 × 24 CSS px](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), or enough spacing around smaller ones. Its stricter level uses 44 × 44, which we take for touch. Text needs [4.5:1](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), or 3:1 when large. The edge that shows where a field is, or which choice is selected, needs [3:1](https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast.html). Colour cannot be [the only signal](https://www.w3.org/WAI/WCAG22/quickref/), so every status keeps a word.
- **A last look before sending.** GOV.UK’s [check answers pattern](https://design-system.service.gov.uk/patterns/check-answers/) gives people a second chance to notice mistakes before submitting. We reuse the idea as one small dialog. A whole page would be heavy for a few notes.
- **Dialogs.** The ARIA authoring guides [return focus](https://www.w3.org/TR/2021/NOTE-wai-aria-practices-1.2-20211129/) to the control that opened a dialog and suggest [starting on the least destructive choice](https://www.w3.org/TR/2018/NOTE-wai-aria-practices-1.1-20180726/) when a step is hard to undo. The desk’s older-draft dialog already starts on **Keep separate**.
- **Neutral surround.** [SMPTE RP 166](https://pub.smpte.org/latest/rp166/rp0166-1995_stable2004.pdf) recommends a visually neutral surround, preferably white or grey, so the eye has a fixed reference. It describes a controlled viewing room. We take only the neutrality, and the ivory page never touches the film.

## Example for the guide

**Proposed text for [Review Desk](../interactive-review.md#leave-notes).** Set up the [wheel proof](../interactive-review.md#try-the-desk-with-a-bundled-recording) and open the desk on a phone or in a narrow window.

1. Play the film and pause when you see **0 cm**. The note card says **0:13.23, frame 397**.
2. Choose **Pin** and tap beside the number. Type “Hold the ending one second longer.” The film stays at the top while you write. Under the box you should see **Kept on this device as you type.**
3. Press **Add note**. Your note joins the list as **1, This frame, Draft**.
4. Press **Submit review**. Read the summary. With nobody connected it says **Nobody is contacted. Your note waits in this project for whoever makes the next cut.**
5. Press **Submit 1 note on v1**. The round now says **Submitted** and v1’s notes are locked.

**If the connection drops at step 5**, the desk says **We don’t know if your round was sent. Your note is saved in the project.** Choose **Check the round**. If it says **Submitted**, you are done. If it still says **Draft**, submit again. A round that already went through refuses a second submission.

<img src="../diagrams/review-desk-modern-sketch-phone.png" width="300" alt="Phone sketch with the wheel film fixed at the top, a note being typed below it, and Discard and Add note both in reach">

*The same sketch in a 390 × 508 window, about what a phone leaves above its keyboard.*

### Flow and ownership

~~~mermaid
flowchart TD
    A[Submit review] --> B{Unfinished note?}
    B -->|Yes| C[Show that note]
    B -->|No| D[Read the round again]
    D --> E[Show the summary]
    E --> F{Send it?}
    F -->|Keep editing| G[Nothing changes]
    F -->|Submit| H[Lock the round]
~~~

The reviewer can back out at every step before the last one. Today the button is greyed out while a note is unfinished, with the reason in a tooltip. Here it stays pressable in a plain outline and takes you to that note. It still cannot send.

~~~mermaid
sequenceDiagram
    participant D as Desk
    participant H as Host
    Note over D: Press Submit review
    D->>H: Who will hear?
    H-->>D: Nobody
    Note over D: Read the summary
    Note over D: Press Submit
    D->>H: Still nobody?
    alt Same answer
        D->>H: Submit
        H-->>D: Locked
    else New answer
        Note over D: Read it again
    end
~~~

The desk checks twice because an owner can turn on automatic handoff in Studio while the summary is open. If the answer changed, the reviewer sees the new one before anything is sent.

## Engineering contract

### What must stay the same

- Element IDs, `data-` attributes, keyboard shortcuts, page order and endpoints.
- Stored note types, statuses and round IDs, plus `REVIEW.md`, `round.json` and every exported frame.
- Draft storage keys, the older-draft check and the pairing banner described in [remote recovery](../remote-recovery.md).
- The three mark colours, `#EC6749`, `#F5B73B` and `#4CE0E8`. They are saved inside notes and drawn into exported pictures.

Only the display changes. This note is still stored as `frame` and `addressed`. The desk shows **This frame** and **Reply ready**.

~~~json
{"comment_id": "c001", "scope": "frame", "t": 13.2333, "frame": 397, "status": "addressed"}
~~~

### Words

| Today | Proposed | Where |
| --- | --- | --- |
| Frame, Range, Audio, Global | This frame, A stretch, The sound, Whole cut | Note types and cards |
| SFX | Effects | Sound notes |
| Set In, Set Out | Start here, End here | Timeline. `I` and `O` still work |
| Freeform | Outline | Drawing tools |
| f397 | frame 397 | Beside the time |
| round-001 · v1 · 2 | v1, round 1, 2 notes | Round list. The cut comes first so a narrow list still shows it |
| Draft, Submitted, In progress | Draft, Submitted, Being worked on | Status |
| Addressed | Reply ready | Status. Someone answered. Nobody has agreed yet |
| Approved, Reopened | Approved, Reopened | Status |
| Approve, Reopen | Approve change, Reopen with feedback | Reply buttons |
| No listener, Agent offline | No assistant connected | Header |
| Agent listening, Listener active | Assistant connected | Header. It does not claim that work has begun |
| Auto handoff on, Agent working | Sends to your assistants, Assistant working | Header |

Buttons start with a verb. Errors say what happened, what is safe and one next step. Jokes stay out of errors, dialogs and anything that costs money. An unknown status shows its stored value.

### Look

Slice 1 commits these values as named CSS variables, so the repository owns them. The desk’s current variable names point at the new ones.

| Role | Daylight | Screening room |
| --- | --- | --- |
| Page | `#F7F6F1` | `#17181B` |
| Panels | `#FFFFFF` | `#1F2124` |
| Around the film | `#242424` | `#0B0B0B` |
| Text, softer text | `#151619`, `#5C5E64` | `#F6F5EE`, `#B3B4B2` |
| Edge of a field or selected choice | `#85867F` | `#85878A` |
| Edge of a plain button | `#CFCDC2` | `#484B51` |
| The one main action | `#1B1C20` | `#F6F5EE` |
| Playhead | `#151619` | `#FFC54B` |

- **Quiet panels.** White sheets sit on an ivory page with a hairline around them. There are no shadows, tilts or textures. A plain button has a lighter edge than a field because its words already show where it is.
- **One filled button.** The desk already blocks **Submit review** while a note is unfinished, so the fill can sit on whichever step is next. **Add note** has it while you write, then **Submit review**. In a reply, **Approve change** has it. A selected tool gets a white pill with a clear edge. Amber appears only as a small light, such as the handle on the playhead.
- **The film stays plain.** Neutral grey surrounds it. Panels, marks and illustrations never touch it. Nothing nearby moves on its own.
- **Pencil marks show what a note is about.** Brick for a frame, ochre for a stretch, plum for sound and blue for the whole cut, on the card and on the timeline. A stretch has a dotted line and a sound note has a double one, so nobody depends on colour. The marks are worked out on the page and never saved. The pin on the picture keeps its saved colour, and the number ties the two together.
- **Two typefaces.** Bricolage Grotesque for headings and Figtree for everything else, including notes and times. Figures in times share one width, so they hold still while the film plays. Nothing is under 13 px.
- **Theme.** A switch offers Daylight or Screening room. The choice is saved in that browser as `folio-theme` and applied before the page paints by a small same-origin script. If storage is blocked, the switch works until the page closes.

### Fonts

Put the files in a new `assets/ui-fonts/` folder with their licences and add two rows to [NOTICE](../../NOTICE.md). Both families use the SIL Open Font License 1.1. **Keep them out of `assets/fonts`.** The [renderer](../../src/render.mjs) hashes that folder into every shot, so a font added there would make every project redraw finished work.

Trimmed to Latin letters and the weights the desk uses, the two files came to 42 KB in the sketch. Other alphabets fall back to the system font. The server lists each file by name, as it does for `review.css`, behind the same pairing check. It sends `no-store` with everything today, so a remote reviewer would download the fonts on each visit. Give these files a content hash in their names and let the browser keep them. They hold no project data.

### Phone layout

In a window up to 840 px wide or 545 px high, the film stays fixed to the top at 36% of the window, between 150 and 300 px. The rest scrolls underneath in today’s order. A **Write a note** button beside Play jumps to the box. Focused controls must stop below the film. Touch targets are at least 44 × 44 px. Timeline markers, which must sit at their exact time, may be smaller if they are spaced apart or the same note is reachable from its card.

### Submit summary

The desk builds this from data it already receives. It names the cut, the number of notes and one of four outcomes.

| What the host reports | What the summary says |
| --- | --- |
| Automatic handoff is on | Your notes and marked pictures go to the assistants assigned in Studio. This may use your connected plan. |
| Something is listening | A helper is connected and may start on these. Folio can’t tell whether it uses a paid plan. |
| Neither | Nobody is contacted. Your notes wait in this project for whoever makes the next cut. |
| No answer | We can’t reach the project, so nothing was sent. |

**Keep editing** has focus first. Three more in-page dialogs replace the browser’s own prompts for deleting a note, reopening one and dropping an unfinished edit. Reopen gives feedback a proper box and keeps the text if saving fails.

## Failure modes and recovery

These follow the [failure review guide](../development/failure-modes.md). All evidence is planned unless it says observed.

| ID and trigger | What must remain true | Detection and recovery | Evidence and remaining risk |
| --- | --- | --- | --- |
| 11-A · Theme storage is blocked or holds a bad value | The desk opens in Daylight and works | Ignore the value. The switch still works for this visit | Browser test with storage denied |
| 11-B · New spacing squeezes the film | The reviewer can still judge the picture | Compare the film’s height with the baseline. Block the slice if it is under 98% | Observed in the sketch. The first try cut 598 px to 514 px. This sketch keeps 594 px. A person still checks skin, white and black |
| 11-C · A friendlier word overstates progress | A reply never reads as an approval. A connection never reads as work begun | Test each stored status against its words. Show an unknown status as stored | Label test and the trial. Someone may still misread it |
| 11-E · The fixed film hides what has focus | The focused control is fully visible | Scroll it below the film. Without fixed positioning, fall back to today’s scrolling page | Phone test at 390 × 508. Real keyboards vary, so check one iPhone and one Android phone |
| 11-F · Handoff is turned on while the summary is open | Nobody is contacted without being named first | Read again on confirm. Show the new summary if it differs | Test the change between the two reads. A gap of one request remains. Closing it needs a server check and a separate proposal |
| 11-F · The reply to Submit is lost | The round is sent at most once and the notes survive | Say the result is unknown and offer **Check the round**. The host refuses to submit a round that is no longer a draft | Drop the reply after the save and count rounds and jobs |
| 11-G · Delete or Reopen fails, or access ends in the dialog | The note and typed feedback stay | Keep the dialog open with the text and show the pairing link | Revoke access with each dialog open. Closing the tab still loses unsent feedback |
| 11-H · A font is slow, missing or lacks a letter | Words are readable and controls stay in place | Use the system font at once and swap later | Block both files and repeat the first note. Text may shift once |
| 11-H · A font lands in the renderer’s folder | Finished shots are still reused | Compare the folder’s hash before and after | Render the proof twice and expect the first film again |
| 11-I · The restyle disturbs a draft, mark or export | Text, frame, marks and exported pictures match the baseline | Block the slice. Going back to the old desk opens the same draft | Existing [desk](../../tests/review-browser.test.mjs) and [recovery](../../tests/studio-session-recovery.test.mjs) tests, plus an export compared byte for byte |
| 11-J · New styles make playback stutter | Seeking and dropped frames stay within today’s range | Measure both versions on one machine. Remove the costly style | [Playback sample](../playback-performance.md). Not measured for the sketch. Short samples miss slow drift |

## Acceptance and delivery

| ID | Starting condition and action | Expected evidence | Documentation |
| --- | --- | --- | --- |
| 11-A | Open the desk in each theme, reload, then block storage | No text under 13 px. Text at 4.5:1. Edges of fields and selected choices at 3:1. The choice survives a reload | Choose a theme |
| 11-B | Open the wheel proof at the three baseline sizes | Film area at least 98% of 598, 507 and 281 px. Neutral grey on every side | None. Reviewer checks the picture |
| 11-C | Show every note type and status, plus one unknown status | Words match the table. Stored values are unchanged | Leave notes |
| 11-D | Move from an empty round to a typed note, a saved note and a reply | At most one filled button at each step, except one per reply when several are ready | None |
| 11-E | Focus the note box at 390 × 508 and 844 × 390 | Film, box and **Add note** all visible at 390 × 508. At 844 × 390 the focused control is never covered | Review on a phone |
| 11-F | Submit with handoff on, a listener, neither and no connection. Change handoff while the summary is open | Correct sentence, no request before confirming and one round after | Submit a round |
| 11-G | Cancel, confirm and fail each dialog using only the keyboard | Cancel changes nothing. Focus returns to the button, or to the list if the note is gone | Keyboard review |
| 11-H | Block the fonts, then render the proof before and after adding them | Usable desk, unchanged `assets/fonts` hash and a reused film | NOTICE, theme note |
| 11-I | Run the wheel story, reload, revoke access, pair again and export | Same draft, frame, marks and files as the baseline | [Remote recovery](../remote-recovery.md) |
| 11-J | Run the playback sample before and after on one machine | Slowest seek and dropped frames recorded for both. The maintainer judges the difference | Playback guide |

Automated checks go in a new `tests/review-look.test.mjs`, with dialog and submission cases added to the [desk tests](../../tests/review-browser.test.mjs). Four existing files submit with one press and will need the extra step: that one and the [handoff](../../tests/studio-agents.test.mjs), [Studio](../../tests/studio-browser.test.mjs) and [remote](../../tests/studio-remote.test.mjs) tests. The desk test that expects a disabled Submit button will instead check that nothing is sent. People judge three things a test cannot: whether the words make sense, whether the picture is easy to judge and whether the desk feels welcoming.

### Slices

Each is a separate implementation PR that can ship and be reverted by itself. Later slices build on the first.

1. **Page, ink and type (11-A, 11-B, 11-D, 11-H).** Run the trial on today’s desk first. Write the theme note in the guide. Start with a failing test for text size, contrast and film height. Add the variables, fonts, switch and a logo for light backgrounds, because the ivory one vanishes on white. Open the wheel proof in both themes. Refresh the [desk screenshot](../diagrams/review-frame.png) under a new name, along with the test that checks its logo.
2. **Plain words (11-C).** Rewrite the note table in the guide. Start with a failing label test covering every stored value. Move tests that read `round-002` and `f397` to stable attributes. Repeat the walkthrough.
3. **Write while you watch (11-E).** Add “Review on a phone”. Start with the note box and film failing to fit at 390 × 508. Fix the film to the top and add **Write a note**. Check two real phones.
4. **Know before you send (11-F, 11-G).** Add “Submit a round”. Start with a test that expects no request before confirmation. Add the summary and dialogs. Repeat the dropped reply, then run the trial on the new desk.

Run 11-I and 11-J with every slice.

**Old projects** open as they are, with no migration. **To go back**, revert the slice. Rounds, drafts and exports need no repair, and the older desk ignores `folio-theme`. Remove the two sketches from this page once a real screenshot replaces them.

## Open decisions

| Decision | Recommended default | Why |
| --- | --- | --- |
| Which theme opens first? | Daylight, with Screening room one press away | It is the welcoming one. Following the system setting would switch the room around the film without asking. Regular users would notice the change on day one |
| Do Folio’s ink drawings appear? | Not in these slices | The desk nearly always has a film on it. An empty desk could show one later |
| May the browser keep the fonts? | Yes, for these files only | It saves about 42 KB per remote visit. Everything else stays `no-store` |
| Should Submit always ask? | Yes | Locking a round cannot be undone from the desk. It costs one more press each round |

## Decision record

Pending. On acceptance, record the choices above, any change in scope, the implementation PRs, the trial results and the measured playback on both versions.
