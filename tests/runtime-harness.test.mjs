import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../src/common.mjs';

const bunOnly = {skip:process.env.FOLIO_BUN_BIN ? false : 'Set FOLIO_BUN_BIN to an absolute Bun executable'};

function setup(t, {copy=false}={}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(),'folio-runner-')));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const marker = join(cwd,'unexpected');
  const preload = join(cwd,'trap.mjs');
  writeFileSync(preload, `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'loaded')`);
  writeFileSync(join(cwd,'bunfig.toml'),'preload = ["./trap.mjs"]\n');
  writeFileSync(join(cwd,'.env'),'FOLIO_RUNTIME_CANARY=from-dotenv\n');
  writeFileSync(join(cwd,'.env.local'),'FOLIO_RUNTIME_CANARY=from-local\n');
  writeFileSync(join(cwd,'package-lock.json'),'{}\n');
  const root = copy ? cwd : ROOT;
  if (copy) {
    // Break one control in a disposable copy. Keep the actual pilot cases.
    cpSync(join(ROOT,'tools/check-runtime.mjs'),join(cwd,'tools/check-runtime.mjs'));
    cpSync(join(ROOT,'tests/fixtures'),join(cwd,'tests/fixtures'),{recursive:true});
    symlinkSync(join(ROOT,'src'),join(cwd,'src'));
    for (const file of readdirSync(join(ROOT,'tests')).filter(name=>name.endsWith('.test.mjs'))) {
      symlinkSync(join(ROOT,'tests',file),join(cwd,'tests',file));
    }
  }
  const before = readdirSync(cwd).sort();
  const env = {PATH:process.env.PATH, HOME:cwd, TMPDIR:cwd, FOLIO_RUNTIME_CANARY:'PRIVATE',
    BUN_OPTIONS:'--preload '+preload};
  const run = (...args) => spawnSync(process.execPath,[join(root,'tools/check-runtime.mjs'),...args],
    {cwd,env,encoding:'utf8',timeout:90000,killSignal:'SIGKILL'});
  function rejected(result, reason) {
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.doesNotMatch(result.stderr,/PRIVATE/);
    assert.ok(!result.stderr.includes(cwd));
    assert.match(result.stderr,reason);
    assert.ok(!existsSync(marker));
  }
  function clean() {
    assert.deepEqual(readdirSync(cwd).sort(),before);
    assert.equal(readFileSync(join(cwd,'package-lock.json'),'utf8'),'{}\n');
  }
  return {cwd,run,rejected,clean};
}

for (const runtime of ['node','bun']) {
  test('10-A/I · isolate the '+runtime+' pilot and prove the process tree and hooks', runtime==='bun'?bunOnly:{},t=>{
    const {run,clean}=setup(t);
    const result=runtime==='bun'?run('--bun',process.env.FOLIO_BUN_BIN):run('--node');
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    const report=JSON.parse(result.stdout);
    assert.equal(report.runtime,runtime);
    assert.match(report.version,/^\d+\.\d+\.\d+/);
    assert.deepEqual(report.roles,['cli','host','child','worker']);
    assert.equal(report.tests,40);
    assert.equal(report.blockedImport,true);
    assert.equal(report.registryRequests,0);
    clean();
  });
}

test('10-A · no fallback on unselected or substituted executables', t=>{
  const {run,rejected,clean}=setup(t);
  rejected(run(),/Usage/);
  rejected(run('--node','--project','PRIVATE'),/Usage/);
  rejected(run('--bun','bun'),/Usage/);
  rejected(run('--bun',process.execPath),/runtime identity/i);
  rejected(run('--agents','bun'),/Usage/);
  rejected(run('--agents',process.execPath),/runtime identity/i);
  clean();
});

