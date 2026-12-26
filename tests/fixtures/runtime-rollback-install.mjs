// Run only inside the harness's private process group. npm uses the pinned
// Node executable even when staging dependencies for a Bun trial.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,watch} from 'node:fs';
import {join} from 'node:path';

const [cli,cwd,cache,mode]=process.argv.slice(2);
const modules=join(cwd,'node_modules');
assert.ok(!process.versions.bun && !existsSync(modules));
const npm=spawn(process.execPath,[cli,'ci','--offline','--ignore-scripts','--include=optional',
  '--no-update-notifier','--no-audit','--no-fund','--no-progress','--cache',cache],
  {cwd,stdio:'ignore'});
let interrupted=false;
const watcher=mode==='interrupt' && watch(cwd,()=>{
  // Stop the real installer only after it starts publishing dependencies.
  if (!interrupted && existsSync(modules)) interrupted=npm.kill('SIGKILL');
});
try {
  const [status,signal]=await once(npm,'close');
  if (mode==='interrupt') {
    assert.ok(interrupted && signal==='SIGKILL' && status===null);
    assert.ok(existsSync(modules) && !existsSync(join(modules,'.package-lock.json')));
  } else assert.equal(status,0);
  console.log(JSON.stringify({installed:status===0}));
} finally { if (watcher) watcher.close(); }
