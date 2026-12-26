import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const repo = fileURLToPath(new URL('..',import.meta.url));
const shared = ['SKILL.md','assets/DMSans.ttf','assets/DMSans-LICENSE.txt',
  'references/rendering.md','scripts/cue_times.py','scripts/render.py'];
const skills = {
  'chatgpt-motion-studio':[...shared,'assets/dial.py','assets/dial-colors.json',
    'references/motion-handbook.md','references/tool-catalog.json'],
  'chatgpt-map-studio':[...shared,'assets/strait.py','assets/strait-colors.json','assets/gibraltar.json',
    'references/map-handbook.md','references/data.md','references/paper-preset.json','scripts/prepare_coast.py'],
};

function checkout(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'folio skills ')));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  function copy(path) {
    const file = join(root,path);
    mkdirSync(dirname(file),{recursive:true});
    copyFileSync(join(repo,path),file);
  }
  copy('tools/motion-skills.py');
  copy('LICENSE');
  for (const [name,files] of Object.entries(skills)) {
    for (const file of files) copy(join('skills',name,file));
  }
  const pack = (dest='public zips') => spawnSync('python3',['-B','tools/motion-skills.py','pack','--out',dest],
    {cwd:root,encoding:'utf8'});
  return {root,pack,out:join(root,'public zips')};
}

test('both standalone ZIPs include only the shipped files, MIT and OFL notices with stable metadata', t => {
  const {root,pack,out} = checkout(t);
  const first = pack();
  assert.equal(first.status,0,first.stderr);
  const original = new Map();
  for (const name of Object.keys(skills)) {
    const skill = join(root,'skills',name);
    original.set(name,readFileSync(join(out,name+'.zip')));
    writeFileSync(join(skill,'take.mp4'),'private render');
    writeFileSync(join(skill,'assets','take.wav'),'private voice');
    writeFileSync(join(skill,'references','notes.md'),'private notes');
    writeFileSync(join(skill,'LICENSE'),'not the root license');
  }
  mkdirSync(join(root,'skills','private-skill'));
  writeFileSync(join(root,'skills','private-skill','SKILL.md'),'local instructions');
  writeFileSync(join(root,'skills','registry.json'),'{"schemaVersion":1,"skills":["private-skill"],"guides":[]}');
  const second = pack();
  assert.equal(second.status,0,second.stderr);
  assert.deepEqual(readdirSync(out).sort(), Object.keys(skills).map(id=>id+'.zip').sort());
  for (const [name,files] of Object.entries(skills)) {
    const path = join(out,name+'.zip');
    assert.deepEqual(readFileSync(path),original.get(name));
    const contents = execFileSync('python3',['-B','-c',`
from pathlib import Path
import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    for item in archive.infolist():
        assert item.create_system == 3 and item.external_attr >> 16 == 0o100644
        assert item.date_time == (2020, 1, 1, 0, 0, 0)
        source = Path('LICENSE') if item.filename.endswith('/LICENSE') else Path('skills',item.filename)
        assert archive.read(item) == source.read_bytes(), item.filename
    print(json.dumps(archive.namelist()))
`,path],{cwd:root,encoding:'utf8'});
    assert.deepEqual(JSON.parse(contents),[...files,'LICENSE'].map(file => name+'/'+file).sort());
  }
});

test('missing or redirected package inputs and destinations leave existing files intact', t => {
  const {root,pack,out} = checkout(t);
  mkdirSync(out);
  const previous = join(out,'chatgpt-motion-studio.zip');
  writeFileSync(previous,'keep');
  function refused() {
    const result = pack();
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/archive (input|destination)/);
    assert.equal(readFileSync(previous,'utf8'),'keep');
  }
  for (const path of ['LICENSE','skills/chatgpt-map-studio/assets/DMSans-LICENSE.txt','skills/chatgpt-map-studio/scripts']) {
    const file = join(root,path), moved = file+'.moved';
    renameSync(file,moved);
    refused();
    symlinkSync(moved,file,path.endsWith('scripts') ? 'dir' : 'file');
    refused();
    unlinkSync(file);
    renameSync(moved,file);
  }
  const redirected = join(out,'chatgpt-map-studio.zip');
  symlinkSync(previous,redirected);
  refused();
  unlinkSync(redirected);
  assert.deepEqual(readdirSync(out),['chatgpt-motion-studio.zip']);
  // A caller's chosen parent can be an alias, as in /tmp on macOS.
  symlinkSync(out,out+'.alias','dir');
  const viaAlias = pack(join(out+'.alias','nested'));
  assert.equal(viaAlias.status,0,viaAlias.stderr);
  assert.deepEqual(readdirSync(join(out,'nested')).sort(),Object.keys(skills).map(name => name+'.zip').sort());
});
