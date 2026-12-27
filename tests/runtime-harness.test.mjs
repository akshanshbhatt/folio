import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../src/common.mjs';

const bunOnly = {skip:process.env.FOLIO_BUN_BIN ? false : 'Set FOLIO_BUN_BIN to an absolute Bun executable'};

function setup(t, {copy=false,media=false}={}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(),'folio-runner-')));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const marker = join(cwd,'unexpected');
  const preload = join(cwd,'trap.mjs');
  writeFileSync(preload, `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'loaded')`);
  writeFileSync(join(cwd,'bunfig.toml'),'preload = ["./trap.mjs"]\n');
  writeFileSync(join(cwd,'.env'),'FOLIO_RUNTIME_CANARY=from-dotenv\n');
  writeFileSync(join(cwd,'.env.local'),'FOLIO_RUNTIME_CANARY=from-local\n');
  const lock=media ? readFileSync(join(ROOT,'package-lock.json'),'utf8') : '{}\n';
  writeFileSync(join(cwd,'package-lock.json'),lock);
  const root = copy ? cwd : ROOT;
  if (copy) {
    // Break one control in a disposable copy. Keep the actual pilot cases.
    cpSync(join(ROOT,'tools/check-runtime.mjs'),join(cwd,'tools/check-runtime.mjs'));
    cpSync(join(ROOT,'tests/fixtures'),join(cwd,'tests/fixtures'),{recursive:true});
    for (const name of ['src','node_modules','assets','adapters','tools/kokoro_voice.py']) {
      symlinkSync(join(ROOT,name),join(cwd,name));
    }
    for (const file of readdirSync(join(ROOT,'tests')).filter(name=>name.endsWith('.test.mjs'))) {
      symlinkSync(join(ROOT,'tests',file),join(cwd,'tests',file));
    }
  }
  const before = readdirSync(cwd).sort();
  const env = {PATH:process.env.PATH, HOME:cwd, TMPDIR:cwd, FOLIO_RUNTIME_CANARY:'PRIVATE',
    BUN_OPTIONS:'--preload '+preload};
  const run = (...args) => {
    const remote=args[0]==='--remote' || args[0]==='--remote-tailscale';
    const extended=args[0]==='--workers' || remote;
    const settings=remote && process.env.FOLIO_BROWSER ? {...env,FOLIO_BROWSER:process.env.FOLIO_BROWSER} : env;
    return spawnSync(process.execPath,[join(root,'tools/check-runtime.mjs'),...args],
      {cwd,env:settings,encoding:'utf8',timeout:extended?360000:90000,killSignal:extended?'SIGTERM':'SIGKILL'});
  };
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
    assert.equal(readFileSync(join(cwd,'package-lock.json'),'utf8'),lock);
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
  rejected(run('--workers','bun'),/Usage/);
  rejected(run('--workers',process.execPath),/runtime identity/i);
  rejected(run('--media','bun'),/Usage/);
  rejected(run('--media',process.execPath),/runtime identity/i);
  for (const option of ['--remote','--remote-tailscale']) {
    rejected(run(option,'bun'),/Usage/);
    rejected(run(option,process.execPath),/runtime identity/i);
    rejected(run(option,process.env.FOLIO_BUN_BIN??process.execPath,'--project','PRIVATE'),/Usage/);
  }
  clean();
});

test('10-G · both engines reuse copied films, shots and approved takes without repainting',bunOnly,t=>{
  const {run,clean}=setup(t);
  const result=run('--media',process.env.FOLIO_BUN_BIN);
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,'');
  const report=JSON.parse(result.stdout);
  assert.equal(report.node,process.versions.node);
  assert.match(report.bun,/^\d+\.\d+\.\d+$/);
  for (const tool of ['ffmpeg','ffprobe','canvas']) assert.match(report.tools[tool],/\d/);
  assert.deepEqual(report.directions,[['node','bun'],['bun','node']].map(([createdBy,readBy])=>({
    createdBy,readBy,frames:30,captions:1,coldVoiceCalls:1,extraVoiceCalls:0,
    warmDraws:0,crossDraws:0,repairDraws:30,editedDraws:30,
  })));
  assert.equal(report.registryRequests,0);
  clean();
});

test('10-G · a changed timestamp on a byte-identical copied film invalidates the pair',bunOnly,t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true,media:true});
  const entry=join(cwd,'tests/fixtures/runtime-media-render.mjs');
  writeFileSync(entry,`\nimport {utimesSync} from 'node:fs';
    if (mode === 'cross') {
      const folder=join(dir,'out/mark/review');
      utimesSync(join(folder,json(join(folder,'latest.json')).revision,'film.mp4'),1,1);
    }\n`,{flag:'a'});
  rejected(run('--media',process.env.FOLIO_BUN_BIN),/10-G .*cross/);
  clean();
});

test('10-G · matching receipts cannot excuse a different decoded picture',bunOnly,t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true,media:true});
  const entry=join(cwd,'tests/fixtures/runtime-media-render.mjs');
  writeFileSync(entry,`const emit=console.log;
    console.log=line=>{
      const result=JSON.parse(line);
      if (process.versions.bun && result.decoded) result.decoded.pictures='0'.repeat(64);
      emit(JSON.stringify(result));
    };\n`+readFileSync(entry,'utf8'));
  rejected(run('--media',process.env.FOLIO_BUN_BIN),/10-G bun cold/);
  clean();
});

