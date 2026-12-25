import {isPromise} from 'node:util/types';
import {digest} from './common.mjs';
import {relatedTargets, stages} from './studio-stages.mjs';
import {openStudio, readVideo, verifyStudioRevision, studioBinding, studioTargets, studioVersions,
  studioVideoIds, videoFolder} from './studio.mjs';
import {limits, OperationError, validatePacket} from './studio-operation-schema.mjs';

const localOperator = {id:'local', canVideo:() => true, canTarget:() => true};
const labels = new Map(stages.map(stage => [stage.id,stage.label]));
const unavailable = () => new OperationError('UNAVAILABLE');

// A host policy is passed separately from the request. Only an explicit
// synchronous boolean grants visibility, even if a callback returns a promise.
export function permitted(decision) {
  // An accidentally async check must not leave an unhandled rejection.
  if (isPromise(decision)) decision.catch(() => {});
  if (typeof decision !== 'boolean') throw unavailable();
  return decision;
}

function settingsRevision(record) {
  if (!Number.isSafeInteger(record.revision) || record.revision < 1) throw unavailable();
  return record.revision;
}

function targetRow(dir, id) {
  const revision = studioVersions(dir, id).at(-1) ?? 0;
  return {kind:labels.has(id) ? 'stage' : 'scene', id, label:labels.get(id) ?? id, revision,
    next:['inputs','consumers','revisions']};
}

function children(dir, parent, kind, policy) {
  const video = parent.kind === 'video' ? parent.id : parent.video;
  const visible = target => permitted(policy.canTarget(video, target));
  if (kind === 'target') return {items:studioTargets(dir,visible).sort().map(id => targetRow(dir,id))};
  const target = parent.target;
  if (!visible(target)) throw unavailable();
  const versions = studioVersions(dir,target);
  const parentRevision = versions.at(-1) ?? 0;
  if (kind === 'revision') {
    const items = versions.map(revision => ({kind:'revision', id:'v'+revision, label:'v'+revision, revision, next:[]}));
    return {parentRevision,items};
  }
  // Both directions share Studio's current graph, including unsaved scenes.
  // Never traverse via an undisclosed target, or infer edges from old pins.
  const scenes = () => studioTargets(dir, id => id.startsWith('scene/') && visible(id));
  const adjacent = relatedTargets(target,kind,scenes,visible).sort();
  return {parentRevision, items:adjacent.map(id => targetRow(dir,id))};
}

function listing(folder, {parent, kind}, policy, limit, review) {
  const {root, project} = openStudio(folder, {checkPins:true});
  let binding, items, parentRevision;
  if (parent.kind === 'project') {
    binding = studioBinding(root);
    parentRevision = settingsRevision(project);
    const videos = studioVideoIds(root, id => permitted(policy.canVideo(id))).sort();
    items = videos.map(id => ({kind:'video',id,label:id,
      revision:settingsRevision(readVideo(root,id,{checkPins:true})),next:['targets']}));
  } else {
    const video = parent.kind === 'video' ? parent.id : parent.video;
    if (!permitted(policy.canVideo(video))) throw unavailable();
    const dir = videoFolder(root,video);
    binding = studioBinding(root,dir);
    if (review) {
      const identity = digest(binding);
      review.identity ??= identity;
      if (review.identity !== identity) throw unavailable();
    }
    const videoRevision = settingsRevision(readVideo(root,video,{checkPins:true}));
    const result = children(dir,parent,kind,policy);
    items = result.items;
    parentRevision = result.parentRevision ?? videoRevision;
  }
  // Use typed fields in a fixed order. The cursor covers the authorized view,
  // including rows on other pages, without disclosing the underlying IDs.
  const key = digest('studio-list-v1', binding, policy.id, parent.kind, parent.id ?? parent.video ?? '',
    parent.target ?? '', parentRevision, kind, limit, items);
  return {root, items, parentRevision, key};
}

function page(request, {root,key,items,parentRevision}, limit) {
  const {version,kind,parent,cursor} = request;
  let start = 0;
  if (cursor !== undefined) {
    // A continuation can only name a page boundary in this exact listing.
    start = limit;
    while (start < items.length && digest(key,start) !== cursor) start += limit;
    if (start >= items.length) throw new OperationError('STALE_CURSOR','cursor');
  }
  const end = start + limit;
  const selected = items.slice(start,end);
  // Verify record ownership before returning a row. Only open target bodies
  // for the requested parent and this page. None of their content is returned.
  if (parent.kind === 'target' && parentRevision) verifyStudioRevision(root,parent.video,parent.target,parentRevision);
  for (const row of selected) {
    if (row.kind === 'video' || !row.revision) continue;
    const target = row.kind === 'revision' ? parent.target : row.id;
    if (row.kind !== 'revision' || row.revision !== parentRevision) {
      verifyStudioRevision(root,parent.video ?? parent.id,target,row.revision);
    }
  }
  return validatePacket('list', {version,kind,parent,parentRevision,items:selected,
    nextCursor:end < items.length ? digest(key,end) : null});
}

export function listStudio(folder, input, policy) {
  return readPage(folder, input, policy);
}

// Bind the first hop and every subsequent page of one review to the actual
// directories. Two projects may use the same video ID and revision numbers.
export function createReviewLister(folder, video, policy) {
  const review = {video};
  return input => readPage(folder, input, policy, review);
}

function readPage(folder, input, policy = localOperator, review) {
  // Reject hidden options before cloning drops them. Check the actual snapshot
  // too, since a JS caller may use accessors or reuse its request in a callback.
  validatePacket('request',input);
  if (input.operation !== 'list') throw new OperationError('INVALID_REQUEST','operation');
  let request;
  try { request = structuredClone(input); }
  catch { throw new OperationError('INVALID_REQUEST'); }
  validatePacket('request',request);
  if (request.operation !== 'list') throw new OperationError('INVALID_REQUEST','operation');
  if (review && (request.kind !== 'consumer' || request.parent.video !== review.video)) throw unavailable();
  const limit = request.limit ?? limits.defaultRows;
  try {
    const scope = policy?.id;
    if (typeof scope !== 'string' || !scope.trim() || typeof policy.canVideo !== 'function' ||
        typeof policy.canTarget !== 'function') throw unavailable();
    // No locks, files or indexes for reads. Retry one inconsistent projection.
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = listing(folder, request, policy, limit, review);
      if (policy.id !== scope) throw unavailable();
      const projected = page(request,result,limit);
      const checked = listing(folder, request, policy, limit, review);
      if (policy.id !== scope) throw unavailable();
      if (result.key === checked.key) return projected;
    }
    throw new OperationError('STALE_INPUT');
  } catch (error) {
    if (error instanceof OperationError) throw error;
    throw unavailable();
  }
}
