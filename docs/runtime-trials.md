# Compare the same work on Node and Bun

Use the [contributor commands](../CONTRIBUTING.md#run-paired-trials-and-rehearse-rollback) on an idle host. The driver only uses disposable fixtures. Keep the reports together. A report for a fast laptop cannot supply a missing result for a workstation.

## What counts as a pair

For the [wheel proof](registration-performance.md), start with an empty cache, the bundled recording and captions. Time a fresh CLI process. Check the receipt, full decode, movie, captions and shot outside the timer. Invoke the same command again and verify that the accepted movie and cached shot stayed in place. Do the same on a separate copy under the other engine. Alternate who starts. Six pairs make one run. Repeat the run, starting with the opposite engine.

~~~mermaid
flowchart TD
    A[Match versions and inputs] --> B[Time both engines]
    B --> C{Complete and correct?}
    C -->|No| D[Keep Node]
    C -->|Yes| E[Check each run]
    E --> F{All limits met?}
    F -->|No| D
    F -->|Yes| G[Review rollback evidence]
~~~

## Separate the workloads

The [Script assignment](runtime-assignment.md) starts one new CLI process per step. The [interactive trial](runtime-interactive.md) keeps the browser and host running. Its memory reading belongs to the whole condition. The [long cut trial](runtime-cuts.md) compares three pairs at each frame rate per run. It checks playback in three windows per cut. Check the full program separately before deciding to switch.

The [external timer](../tests/fixtures/runtime-meter.py) starts immediately before launching the command and stops when it exits. It excludes the Python supervisor’s startup. Single-process commands use the kernel’s maximum resident set. For workloads with children, the supervisor also samples the resident memory of the process tree about every 25 ms and reports the larger peak. Short peaks can fall between samples and shared pages can be counted more than once. Recheck borderline results with an independent profiler.

Media trials use local files and the supplied take. No provider call belongs in these workloads. The provider count describes the fixture. It cannot detect arbitrary network traffic. The loopback registry counter checks unexpected dependency requests. Check [voice interruption](../CONTRIBUTING.md#check-a-voice-interruption) separately for provider waits and retries.

## Read the result

A missing trial invalidates the comparison. For example, a report with 99 excellent Script saves cannot stand in for 100. A switch is also blocked if an interrupted install could be activated or the original receipt did not survive a restart. The evaluator computes medians and nearest-rank p95 from the raw measurements again. Never average percentiles across runs.

| Workload | Requirement on each run |
| --- | --- |
| Fresh context and guarded read | Each Bun median at least 30% faster |
| Whole assignment | Bun median at least 20% faster |
| Save and paused proxy seek | p95 below 150 ms and 100 ms respectively, idle and during a render |
| Playback | Fewer than 1% dropped frames |
| Every comparable workload | Bun peak memory and p95 at most 110% of Node. For fewer than 100 pairs compare median time and inspect every outlier. |

All limits apply independently. One failed row keeps Node. The batched Node path is a separate maintenance decision. If grouping reads solves the same problem, consider that option before adding another runtime. No elapsed time threshold is enforced by the shared test suite.

## Before any change of default

Keep one report directory per machine and runtime pair. The random trial ID groups all five files. The driver records binary digests before and after each command. A changed build, mismatched host, unknown power source or dirty checkout blocks the simulation. Inspect the raw reports for outliers and retain them with the release review.

Record the exact source and lock revision, host, tool versions, power and storage conditions. Keep raw timings and human review notes private. Check every intended platform, the oldest supported Node release and a maintained LTS build. The performance maintainer must explain outliers and any missing evidence. The release maintainer must check the [restore drill](runtime-rollback.md) and reconcile outstanding jobs. Even a complete local pass leaves the default unchanged.
