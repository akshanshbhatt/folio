// One folder is one production project. Each target has an independent,
// append-only revision sequence. Active state is derived, never a second copy.
import {accessSync, constants, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync} from 'node:fs';
import {userInfo} from 'node:os';
import {setImmediate as yieldToIO} from 'node:timers/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {digest, duplicateJsonKey, json, removeOwnedFile, safeId, write, writeExclusive} from './common.mjs';
import {withLock} from './integrity.mjs';
import {localPath, realFile, replaceJson} from './project-file.mjs';
import {ReviewConflict, ReviewError, ReviewStore} from './review-engine.mjs';
import {checkScriptPlan, scriptDigest, storyAvailable, verifyScriptPlan} from './studio-script.mjs';
import {checkSavedOperation, OperationError} from './studio-operation-schema.mjs';
import {relatedTargets, stages} from './studio-stages.mjs';
export {stages};
export const formats = {unset: null, hd: [1920, 1080], uhd: [3840, 2160], short: [1080, 1920], custom: null};
export const statuses = ['draft', 'requested', 'working', 'failed', 'ready'];
const need = (ok, message) => { if (!ok) throw new ReviewError(message); };
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const timestamp = () => new Date().toISOString();
const text = (value, label, max = 20000, required = false) => {
  value ??= '';
  need(typeof value === 'string' && value.length <= max && (!required || value.trim()), 'Check ' + label + ' (up to ' + max + ' characters).');
  return value;
};
function id(value) {
  need(safeId(value) && value.length <= 80 && value !== 'projects', 'Choose a short lowercase ID with letters, numbers and hyphens.');
  return value;
}
function checkBase(expected, current) {
  if (expected !== current) throw new ReviewConflict('Another edit was saved. Reload and compare before saving again.');
}
function local(parent, name, directory = true, optional = false) {
  const path = join(parent, name);
  const st = lstatSync(path, {throwIfNoEntry: false});
  if (!(optional && !st)) need(directory ? st?.isDirectory() : st?.isFile(), 'Expected a local ' + (directory ? 'folder' : 'file') + ' at ' + path);
  return path;
}
function subfolder(parent, name) {
  const path = local(parent, name, true, true);
  mkdirSync(path, {recursive: true});
  return path;
}
function create(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  const original = writeExclusive(tmp, JSON.stringify(data,null,2) + '\n');
  try {
    linkSync(tmp, file);
  } finally { removeOwnedFile(tmp, original); }
}
function date(value) {
  if (!value) return '';
  need(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, 'Use a valid calendar date.');
  return value;
}
function projectData(p, revision) {
  return {schema: 1, revision, title: text(p.title, 'project name', 150, true).trim(), brief: text(p.brief, 'creative brief'),
    compute: text(p.compute, 'compute constraints'), agent: text(p.agent || 'Human', 'default agent', 150, true).trim(),
    voice: text(p.voice, 'audio provider', 200)};
}
function videoData(v, revision) {
  const format = v.format || 'unset';
  need(Object.hasOwn(formats, format), 'Unknown video format.');
  const size = format === 'custom' ? [v.width, v.height] : formats[format];
  need(!size || size.every(n => Number.isInteger(n) && n > 0 && n <= 16384), 'Choose positive integer dimensions up to 16384.');
  return {schema: 1, revision, id: id(v.id), title: text(v.title, 'video title', 200, true).trim(), format,
    width: size?.[0] ?? null, height: size?.[1] ?? null, finish: date(v.finish), release: date(v.release),
    agent: text(v.agent, 'agent', 150).trim(), voice: text(v.voice, 'voice', 200)};
}