test('10-E/F · run the production job checks under both selected engines', bunOnly,t=>{
  const {run,clean}=setup(t);
  const result=run('--workers',process.env.FOLIO_BUN_BIN);
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,'');
  const report=JSON.parse(result.stdout);
  assert.equal(report.node,process.versions.node);
  assert.match(report.bun,/^\d+\.\d+\.\d+$/);
  assert.deepEqual(report.roles,['host','dispatcher','worker','visual']);
  assert.ok(report.tests['studio-jobs'] >= 17);
  assert.equal(report.tests['studio-interruption'],8);
  assert.ok(report.tests['studio-queue-recovery'] >= 10);
  assert.ok(report.tests['render-pipes'] >= 9);
  assert.ok(report.tests['studio-worker-timeout'] >= 4);
  assert.ok(report.tests['scene-renderer-timeout'] >= 6);
  assert.deepEqual(report.starts['studio-interruption'],{admissions:10,dispatchers:10,workers:10});
  assert.ok(report.starts['studio-jobs'].workers >= 44);
  assert.equal(report.registryRequests,0);
  clean();
});

test('10-E · a skip or missing worker invalidates both reports even with enough case names', bunOnly,t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true});
  const file=join(cwd,'tests/studio-jobs.test.mjs');
  unlinkSync(file);
  const passing = `import test from 'node:test';
    test('across a pause and server restart',()=>{});
    test('reject stale queued inputs',()=>{});
    test('full project queue',()=>{});
    test('a copy of the project',()=>{});
    test('stale start',()=>{});
    test('unresolved delivery folder',()=>{});
    for (let i=0;i<20;i++) test('PRIVATE '+i,()=>{});`;
  writeFileSync(file,passing+"test.skip('PRIVATE',()=>{});");
  rejected(run('--workers',process.env.FOLIO_BUN_BIN),/studio-jobs\.\n$/);
  writeFileSync(file,passing);
  rejected(run('--workers',process.env.FOLIO_BUN_BIN),/studio-jobs identity/);
  clean();
});

test('10-E · a launcher that leaves an unconnected child must lose its entire test group',t=>{
  const {cwd,run,rejected}=setup(t);
  const tool=join(cwd,'leak');
  const marker=tool+'.child';
  writeFileSync(tool,`#!/bin/sh
sleep 30 </dev/null >/dev/null 2>&1 &
echo "$!" > "$0.child"
`,{mode:0o700});
  rejected(run('--workers',tool),/runtime identity/);
  const pid=Number(readFileSync(marker));
  assert.ok(Number.isSafeInteger(pid) && pid>0);
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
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

for (const [option,scope] of [['--remote','loopback'],['--remote-tailscale','same-host']]) {
  const skip = bunOnly.skip || scope==='same-host' && process.env.FOLIO_TAILSCALE_TEST!=='1' &&
    'Set FOLIO_TAILSCALE_TEST=1 for a disposable same-host Tailscale project';
  test('10-L · compare remote browser recovery under both engines on '+scope,{skip},t=>{
    const {run,clean}=setup(t);
    const result=run(option,process.env.FOLIO_BUN_BIN);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    const report=JSON.parse(result.stdout);
    assert.equal(report.node,process.versions.node);
    assert.match(report.bun,/^\d+\.\d+\.\d+$/);
    assert.equal(report.scope,scope);
    assert.ok(report.tests['studio-pairings']>=6);
    assert.ok(report.tests['studio-remote-admission']>=7);
    assert.ok(report.tests['studio-session-recovery']>=4);
    if(scope==='same-host') {
      assert.ok(report.tests['studio-remote']>=5);
      assert.ok(report.tests['studio-remember']>=1);
    } else {
      assert.equal(report.tests['studio-remote'],undefined);
      assert.equal(report.tests['studio-remember'],undefined);
    }
    assert.equal(report.jobAdmissions,0);
    assert.deepEqual(report.recovery,{expired:4,forbidden:1,conflicts:1,saved:2});
    assert.equal(report.registryRequests,0);
    assert.doesNotMatch(result.stdout,/PRIVATE|https?:|cookie|code|token|\//i);
    clean();
  });
}

test('10-L · require the pairing host even if test totals and names match',bunOnly,t=>{
  const {cwd,run,rejected,clean}=setup(t,{copy:true});
  const file=join(cwd,'tests/studio-pairings.test.mjs');
  const empty=readFileSync(file,'utf8').split('\n')
    .filter(line=>line.startsWith("test('"))
    .map(line=>line.split("',")[0]+"',()=>{});").join('\n');
  unlinkSync(file);
  const passing="import test from 'node:test';\n"+empty+"\n";
  writeFileSync(file,passing+"test.skip('PRIVATE skipped case',()=>{});");
  rejected(run('--remote',process.env.FOLIO_BUN_BIN),/10-L node studio-pairings\.\n$/);
  writeFileSync(file,passing);
  rejected(run('--remote',process.env.FOLIO_BUN_BIN),/10-L node studio-pairings evidence/);
  clean();
});
