# Time one Script assignment

A writer opens Script v1 for the Workshop video about gears. The line says “Show the axle.” The writer checks which stages depend on the line and proposes “Watch the axle stay still.” If the final reply disappears, retrying the original approval must return the receipt for v2 and leave exactly two Script revisions.

This [Bun qualification](https://github.com/akshanshbhatt/folio/pull/19) exercise is for maintainers. Start in a trusted checkout with the [local proof tools](../CONTRIBUTING.md#run-a-local-proof), Node and a separately installed Bun. First [check the runtime](../CONTRIBUTING.md#check-a-runtime-before-comparing-speed). On a quiet machine, run the following from the repository root.

~~~sh
node tools/check-runtime.mjs \
  --trial-agents "$(command -v bun)"
~~~

The [test driver](../tests/fixtures/runtime-assignment.mjs) makes a new temporary project for each sample. It takes no personal project or provider credentials. Six fresh processes read context, [list direct consumers](studio-traversal.md#trace-the-effect-of-a-script-edit), make a [guarded read](studio-operations.md), preview the change, apply the checked plan and replay the same approval. Only the synthetic change is preapproved for this exercise.

## Read the results

| Measurement | Included work |
| --- | --- |
| `context` | Open the Script assignment with its full project context. |
| `list` | Find stages that use the Script. |
| `read` | Read Script v1 with its Story v1 pin and assignment digest. |
| `plan` | Preview the proposed edit and produce an approval digest. |
| `save` | Apply the approved change and verify its receipt. |
| `replay` | Retry the approval and recover the original receipt. |
| `individual` | Start three processes for context, the list and the guarded read. |
| `batch` | Start one Node process and run those same three read handlers. |
| `assignment` | All six fresh commands, including the first three reads. |

Check each command as well as the totals. Add the command times and reply sizes, and take the largest memory peak. The evaluator checks these totals again before comparing engines.

Compare `batch` with `individual`. For example, if grouping reads saves 70 ms, the full assignment could save roughly 70 ms if its three later commands cost the same. This is an estimate. The [grouped read](../tests/fixtures/runtime-assignment-batch.mjs) is a test of an alternative design. It leaves the public CLI unchanged.

Time includes process startup through exit. Each group adds elapsed times and output bytes and takes the highest child memory peak. The commands run in sequence with no worker processes. Fixture setup, driver validation, file handoff between commands and cleanup are outside these numbers. Filesystem caches may remain warm.

## Reject incomplete work

Each assignment checks both downstream targets, Audio and Visual ideas. Node's grouped reads must return the same bytes as the three individual reads. Every new project has its own identity. Check the plan against that project's inputs, exact text and approval, then check v2 on disk. The draft must retain its configuration and Story pin. The first receipt must say `replayed: false`, the second `replayed: true`. The retry must leave the project unchanged.

If a command, identity, measurement or project check fails, discard the comparison and keep Node. The performance maintainer should check [the focused tests](../tests/runtime-assignment.test.mjs), correct the cause and repeat both sides. Keep raw command replies private. They contain project paths, Script text and approval data.
