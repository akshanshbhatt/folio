# Review shared consumers in JavaScript

Use the disposable [Workshop project](studio-traversal.md#make-a-disposable-workshop). From the checkout, run this example in the same shell.

~~~sh
node --input-type=module - "$p" <<'JS'
import {createConsumerReview} from './src/studio-consumer-review.mjs';

const review = createConsumerReview(process.argv[2], 'gears', 'script');
for (const target of ['script', 'audio', 'visuals', 'scenes', 'scene/axle']) {
  review.follow(target);
}
const {items, pending, incomplete} = review.result();
console.log(items.find(item => item.id === 'assembly'));
console.log({pending, incomplete});
JS
~~~

Assembly appears once at revision 1. Its `via` list contains `audio`, `scene/axle` and `scenes`. The review is incomplete because the example stops before checking what depends on Assembly and Thumbnail.

Each synchronous `follow(target)` reads at most one page. Start with the chosen target and follow only discovered IDs. To continue a page, follow the same pending ID again. Revisiting a completed target makes no request. `result()` checks scope without refreshing the project.

## Limits and recovery

The defaults are 100 rows and 10 hops. To change them, pass options such as `{maxRows:200, maxHops:15}` as the fourth argument. Each new parent queried costs one hop, including a leaf. Additional pages cost rows only. Rows count every visible relationship, even when two routes reach one consumer.

Check `incomplete` and `pending` before relying on a review. At the budget, or when a continuation’s full page limit no longer fits, `follow` returns the partial result without advancing. Start a fresh review with a larger budget if necessary.

By default the local operator can inspect all accessible IDs. A trusted host can pass a [visibility policy](studio-traversal.md#share-a-narrower-view) as `policy` in the options. Change its ID and discard all previous results whenever the scope changes. If the scope changes during an access check or the host cannot read it, Folio refuses to return cached results. Keep IDs private.

Each review stays with the project and video directories used for its first page. If someone replaces either folder with another copy, the next page stops with `UNAVAILABLE` even if the IDs and revision numbers match. Confirm the intended project and permissions before starting a new review.

Separate calls have no shared snapshot. On a stale page, conflicting revision or lost access, discard the review and restart after checking the project and permissions. Earlier results cannot be recalled. The review grants no edit authority.
