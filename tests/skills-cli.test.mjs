import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, json, treeHash} from '../src/common.mjs';
import {initStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';

const placement = 'folio-label-placement';
const fixture = file => join(ROOT, 'examples/skills', file + '.json');
const host = ['--host', fixture('workshop')];

function checkout(t) {
  const root = mkdtempSync(join(tmpdir(), 'folio-skill-cli-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  function run(args, expected = 0) {
    const {status, stdout, stderr} = spawnSync(process.execPath, [join(ROOT, 'src/cli.mjs'), 'skills', ...args, '--json'],
      {cwd:root, encoding:'utf8'});
    assert.equal(status, expected, stderr || stdout);
    assert.equal(expected === 2 ? stdout : stderr, '');
    for (const path of [root, ROOT]) assert.ok(!(stdout + stderr).includes(path));
    return JSON.parse(expected === 2 ? stderr : stdout);
  }
  return {root, run};
}

test('01-A/B the shipped registry works outside a project and refuses duplicate registrations', t => {
  const {root, run} = checkout(t);
  const registry = join(root, 'registry.json');
  writeFileSync(registry, JSON.stringify({schemaVersion:1, skills:[placement], guides:[]}));
  const before = treeHash(root);
  assert.ok(run(['check']).skills >= 1);
  for (const stage of ['scenes', 'thumbnail']) {
    const match = run(['list', '--stage', stage]).find(entry => entry.id === placement);
    assert.equal(match.version, '1.0.0');
  }
  assert.equal(run(['check', '--registry', registry], 2).code, 'DUPLICATE_ID');
  assert.deepEqual(run(['show', placement]).stages, ['scenes', 'thumbnail']);
  assert.equal(treeHash(root), before);
});

test('01-B the human-readable skill summary matches the guide and omits the worked example', () => {
  const guide = readFileSync(join(ROOT, 'docs/skills.md'), 'utf8');
  const [_,excerpt] = guide.match(/^```text\n([\s\S]*?)^```/m);
  const {status, stdout} = spawnSync(process.execPath, [join(ROOT, 'src/cli.mjs'), 'skills', 'show', placement], {encoding:'utf8'});
  assert.equal(status, 0);
  assert.ok(stdout.includes(excerpt));
  assert.doesNotMatch(stdout, /168, 232/);
});

test('01-I a trusted list adds only named consumers and catalog filters intersect', t => {
  const {root, run} = checkout(t);
  const guide = readFileSync(join(ROOT, 'docs/skills.md'), 'utf8');
  const [registry, skill] = [...guide.matchAll(/^```json\n([\s\S]*?)^```/gm)].map(match => JSON.parse(match[1]));
  const local = join(root, 'registry.json');
  writeFileSync(local, JSON.stringify(registry));
  const dir = join(root, skill.id);
  mkdirSync(join(dir, 'references'), {recursive:true});
  writeFileSync(join(dir, 'skill.json'), JSON.stringify(skill));
  writeFileSync(join(dir, 'SKILL.md'), `---
name: ${skill.id}
description: Review the label bounds.
---
## References
[Check](references/example.md)
`);
  writeFileSync(join(dir, 'references/example.md'), 'Stop when the label crosses a margin.');
  const list = ['list', '--tool', 'hyperframes', '--look', 'technical-drawing'];
  assert.equal(run(list, 2).code, 'MISSING_LOOK_CATALOG');
  const matches = run([...list, '--stage', 'scenes', ...host]);
  assert.deepEqual(matches.map(skill => skill.id), [placement]);
  assert.equal(matches[0].blockers[0].code, 'TOOL_UNAVAILABLE');
  assert.deepEqual(run([...list, '--stage', 'audio', ...host]), []);
  assert.deepEqual(run(['show', placement]).requiredBy, []);
  assert.deepEqual(run(['show', placement, '--registry', local]).requiredBy,
    [{id:skill.id, path:[skill.id, placement]}]);
});

test('01-G only an explicit local read reveals the example, including alongside a legacy project', async t => {
  const {root, run} = checkout(t);
  const example = readFileSync(join(ROOT, 'skills', placement, 'references/example.md'), 'utf8');
  const {stdout,status} = spawnSync(process.execPath,
    [join(ROOT, 'src/cli.mjs'), 'skills', 'show', placement, '--example'], {cwd:root,encoding:'utf8'});
  assert.equal(status, 0);
  assert.equal(stdout, example);
  assert.doesNotMatch(JSON.stringify(run(['show', placement])), /references\/example|168, 232/);
  initStudio(root);
  const {url,server} = await startStudioServer(root, 0);
  t.after(() => new Promise(done => server.close(done)));
  const state = await fetch(new URL('/api/studio', url));
  assert.equal(state.status, 200);
  assert.doesNotMatch(await state.text(), /references\/example|folio-label-placement|168, 232/);
  for (const path of ['SKILL.md', 'references/example.md', 'references/private.md']) {
    assert.equal((await fetch(new URL('/skills/' + placement + '/' + path, url))).status, 404);
  }
});

test('01-C/E/F the two Workshop requests share a plan, without silent tool substitution', t => {
  const {root, run} = checkout(t);
  const plan = file => ['resolve', '--request', file];
  const gears = run([...plan(fixture('gears')), ...host]);
  const pulleys = run([...plan(fixture('pulleys')), ...host]);
  assert.deepEqual(gears, pulleys);
  assert.match(gears.planDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual(gears.skills.map(s => s.id), [placement]);
  assert.deepEqual(gears.guides.map(s => s.id), ['folio-native']);
  const file = join(root, 'request.json');
  const request = {...json(fixture('gears')), tools:{picture:'hyperframes'}};
  writeFileSync(file, JSON.stringify(request));
  const blocked = run([...plan(file), ...host], 3);
  assert.equal(blocked.blockers[0].code, 'TOOL_UNAVAILABLE');
  assert.equal(blocked.planDigest, null);
  assert.deepEqual(blocked.guides, []);
  for (const extra of [{available:['hyperframes']}, {registry:'registry.json'}, {host:'host.json'}]) {
    writeFileSync(file, JSON.stringify({...request, ...extra}));
    run([...plan(file), ...host], 2);
  }
});

test('01-H empty selection leaves an existing Studio project alone and ignores project registries', t => {
  const {root, run} = checkout(t);
  initStudio(root);
  writeFileSync(join(root,'registry.json'), 'ignored');
  writeFileSync(join(root,'manual.json'), '{"stage":"story","requested":[],"inputs":[],"tools":{}}');
  const before = treeHash(root);
  const plan = run(['resolve', '--request', 'manual.json']);
  for (const key of ['skills','guides','blockers','suggestions','reasons']) assert.deepEqual(plan[key], []);
  assert.ok(plan.planDigest);
  assert.equal(treeHash(root), before);
});

test('bad requests, host data and arguments identify the right input without leaking paths', t => {
  const {root, run} = checkout(t);
  const path = join(root, 'local.json');
  for (const data of [null, '{"invalid":', '{"available":[],"available":[]}']) {
    if (data) writeFileSync(path, data);
    assert.equal(run(['resolve', '--request', path], 2).code, 'INVALID_REQUEST');
    assert.equal(run(['list', '--host', path], 2).code, 'INVALID_HOST');
  }
  for (const args of [['check','--example'],['show'],['list','--stage','idea','--stage','story'],
    ['list','--stage'],['resolve'],['show','--unexpected']]) {
    assert.equal(run(args, 2).code, 'INVALID_INPUT');
  }
});
