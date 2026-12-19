import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, treeHash, write} from '../src/common.mjs';
import {changeStudio, initStudio} from '../src/studio.mjs';
import {compareRevisions, discoverProjects, searchStudio} from '../src/studio-queries.mjs';

function workspace(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'folio-studio-queries-')));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

async function film(t) {
  const {root} = initStudio(workspace(t));
  const add = (id, title) => changeStudio(root, {action: 'add', data: {id, title}});
  await add('bay-film', 'The last ferry');
  const save = (target, base, outputs, options) =>
    changeStudio(root, {video: 'bay-film', action: 'save', target, base, outputs, ...options});
  return {root, add, save};
}

test('discovery stays within explicit roots, deduplicates projects and reports invalid folders', async t => {
  const dir = workspace(t);
  const scan = join(dir, 'scan');
  const first = initStudio(join(scan, 'series', 'Harbour')).root;
  const second = initStudio(join(dir, '.extra', 'Reef')).root;
  await changeStudio(first, {action: 'add', data: {id: 'film', title: 'Ferry'}});
  for (const folder of [first, join(scan, '.git'), join(scan, 'node_modules'), join(dir, 'elsewhere')]) {
    initStudio(join(folder, 'Ignored'));
  }
  const bad = join(scan, 'bad'), missing = join(dir, 'missing');
  write(join(bad, 'studio.json'), 'Private notes in malformed JSON');
  const before = treeHash(dir);
  const {projects, errors} = discoverProjects([scan, first, scan, missing, join(dir, '.extra')]);
  assert.deepEqual(projects, [
    {root: second, title: 'Reef', revision: 1, videos: 0},
    {root: first, title: 'Harbour', revision: 1, videos: 1},
  ].sort((a, b) => a.root.localeCompare(b.root)));
  assert.deepEqual(errors.map(e => e.path).sort(), [bad, missing].sort());
  assert.ok(errors.every(e => e.error && !e.error.includes('Private')));
  for (const roots of [[], [''], ['   '], null]) assert.throws(() => discoverProjects(roots), /folders/);
  assert.equal(treeHash(dir), before);
});

test('discovery skips linked folders, loops and linked project files', {skip: process.platform === 'win32'}, t => {
  const dir = workspace(t);
  const {root} = initStudio(join(dir, 'external'));
  const folder = join(dir, 'scan');
  write(join(folder, 'readme.txt'), '');
  symlinkSync(root, join(folder, 'linked'));
  symlinkSync(folder, join(folder, 'loop'));
  symlinkSync(join(root, 'studio.json'), join(folder, 'studio.json'));
  assert.deepEqual(discoverProjects([folder, join(folder, 'linked')]), {projects: [], errors: []});
});

test('search finds video titles and IDs, current writing, scene IDs and scoped stage shortcuts', async t => {
  const {root, add, save} = await film(t);
  await add('reef', 'Before sunrise');
  await save('script', 0, {text: 'An earlier draft.'});
  await save('script', 1, {text: 'A boat sails before sunrise.'});
  await save('scene/arrival', 0, {text: 'Close in on the boat.'});
  const before = treeHash(root);
  const search = (q, video) => searchStudio(root, q, video).results;
  assert.equal(search('  LAST FERRY ')[0].video, 'bay-film');
  assert.equal(search('bay-film')[0].title, 'The last ferry');
  assert.deepEqual(search('earlier'), []);
  const hits = search('sunrise');
  assert.deepEqual(hits.map(h => [h.kind, h.video]), [['video', 'reef'], ['stage', 'bay-film']]);
  assert.equal(hits[1].version, 2);
  assert.match(hits[1].excerpt, /before sunrise/);
  assert.deepEqual(search('boat').map(h => h.target), ['script', 'scene/arrival']);
  assert.equal(search('arrival')[0].kind, 'scene');
  assert.deepEqual(search('boat', 'reef'), []);
  const [shortcut] = search('visual ideas', 'reef');
  assert.equal(shortcut.target, 'visuals');
  assert.equal(shortcut.version, null);
  assert.throws(() => search('  '), /search text/);
  assert.throws(() => search('boat', '../reef'));
  assert.equal(treeHash(root), before);
});

