# Author a channel

A channel is a directory containing `brand.json`, an `episodes/` directory and one or more directories of reusable components. Run `node src/cli.mjs init ./my-channel` in the checkout root to create an editable starter. The `--channel` option selects a channel by path.

## Give the channel its own look

New channel drawings begin with grayscale so the first proof establishes values and hierarchy. Set the six paint roles in your channel’s `brand.json` before commissioning a color pass. For a mechanical study, use the finish of the actual product and its studio background as references. For an election map, reserve distinct colors for the categories and provide readable labels or patterns. A palette belongs to the channel or subject that motivated it.

| Theme key | Where to use it |
| --- | --- |
| `paper`, `ink` | Stage background and primary type or outlines. |
| `muted`, `line` | Secondary information, construction lines and quiet structure. |
| `accent`, `second` | Directed attention and a second category or comparison. |
| `display`, `sans` | Font families. Bundle and register custom fonts for repeatable exports. |

`folio brief` includes the channel’s theme for the writer. Native components receive it at draw time, as do local HTML plates. `folio render` derives the episode poster from a rendered frame. A custom component that names a literal paint owns that choice. Use the named roles for elements that should change with the brand.

For an audio waveform in a workflow, the supplied thumbnail and edit tools also read the channel theme. The background uses `paper`, the trace uses `muted`, loud peaks use `accent`, and the moving cursor and event marks use `ink`. An existing recording brand can set the more specific top-level `background`, `waveform`, `focus` and `cursor` fields. Edits and waveform covers then use the same palette. The workflow manifest selects the brand file. A stage can opt out with `useBrand: false`. [Workflow configuration](workflows.md)

## Write an episode

Copy [the starter episode](../channels/starter/episodes/rolling-wheel.json) into your channel’s `episodes/` directory and give the copy a new lowercase slug. Its filename must match its `id`. Set `format` to `short` for portrait or `long` for landscape.

| Element | Fields | Purpose |
| --- | --- | --- |
| Episode | `id`, `title`, `format`, `question` | Identify the film and the question it addresses. |
| Source in `sources` | `id`, `title`, `url`, `locator`, `support` | Link to a source, name the passage and state what it supports. |
| Shot in `shots` | `id`, `heading`, `voice`, `direction`, `refs`, `component`, `params` | Supply the narration, direction, source IDs and drawing or media settings for this shot. |

Shots play in array order. A shot can reuse another shot’s component with different parameters. `validate` checks the local files, fields and references. Review the cited material to establish that it supports the script. See the [episode schema](../schemas/episode.schema.json).

## Draw or import a scene

A component is an ES module with a default drawing function. Its filename provides the component ID. List its directory in the `modules` array in `brand.json`. The argument `ctx` is a 2D canvas context. Its local drawing area is 1000 by 820 units. Here is a complete component that moves one point horizontally.

```js
export default function draw(ctx, { p, params, theme }) {
  const startX = params.startX ?? 100;
  const endX = params.endX ?? 900;
  const x = startX + (endX - startX) * p;
  ctx.fillStyle = theme.accent;
  ctx.beginPath();
  ctx.arc(x, 410, 30, 0, Math.PI * 2);
  ctx.fill();
}
```

`p` is progress from 0 to 1 after application of the shot’s easing curve. `time` and `duration` are also available in seconds. For a complete animation, see the [wheel component](../channels/starter/components/wheel.mjs).

| Shot setting | Behavior |
| --- | --- |
| `lead`, `hold` | Seconds before narration starts and after the shot audio ends. |
| `motion`, `curve` | Duration and easing of the component animation. Built-in curves include `linear`, `smooth`, `smoother` and `out-cubic`. |
| `motionAt` | Anchor animation to measured narration. For example, `{"sentence": 1, "edge": "end", "offset": 0.2}` starts it 0.2 seconds after the first sentence ends. |
| `camera.from`, `camera.to` | Each pose is `[horizontal offset, vertical offset, zoom]`. |
| `transition` | Select a transition by name. Channels can register extension modules in `brand.plugins`. |
| `audioAfter` | Append a local audio clip. Supply `file`, `credit` and `rights`. Optional `gainDb` adjusts its level. |

