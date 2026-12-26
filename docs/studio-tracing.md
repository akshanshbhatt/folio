# Trace local production

## Trace one local render

When a cut takes longer than expected, check whether Folio assembled a new film or reused one. Tracing is off by default. This example uses the public wheel demo and recorded takes. Run it from the checkout. It registers a real review cut in a disposable project.

```sh
work=$(mktemp -d)
mkdir "$work/traces"
node src/cli.mjs studio demo "$work/project"
node src/cli.mjs studio render "$work/project" rolling-wheel \
  --version v2 --profile review --trace-dir "$work/traces" --json
cat "$work"/traces/folio-*.json
```

The command returns the usual cut details plus a `trace` summary. Match its `id` to `folio-<id>.json`. Expect `status: "complete"`, `saved: true` and `browser: "not-requested"`. To trace a [local delivery](studio.md#render-and-deliver-the-demo), add the same `--trace-dir` option to `studio deliver` with an active master. Keep the traces separate from the handoff.

## Read the trace

For a render or delivery, the root records one direct command. Child spans group consecutive progress updates by phase. Read durations in milliseconds on the same monotonic clock. The root includes the phases. Adding it to the child durations counts work twice.

Here is what happened in one run of the wheel example. The second cut used the same source and settings with a new version number.

| Cut | First film lookup | What followed |
| --- | --- | --- |
| v2 | Miss | Drawing, assembly, encoding, verification, packaging and registration |
| v3 | Hit | Reuse, verification and registration |

Both files showed 423 frames and 495,860 film bytes. Your encoder can produce a different file size. If a hit still feels slow, check the verification and registration spans. A miss can still reuse shots or adopt a film finished by another process during assembly.

- `frames` and `bytes` describe the verified film. Delivery uses the same units and sets `cache` to `not-applicable`. Failed renders report `unknown`.
- `queueDelayMs: 0` and `concurrency: 1` describe a direct command. These numbers do not measure the Studio queue or processor use.
- `durationMs` covers production from the call through its return or error. Startup, the optional browser check and the trace write are outside this interval. Progress updates mark phase boundaries. They cannot isolate every subprocess.

## Follow an agent or audio request

Start with the wheel command above. In the saved file, look for a `recording` entry in `executions`. In one local run, the 423-frame proof loaded one recording, checked its timing and made zero provider requests. A film cache hit and a voice cache hit describe different work.

For an offline check of the timing fields, run this from the checkout. It uses local fixtures and never signs in or sends a provider request.

```sh
node --test tests/execution-trace.test.mjs
```

To collect timings for [Studio agents](agent-handoff.md), start Studio with the same private folder. Only the host can set this option.

```sh
node src/cli.mjs studio serve \
  "$work/project" \
  --trace-dir "$work/traces"
```

The flag leaves existing automation settings and queued jobs in effect. It never authorizes a request. For the next approved handoff, inspect the new file with `operation` set to `agent`. Each claimed job gets its own trace. A retry gets a new trace ID. Jobs cancelled before claim have no execution trace. One review may call several agents.

| Field | What it measures |
| --- | --- |
| `queueDelayMs` | Time from local enqueue to claim. A recovered job with no local start has an unknown delay. |
| `executions` | A `review` entry covers host work for a draft or revision. Individual agent turns and audio operations have their own entries under the same trace ID. |
| `phaseMs` | Local work such as lock waits, launch, handshake, validation and saving. For audio, `prerequisite` separates checks and any earlier shots Folio must finish before preparing a request. It can overlap drawing spans. Count that time only once. |
| `uploadMs` | Time to hand a request to the local process through its input stream. |
| `firstResponseMs`, `completionMs` | Elapsed times from dispatch to first observed output and to completion. These intervals overlap. |
| `attempts` | Dispatches, potentially billable attempts, explicit reports that nothing was sent and uncertain outcomes. |

An unavailable measurement is `null`. A warm voice worker can skip launch. The speech protocol has no handshake and a worker can buffer all output until the end. These timings describe the local protocol. Folio cannot see a vendor’s network upload, internal retries or actual charge. A review duration includes its agent turns. Do not add them together.

Read these counters together. They overlap. Folio counts a dispatch when it hands a prompt or speech request to the local process. A custom worker or subscription agent can use an account.

- A cached edit, a saved take or a worker that fails to start adds zero dispatches.
- A local speech worker generating one take adds one to `dispatched`.
- If a custom worker confirms it sent nothing, that dispatch also counts toward `notSent`. It adds no potentially billable attempt.
- If the worker disconnects after dispatch, the same attempt counts once each toward `dispatched`, `potentiallyBillable` and `unknown`.
- If an agent sends an invalid completion or answers for a different turn, Studio rejects the result. The attempt stays `unknown` until you can check the account. An explicit failure or cancellation can confirm that a turn ended without settling its cost.

If a request may have reached a provider, check the account history and [voice recovery instructions](voice.md#recover-an-interrupted-request) before approving another attempt. A timing file never grants approval or replaces a receipt.

## Check browser support

Add `--trace-browser` alongside `--trace-dir`. After production Folio checks an offline blank page in a local headless browser. Try this second command in the same shell after v2.

```sh
node src/cli.mjs studio render "$work/project" rolling-wheel \
  --version v3 --profile review --source-version v1 \
  --trace-dir "$work/traces" --trace-browser --json
```

The `capabilities` object records video frame callbacks, playback quality counters, H.264 and AAC support. All four present gives `capabilities-only`. A gap gives `partial`. A failed probe gives `unavailable`. The last two mark the trace incomplete. The probe opens no project or media. Playback and frame accuracy still need checking on the editor's device.

## If the trace is incomplete

**Check the cut or handoff before retrying.** A missing trace alone is never a reason to repeat production. The exit status still describes the operation. On failure, `--json` keeps the command error on stderr and includes a trace summary if recording started. The saved trace uses only `outcome: "failure"` for the error. A complete trace can describe a failed operation.

- For `trace-storage`, use an existing private local directory outside the project and delivery, with free space and hard link support. Folio skips missing, replaced or symlinked trace directories. An existing handoff stays protected even when the delivery path includes `..`. A failed save reports `saved: false`. There is no automatic retry.
- For `browser-coverage`, inspect the four flags or try the probe on a later run with a working local browser. Unrequested coverage is normal.
- For `span-limit`, only the first 256 phase changes are kept. An unknown phase or missing measurement also marks gaps. A failed metrics callback cannot undo a registered cut or turn a completed delivery into a failed command. Exclude incomplete traces from timing comparisons.
- For `queue-unknown`, the host lacks the enqueue time for this attempt. For example, if a second Studio server retries a queued job and the first server claims it, both `queueDelayMs` and `retry` are `null`. The host keeps at most 256 waiting timestamps. It never estimates the delay from another process’s clock.
- For `provider-coverage`, an agent adapter ran outside the observed protocols. Zero recorded dispatches cannot rule out a submission. Check the account and recovery records.
- For `execution-limit`, only the first 256 execution details are kept. Attempt totals continue. An unfinished operation, invalid timing event or clock failure marks the trace incomplete. Check the saved work before interpreting the numbers.
- If the server cannot save agent traces, it warns on the host. Check the draft or review round and correct the directory before restarting tracing. The handoff can still succeed.

Folio uses a fresh random ID for each command. It saves no project identifiers, filenames, progress messages, prompts, media, credentials or provider errors in the trace. The regular CLI result can still contain private data. Even durations and sizes may reveal production details. Use a trusted folder outside sync services. Folio sends no traces to a collector.

A forced exit can leave no report or a private `.folio-*.tmp` file. Check the active version, handoff history or delivery receipt first. Remove only your own leftover files after the command has stopped. Delete finished traces when no longer needed. Omit the options to stop recording. The server flag covers agent handoffs. Use a direct CLI render for voice timing. Queued browser renders and deliveries are unchanged.