export function initStudio(folder, options = {}) {
  const root = resolve(folder);
  const project = projectData({...options, title: options.title || basename(root)}, 1);
  mkdirSync(root, {recursive: true});
  need(!readdirSync(root).some(name => name !== '.DS_Store'), 'Choose a new or empty project folder.');
  create(join(root, 'studio.json'), project);
  mkdirSync(join(root, 'videos'));
  return {root: realpathSync(root), project};
}
// An ambiguous or lossy read must never be used to approve a replacement.
export function studioRecord(file, checkPins = false, {exactNumbers = false} = {}) {
  const bytes = readFileSync(file);
  try {
    const source = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
    // Agent operations need exact integer spellings on revisions and pins.
    // Track the containing object so fractional output settings remain valid.
    const inexact = checkPins ? new WeakSet() : null;
    const value = JSON.parse(source, checkPins ? function (key, item, context) {
      if (typeof item === 'number' && context.source !== String(item)) {
        // A guarded text edit carries the whole Script configuration forward.
        // Require Folio's saved spelling even for nested fractional settings.
        if (exactNumbers) throw Error('Check the saved numbers.');
        inexact.add(this);
      }
      return item;
    } : undefined);
    if (checkPins) {
      need(!inexact.has(value) && !inexact.has(value?.inputs), 'Check the revision numbers.');
      // Comment threads store a version on each entry, including zero before the first draft.
      if (Array.isArray(value)) need(value.every(comment => !inexact.has(comment) &&
        Number.isSafeInteger(comment?.version) && comment.version >= 0), 'Check the comment versions.');
    }
    if (duplicateJsonKey(source) === undefined) return value;
  } catch { /* Parser errors may contain private text. */ }
  throw new ReviewError('Check the Studio record for invalid UTF-8, JSON or duplicate keys.');
}
export function openStudio(folder, {checkPins = false} = {}) {
  const root = realpathSync(folder);
  const project = studioRecord(local(root, 'studio.json', false), checkPins);
  need(project.schema === 1 && project.title, 'Unknown studio project format.');
  local(root, 'videos');
  // Catalog reads must also work on a read-only volume or a brand-new project.
  const state = local(root, '.folio', true, true);
  const storeDir = local(state, 'review', true, true);
  return {root, project, storeDir};
}
export function videoFolder(root, videoId) {
  return local(local(root, 'videos'), id(videoId));
}
export function readVideo(root, videoId, {checkPins = false} = {}) {
  const data = studioRecord(local(videoFolder(root, videoId), 'video.json', false), checkPins);
  need(data.schema === 1 && data.id === videoId, 'Video ID and directory must agree.');
  return data;
}

// Audience observations have their own revision. They must not invalidate a
// render, a queued delivery or a concurrent edit to the video settings.
function performanceData({standout, tags, note}) {
  need(typeof standout === 'boolean', 'Set standout to true or false.');
  need(Array.isArray(tags) && tags.length <= 12, 'Supply up to 12 performance tags.');
  const unique = new Map();
  for (const value of tags) {
    const tag = text(value, 'performance tag', 60, true).trim().replace(/\s+/g, ' ');
    need(!tag.includes(','), 'Separate performance tags instead of using commas inside a tag.');
    const key = tag.toLowerCase();
    if (!unique.has(key)) unique.set(key, tag);
  }
  need(typeof note === 'string', 'Supply a performance note as text.');
  return {standout, tags: [...unique.values()], note: text(note, 'performance note', 2000).trim()};
}
function readPerformance(dir) {
  const file = local(dir, 'standout.json', false, true);
  if (!lstatSync(file, {throwIfNoEntry:false})) return null;
  const data = json(file);
  need(data?.schema === 1 && Number.isSafeInteger(data.revision) && data.revision > 0 &&
    typeof data.updated === 'string' && Number.isFinite(Date.parse(data.updated)), 'Invalid video performance record.');
  const {schema, revision, updated, ...fields} = data;
  need(isDeepStrictEqual(fields, performanceData(fields)), 'Check the saved performance tags and note.');
  return data;
}
function savePerformance(dir, {base, data}) {
  const prior = readPerformance(dir);
  checkBase(base, prior?.revision ?? 0);
  need(Number.isSafeInteger(base + 1), 'Invalid video performance revision.');
  need(plain(data) && Object.keys(data).length &&
    Object.keys(data).every(k => ['standout', 'tags', 'note'].includes(k)), 'Supply a standout mark, tags or a note.');
  const fields = performanceData({standout:false, tags:[], note:'', ...prior, ...data});
  const next = {schema:1, revision:base + 1, ...fields, updated:timestamp()};
  const file = join(dir, 'standout.json');
  if (prior) replaceSettings(file, prior, next);
  else create(file, next);
  return next;
}

