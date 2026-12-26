# Folio architecture

Folio keeps the creative decisions behind a video in editable files. A person can change the story, replace a take, work with a different artist or delegate a single stage to an agent.

The [interview workflow](../examples/studio-session/workflow.json) gives the story editor a choice of passages. The supplied edit preserves two knocks during a pause in the conversation. The director's command turns that choice into both an edit list and a cover brief.

![A person or an optional agent selects the passage with both knocks. Local tools make the cut and cover. A person decides whether to approve the result.](diagrams/interview-edit.svg)

In the [runnable example](../examples/studio-session/README.md), the story stage waits for a file. A person can write it or [ask an agent for a draft](subscriptions.md). Separate commands render the captioned picture and the cover from the same recording. A check compares the cut with the original sound. Delivery waits for a person to approve the reviewed revision.

Each workflow defines its own dependencies. A sound editor can start before the script is locked. A thumbnail designer can work from an approved brief while the cut is rendering. A producer can omit narration entirely.

## What the first release did

The initial release was a shot renderer. It could draft an episode from supplied source notes, play recorded dialogue or TTS, start one motion at a measured sentence edge, use custom drawings, browser scenes or imported media, and deliver captions and source files. The earlier HyperFrames investigation exercised upstream capabilities. The initial release shipped without a general production graph or a HyperFrames adapter.

## Across episodes

A series manifest describes defaults, story events, reusable assets and who needs each item. A stage can bind its role to a particular episode and shot. Folio resolves the handoff, fingerprints the selected material and supplies that packet and the selected source files to the stage. An accepted revision retains the exact packet locally. A producer can trace a redesign through the registered workflows before choosing a shot to update. A pinned release records the accepted stage revisions and packages selected source material according to its redistribution settings. [Series architecture](series/README.md) · [Worked revision](series/commands.md)

## Two levels of direction

**A production graph** specifies who makes each deliverable and what they need. A producer can assign research to a particular model, write the script personally, and ask a different model to review the brand. The optional model client speaks the Anthropic, Gemini and OpenAI APIs. Each stage can also call a user-supplied program. [Model configuration](models.md) Each stage hands the next one a file someone can inspect or replace. The CLI runs the graph. Studio can import a completed text output into an editable stage after any required approvals.

**A story and its timeline** describe what the audience experiences. A beat records what the audience knows going in, what changes, and which picture, sound or line makes that change intelligible. A director might move a reaction before an interview question, leave a silence unfilled, or cut the narrator altogether. A cue associates a specific performance with a named object and an action. These decisions belong in editable sources alongside their evidence and timecodes.

| Production domain | Editable handoff | Possible owners |
| --- | --- | --- |
| Development and research | Brief, leads, selected passages, claim references and open questions | Researcher, creator's own interview, search service, model with retrieval tools |
| Story edit and writing | Beat sheet, interview selects, script or treatment | Writer, reporter, transcript editor, writing agent |
| Direction | Storyboard, shot list, blocking, named objects, camera moves and cues | Director, animator, model preparing a first pass |
| Picture and sound | Takes, scene files, timelines, stems, captions, rendered clips | Recordist, TTS, editor, Blender, HTML, HyperFrames, media supplier |
| Identity and packaging | Versioned brand files, thumbnail brief, artwork and title candidates | Designer, design tool, image model, creator |
| Review and delivery | Cut, source and rights notes, revision-specific decision and release files | Editor, invited reviewer, technical checks, configured delivery tool |

## Follow a revision

The motion studio makes individual animation decisions addressable at this level. An author, local model or remote provider can supply an entire scene or revise a single layer or camera track. The native renderer evaluates drawings against resolved performance cues. A map rig can compile geographic geometry into the same scene format. An optional production-graph adapter hands the resulting timed plate to the editor, where it can be combined with the original voice and captions. [Motion studio](motion-studio.md) · [Geography workflow](map-studio.md) · [Worked native plate in an edit](renderers.md)

~~~mermaid
sequenceDiagram
    participant P as Producer
    participant G as Workflow
    participant V as Recording
    participant D as Direction
    participant R as Renderer
    P->>G: Accept a new take and keep the approved artwork
    G->>V: Read this take and its measured alignment
    D->>G: On the second occurrence of a phrase, pan to the named object
    V->>G: Return that occurrence's start and end
    G->>R: Render the pan and reveal at their new times
    R-->>P: Revised cut, frame positions and editable sources
~~~

