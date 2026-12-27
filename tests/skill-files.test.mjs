import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest, ROOT} from '../src/common.mjs';
import {isSkillId, loadSkillFiles, readJsonFile} from '../src/skill-files.mjs';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'folio-skill-files-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  return root;
}

test('01-A skills check rejects duplicate JSON names even with alternate escapes', t => {
  const root = workspace(t), file = join(root, 'registry.json');
  writeFileSync(file, String.raw`{"schemaVersion":1,"skills":["private"],"sk\u0069lls":[],"guides":[]}`);
  const check = spawnSync(process.execPath, [join(ROOT,'src/cli.mjs'), 'skills', 'check', '--registry', file],
    {encoding: 'utf8'});
  assert.equal(check.status, 2, check.stderr);
  assert.match(check.stderr, /duplicate|repeated/i);
  assert.ok(!check.stderr.includes(root) && !check.stderr.includes('private'));
});

const id = 'place-label';
const manifest = {
  schemaVersion: 1, id, version: '1.0.0', stages: ['scenes', 'thumbnail'],
  inputs: ['anchor'], outputs: ['box'], requires: [], suggests: [], related: [],
  toolGuides: {picture: ['native']},
};
const list = {schemaVersion: 1, skills: [id], guides: [{id:'native',version:'1.2.0'}]};
const text = '---\r\nname: place-label\r\ndescription: >-\r\n  Position the\r\n  label.\r\n---\r\n' +
  'Measure once.\r\n## References\r\n[Study](references/example.md)\r\n';
const example = `## Input

An anchor at 40 px and a gap of 8 px.

## Method

Add the gap to the anchor.

## Expected result

The box starts at 48 px.

## Check

Accept 48 px. Reject 40 px because the gap is missing.
`;

function fixture(t) {
  const root = workspace(t);
  const file = path => join(root, path);
  const put = (path, value) => writeFileSync(file(path), typeof value === 'object' && !Buffer.isBuffer(value)
    ? JSON.stringify(value) : value);
  mkdirSync(file(id+'/references'), {recursive:true});
  mkdirSync(file('guides/native'), {recursive:true});
  put('registry.json', list);
  put(id+'/skill.json', manifest);
  put(id+'/SKILL.md', text);
  put(id+'/references/example.md', example);
  put('guides/native/GUIDE.md', 'Draw the box.');
  const registry = file('registry.json');
  return {root, file, put, registry, load: () => loadSkillFiles([registry])};
}

test('01-A a fractional schema version cannot round to the supported integer', t => {
  const {put,load,file} = fixture(t);
  const rounded = value => JSON.stringify(value).replace('"schemaVersion":1','"schemaVersion":1.00000000000000000001');
  put('registry.json', rounded(list));
  assert.throws(load, {code:'INVALID_REGISTRY',message:/registry\.json/});
  put('registry.json', list);
  put(id+'/skill.json', rounded(manifest));
  assert.throws(load, {code:'INVALID_REGISTRY',message:/skill\.json/});
  put('host.json', rounded({schemaVersion:1, available:[]}));
  assert.throws(() => readJsonFile(file('host.json'),'host'), {code:'INVALID_REGISTRY',message:/host/});
});

test('01-A only a direct link with a label in References can identify the example', t => {
  const {put,load} = fixture(t);
  const setLink = link => put(id+'/SKILL.md',text.replace('[Study](references/example.md)',link));
  for (const link of ['![x [Study](references/example.md)](photo.png)',
    '[`a](b`][ref]\n\n[ref]: references/example.md', '[](references/example.md)']) {
    setLink(link);
    assert.throws(load, {code:'INVALID_REGISTRY',message:/References/});
  }
  setLink('- [**Study**](<references/example.md> "Small check")');
  assert.doesNotThrow(load);
});

test('01-A only registered sources contribute public records and portable pins', t => {
  const a = fixture(t), b = fixture(t);
  a.put(id+'/references/notes.md', 'local only');
  a.put('unused', 'outside the inventory');
  const index = a.load(), skill = index.skills.get(id);
  const hash = value => digest(Buffer.from(value));
  assert.deepEqual(skill, {...manifest,description:'Position the label.',digest:digest([
    ['SKILL.md',hash(text)],['references/example.md',hash(example)],['skill.json',hash(JSON.stringify(manifest))],
  ])});
  assert.deepEqual(b.load().skills, index.skills);
  assert.deepEqual(b.load().guides, index.guides);
  const guide = index.guides.get('native');
  assert.match(guide.digest, /^[0-9a-f]{64}$/);
  assert.deepEqual(guide, {...list.guides[0],digest:digest([['GUIDE.md',hash('Draw the box.')]])});
  b.put('registry.json', {...list,guides:[{id:'native',version:'2.0.0'}]});
  assert.deepEqual(b.load().guides.get('native'), {...guide,version:'2.0.0'});
  b.put('registry.json', list);
  b.put('guides/native/GUIDE.md', 'New instructions');
  assert.notEqual(b.load().guides.get('native').digest, guide.digest);
  assert.equal(index.readExample(id), example);
  assert.throws(() => index.readExample('../private'), {code:'UNKNOWN_SKILL'});
  assert.throws(() => loadSkillFiles([a.registry,b.registry]), {code:'DUPLICATE_ID'});
  b.put('registry.json', {...list,skills:[]});
  assert.throws(() => loadSkillFiles([a.registry,b.registry]), {code:'DUPLICATE_ID'});
});