function targetFolder(dir, target, make = false) {
  need(typeof target === 'string', 'Choose a stage or scene.');
  const scene = target.startsWith('scene/');
  const key = scene ? id(target.slice(6)) : target;
  need(scene || stages.some(s => s.id === key), 'Unknown production stage.');
  const parent = local(dir, scene ? 'scenes' : 'stages');
  return make ? subfolder(parent, key) : local(parent, key, true, true);
}
const revisionFile = version => 'v' + version + '.json';
function versions(folder, required = false) {
  if (!required && !lstatSync(folder, {throwIfNoEntry: false})) return [];
  return readdirSync(folder).filter(s => /^v[1-9]\d*\.json$/.test(s)).map(s => Number(s.slice(1, -5))).sort((a,b) => a-b);
}
function readRevision(folder, version, {guardScript = false, checkPins = guardScript, exactNumbers = guardScript} = {}) {
  need(Number.isSafeInteger(version) && version > 0, 'Choose a saved revision.');
  const data = studioRecord(local(folder, revisionFile(version), false), checkPins, {exactNumbers});
  need(data.version === version && data.schema === 1, 'Invalid stage revision.');
  const parent = dirname(folder);
  const target = (basename(parent) === 'scenes' ? 'scene/' : '') + basename(folder);
  need(data.video === basename(dirname(parent)) && data.target === target, 'Revision belongs to another video or target.');
  if (checkPins) {
    // Old Assembly pins may differ from today's set of scenes. Check the
    // shape and fixed prerequisites without following any historical edges.
    const {inputs} = data;
    need(plain(inputs) && Object.values(inputs).every(n => Number.isSafeInteger(n) && n >= 0) &&
      relatedTargets(target, 'input', () => []).every(key => Object.hasOwn(inputs, key)), 'Check the saved input versions.');
  }
  if (guardScript) checkScriptRecord(folder,data);
  return data;
}
export function revision(root, videoId, target, version) {
  return readRevision(targetFolder(videoFolder(root, videoId), target), version);
}
// A designer preview needs just the latest Visual ideas output. Do not
// scan the rest of the assignment, discussions or review history.
export function visualRevision(root, videoId) {
  const folder = targetFolder(videoFolder(root,videoId),'visuals');
  const latest = versions(folder).at(-1);
  if (!latest) return null;
  const entry = readRevision(folder,latest,{checkPins:true,exactNumbers:true});
  const {outputs} = entry;
  need(plain(outputs) && isDeepStrictEqual(outputs,outputFor(outputs,'visuals')), 'Check the saved Visual ideas outputs.');
  return entry;
}

// Read only this shot and its upstream revisions. Include the Visual ideas
// chain even for a new shot, without opening discussion or unrelated scenes.
export function sceneInputs(root, videoId, shot) {
  const dir = videoFolder(root,videoId), target = 'scene/'+id(shot);
  const entries = {};
  let ready = true;
  function visit(key) {
    if (Object.hasOwn(entries,key)) return;
    const inputs = relatedTargets(key,'input',()=>[]);
    for (const input of inputs) visit(input);
    const present = key!==target || studioTargets(dir,name=>name===target).length;
    const latest = present && studioVersions(dir,key).at(-1);
    const row = latest ? readRevision(targetFolder(dir,key),latest,{checkPins:true,exactNumbers:true}) : null;
    if (row) {
      need(plain(row.outputs) && isDeepStrictEqual(row.outputs,outputFor(row.outputs,key)), 'Check the saved scene inputs.');
      const pins = Object.fromEntries(inputs.map(input=>[input,entries[input]?.version ?? 0]));
      if (row.status!=='ready' || !isDeepStrictEqual(row.inputs,pins)) ready = false;
    }
    entries[key] = row;
  }
  visit(target);
  return {scene:entries[target],ready,signature:digest(entries)};
}

