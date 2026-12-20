# Maintaining Folio

For work on behalf of the Folio maintainer, finish each implementation task by committing and pushing the completed changes to the authorized tracking branch. This is the default unless the maintainer requests a read-only check, local work only or another Git workflow. Contributors should use their own branches and follow [CONTRIBUTING.md](CONTRIBUTING.md).

- Check the working tree and upstream before starting. Preserve unrelated work.
- Group changes into logical commits. Include the relevant tests and documentation with each feature or fix.
- Run focused tests and the full suite as described in [CONTRIBUTING.md](CONTRIBUTING.md). Report failures, skips and any limits on verification.
- Follow the [documentation visual standard](CONTRIBUTING.md#documentation-visuals). Show a real example, check the rendered page at reading size and refresh every affected image and reference when the identity changes.
- Inspect the staged diff for private project data, credentials, generated media and unrelated changes.
- Use a normal push and verify the remote commit. If histories diverge, preserve both sides. Report any work that remains local.

Pushing source changes does not authorize a deployment, package publication or release.