Two identical lines may serve different dramatic purposes. A missing or ambiguous anchor needs an editorial choice. An exported movie alone cannot expose the objects or camera curves that made it. Keep the native scene and cue inputs when the work needs future direction. A recording-only edit can work on source time ranges and preserve the original audio.

## Where control lives

- **Project files** hold the graph, approved inputs and brand rules. Research and direction can change independently. Reviewers can inspect a passage or listen at a timecode.
- **The runner** follows dependencies. A manual stage waits for a supplied file. A command stage runs a declared program. An agent stage can invoke a model-backed adapter with its own configuration. Review gates bind decisions to a revision. An override lets a person take over a handoff.
- **Adapters** translate files into a tool's native project, command or API. Some return a finished take. Others can consume cues and expose their original objects. Each tool determines what remains editable.
- **Brand controls** are inputs. A renderer can apply palette values deterministically. A writer can consult a voice guide. An editor can approve an intentional departure. Merely passing a brand file to a model cannot establish compliance.
- **Review** can check factual support, attribution, timing, sound, legibility and thumbnail accuracy. A matching quote establishes that a passage exists. A reviewer decides whether it supports the claim. A successful encode establishes technical integrity. The creator decides whether the piece is ready.

## Three ways in

| Starting material | One possible workflow | An editorial choice that should survive automation |
| --- | --- | --- |
| Recorded podcast | Ingest → transcript/selects → edit with original audio → captions and cover | Preserve a guest's pause even if a silence detector would shorten it. |
| History investigation | Source discovery → archived evidence → competing explanations → script → map or reconstruction → fact review | Attribute a disputed date and show the document under discussion. |
| Fictional short | Treatment → performances and storyboards in parallel → blocking → visual effects → sound mix and review | A character's reaction can begin before another stops speaking. The director chooses the overlap. |

## Production across episodes

[Studio](studio.md) uses one folder per project and one subfolder per video. The browser and local CLI share settings, append-only stage and scene revisions, and discussion files. Titles can change while video and scene IDs remain stable. The CLI can discover project folders, search current writing and compare saved revisions. The workflow runner still owns executable graphs, checksummed outputs and approvals.