export function verifyStudioRevision(root, videoId, target, version) {
  const folder = targetFolder(videoFolder(root, videoId), target);
  const {outputs} = readRevision(folder, version, {checkPins:true});
  need(plain(outputs), 'Check the saved outputs.');
  outputFor(outputs, target);
}
function listedFolder(entry, visible, prefix = '') {
  if (!safeId(entry.name)) return false;
  if (!visible) return entry.isDirectory();
  // Ignore hidden entries first. An allowed ID in a non-directory slot
  // must not silently disappear from a traversal.
  if (!visible(prefix + entry.name)) return false;
  need(entry.isDirectory(), 'Expected a local Studio folder.');
  return true;
}
export function studioTargets(dir, visible) {
  const keys = stages.map(s => s.id).filter(key => !visible || visible(key));
  for (const entry of readdirSync(local(dir, 'scenes'), {withFileTypes:true}).sort((a,b) => a.name.localeCompare(b.name))) {
    if (listedFolder(entry, visible, 'scene/')) keys.push('scene/' + id(entry.name));
  }
  return keys;
}
// A listing needs the revision numbers, never the text or discussion. Check
// the actual directory and file slots before advertising a saved version.
export function studioVersions(dir, target) {
  const folder = targetFolder(dir, target);
  const numbers = versions(folder, target.startsWith('scene/'));
  for (const [index, version] of numbers.entries()) {
    need(version === index + 1, 'Check the retained revision history.');
    accessSync(local(folder, revisionFile(version), false), constants.R_OK);
  }
  return numbers;
}
function records(dir, keys, checkPins) {
  return Object.fromEntries(keys.map(target => {
    const folder = targetFolder(dir, target);
    const latest = versions(folder).at(-1);
    const comments = join(folder, 'comments.json');
    return [target, {
      current: latest ? readRevision(folder, latest, {checkPins,guardScript:checkPins && target === 'script'}) : null,
      comments: lstatSync(comments, {throwIfNoEntry:false}) ? studioRecord(local(folder, 'comments.json', false), checkPins) : [],
    }];
  }));
}
function inputsFor(target, items) {
  const needs = relatedTargets(target, 'input', () => Object.keys(items).filter(key => key.startsWith('scene/')));
  return Object.fromEntries(needs.map(key => [key, items[key]?.current?.version || 0]));
}
export function studioItems(dir) {
  return itemsFor(dir, studioTargets(dir));
}
function itemsFor(dir, keys, checkPins = false) {
  const items = records(dir, keys, checkPins);
  function changed(target) {
    const row = items[target];
    if (row.stale != null) return row.stale;
    const deps = inputsFor(target, items);
    return row.stale = !!row.current && Object.entries(deps).some(([key, v]) =>
      row.current.inputs[key] !== v || changed(key));
  }
  for (const target of Object.keys(items)) changed(target);
  return items;
}

// Pin editorial inputs, not discussion, release copy or the evolving review.
// A date change alone shouldn't require decoding the film again.
export function productionInputs({video, items}) {
  const {id, title, format, width, height} = video;
  const revisions = Object.entries(items).filter(([key, row]) =>
    row.current && !['review','thumbnail','release'].includes(key));
  const inputs = Object.fromEntries(revisions.map(([key, row]) => [key, row.current.version]));
  const signature = digest({id, title, format, width, height}, revisions.map(([,row]) => row.current));
  return {schema:1, video:id, width, height, inputs, signature};
}
// A queue poll needs the cut numbers, not the full stage and review records.
export function studioCutIndex(root, video) {
  const dir = local(videoFolder(root,video),'review',true,true);
  const file = local(dir,'project.json',false,true);
  if (!lstatSync(file,{throwIfNoEntry:false})) return null;
  const data = json(file);
  return data.project_id === video ? data : null;
}
export function studioVideoIds(root, visible) {
  return readdirSync(local(root, 'videos'), {withFileTypes:true})
    .filter(entry => listedFolder(entry, visible)).map(entry => entry.name);
}

export function getStudio(folder) {
  const {root, project} = openStudio(folder);
  const videos = studioVideoIds(root).map(id => readVideo(root, id)).sort((a, b) => a.title.localeCompare(b.title));
  const cuts = {}, performance = {};
  for (const v of videos) {
    const data = studioCutIndex(root,v.id);
    if (data) cuts[v.id] = data.versions.find(c => c.version === data.active_version);
    const record = readPerformance(videoFolder(root, v.id));
    if (record) performance[v.id] = record;
  }
  return {root, project, videos, stages, statuses, cuts, performance};
}

