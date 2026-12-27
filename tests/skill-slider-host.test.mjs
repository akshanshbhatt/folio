import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {cpSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../src/common.mjs';
import {sliderEnvironment} from '../src/skill-slider.mjs';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-slider-host-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('03-E · different Blender launcher names can select different runtimes',t => {
  const dir = workspace(t), launcher = join(dir,'launcher');
  writeFileSync(launcher,'#!/bin/sh\necho "${0##*/}"\n',{mode:0o700});
  const saved = process.env;
  t.after(() => { process.env = saved; });
  const digests = ['blender-4','blender-5'].map(name => {
    const path = join(dir,name);
    symlinkSync(launcher,path);
    assert.equal(execFileSync(path,['--version'],{encoding:'utf8'}).trim(),name);
    process.env = {...saved,FOLIO_BLENDER_BIN:path};
    const result = sliderEnvironment();
    assert.ok(result && !JSON.stringify(result).includes(dir));
    return result.runtimeDigest;
  });
  assert.notEqual(...digests);
});

test('03-E · a broken Blender fixture cannot hang host discovery or read a redirected file',t => {
  const dir = workspace(t);
  symlinkSync(join(ROOT,'node_modules'),join(dir,'node_modules'));
  for (const file of ['src/common.mjs','src/skill-slider.mjs','src/skill-video-check.mjs','src/scene-renderers.mjs',
    'src/skill-files.mjs','src/studio-stages.mjs','src/skill-operation-specs.mjs',
    'adapters/blender-export.py','adapters/visual.mjs','examples/renderers/slider.py','examples/renderers/slider-timing.json']) {
    cpSync(join(ROOT,file),join(dir,file));
  }
  const status = (bin = process.execPath) => {
    const script = 'import {sliderEnvironment} from "./src/skill-slider.mjs"; console.log(!!sliderEnvironment());';
    const r = spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:dir,encoding:'utf8',
      timeout:2000,env:{...process.env,FOLIO_BLENDER_BIN:bin}});
    assert.ifError(r.error);
    assert.equal(r.status,0,r.stderr);
    return r.stdout.trim();
  };
  assert.equal(status(),'true');
  const cue = join(dir,'examples/renderers/slider-timing.json');
  rmSync(cue);
  execFileSync('mkfifo',[cue]);
  assert.equal(status(''),'false');
  assert.equal(status(),'false');
  rmSync(cue);
  symlinkSync(join(ROOT,'examples/renderers/slider-timing.json'),cue);
  assert.equal(status(),'false');
  rmSync(cue);
  writeFileSync(cue,Buffer.alloc(1024*1024+1));
  assert.equal(status(),'false');
});
