## Behavior

Link the proposal and its exact commit, or the reproducer for a direct fix. Record acceptance or explicit maintainer direction, list the acceptance IDs covered and identify what remains. Reconcile any changes to the proposal before merge.

## Evidence

- Guide, fixture and expected result
- Failing test command and observed failure before the change, or evidence of existing behavior
- Passing test and guide replay after implementation
- Full suite results, skip reasons and untested environments
- Human review evidence where needed

## Failure and recovery evidence

Use `docs/development/failure-modes.md`. List the cases exercised and the state left after interruption or retry. Identify new or untested risks, containment, owner and next check. For a low-risk change, give the relevant check and why it suffices.

## Compatibility and rollout

Describe impact on existing projects, privacy and permissions, migration, rollback and any changed assumptions. Link the user-facing documentation and any amendment to the proposal.