function validateBoard(board) {
  need(plain(board) && Array.isArray(board.strokes) && board.strokes.length <= 400, 'Invalid drawing.');
  let total = 0;
  return {strokes: board.strokes.map(stroke => {
    need(plain(stroke), 'Invalid stroke.');
    const {color, points} = stroke;
    need(typeof color === 'string' && /^#[a-f\d]{6}$/i.test(color) && Array.isArray(points) && points.length &&
      (total += points.length) <= 20000 && points.every(pair => Array.isArray(pair) && pair.length === 2 &&
      pair.every(p => Number.isFinite(p) && p >= 0 && p <= 1)), 'Check the drawing bounds and size.');
    return {color, points};
  })};
}
function outputFor(data, target) {
  const result = {text: text(data.text, 'stage content', 250000)};
  if (data.board != null) {
    need(target === 'visuals', 'Sketches belong to Visual ideas.');
    result.board = validateBoard(data.board);
  }
  if (data.config != null) {
    need(plain(data.config) && JSON.stringify(data.config).length <= 150000, 'Supply a JSON configuration object.');
    result.config = data.config;
  }
  need(result.text.trim() || result.board?.strokes.length || Object.keys(result.config || {}).length, 'Add text, a sketch or a configuration first.');
  return result;
}
function saveRevision(dir, project, video, op, {items = studioItems(dir), operation} = {}) {
  const folder = targetFolder(dir, op.target);
  const prior = items[op.target]?.current;
  checkBase(op.base, prior?.version || 0);
  const inputs = inputsFor(op.target, items);
  if (op.inputs && !isDeepStrictEqual(inputs, op.inputs)) {
    throw new ReviewConflict('An upstream stage changed. Reload and check the new inputs before saving.');
  }
  if (op.target === 'script' && op.restore == null && (op.assignmentDigest !== undefined || !op.inputs)) {
    const guarded = op.assignmentDigest !== undefined;
    const outdated = guarded
      ? op.assignmentDigest !== scriptDigest({binding:scriptBinding(dir), project, video, items})
      : items.script.stale;
    if (!storyAvailable(items)) throw new ReviewConflict('Story history is missing. Keep your draft and check the project files.');
    if (items.story.stale) throw new ReviewConflict('Review Story against the current Topic before revising Script.');
    if (outdated) throw new ReviewConflict('Keep your draft. Review Story and fresh studio context --target script, then save with --if-assignment and the reviewed digest.');
  }
  const restore = op.restore != null ? readRevision(folder, op.restore) : null;
  const outputs = restore?.outputs || outputFor(op.outputs || {}, op.target);
  const status = restore ? 'draft' : (op.status ?? 'draft');
  need(statuses.includes(status), 'Choose a valid stage status.');
  const entry = {
    schema: 1, video: video.id, target: op.target, version: op.base + 1, parent: prior?.version ?? null,
    created: timestamp(), status, agent: text(restore?.agent || op.agent || prior?.agent || video.agent || project.agent, 'agent', 150, true).trim(),
    summary: text(op.summary, 'revision summary', 2000),
    inputs: restore?.inputs ?? inputs, outputs,
    ...(operation ? {operation} : {}),
    ...(restore ? {restoredFrom: restore.version} : {}),
  };
  if (status === 'failed' || status === 'requested') need(entry.summary.trim(), 'Describe the failure or requested change in the summary.');
  create(join(targetFolder(dir, op.target, true), revisionFile(entry.version)), entry);
  return entry;
}

// Local operator pilot. Bind approvals to the actual project and video
// directories, never to a model-supplied path or a display name.
function scriptBinding(dir) {
  return studioBinding(dirname(dirname(dir)), dir);
}

export function studioBinding(root, dir) {
  function identity(path) {
    const {dev, ino, birthtimeNs} = lstatSync(path, {bigint:true});
    return digest(String(dev), String(ino), String(birthtimeNs));
  }
  return {projectId:identity(root), videoId:dir ? identity(dir) : null,
    actorId:digest('local', process.getuid?.() ?? userInfo().username)};
}