test('10-B/C/D · one reviewed Script can cross runtimes and recover after interruption', bunOnly, t=>{
  const {run,clean}=setup(t);
  const result=run('--agents',process.env.FOLIO_BUN_BIN);
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,'');
  const report=JSON.parse(result.stdout);
  assert.equal(report.node,process.versions.node);
  assert.match(report.bun,/^\d+\.\d+\.\d+$/);
  assert.deepEqual(report.directions,[
    {plannedBy:'node',appliedBy:'bun',recoveredRevision:2,latestRevision:3,conflict:'STALE_INPUT'},
    {plannedBy:'bun',appliedBy:'node',recoveredRevision:2,latestRevision:3,conflict:'STALE_INPUT'},
  ]);
  assert.equal(report.registryRequests,0);
  clean();
});

test('10-D · a missed Bun publication fault withholds the entire comparison', bunOnly, t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true});
  writeFileSync(join(cwd,'tests/fixtures/runtime-fs.mjs'),'');
  rejected(run('--agents',process.env.FOLIO_BUN_BIN),/10-D/);
  clean();
});

test('10-B · identical out-of-contract pages still invalidate the comparison', bunOnly, t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true});
  const scope = join(cwd,'tests/fixtures/runtime-scope.mjs');
  const source = readFileSync(scope,'utf8');
  writeFileSync(scope,`const emit = console.log;
    console.log = line => emit(JSON.stringify({...JSON.parse(line),unexpected:'hidden data'}));
    `+source);
  rejected(run('--agents',process.env.FOLIO_BUN_BIN),/10-B/);
  clean();
});

test('10-A · an inert import guard invalidates the run', t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true});
  writeFileSync(join(cwd,'tests/fixtures/cli-import-guard.mjs'),'');
  rejected(run('--node'),/import guard/i);
  clean();
});

test('10-I · even one request to the local registry invalidates the run', t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true});
  const preload=join(cwd,'tests/fixtures/runtime-preload.mjs');
  writeFileSync(preload,`await fetch(process.env.npm_config_registry+'/'+'PRIVATE');\n`,{flag:'a'});
  rejected(run('--node'),/registry/i);
  clean();
});

test('10-A · Bun cannot qualify a Node child or a pilot with inert filesystem hooks', bunOnly,t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true});
  const host = join(cwd,'tests/fixtures/runtime-studio.mjs');
  const args = ['--bun',process.env.FOLIO_BUN_BIN];
  writeFileSync(host,`import {identity} from './runtime-identity.mjs';
    import {execFileSync} from 'node:child_process';
    if (process.versions.bun) {
      const child = JSON.parse(execFileSync(${JSON.stringify(process.execPath)},[import.meta.filename]));
      console.log(JSON.stringify({host:identity(),child,worker:child}));
    } else console.log(JSON.stringify(identity()));`);
  rejected(run(...args),/child/i);
  cpSync(join(ROOT,'tests/fixtures/runtime-studio.mjs'),host);
  writeFileSync(join(cwd,'tests/fixtures/runtime-fs.mjs'),'');
  rejected(run(...args),/pilot/i);
  clean();
});

test('10-I · a failed probe cannot erase replacement scratch contents', t=>{
  const {cwd,run,rejected}=setup(t);
  const tool=join(cwd,'move');
  writeFileSync(tool,`#!/bin/sh
set -e
here="$PWD"
test "$here" = "$HOME"
case "$here" in */folio-runtime-*) ;; *) exit 1 ;; esac
mv "$here" "$here.moved"
mkdir "$here"
echo keep > "$here/owner"
echo PRIVATE >&2
exit 1
`,{mode:0o700});
  rejected(run('--bun',tool),/cleanup/i);
  const moved=readdirSync(cwd).find(name=>name.endsWith('.moved'));
  assert.ok(moved);
  const replacement=join(cwd,moved.slice(0,-6));
  assert.deepEqual(readdirSync(replacement),['owner']);
});

test('10-I · interruption stops the selected process and discards its private output', t=>{
  const {cwd,run,rejected}=setup(t);
  const tool=join(cwd,'interrupt');
  writeFileSync(tool,`#!/bin/sh
echo PRIVATE
kill -TERM "$PPID"
exec sleep 30
`,{mode:0o700});
  rejected(run('--bun',tool),/interrupt/i);
  assert.ok(!readdirSync(cwd).some(name=>name.startsWith('folio-runtime-')));
});
