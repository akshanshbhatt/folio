import {lstatSync, readdirSync, realpathSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {getStudio, openStudio, readVideo, revision, stages, studioItems, videoFolder} from './studio.mjs';

// Only traverse the supplied folders. A Studio project is a boundary, so
// renders, imported assets and project backups inside it stay out of the scan.
export function discoverProjects(roots) {
  if (!Array.isArray(roots) || !roots.length || roots.some(r => typeof r !== 'string' || !r.trim())) {
    throw Error('Supply one or more folders to search.');
  }
  const projects = [], errors = [], seen = new Set();
  const pending = roots.map(r => resolve(r));
  while (pending.length) {
    const path = pending.pop();
    try {
      const info = lstatSync(path);
      if (info.isSymbolicLink()) continue;
      if (!info.isDirectory()) throw Error('Expected a folder.');
      const root = realpathSync(path);
      if (seen.has(root)) continue;
      seen.add(root);
      const entries = readdirSync(root, {withFileTypes: true});
      if (entries.some(e => e.name === 'studio.json' && e.isFile())) {
        const {project, videos} = getStudio(root);
        if (typeof project.title !== 'string' || !project.title.trim()) throw Error('Invalid project title.');
        projects.push({root, title: project.title, revision: project.revision ?? null, videos: videos.length});
        continue;
      }
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name !== '.git' && entry.name !== 'node_modules') {
          pending.push(join(root, entry.name));
        }
      }
    } catch (err) {
      // A JSON parser message can contain excerpts of the private project.
      errors.push({path, error: err instanceof SyntaxError ? 'Invalid Studio project JSON.' : err.code || err.message});
    }
  }
  projects.sort((a, b) => a.root.localeCompare(b.root));
  errors.sort((a, b) => a.path.localeCompare(b.path));
  return {projects, errors};
}

const labels = new Map(stages.map(s => [s.id, s.label]));

export function searchStudio(folder, query, videoId) {
  if (typeof query !== 'string' || !query.trim()) throw Error('Supply search text.');
  query = query.trim();
  const needle = query.toLowerCase();
  const {root, videos} = videoId === undefined ? getStudio(folder) : openStudio(folder);
  const results = [];
  for (const {id, title} of videos ?? [readVideo(root, videoId)]) {
    const video = {video: id, title};
    if ((title + ' ' + id).toLowerCase().includes(needle)) results.push({kind: 'video', ...video});
    // Show stage shortcuts for the selected video. Across the entire project
    // match the latest writing and shot IDs without repeating empty stages.
    const items = studioItems(videoFolder(root, id));
    for (const [target, {current}] of Object.entries(items)) {
      const scene = target.startsWith('scene/');
      const label = scene ? target.slice(6) : labels.get(target);
      const named = (scene || videoId !== undefined) && [target, label].some(s => s.toLowerCase().includes(needle));
      const text = current?.outputs.text || '';
      const at = text.toLowerCase().indexOf(needle);
      if (at < 0 && !named) continue;
      const hit = {kind: scene ? 'scene' : 'stage', ...video, target, label, version: current?.version ?? null};
      if (at >= 0) hit.excerpt = text.slice(Math.max(0, at - 60), at + query.length + 60).trim();
      results.push(hit);
    }
  }
  return {root, query, results};
}

function changedKeys(a = {}, b = {}) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter(key => !isDeepStrictEqual(a[key], b[key])).sort();
}

// Describe one contiguous replacement, stripping common lines from both ends.
// This stays linear even when comparing two completely different long scripts.
function changedLines(a, b) {
  if (a === b) return null;
  const before = a ? a.split('\n') : [], after = b ? b.split('\n') : [];
  let first = 0, left = before.length, right = after.length;
  while (first < left && first < right && before[first] === after[first]) first++;
  while (left > first && right > first && before[left - 1] === after[right - 1]) { left--; right--; }
  return {startLine: first + 1, removed: before.slice(first, left), added: after.slice(first, right)};
}

export function compareRevisions(folder, videoId, target, from, to) {
  const {root} = openStudio(folder);
  const before = revision(root, videoId, target, from);
  const after = to === undefined ? studioItems(videoFolder(root, videoId))[target].current : revision(root, videoId, target, to);
  const a = before.outputs, b = after.outputs;
  const oldStrokes = a.board?.strokes ?? [], newStrokes = b.board?.strokes ?? [];
  const changed = [];
  for (let i = 0; i < Math.max(oldStrokes.length, newStrokes.length); i++) {
    if (!isDeepStrictEqual(oldStrokes[i], newStrokes[i])) changed.push(i);
  }
  return {
    video: videoId, target, from: before, to: after,
    changes: {
      metadata: ['agent', 'status', 'summary', 'restoredFrom'].filter(k => before[k] !== after[k]),
      inputs: changedKeys(before.inputs, after.inputs),
      text: changedLines(a.text, b.text),
      config: changedKeys(a.config, b.config),
      board: changed.length ? {from: oldStrokes.length, to: newStrokes.length, changed} : null,
    },
  };
}