test('01-A registry, sidecars, guide records and every set use the declared shape', t => {
  const {put,load} = fixture(t);
  const bad = {code:'INVALID_REGISTRY'};
  for (const value of [null,42,'','foo--bar','Bad','-id','a_1','../foo','a'.repeat(65)]) {
    assert.equal(isSkillId(value),false);
  }
  assert.equal(isSkillId('a'.repeat(64)),true);
  for (const changes of [{other:{}},{schemaVersion:0},{skills:['../private']},{guides:['native']},
    {guides:[{id:'native',version:'1'}]},{guides:[{...list.guides[0],location:'extra'}]}]) {
    put('registry.json', {...list,...changes});
    assert.throws(load,bad);
  }
  put('registry.json', {...list,skills:Array.from({length:1025},(_,i)=>'s'+i)});
  assert.throws(load, /1024|1,024/);
  put('registry.json', list);
  for (const changes of [{id:'wrong'},{extra:'x'},{schemaVersion:2},{stages:[]},{stages:['invented']},
    {inputs:undefined},{inputs:['not a role']},{outputs:['box','box']},{requires:[3]},
    {suggests:['a','a']},{related:null},{version:'1.2.3-x'},{toolGuides:[]},
    {toolGuides:{picture:[]}},{toolGuides:{picture:['a','a']}},{toolGuides:{'!': ['native']}}]) {
    put(id+'/skill.json',{...manifest,...changes});
    assert.throws(load,bad);
  }
});

test('01-A frontmatter is plain YAML and the reference points directly to a nonempty example', t => {
  const {put,load} = fixture(t);
  for (const content of [text.replace('name: place-label','name: wrong'), text.replace('name:', 'name: x\nname:'),
    text.replace('name: place-label','name: !!str place-label'), text.replace('name:', 'note: !unsafe data\nname:'),
    text.replace('name: place-label','name: &n place-label\nother: *n'),text.replace('name:', 'other: *none\nname:'),
    text.replace('name:', 'name: [\nfoo:'),text.replace('Position the','x'.repeat(1025)),
    text.replace('name:', '# '+'x'.repeat(33000)+'\nname:'),text.replace('Position the','').replace('label.',''),
    text.replace('name:', 'unexpected: true\nname:'),
    text.replace('## References','## Unrelated'), text.replace('## References','## References\n## Another'),
    text.replace('[Study]', '![Study]'), text.replace('references/example.md','../references/example.md'),
    ...['<!-- PRIVATE -->','&nbsp;','![Study](picture.png)','<span hidden>Study</span>']
      .map(label => text.replace('[Study]', '['+label+']')),
    text.replace('[Study]', '<span hidden>[Study]').trim()+'</span>',
    text.replace('[Study]', '    [Study]'), text.replace('[Study]', '`[Study]').trim()+'`',
    text.replace('[Study]', '<!-- [Study]').trim()+' -->',
    text.replace('[Study]', '<pre>\n[Study]')+'</pre>\n',
    text.replace('[Study]', '`sample\n[Study]')+'`\n',
    text.replace('## References','```md\n## References')+'```\n']) {
    put(id+'/SKILL.md',content);
    assert.throws(load, {code:'INVALID_REGISTRY',message:/place-label\/SKILL\.md/});
  }
  put(id+'/SKILL.md',text.replace('[Study]', '[`Study`]').replace('example.md)', 'example.md "Small check")'));
  assert.doesNotThrow(load);
  put(id+'/SKILL.md',text);
  put(id+'/references/example.md','  \n');
  assert.throws(load, /references\/example\.md/);
});