The browser and CLI share a [Studio renderer](studio.md#render-from-saved-stages) that compiles saved fields into a native episode. The operator can select a trusted channel, episode and recordings at server startup. Otherwise the browser uses the active cut's local bundle and saved or packaged recordings. Each browser render requires trust confirmation because native modules run with the user's permissions. Studio verifies the encoded movie and checks production inputs and the active cut before registering a new version in Review Desk.

Studio binds to loopback. [Remote access](studio.md#use-studio-over-tailscale) adds a second listener on the host’s Tailscale IPv4 address and the same port. Both share a project, a job service and a revision counter. A successful browser write advances the counter. Idle Studio tabs poll it and reload changed data. The stage’s saved version still guards edits.

The second listener checks the host, peer address and request origin. It requires pairing before serving project data, media or write tokens. The host issues a single-use code. The paired browser receives an HTTP-only, same-site cookie tied to its source address. The default 24-hour session lives in memory. Only the local host can mark the next code for [remembered access](studio.md#use-studio-over-tailscale). The device cannot extend its own temporary grant. The remote Review Desk filters the registry to this Studio project’s video folders and reserves agent replies for local use.

Studio saves remembered grants outside the project in `~/.local/share/folio/studio-pairings/`. Each file belongs to one canonical project folder, directory identity and port. It contains the SHA-256 digest of each random browser credential, the host and peer Tailscale device IDs, peer address, display name, pairing time and an independent revocation ID. On Unix the folder and files are owner-only. The browser holds the credential in a cookie with a rolling one-year lifetime. Folio checks the peer and host identities and source address on each request against its latest Tailscale status. Revoking a browser removes the grant and closes its active streams. Disabling the listener preserves remembered grants for the next explicit start.

[Browser jobs](studio.md#browser-jobs) use the receiving server’s write token. The server checks saved versions, review state, source selection and active cut. It sends the authorized request directly to a local dispatcher. Dispatchers share one [project queue](studio.md#set-priorities-and-reorder-jobs) in `.folio/studio-jobs/.queue.json` and claim one active job at a time. They select the first eligible job at the highest priority and skip paused waiting jobs. An active job keeps its slot and priority if paused.

Under the project queue lock, the server compares the ordered IDs of waiting jobs in both the source and destination priorities with the lists captured at drag start. These lists include jobs paused before starting. A mismatch rejects the entire move. Otherwise the server updates priority and position in one transaction. Dropping on a row inserts before or after that job. Dropping on a priority target or changing the **Priority** selector appends to that group. **Move up** and **Move down** check the expected neighbor before swapping jobs within a priority.

Each render retains its reserved version and source when moved. The last successful render for a video becomes active. Delivery stays tied to its selected master. A worker checks inputs again before starting, observes controls at checkpoints and protects the final save against interruption.

The dispatcher holds authorized requests in memory and can continue after the server closes. It checks the attempt and the original directories on claim, at checkpoints and on completion. Studio never replays the queue files as commands. A project accepts up to 128 unfinished browser jobs. Direct CLI jobs and the optional review worker run independently.

### How an interrupted job settles

Suppose Studio registers v2 and the dispatcher exits. The active version tells you which cut Studio selected. The job history tells you whether the dispatcher recorded the result. The two writes can finish independently.

~~~mermaid
---
config:
  flowchart:
    nodeSpacing: 16
    padding: 6
---
flowchart TD
    A[Dispatcher stopped] --> B{Saved result?}
    B -->|Yes| C[Keep result]
    B -->|No| D{Final save started?}
    D -->|No| E[Failed]
    D -->|Yes| F[Outcome unknown]
    F --> G[Inspect files]
~~~

The dispatcher records permission for the final save under the queue lock before waking the worker. It archives the result in `.folio/studio-jobs/VIDEO.json` before removing the queue entry. Readers check the queue first and then the history. A matching result wins even if the queue entry survives. The next writer repairs that entry and restores any matching successor’s input version. If the two records disagree, Studio refuses the operation and leaves both records for inspection.

An interruption during the save leaves the outcome unknown whether v2 exists or not. Studio keeps these attempts beyond the usual 12 most recent records per video, reserves their cut numbers and delivery paths, and rejects retries. A stale form must reload. Follow the [interrupted save guide](studio.md#check-an-interrupted-save) before starting a separate job. The owner check uses a local host name and process ID. A renamed host, reused process ID or inaccessible machine can leave a job apparently running. Confirm ownership on the original host before taking any action.

[Local delivery](studio.md#delivery-checks) stages the current Studio master and supporting files, verifies copied bytes, rechecks freshness and moves the finished package into a new folder outside the project. The browser restricts this to a sibling folder with an optional suffix. The CLI can choose another destination. The package records metadata, file hashes and warnings about unresolved review requests or incomplete release checks. Approval and publication remain separate human decisions. [Studio roadmap](studio-roadmap.md)

### When a voice request can run

A proof of `rolling-wheel` with the `one-turn` shot has three sentences. With a new custom worker cache, [the first command](voice.md#review-missing-takes) asks for three requests and sends zero. If the service returns the first take and loses the second reply, the next review covers two passages. Recover the second from the provider if possible. The third has never left Folio.

~~~mermaid
flowchart TD
    A[Review missing takes] -->|Approve| B[Lock one take]
    B --> C[Recheck inputs]
    C --> D[Save unknown]
    D --> E[Ask worker once]
    E -->|Verified| F[Save WAV and receipt]
    E -->|Lost reply| H[Check history]
~~~

The [voice cache](../src/voice-cache.mjs) uses one receipt per distinct passage. A review covers the ordered shot selection, worker and voice settings, working directory, cache and current missing receipts. A receipt change invalidates the original approval. A second renderer must check again under the same writer lock. No lock is held while waiting for the editor to approve or for earlier pictures to render.

Folio records uncertainty before dispatch. A stop in that window can require a history check even if no request left the machine. Only a verified local refusal can change the state to **not sent**. An unmatched WAV and receipt block custom generation. Ready takes must match the request key, byte count, SHA-256 and PCM layout. The WAV and receipt are separate files on a trusted local filesystem. They cannot prove who created the audio or whether anyone was charged. A custom program can still make its own retries. Inspect it and disable them before use.

### Recheck access before saving

An editor taps **Save** on the wheel demo while another writer holds the project lock. The host revokes that browser before the lock opens. The pending request must leave the saved revision untouched. The same rule applies to a render waiting for a queue slot and a note waiting for a review lock. The [admission tests](../tests/studio-remote-admission.test.mjs) exercise these boundaries with disposable data.

~~~mermaid
flowchart TD
    A[Check browser and origin] --> B[Check edit token]
    B --> C[Wait for writer lock]
    C --> D{Still paired?}
    D -->|Yes| E[Apply change]
    D -->|No| F[Stop before saving]
~~~

The [remote listener](../src/studio-remote.mjs) binds each session to one browser credential and Tailscale device. The edit token changes on re-pairing or host restart. Studio also identifies the project separately so a new project at the same address cannot inherit a pending edit. The server checks permission again after reading the request, waiting for the lock and preparing any frame captures. A denied request cannot publish notes, submit a review or start a dispatcher.

The [pairing store](../src/studio-pairings.mjs) keeps the existing private file location so the host can revoke earlier credentials. The project identifier also covers the filesystem device and folder creation time. An old record without a matching identifier needs a new owner code. A volume change can require pairing again. The identifier travels in the authenticated project response and remote media URLs. It cannot grant access by itself. A browser needs a valid cookie, the correct device and a matching project to stream a file.

If one tab pairs again, an older tab cannot use **Forget this browser** with its old edit token. The host checks its Tailscale device list every 30 seconds. A missing or replaced device loses active media streams at the next refresh. A changed project folder shuts down the remote listener.

For example, a paired editor registers a second cut while the first cut is still preparing. If the owner revokes the browser while it waits, Studio releases the waiting claim without probing or hashing the second movie. It checks access again after loading the preparation module and while waiting for the cut, registry and review locks. These checks use the current session. Full file and review checks still run at entry and publication. Preparation already in progress can finish, but the revoked request cannot publish its result. A read-only preparation already underway can finish, but the revoked request cannot activate the cut.

A browser can lose access **after** a change commits. The host keeps that change and any admitted job. The stale browser receives no pending result or project-specific error. Follow the [remote access guide](studio.md#use-studio-over-tailscale), check the latest saved text, review round or job history and decide whether another action is needed. Reconnecting never grants permission to repeat an old request.

## Performance and the desktop decision

Keep Node as the host, with the same production operations available to Studio and headless agents. Keep drawing and encoding in workers and media tools. The current performance work does not require a desktop shell or a second player. Revisit packaging if editing, reopening projects or managing background work remains difficult. Revisit a native component when a reproducible bottleneck remains after narrower fixes and the replacement preserves the same picture, timing and recovery behavior.

For example, if an edit is slow, [follow the handoff](studio-tracing.md#follow-an-agent-or-audio-request) before changing the player. Time waiting in the queue, waiting for the first provider response and saving a valid result have different remedies. Use [verified render reuse](registration-performance.md) to investigate repeated drawing and [playback checks](playback-performance.md) for missed frames. Local observations cannot establish another machine’s performance or a provider’s billing.

## Product boundary

Folio coordinates tools and files. Detailed editing depends on what each adapter can read and write. A workflow can call a service via a creator-configured command, which runs with the creator's permissions. The service determines its usage, credentials and cost.

The [README](../README.md) identifies the runnable paths. A graphical timeline, collaborative review across users, bidirectional multitrack editor interchange, and hosted workers with provider budgets are future work. Studio has no publication connector.

## What to adopt and what to build

OpenFilm already lets a person and a coding agent edit the same film. It offers a screening view, a canvas, a multitrack timeline and export to desktop editors. For a creator whose main problem is hands-on timeline editing, it is a strong starting point. A Folio stage can receive a cut from that editor today. A live, bidirectional project bridge would be a separate integration. [OpenFilm project and editor capabilities](https://github.com/openfilm/openfilm)

Folio supplies selected assets and measured cue positions to [HyperFrames](https://hyperframes.heygen.com/concepts/compositions) or Blender and receives a rendered shot. The artist keeps the editable source. A [Remotion composition](https://www.remotion.dev/docs/parameterized-rendering) receives the shot clock in its props. The [adapter](renderers.md#set-up-remotion) checks the React composition and its rendered output before handing the silent picture to the edit stage. See [the renderer comparison](renderer-comparison.md).

Folio's design bet is that the handoffs *between* those tools deserve their own project format. An editor can ask which source supports a spoken claim, which clips use an old take, who approved a cover, and which branch needs another pass. Review and override are core operations because two people can reasonably make different films from the same evidence. Wider interoperability should preserve media references and editorial decisions in a format a working editor can reopen. OpenTimelineIO provides a candidate interchange layer for cuts and timing. [OpenTimelineIO](https://github.com/OpenTimelineIO/OpenTimelineIO)
