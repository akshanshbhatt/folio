import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {digest} from './common.mjs';
import {limits, OperationError, validatePacket} from './studio-operation-schema.mjs';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function contextFields({project, video, items}) {
  const discussion = items.script.comments;
  const comments = discussion.slice(-limits.comments).map(({text, version}) => ({text, version}));
  return {
    direction:{brief:project.brief, compute:project.compute},
    format:{name:video.format, width:video.width, height:video.height},
    comments, omittedComments:discussion.length - comments.length,
  };
}

// Full handoffs can include an empty or oversized Script. Bind the same inputs
// there without copying private configuration into the bounded read packet.
export function scriptDigest(snapshot) {
  const {binding, project, video, items} = snapshot;
  const source = ({current}) => current && {
    version:current.version, inputs:current.inputs, outputs:current.outputs,
  };
  return digest(canonical({
    version:1, binding, project:project.title, video:video.id, title:video.title,
    ...contextFields(snapshot), script:source(items.script), story:source(items.story),
    idea:items.story.current && source(items.idea),
  }));
}

export function storyAvailable({script, story}) {
  if (!script.current) return true;
  const previous = script.current.inputs?.story;
  return Number.isSafeInteger(previous) && previous >= 0 && previous <= (story.current?.version ?? 0);
}

// A missing first Story and a saved Story whose only direction is private
// configuration require different handoffs.
export function storyVisible({story}) {
  const text = story.current?.outputs?.text;
  return !story.current || (typeof text === 'string' && !!text.trim());
}

function currentRead(snapshot, expected) {
  const {video, items:{script, story}} = snapshot;
  const base = script.current?.version;
  if (expected && expected.video !== video.id) throw new OperationError('UNAVAILABLE', 'video');
  if (expected && expected.base !== base) throw new OperationError('STALE_TARGET', 'base');
  if (!script.current) throw new OperationError('UNAVAILABLE', 'target');
  const inputs = {story:story.current?.version ?? 0};
  if (!storyAvailable(snapshot.items) || !storyVisible(snapshot.items)) throw new OperationError('UNAVAILABLE', 'story');
  if (story.stale || (expected && expected.inputs.story !== inputs.story)) throw new OperationError('STALE_INPUT', 'story');
  const assignmentDigest = scriptDigest(snapshot);
  if (expected && expected.assignmentDigest !== assignmentDigest) {
    throw new OperationError('STALE_INPUT', 'assignmentDigest');
  }
  return validatePacket('read', {
    version:1, video:video.id, target:'script', base, inputs, assignmentDigest,
    text:script.current.outputs.text, story:story.current?.outputs.text ?? '', ...contextFields(snapshot),
  });
}

export function readScript(snapshot) {
  return currentRead(snapshot);
}

// The request is independent of its retry ID. Approval covers both.
function fingerprint(binding, intent) {
  return digest(canonical({binding, intent}));
}

export function planScript(snapshot, read, text) {
  validatePacket('request', {version:1, operation:'plan', read, text});
  const current = currentRead(snapshot, read);
  if (!isDeepStrictEqual(read, current)) throw new OperationError('INVALID_REQUEST', 'read');
  if (text === current.text) throw new OperationError('INVALID_REQUEST', 'text');
  const {version, video, target, base, inputs, assignmentDigest} = current;
  const intent = {version, video, target, base, inputs, assignmentDigest, text,
    changedFields:['outputs.text'], revision:base + 1, status:'draft'};
  const operationId = randomUUID();
  const planDigest = digest(fingerprint(snapshot.binding, intent), operationId);
  return validatePacket('plan', {...intent, operationId, planDigest});
}

// Verify approval before receipt lookup. A replay can refer to an older base.
export function verifyScriptPlan(binding, plan, accept) {
  validatePacket('request', {version:1, operation:'apply', plan, accept});
  const {operationId, planDigest, ...intent} = plan;
  const requestFingerprint = fingerprint(binding, intent);
  if (accept !== planDigest || digest(requestFingerprint, operationId) !== planDigest) {
    throw new OperationError('INVALID_REQUEST', 'accept');
  }
  return requestFingerprint;
}

export function checkScriptPlan(snapshot, plan) {
  validatePacket('plan', plan);
  const current = currentRead(snapshot, plan);
  if (plan.text === current.text) throw new OperationError('INVALID_REQUEST', 'text');
}