test('03-B · require a real, visible Check section and identify only its relative slot', t => {
  const {root,put,load} = fixture(t);
  const slot = id+'/references/example.md';
  const prefix = example.slice(0,example.indexOf('## Check'));
  for (const ending of ['', '~~~md\n## Check\nPRIVATE\n~~~', '> ## Check\n> PRIVATE',
    '## Check\n\n  ', '## Check\n\n<!-- PRIVATE -->', '## Check\n\n~~~\n\n~~~',
    '## Check\n\n&nbsp;', '## Check\n\n&#x20; &#160;', '## Check\n\n\u200b',
    '## Check\n\n<span hidden>PRIVATE</span>', '## Check\n\n<template>PRIVATE</template>',
    '## Check\n\n&InvisibleTimes;&af;&it;&ic;',
    '## Check\n\n![PRIVATE](example.png)', '## Check\n\n> ## PRIVATE',
    '## Check\n\nPass.\n\n## Check\n\nPRIVATE']) {
    put(slot,prefix.replace('40 px','PRIVATE')+ending);
    assert.throws(load, error => {
      assert.equal(error.code,'INVALID_REGISTRY');
      assert.ok(error.message.includes(slot));
      assert.match(error.message,/## Check/);
      assert.ok(!error.message.includes(root));
      assert.doesNotMatch(error.message,/PRIVATE/);
      return true;
    });
  }
});

test('03-B · check each required heading in order and reject an empty middle section', t => {
  const {put,load} = fixture(t);
  const slot = id+'/references/example.md';
  for (const heading of ['## Input','## Method','## Expected result']) {
    put(slot,example.replace(heading,''));
    assert.throws(load, error => error.code === 'INVALID_REGISTRY' &&
      error.message.includes(slot) && error.message.includes(heading));
  }
  put(slot,example.replace('## Method','## TEMP').replace('## Expected result','## Method')
    .replace('## TEMP','## Expected result'));
  assert.throws(load,{code:'INVALID_REGISTRY',message:/## (Method|Expected result)/});
  put(slot,example.replace('Add the gap to the anchor.','<!-- PRIVATE -->'));
  assert.throws(load,{code:'INVALID_REGISTRY',message:/## Method/});
});

test('03-B · visible lists and fenced data can supply example content', t => {
  const {put,load} = fixture(t);
  const content = example.replace('Add the gap to the anchor.','- Add the gap to the anchor.')
    .replace('The box starts at 48 px.','~~~json\n{"left":48}\n~~~').replaceAll('\n','\r\n');
  put(id+'/references/example.md',content);
  assert.equal(load().readExample(id),content);
  put(id+'/references/example.md',content.replace('Add the gap to the anchor.','`&nbsp;`'));
  assert.doesNotThrow(load);
});

test('01-F example access rechecks the whole package, independent of sibling files', t => {
  const {put,load} = fixture(t);
  const index = load();
  put('guides/native/GUIDE.md', 'different');
  put('registry.json', {...list,guides:[]});
  assert.equal(index.readExample(id), example);
  for (const [slot,changed,original] of [['SKILL.md', text+'\n', text],
    ['references/example.md','Revised',example],['skill.json',{...manifest,version:'1.0.1'},manifest]]) {
    put(id+'/'+slot,changed);
    assert.throws(() => index.readExample(id), {code:'STALE_PIN'});
    put(id+'/'+slot,original);
  }
});

test('01-G reject linked files, linked ancestors and missing or nonregular sources without exposing paths', t => {
  const {root,file,load} = fixture(t);
  const index = load();
  const safeError = e => e.code === 'INVALID_REGISTRY' && !e.message.includes(root);
  for (const slot of ['registry.json',id,id+'/references',id+'/references/example.md',
    id+'/SKILL.md',id+'/skill.json','guides','guides/native','guides/native/GUIDE.md']) {
    const source = file(slot), hidden = file('private');
    renameSync(source, hidden);
    assert.throws(load,safeError);
    symlinkSync(hidden,source);
    assert.throws(load,safeError);
    if (slot.startsWith(id)) assert.throws(()=>index.readExample(id),safeError);
    rmSync(source);
    renameSync(hidden,source);
  }
  assert.throws(() => readJsonFile(root,'request'),safeError);
});

test('01-G JSON data is UTF-8, size limited and duplicate checked at each object depth', t => {
  const {root,put,file} = fixture(t);
  const read = () => readJsonFile(file('request.json'),'request');
  for (const value of [Buffer.from([0xff]), '[1,]', '{"secret":', ' '.repeat(1024*1024)+'[]',
    String.raw`[{"\u0073ecret":1,"secret":2}]`]) {
    put('request.json', value);
    assert.throws(read, e => e.code === 'INVALID_REGISTRY' && !e.message.includes(root) && !e.message.includes('secret'));
  }
  const values = [{a:'a "key": { ]'}, {a:{a:1}}];
  put('request.json', values);
  assert.deepEqual(read(), values);
});
