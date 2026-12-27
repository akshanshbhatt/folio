# Maintaining Folio

For a new feature or a change to a production or development pattern, follow the [development process](docs/development/README.md). Start with a specification PR for each independently reviewable proposal. Work through proposals one at a time in the maintainer’s chosen order after acceptance or explicit direction to implement a named scope. Write the user-facing example and a failing acceptance test before implementing new behavior. For existing behavior and small corrections, follow the exceptions in the guide. Open a separate implementation PR with the passing tests and verified guide. Leave review and merge to the maintainer unless directed otherwise.

For changes made on behalf of the Folio maintainer, commit and push to the authorized tracking branch. For a PR, use its topic branch. Follow the maintainer’s instructions for brainstorming, read-only checks, local work or another Git workflow. Contributors should use their own branches and follow [CONTRIBUTING.md](CONTRIBUTING.md).

- Check the working tree and upstream before starting. Preserve unrelated work.
- [Review failure modes](docs/development/failure-modes.md) for every change. Identify what could be lost, repeated, exposed or left incomplete. Document the safe response, tests and remaining risk. Scale the detail to the consequences.
- Group changes into logical commits. Include the relevant tests and documentation with each feature or fix.
- Run focused tests and the full suite as described in [CONTRIBUTING.md](CONTRIBUTING.md). Report failures, skips and any limits on verification.
- Follow the [documentation visual standard](CONTRIBUTING.md#documentation-visuals). Show a real example, check the rendered page at reading size and refresh every affected image and reference when the identity changes.
- Inspect the staged diff for private project data, credentials, generated media and unrelated changes.
- Use a normal push and verify the remote commit. If histories diverge, preserve both sides. Report any work that remains local.

Pushing source changes does not authorize a deployment, package publication or release.