function scriptHost(folder, videoId, writing = false) {
  const {root, project} = openStudio(folder, {checkPins:true});
  const dir = videoFolder(root, videoId);
  const video = readVideo(root, videoId, {checkPins:true});
  need([project,video].every(record => Number.isSafeInteger(record.revision) && record.revision > 0),
    'Check the settings revisions.');
  if (writing) accessSync(targetFolder(dir, 'script'), constants.R_OK | constants.W_OK | constants.X_OK);
  return {root, dir, project, video, binding:scriptBinding(dir)};
}

function checkScriptRecord(folder, entry) {
  const {version, parent, inputs, outputs, status, agent, restoredFrom} = entry;
  // readRevision already checked the target, version and required Story pin.
  if (parent !== (version === 1 ? null : version - 1) || Object.keys(inputs).length !== 1 ||
      !statuses.includes(status) || text(agent,'agent',150,true).trim() !== agent) {
    throw new OperationError('UNAVAILABLE','history');
  }
  // outputFor projects a normal save onto the supported fields. A text-only
  // edit must never silently discard another output in that projection.
  if (!plain(outputs) || !isDeepStrictEqual(outputs,outputFor(outputs,'script'))) {
    throw new OperationError('UNAVAILABLE','script');
  }
  if (Object.hasOwn(entry,'operation')) {
    if (version === 1 || status !== 'draft' || Object.hasOwn(entry,'restoredFrom')) {
      throw new OperationError('UNAVAILABLE','history');
    }
    checkSavedOperation(entry.operation,outputs.text);
  } else if (Object.hasOwn(entry,'restoredFrom')) {
    if (status !== 'draft' || !Number.isSafeInteger(restoredFrom) || restoredFrom < 1 || restoredFrom >= version) {
      throw new OperationError('UNAVAILABLE','history');
    }
    // Restores can legitimately move Story backwards. Compare only the
    // direct source here. The locked scan checks each earlier record in turn.
    const source = readRevision(folder,restoredFrom,{checkPins:true});
    if (agent !== source.agent || !isDeepStrictEqual(inputs,source.inputs) || !isDeepStrictEqual(outputs,source.outputs)) {
      throw new OperationError('UNAVAILABLE','history');
    }
  }
}

function scriptItems(dir) {
  return itemsFor(dir, ['idea','story','script'], true);
}

export function scriptSnapshot(folder, videoId) {
  const host = scriptHost(folder, videoId);
  return {...host, items:scriptItems(host.dir)};
}

// Scan retained history before looking at current inputs. The revision itself
// is the receipt, including after an interrupted return or a later edit.
function previousOperation(dir, operation, plan) {
  const folder = targetFolder(dir, 'script');
  const seen = new Set();
  let previous, found;
  for (const [i, version] of versions(folder).entries()) {
    if (version !== i + 1) throw new OperationError('UNAVAILABLE', 'history');
    const entry = readRevision(folder, version, {guardScript:true});
    const prior = entry.operation;
    if (prior) {
      const key = prior.actorId + ':' + prior.operationId;
      if (seen.has(key) || entry.agent !== previous.agent || entry.inputs.story < previous.inputs.story ||
          previous.outputs.text === entry.outputs.text ||
          !isDeepStrictEqual(previous.outputs.config,entry.outputs.config)) {
        throw new OperationError('UNAVAILABLE','history');
      }
      seen.add(key);
      if (prior.operationId === operation.operationId && prior.actorId === operation.actorId) found = entry;
    }
    previous = entry;
  }
  if (!found) return;
  if (found.operation.requestFingerprint !== operation.requestFingerprint) {
    throw new OperationError('ID_REUSED','operationId');
  }
  if (found.version !== plan.revision || found.outputs.text !== plan.text || !isDeepStrictEqual(found.inputs,plan.inputs)) {
    throw new OperationError('UNAVAILABLE','history');
  }
  return found.version;
}

