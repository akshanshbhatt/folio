# Find the work affected by a change

An editor wants to rewrite Script. Which work needs a second look? In Workshop, both Audio and Visual ideas depend on Script. Follow each route to Assembly. Keep one entry for Assembly and record every visible reason for checking it.

Run these commands from a configured Folio checkout. Setup writes the example project. After setup, `studio ops DIR list` reads one page of metadata at a time. It leaves the project unchanged and needs no browser, server or provider.

## Make a disposable Workshop

~~~sh
d=$(mktemp -d) || exit 1
p="$d/Workshop"
studioExample() {
  node src/cli.mjs studio "$@"
}
ops() {
  studioExample ops "$p" "$@"
}
studioExample init "$p" --title Workshop
studioExample add "$p" pulleys --title Pulleys --format short
studioExample add "$p" gears --title Gears --format hd
printf 'Explain the gear teeth.\n' > "$d/text"
for target in story script visuals scenes scene/axle audio assembly
do
  studioExample save "$p" gears --target "$target" --base 0 --file "$d/text"
done
~~~

## Find one assignment

~~~sh
ops list videos --limit 1 > "$d/page.json"
cat "$d/page.json"
cursor=$(node -p 'require(process.argv[1]).nextCursor' "$d/page.json")
ops list videos --limit 1 --cursor "$cursor"
ops list targets gears
ops list revisions gears scene/axle
~~~

Expect `gears` before `pulleys`, even though Pulleys was created first. Each item gives a kind, ID, safe label, current revision and possible next queries. Stages can exist before any work has been saved. Revision 0 means unsaved. Saved history starts at 1 and sorts numerically. Listing a revision gives no permission to change it.

For example, the axle shot appears in the target list as this row.

~~~json
{
  "kind": "scene",
  "id": "scene/axle",
  "label": "scene/axle",
  "revision": 1,
  "next": ["inputs", "consumers", "revisions"]
}
~~~

## Trace the effect of a Script edit

~~~sh
ops list consumers gears script
ops list consumers gears audio
ops list consumers gears visuals
ops list consumers gears scenes
ops list consumers gears scene/axle
ops list inputs gears assembly
~~~

The first call returns Audio and Visual ideas. Each query follows [one step in the dependency diagram](specs/09-agent-operations.md#follow-the-effect-of-a-change). Visual ideas also leads to Thumbnail. For a review of the cut, follow Scenes and the axle shot. The final input check should agree with the three routes to Assembly.

| Check this target once | Because it uses |
| --- | --- |
| `assembly` | `audio`, `scene/axle` and `scenes` |

The [JavaScript review example](studio-consumer-review.md) collects all three reasons while reporting which branches remain unchecked.

The graph describes what Studio needs for a new revision. An old draft may have recorded other inputs. Use [the guarded Script handoff](studio-operations.md) to read an existing Script and propose new words.

## Check a cursor across runtimes

The [cross-runtime check](studio-operations.md#check-a-lost-reply-across-runtimes) compares the exact replies from Node and Bun on one disposable project. For example, with a page size of one, the cursor after `gears` must lead to `pulleys` in either engine. After a visible membership change, both must reject that cursor with `STALE_CURSOR`. Start again at page one.

The check also exercises a restricted host view. Hidden records must stay out of replies. If the host revokes access, discard the old page and ask the owner to confirm the scope. Switching runtimes, changing the page size or copying the project cannot restore access.

## Limits and recovery

Use `ops describe` for version 1 schemas. The same discovery command works before choosing a project with `studioExample ops describe`. Folio also checks that labels match IDs and saved numbers match revision IDs. Lists return 20 items by default, up to 50. IDs sort in ASCII order. Use the same project, account, query and limit to continue with `nextCursor`. Stop at null. A cursor grants no access.

Each page checks visible metadata twice for changes. Folio verifies the saved target and the revision files shown on the page. Smaller pages bound the reply and the number of drafts it opens. Folio scans the relevant directories and revision numbers on each call. Reading Script history or finding its direct consumers requires no scene inventory.

- On `STALE_CURSOR`, discard the partial listing and start at page one. On `STALE_INPUT`, repeat the read after editing settles. Separate requests do not share a snapshot.
- On `UNAVAILABLE`, ask the owner to check access, local folders and revision history. Missing and denied records look alike. A link or ordinary file in a visible video or scene folder’s place stops the listing. Folio checks that saved entries it shows belong to the video, target and version and have valid input pins and outputs. Keep revision numbers and pins as plain integers. Preserve damaged files and check them against a trusted copy before retrying.
- On `INVALID_REQUEST`, check `ops --help` and supply an exact target such as `scene/axle`. A path or wildcard cannot select work. A recursive walk is never implicit.

## Share a narrower view

The CLI acts for the local operator. Titles, draft text, comments, paths, configuration and receipts stay out of the listing. Even an ID may be sensitive.

A trusted host can call [`listStudio(folder, request, policy)`](../src/studio-traversal.mjs) with a [version 1 request](specs/09-agent-operations.md#discover-and-traverse). The host chooses the folder and supplies the policy separately. Omitting the policy selects the local operator. Keep the policy under host control. Unrestricted shell access would bypass this view.

Give the policy a stable, nonempty string `id` for this scope. Its `canVideo(video)` and `canTarget(video, target)` functions must return synchronous booleans. Only `true` grants access. Change the ID when the scope changes. Hidden relationships contribute nothing to the page, cursor or review reasons. The policy only covers traversal. It grants no permission to read draft text or edit work.