For an image or video, use the built-in `media` component and provide `params.file`, `params.credit` and `params.rights`. Paths are relative to the channel. For local HTML, the `web` component accepts the same fields and calls `window.drawPlate({p, time, params, theme})`. List additional local files in `params.dependencies`. Rendering HTML requires a Chromium-based browser. Set `FOLIO_BROWSER` to its executable if needed.

## Work with a writer

You can edit the JSON directly or give a writer the same channel context.

```sh
node src/cli.mjs brief "How far does a wheel travel in half a turn?" \
  --channel ./my-channel --file ./wheel-brief.json
```

Open the brief and add the sources you inspected to `sourceNotes`. Give each note a URL, a locator and the observation it supports. A provider configuration specifies an executable and arguments in a `command` array. The executable receives the prompt on standard input and returns one episode JSON object on standard output.

```sh
node src/cli.mjs draft ./wheel-brief.json --channel ./my-channel \
  --provider ./writer.json --file ./candidate.json
```

`draft` validates the response and checks its evidence URLs against the brief. Read the candidate and place it under `episodes/<id>.json` when ready. To check a change, run `validate <id>`, then `proof <id> --shot <shot-id>`. Add your channel and narration options to each command that needs them. [Narration setup](voice.md)

### Carry a viewer's questions through a nonfiction edit

The optional `viewerPlan` in a new brief works for a human writer or a provider. Before drafting, show someone the proposed title and cover and record what they want to know. When working alone, label your guesses as editorial hypotheses. Select the questions the film can answer and save this version of the brief for review. A different title can make a different promise.

```json
{
  "viewerPlan": {
    "workingTitle": "How far does a wheel travel in half a turn?",
    "audience": "Someone who rides a bike and has never measured a wheel",
    "questions": [
      {"question": "Where will the wheel end up?", "origin": "editorial hypothesis", "show": "Roll one measured wheel from a chalk line. Keep both axle positions and the ruler in view."},
      {"question": "Would a bigger wheel go farther?", "origin": "editorial hypothesis", "show": "Compare two measured wheels from the same line after the same half-turn."}
    ]
  }
}
```

Putting a demonstration in the plan commissions the measurement. Add its result to `sourceNotes` once someone actually performs it. In the outline, give each question a short answer, the observation that earns it, and a reason to move on. Draft the opening once you know which proof the body delivers. A presenter can rehearse from those bullets. A synthesized read needs the actual lines, including the words that trigger a visual change.

Before producing the final picture or voice, give another editor the original questions and the local rehearsal. For each, mark the first useful answer, when the evidence becomes legible, and whether the answer is complete. Mark intervals spent on necessary setup, a useful pause or a digression. Count overlapping intervals once when estimating how much of the cut serves the questions. Record the change that would help most and replay that passage. The resulting timings describe this cut. Audience retention requires observations from viewers. The question-led outline and prefilming review draw on [Daniel Faraday’s scripting walkthrough](https://x.com/faradayyoutube/status/2128550948322558103).

## Inspect a collection

Run these commands from the checkout root with your channel path.

| Command | Result |
| --- | --- |
| `node src/cli.mjs list --channel ./my-channel` | List the episode IDs and titles. |
| `node src/cli.mjs impact rolling-motion --channel ./my-channel` | Find episodes and shots that cite the starter’s source ID. A URL or a partial source title also works. |
| `node src/cli.mjs schedule --channel ./my-channel --file ./schedule.csv` | Write the local release slots defined by the schedule in `brand.json`. |
| `node src/cli.mjs status --channel ./my-channel` | Read backlog counts using those slots and the local render root. |

Use `--out` on schedule and status when your renders are stored outside the default `renders/` directory. Scheduling produces a local plan. Publishing is a separate step.