test('comparison includes both snapshots and highlights input, text, recipe and sketch changes', async t => {
  const {root, save} = await film(t);
  const stroke = {color: '#6300ac', points: [[0, 0], [1, 1]]};
  const first = await save('visuals', 0, {
    text: 'Dawn\nA boat\nDusk', board: {strokes: [stroke]},
    config: {camera: {lens: 50}, music: true, shot: {x: 1, y: 2}},
  });
  await save('script', 0, {text: 'Show the route.'});
  const second = await save('visuals', 1, {
    text: 'Dawn\nA bridge\nA ferry\nDusk', board: {strokes: [{...stroke, color: '#11aabb'}, stroke]},
    config: {camera: {lens: 28}, voice: 'recorded', shot: {y: 2, x: 1}},
  }, {agent: 'Director', status: 'ready', summary: 'Widen the view.'});
  await save('visuals', 2, null, {restore: 1});
  const before = treeHash(root);
  const compare = (from, to) => compareRevisions(root, 'bay-film', 'visuals', from, to);
  const result = compare(1, 2);
  assert.deepEqual(result.from, first);
  assert.deepEqual(result.to, second);
  assert.deepEqual(result.changes, {
    metadata: ['agent', 'status', 'summary'], inputs: ['script'],
    text: {startLine: 2, removed: ['A boat'], added: ['A bridge', 'A ferry']},
    config: ['camera', 'music', 'voice'], board: {from: 1, to: 2, changed: [0, 1]},
  });
  const restored = compare(1);
  assert.equal(restored.to.version, 3);
  assert.deepEqual(restored.changes, {metadata: ['restoredFrom'], inputs: [], text: null, config: [], board: null});
  assert.equal(treeHash(root), before);
});

test('comparison resolves the latest scene independently and rejects unknown targets or revision numbers', async t => {
  const {root, save} = await film(t);
  await save('scene/bay', 0, {text: 'Hold.'});
  await save('scene/bay', 1, {text: 'Hold.\nPan.'});
  await save('scene/port', 0, {text: 'End.'});
  const compare = (from, to) => compareRevisions(root, 'bay-film', 'scene/bay', from, to);
  assert.deepEqual(compare(1).changes.text, {startLine: 2, removed: [], added: ['Pan.']});
  for (const value of [0, -1, 1.1, '1', NaN, 3]) {
    assert.throws(() => compare(value));
    assert.throws(() => compare(1, value));
  }
  for (const target of ['idea', '../script', 'scene/../outside']) {
    assert.throws(() => compareRevisions(root, 'bay-film', target, 1));
  }
});

test('query commands print JSON to stdout and keep --json failures on stderr', async t => {
  const {root, add, save} = await film(t);
  const other = initStudio(workspace(t)).root;
  await add('reef', 'The last day');
  for (const base of [0, 1, 2]) await save('story', base, {text: 'Draft ' + (base + 1)});
  const before = treeHash(root);
  const run = args => spawnSync(process.execPath, [join(ROOT, 'src/cli.mjs'), 'studio', ...args],
    {cwd: root, encoding: 'utf8'});
  function cli(...args) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  assert.equal(cli('discover', '.').projects[0].root, root);
  assert.equal(cli('discover', '.', other, root, '--json').projects.length, 2);
  assert.equal(cli('search', '.', 'The last').results.length, 2);
  assert.deepEqual(cli('search', '.', 'The last', '--video', 'reef').results.map(r => r.video), ['reef']);
  const compare = ['compare', '.', 'bay-film', '--target', 'story', '--from', '1'];
  assert.equal(cli(...compare).to.version, 3);
  assert.deepEqual(cli(...compare, '--to', '2').changes.text.added, ['Draft 2']);
  for (const args of [['discover'], ['search', '.', 'sun', '--video', '../reef'], [...compare, '--to', '0']]) {
    const {status, stdout, stderr} = run([...args, '--json']);
    assert.equal(status, 1);
    assert.equal(stdout, '');
    const failure = JSON.parse(stderr);
    assert.ok(failure.code && failure.error);
  }
  assert.equal(treeHash(root), before);
});
