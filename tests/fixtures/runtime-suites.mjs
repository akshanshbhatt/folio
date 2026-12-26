// Compare real test names as well as the summary. A skipped test, duplicate
// title or missing regression case invalidates the entire comparison.
import assert from 'node:assert/strict';
import {join} from 'node:path';

export function passed({status,stdout,stderr},[minimum,...required],bun) {
  assert.equal(status,0);
  const output = stdout+'\n'+stderr;
  const pattern = bun ? /^\(pass\) (.+?)(?: \[[^\]]+\])?$/gm : /^ok \d+ - (.+)$/gm;
  const names = [...output.matchAll(pattern)].map(match=>match[1]);
  const count = names.length;
  assert.ok(count >= minimum);
  assert.equal(new Set(names).size,count);
  for (const fragment of required) assert.ok(names.some(title=>title.includes(fragment)));
  const summary = bun ? ' '+count+' pass\n 0 fail\nRan '+count+(count===1?' test':' tests')+' across 1 file.' :
    '# tests '+count+'\n# suites 0\n# pass '+count+'\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0';
  assert.ok(output.includes('\n'+summary));
  return names.sort();
}

export async function runtimeVersions(runners) {
  const versions = {};
  for (const {runtime,executable,run} of runners) {
    const {pid,status,stdout,stderr} = await run([join(import.meta.dirname,'runtime-agent-preload.mjs')]);
    assert.equal(status,0);
    assert.equal(stdout,'');
    const {version,...actual} = JSON.parse(stderr);
    assert.match(version,/^\d+\.\d+\.\d+$/);
    assert.deepEqual(actual,{runtime,executable,pid});
    versions[runtime] = version;
  }
  return versions;
}
