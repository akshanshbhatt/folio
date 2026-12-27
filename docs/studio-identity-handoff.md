# Update one video and prepare a handoff

Gears and Pulleys use the same axle marker. The designer wants a heavier center on the Short. Register a new design once, change Pulleys alone and verify that Gears still has its original edition.

| Gears stays on v2 | Pulleys adopts v3 |
| --- | --- |
| ![Teal ring around a small axle](../examples/identity/marker.svg) | ![Larger axle with a second teal ring](../examples/identity/marker-v3.svg) |

Start in a checkout and follow the [Workshop guide](studio-identity.md) up to and including **Relink files by content**. Keep the same shell, project and temporary folder. Gears now has identity revision 1. Both shots still specify marker v2. The identity and asset revision numbers are independent.

## Keep the original edition

Preview an input edition for Gears in a new directory outside the project. Review the series, episode, shot, revision and file list. Each file marked `include: false` will have only a byte count and SHA-256 in the edition.

~~~sh
axle() {
  video=$1
  shift
  studioExample identity "$p" "$video" --target scene/axle "$@"
}
approvalFor() {
  node -p 'require(process.argv[1]).approvalDigest' "$1"
}
axle gears --saved 1 --edition "$d/gears-v1" > "$d/gears-export.json"
cat "$d/gears-export.json"
~~~

Approve only the reviewed contents and location. This example keeps all Gears source files private. The edition contains a manifest. Save its printed revision separately.

~~~sh
axle gears --saved 1 --edition "$d/gears-v1" \
  --approve "$(approvalFor "$d/gears-export.json")" > "$d/gears-receipt.json"
gearsPin=$(node -p 'require(process.argv[1]).revision' "$d/gears-receipt.json")
node src/cli.mjs series verify "$d/gears-v1" --revision "$gearsPin"
~~~

## Adopt only for Pulleys

Save the original Pulleys selection first. Review each plan before using its approval. Register the [new design](../examples/identity/marker-v3.json) and list the affected shots and the original edition. Run these series commands privately. Their output can include project filenames.

~~~sh
axle pulleys --plan > "$d/before.json"
cat "$d/before.json"
~~~

~~~sh
axle pulleys --accept "$(approvalFor "$d/before.json")" --base 0
series="$p/library/series.json"
node src/cli.mjs series register "$series" --record "$p/library/marker-v3.json"
node src/cli.mjs series impact "$series" --asset axle-marker \
  --candidate v3 --edition "$d/gears-v1"
~~~

Check that both working shots use v2 and the candidate is available. Adopt v3 for the Short. This edits the working episode. Only the following acceptance changes its saved Studio identity.

~~~sh
node src/cli.mjs series adopt "$series" --episode pulleys --shot axle \
  --asset axle-marker --revision v3
axle pulleys --plan > "$d/after.json"
cat "$d/after.json"
~~~

Expect base 1, marker v3 and the same font. To cancel here, use the same series adoption command with v2 and check the working selection. After acceptance, reverting requires another reviewed revision.

~~~sh
axle pulleys --accept "$(approvalFor "$d/after.json")" --base 1
axle gears --saved latest
node src/cli.mjs series verify "$d/gears-v1" --revision "$gearsPin"
~~~

Gears still has identity 1 and marker v2. Its edition verifies against the original revision. Pulleys has identity 2. Its earlier selection remains readable with `axle pulleys --saved 1`.

## Choose the recipient

~~~sh
axle pulleys --saved 2 --handoff agent
axle pulleys --saved 2 --handoff renderer
~~~

- Give the designer agent only the first JSON result. It contains the permitted decision values, locks and logical asset identifiers. The agent can see the preferred label order and marker revision without receiving a filename, file hash, source note or teaching example.
- Keep the second result on the trusted host. It adds controls, required controls, asset and dependency stamps and an `inputDigest` for the renderer inputs. This identifies the supplied design inputs. A render also depends on layout, renderer settings and other inputs. No pixels, job, provider request or prompt are produced here.

On the trusted host, match each renderer stamp to `.folio/identity/pulleys/axle/files/<sha256>` inside this Workshop project. Verify the size and hash before use. A new handoff still requires permission. Keep the folder private. A separate adapter must apply the rules and check the result.

Both commands require an explicit saved number. They recheck the live designer selection and verified private copies. A revoked grant, changed selection, unbound video or missing file blocks a new handoff. Keep the existing edition and [check the saved selection](studio-identity.md#recover-an-interrupted-save). Never substitute the current library for a historical pin.

## Review editable files separately

~~~sh
axle pulleys --saved 2 --edition "$d/pulleys-v2" > "$d/short-export.json"
cat "$d/short-export.json"
~~~

Review the rights and credits for every included file and inspect the original media for embedded data. Only v3 of the Workshop marker allows redistribution. The typeface and its companion remain references in this example. Access for a designer does not authorize distributing source bytes.

~~~sh
axle pulleys --saved 2 --edition "$d/pulleys-v2" \
  --approve "$(approvalFor "$d/short-export.json")" > "$d/short-receipt.json"
shortPin=$(node -p 'require(process.argv[1]).revision' "$d/short-receipt.json")
node src/cli.mjs series verify "$d/pulleys-v2" --revision "$shortPin"
~~~

An [edition](series/library-format.md#pin-a-delivery) here preserves selected inputs, with no finished film. Files use their digests as names under `sources/`. Relink by hash in the native editor. Each included source needs an explicit redistribution grant and rights statement. Each dependency also needs its parent’s grant. The edition carries public rights and credit text for included files. Use single lines without slashes or private information. A path-like credit or conflicting grants on the same file content block export. Original filenames and internal source notes stay behind.

**Recovery.** Use an existing, trusted local parent directory and a fresh destination. A changed grant or destination requires another review. If an export stops, inspect the destination before retrying. Verify an existing edition against its recorded revision. If verification reports ambiguous JSON, preserve the suspect copy and verify a backup. Editing the manifest to make it pass can hide what changed. If the reply was lost, compare the contents with the reviewed plan before trusting them. Keep incomplete folders and temporary copies private for inspection. Folio never merges into an existing directory. Leave cleanup to the owner. Back up the project separately. Disabling handoff leaves the project, existing editions and saved selections intact.
