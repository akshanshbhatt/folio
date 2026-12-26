// Run each suite under both engines. Keep probes out of production and all
// child logs and identity records inside the driver's disposable workspace.
import assert from 'node:assert/strict';
import {cpSync, lstatSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const root = join(import.meta.dirname,'../..');
// Pin the reviewed minimum and failure cases. Additions still have to run
// and pass under both engines with the same names.
const suites = {
  'studio-jobs':[17,'across a pause and server restart','reject stale queued inputs','full project queue',
    'a copy of the project','stale start','unresolved delivery folder'],
  'studio-queue-recovery':[10,'between the two retirement renames','late success','permission to publish',
    'older Studio versions','at the final gate'],
  'studio-interruption':[8,...['render','deliver'].flatMap(kind=>
    ['before final save','after final save permission','before recording completion','after recording completion']
      .map(when=>kind+' dispatcher exits '+when))],
  'render-pipes':[9,'blocked frame write','late encoder','flooding stderr','failed decoder','a moved scratch file'],
  'studio-worker-timeout':[4,'stalled worker during drawing','stalled worker during saving','parked time','synchronous media'],
  'scene-renderer-timeout':[6,'late external renderer','noisy external renderer','running descendant','verified plate','changed external plate'],
};

// Both engines must see the same source and tests even if the contributor
// keeps editing during the run. Use the same installed dependency tree.
function snapshot(cwd) {
  const dir = mkdtempSync(join(cwd,'worker-source-'));
  for (const file of ['src','assets/fonts','adapters','tools/kokoro_voice.py','tests/fixtures/studio.json',
      'tests/fixtures/runtime-identity.mjs','package-lock.json',
      ...Object.keys(suites).map(name=>'tests/'+name+'.test.mjs')]) {
    cpSync(realpathSync(join(root,file)),join(dir,file),{recursive:true});
  }
  symlinkSync(realpathSync(join(root,'node_modules')),join(dir,'node_modules'),'dir');
  return dir;
}

function instrument(cwd,name,source) {
  const dir = mkdtempSync(join(cwd,'Worker trial '));
  cpSync(source,dir,{recursive:true});
  const entry = 'tests/'+name+'.test.mjs', trace = join(dir,'observations');
  const identity = pathToFileURL(join(dir,'tests/fixtures/runtime-identity.mjs'));
  const probe = `
    import {identity as runtimeIdentity} from ${JSON.stringify(identity.href)};
    import {appendFileSync as saveIdentity} from 'node:fs';
    const observeRuntime = (role,id,child) => saveIdentity(${JSON.stringify(trace)},
      JSON.stringify({role,id,child,...runtimeIdentity()})+'\\n');
  `;
  function patch(file,prefix,...edits) {
    const path = join(dir,file);
    assert.ok(lstatSync(path).isFile());
    let source = readFileSync(path,'utf8');
    for (const [from,to] of edits) {
      assert.equal(source.split(from).length,2,'Check probe location in '+file);
      source = source.replace(from,()=>to);
    }
    writeFileSync(path,prefix+source);
  }
  patch(entry,probe+"observeRuntime('test');\n");
  if (name === 'studio-worker-timeout') {
    // This suite writes a synthetic worker beside its copied dispatcher.
    const entrypoint = "write(join(dir,'studio-job-runner.mjs'),";
    const observe = probe+"observeRuntime('worker',workerData.job.id);\n";
    patch(entry,'',[entrypoint,entrypoint+JSON.stringify(observe)+'+'],
      ['child.send({root,job,',"observeRuntime('host',job.id,child.pid); child.send({root,job,"]);
    patch('src/studio-dispatch.mjs',probe+"observeRuntime('dispatcher');\n");
  } else if (name === 'scene-renderer-timeout') {
    const shebang = '#!/usr/bin/env node\n';
    patch('adapters/visual.mjs','',[shebang,shebang+probe+"observeRuntime('visual');\n"]);
  } else if (name === 'studio-jobs' || name === 'studio-interruption') {
    // Keep normal dispatchers and encoders in the driver's killable group.
    // The pipe tests below require the unmodified encoder group boundary.
    patch('src/studio-jobs.mjs',probe,['detached:true','detached:false'],
      ['child.send(request);',"observeRuntime('host',request.job.id,child.pid); child.send(request);"]);
    patch('src/studio-dispatch.mjs',probe+"observeRuntime('dispatcher');\n");
    patch('src/studio-job-runner.mjs',probe+"observeRuntime('worker',workerData.job.id);\n");
    patch('src/ffmpeg-pipe.mjs','',["const detached = process.platform !== 'win32';","const detached = false;"]);
  }
  return {file:join(dir,entry),trace};
}

function confirm(trace,name,{runtime,executable},version,count) {
  const rows = readFileSync(trace,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  const role = value => rows.filter(row=>row.role === value);
  for (const {role,id,child,pid,...actual} of rows) {
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    assert.deepEqual(actual,{runtime,executable,version});
  }
  const [test] = role('test');
  assert.equal(role('test').length,1);
  if (name === 'scene-renderer-timeout') {
    const adapters = role('visual');
    assert.equal(adapters.length,count);
    assert.ok(adapters.every(row=>row.pid !== test.pid));
    return {adapters:adapters.length};
  }
  if (!['studio-jobs','studio-interruption','studio-worker-timeout'].includes(name)) return;
  const admissions = role('host'), workers = role('worker'), dispatchers = role('dispatcher');
  if (name === 'studio-jobs') assert.ok(workers.length >= 44);
  if (name === 'studio-interruption') assert.equal(workers.length,10); // Eight stops and two safe retries.
  const children = new Set(dispatchers.map(row=>row.pid));
  assert.deepEqual(children,new Set(admissions.map(row=>row.child)));
  if (name === 'studio-worker-timeout') assert.equal(workers.length,3);
  else assert.equal(new Set(admissions.map(row=>row.id)).size,admissions.length);
  for (const row of admissions) {
    assert.equal(row.pid,test.pid);
    assert.notEqual(row.child,test.pid);
  }
  assert.equal(new Set(workers.map(row=>row.pid+':'+row.id)).size,workers.length);
  for (const row of workers) {
    assert.ok(row.id && admissions.some(admitted=>admitted.id === row.id && admitted.child === row.pid));
  }
  return {admissions:admissions.length,dispatchers:dispatchers.length,workers:workers.length};
}

function passed({status,stdout,stderr},[minimum,...required],bun) {
  assert.equal(status,0);
  const output = stdout+'\n'+stderr;
  const pattern = bun ? /^\(pass\) (.+?)(?: \[[^\]]+\])?$/gm : /^ok \d+ - (.+)$/gm;
  const names = [...output.matchAll(pattern)].map(match=>match[1]);
  const count = names.length;
  assert.ok(count >= minimum);
  assert.equal(new Set(names).size,count);
  for (const fragment of required) assert.ok(names.some(title=>title.includes(fragment)));
  const summary = bun ? ' '+count+' pass\n 0 fail\nRan '+count+' tests across 1 file.' :
    '# tests '+count+'\n# suites 0\n# pass '+count+'\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0';
  assert.ok(output.includes('\n'+summary));
  return names.sort();
}

export async function checkWorkers(cwd,runners,stage) {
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
  stage('worker fixtures');
  const source = snapshot(cwd);
  const tests = {}, starts = {};
  for (const [name,expected] of Object.entries(suites)) {
    let reference;
    for (const runner of runners) {
      const {runtime,run} = runner;
      stage(runtime+' '+name);
      const {file,trace} = instrument(cwd,name,source);
      const bun = runtime === 'bun';
      const args = bun ? ['test','--timeout','60000'] : ['--test','--test-reporter=tap'];
      try {
        const names = passed(await run([...args,file],{},{timeout:120000}),expected,bun);
        reference ??= names;
        assert.deepEqual(names,reference);
        tests[name] = names.length;
        stage(runtime+' '+name+' identity');
        const observed = confirm(trace,name,runner,versions[runtime],names.length);
        if (observed) {
          starts[name] ??= observed;
          assert.deepEqual(observed,starts[name]);
        }
      } catch (error) {
        // The pipe and adapter suites deliberately create separate groups.
        // Their synthetic children self-expire within 3.5 seconds.
        if (name === 'render-pipes' || name === 'scene-renderer-timeout') await wait(5000);
        throw error;
      }
    }
  }
  return {...versions,roles:['host','dispatcher','worker','visual'],tests,starts};
}
