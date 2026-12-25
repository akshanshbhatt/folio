import {limits, OperationError} from './studio-operation-schema.mjs';
import {createReviewLister, permitted} from './studio-traversal.mjs';

export function createConsumerReview(folder, video, start, {policy, maxRows = 100, maxHops = 10} = {}) {
  if (![maxRows, maxHops].every(n => Number.isSafeInteger(n) && n > 0)) throw new OperationError('INVALID_REQUEST');
  let scope;
  try { scope = policy?.id; }
  catch { throw new OperationError('UNAVAILABLE'); }
  const list = createReviewLister(folder, video, policy);
  const nodes = new Map();
  let rows = 0, hops = 0, failure;

  function discard(error) {
    nodes.clear();
    failure = error instanceof OperationError ? error : new OperationError('UNAVAILABLE');
    throw failure;
  }

  // A cached result can include predecessors that have since gone out of scope.
  function checkAccess() {
    if (failure) throw failure;
    // The first list call validates selectors before consulting the policy.
    if (policy === undefined || !nodes.size) return;
    try {
      if (policy.id === scope && permitted(policy.canVideo(video)) &&
          [...nodes.keys()].every(id => permitted(policy.canTarget(video, id))) && policy.id === scope) return;
    } catch { /* Host errors can contain private information. */ }
    discard(new OperationError('UNAVAILABLE'));
  }

  function observe(id, revision) {
    if (!nodes.has(id)) nodes.set(id, {revision, via:new Set()});
    const node = nodes.get(id);
    if (node.revision !== revision) discard(new OperationError('STALE_INPUT', 'target'));
    return node;
  }

  function result() {
    checkAccess();
    const items = [], pending = [];
    for (const id of [...nodes.keys()].sort()) {
      const {revision, via, cursor} = nodes.get(id);
      if (id !== start) items.push({id, revision, via:[...via].sort()});
      if (cursor !== null) pending.push(id);
    }
    return {items, pending, incomplete:!nodes.size || pending.length > 0, rows, hops};
  }

  function follow(target) {
    checkAccess();
    const known = nodes.get(target);
    if (!known && target !== start) throw new OperationError('INVALID_REQUEST', 'target');
    // An undefined cursor starts a hop. A continuation must keep its page size.
    const cursor = known?.cursor;
    const remaining = maxRows - rows;
    const limit = known?.limit ?? Math.min(limits.defaultRows, remaining);
    if (cursor === null || !remaining || limit > remaining || (!cursor && hops >= maxHops)) return result();
    const request = {version:1, operation:'list', parent:{kind:'target', video, target}, kind:'consumer', limit};
    if (cursor) request.cursor = cursor;
    let page;
    try { page = list(request); }
    catch (error) { discard(error); }
    const parent = observe(target, page.parentRevision);
    parent.cursor = page.nextCursor;
    parent.limit = limit;
    for (const {id, revision} of page.items) observe(id, revision).via.add(target);
    if (!cursor) hops++;
    rows += page.items.length;
    return result();
  }

  return {follow, result};
}