export async function applyScriptPlan(folder, reviewedPlan, accept, signal) {
  // A local caller may reuse or edit its request while this writer waits.
  const plan = structuredClone(reviewedPlan);
  const {root, binding} = scriptHost(folder, plan.video, true);
  verifyScriptPlan(binding, plan, accept);
  let publishing = false;
  return withLock(join(root, '.folio', 'studio.lock'), async () => {
    const host = scriptHost(root, plan.video, true);
    const {dir, project, video} = host;
    const requestFingerprint = verifyScriptPlan(host.binding, plan, accept);
    const operation = {operationId:plan.operationId, actorId:host.binding.actorId, requestFingerprint};
    const prior = previousOperation(dir, operation, plan);
    const receipt = {version:1, target:'script', revision:plan.revision, replayed:!!prior};
    if (prior) return receipt;
    // Give a pending cancellation a chance to run after the history scan.
    await yieldToIO(undefined, {signal});
    const items = scriptItems(dir);
    checkScriptPlan({...host, items}, plan);
    signal?.throwIfAborted();
    publishing = true;
    saveRevision(dir, project, video, {
      target:'script', base:plan.base, inputs:plan.inputs,
      outputs:{...items.script.current.outputs, text:plan.text},
    }, {items, operation});
    return receipt;
  }, {signal, deadline:Date.now() + 3000}).catch(error => {
    // Cleanup of either the temporary file or the lock may fail after the
    // exclusive link publishes the revision. Reconcile using the same ID.
    if (publishing) throw new OperationError('UNKNOWN_RESULT', 'revision');
    throw error;
  });
}

export async function changeStudio(folder, op, checkAccess) {
  const {root} = openStudio(folder);
  return withLock(join(root, '.folio', 'studio.lock'), () => {
    checkAccess?.();
    const {project} = openStudio(root);
    if (op.action === 'project') {
      checkBase(op.base, project.revision);
      const data = {...project, ...projectData({...project, ...op.data}, project.revision + 1)};
      replaceSettings(join(root, 'studio.json'), project, data);
      return data;
    }
    if (op.action === 'add') {
      const video = videoData(op.data, 1);
      const path = join(root, 'videos', video.id);
      need(!lstatSync(path, {throwIfNoEntry:false}), 'That video ID already exists.');
      const tmp = mkdtempSync(join(root, 'videos', '.creating-'));
      try {
        for (const name of ['stages','scenes','components','assets','cuts']) mkdirSync(join(tmp, name));
        write(join(tmp, 'video.json'), video);
        renameSync(tmp, path);
      } finally { rmSync(tmp, {recursive:true, force:true}); }
      return video;
    }
    const dir = videoFolder(root, op.video);
    const video = readVideo(root, op.video);
    if (op.action === 'performance') return savePerformance(dir, op);
    if (op.action === 'spec') {
      checkBase(op.base, video.revision);
      const data = {...video, ...videoData({...video, ...op.data, id:video.id}, video.revision + 1)};
      replaceSettings(join(dir, 'video.json'), video, data);
      return data;
    }
    if (op.action === 'save') return saveRevision(dir, project, video, op);
    if (op.action === 'comment') {
      const author = text(op.author, 'author', 150, true).trim();
      const message = text(op.text, 'comment', 8000, true).trim();
      const target = targetFolder(dir, op.target);
      const version = versions(target).at(-1) || 0;
      checkBase(op.base, version);
      const file = local(targetFolder(dir, op.target, true), 'comments.json', false, true);
      const list = lstatSync(file, {throwIfNoEntry: false}) ? studioRecord(file) : [];
      const comment = {author, text: message, version, created: timestamp()};
      write(file, [...list, comment]);
      return comment;
    }
    throw new ReviewError('Unknown studio action.');
  }, {checkpoint:checkAccess});
}

function replaceSettings(file, previous, next) {
  const before = readFileSync(file);
  if (!isDeepStrictEqual(JSON.parse(before), previous)) throw new ReviewConflict('Settings changed during edit.');
  replaceJson(file, before, next);
}

// A bundle imported from outside the video may have had only its MP4 copied.
// This is a UI hint. The CLI verifies the complete receipt before use.
function localBundle(dir, manifest) {
  if (!manifest.source_project_rel || basename(manifest.video_rel) !== 'film.mp4') return false;
  try {
    const path = localPath(manifest.video_rel, 'Registered cut');
    realFile(dir, join(dirname(path), 'receipt.json'));
    return true;
  } catch { return false; }
}

