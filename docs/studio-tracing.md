# Trace one local render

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

The root records one direct command. Child spans group consecutive progress updates by phase. Read durations in milliseconds on the same monotonic clock. The root includes the phases. Adding it to the child durations counts work twice.

Here is what happened in one run of the wheel example. The second cut used the same source and settings with a new version number.

| Cut | First film lookup | What followed |
| --- | --- | --- |
| v2 | Miss | Drawing, assembly, encoding, verification, packaging and registration |
| v3 | Hit | Reuse, verification and registration |

Both files showed 423 frames and 495,860 film bytes. Your encoder can produce a different file size. If a hit still feels slow, check the verification and registration spans. A miss can still reuse shots or adopt a film finished by another process during assembly.

- `frames` and `bytes` describe the verified film. Delivery uses the same units and sets `cache` to `not-applicable`. Failed renders report `unknown`.
- `queueDelayMs: 0` and `concurrency: 1` describe a direct command. These numbers do not measure the Studio queue or processor use.
- `durationMs` covers production from the call through its return or error. Startup, the optional browser check and the trace write are outside this interval. Progress updates mark phase boundaries. They cannot isolate every subprocess.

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

Folio uses a fresh random ID for each command. It saves no project identifiers, filenames, progress messages, prompts, media, credentials or provider errors in the trace. The regular CLI result can still contain private data. Even durations and sizes may reveal production details. Use a trusted folder outside sync services. Folio sends no traces to a collector.

A forced exit can leave no report or a private `.folio-*.tmp` file. Check the active version or delivery receipt first. Remove only your own leftover files after the command has stopped. Delete finished traces when no longer needed. Omit the options to stop recording. Queued browser jobs are unaffected.