// Check each registry lookup, including a worker's later claim, before
// opening review records or taking the lock in the registered directory.
export function studioReviewStore(storeDir, videoId, dir) {
  return new ReviewStore(storeDir, (id, root) => {
    need(id === videoId && root === dir, 'Review project belongs to another folder.');
    const review = local(dir, 'review', true, true);
    local(review, 'project.json', false, true);
    local(review, 'inbox.json', false, true);
    return true;
  });
}

export function studioContext(folder, videoId, target, agent) {
  const {root, project, storeDir} = openStudio(folder);
  const video = readVideo(root, videoId);
  const dir = videoFolder(root, videoId);
  const items = studioItems(dir);
  if (target) targetFolder(dir, target);
  const previous = items[target]?.current;
  const store = lstatSync(storeDir, {throwIfNoEntry:false}) ? studioReviewStore(storeDir, video.id, dir) : null;
  let review = null, sceneRenderers = {};
  const state = store?.getStudioReview(video.id);
  if (state) {
    review = {active: state.project.active_version, versions: state.project.versions, bundled:localBundle(dir,state.manifest),
      watcher: state.watcher, rounds: state.rounds.map(r => ({
        id:r.round_id, version:r.version, status:r.status, path:'review/rounds/' + r.round_id + '/REVIEW.md',
        notes:r.comments.map(c => ({id:c.comment_id, text:c.text, status:c.status, scenes:c.scene_ids,
          time:c.t, end:c.t_end, scope:c.scope, replies:c.replies, addressedIn:c.addressed_in_version})),
      }))};
    const build = state.manifest.studio;
    if (review.bundled) sceneRenderers = state.manifest.scene_renderers ?? {};
    if (build?.schema === 1 && build.video === video.id) {
      const {width, height, fps} = state.manifest.render;
      review.build = {...build, width, height, fps, stale:build.signature !== productionInputs({video, items}).signature};
    }
    for (const round of review.rounds) {
      if (round.status !== 'in_progress' || !/^round-\d+$/.test(round.id)) continue;
      const file = local(storeDir, video.id + '-' + round.id + '.json', false, true);
      if (lstatSync(file, {throwIfNoEntry:false})) round.worker = json(file);
    }
  }
  const cuts = local(dir, 'cuts');
  const candidates = readdirSync(cuts, {withFileTypes:true}).filter(f => f.isFile() && /\.mp4$/i.test(f.name)
    && !review?.versions.some(v => v.video_rel === 'cuts/' + f.name)).map(f => f.name);
  return {
    schema: 1, purpose: 'Folio is a local video production studio. Respect the project brief, stage boundaries, compute limits and human review decisions.',
    project, video, directory: dir, items, review, candidates, sceneRenderers, performance:readPerformance(dir),
    capabilities: {
      stage: ['read-context', 'comment', 'save-revision', 'restore-as-draft'],
      workflow: ['import-complete-text'],
      localCLI: ['render-stages', 'register-review-cut', 'deliver-active-master'],
      reviewWorker: ['read-submitted-round', 'return-mp4', 'return-manifest', 'reply-per-note'],
      requiresHuman: ['review-approval', 'release'],
    },
    assignment: target ? {
      target, agent: text(agent || previous?.agent || video.agent || project.agent, 'agent', 150),
      base: previous?.version || 0, inputs: inputsFor(target, items),
      guide: stages.find(s => s.id === target)?.guide || 'Describe this shot, reusable elements, visual identity and exact reconstruction steps.',
      ...(target === 'script' ? {digest:scriptDigest({binding:scriptBinding(dir), project, video, items})} : {}),
      instructions: 'Read the discussion. Return a new revision of this target only. Use studio save with the given base.' +
        (target === 'script' ? ' Pass --if-assignment with this assignment.digest. Preserve config with --outputs. On conflict keep your draft and review the new Story and discussion.' : '') +
        ' Keep original media, credentials and prior versions intact. Leave release and approval to the owner.',
    } : null,
    paths: {components:'components/', assets:'assets/', cuts:'cuts/', revisions:'stages/<stage>/v<N>.json or scenes/<id>/v<N>.json'},
  };
}
