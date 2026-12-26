// Run with Node from a trusted checkout. Paired checks explicitly select
// both engines. Never relay child logs, paths or partial results.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {delimiter, isAbsolute, join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {watchStudioFolders} from '../src/studio-cuts.mjs';

const root = join(import.meta.dirname,'..');
const fixture = name => join(root,'tests/fixtures',name+'.mjs');
const pilot = ['studio-operation-races','studio-operations','studio-traversal-scope','review-playback','review-stream']
  .map(name => join(root,'tests',name+'.test.mjs'));
const [flag,bin,...extra] = process.argv.slice(2);
const bun = flag === '--bun';
const agents = flag === '--agents';
const workers = flag === '--workers';
const media = flag === '--media';
const rollback = flag === '--rollback';
const trial = ['--trial-agents','--trial-interactive','--trial-proofs','--trial-cuts'].includes(flag);
const remote = flag === '--remote' || flag === '--remote-tailscale';
if (process.versions.bun || process.platform === 'win32' || extra.length ||
    !(bun || agents || workers || media || remote || trial || rollback ? bin && isAbsolute(bin) : flag === '--node' && bin === undefined)) {
  console.error('Usage on POSIX: node tools/check-runtime.mjs --node | --bun /path/to/bun | --agents /path/to/bun | --workers /path/to/bun | --media /path/to/bun | --remote /path/to/bun | --remote-tailscale /path/to/bun | --rollback /path/to/bun | --trial-{agents,interactive,proofs,cuts} /path/to/bun');
  process.exit(1);
}

let stage = 'setup';
const abort = new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => abort.abort('interruption'));

async function launch(executable, args, cwd, env, {timeout=15000,discard=false,onStart,measure,descendants=true}={}) {
  abort.signal.throwIfAborted();
  const stdio=['ignore',discard?'ignore':'pipe','pipe'];
  if (measure) {
    assert.ok(trial && (measure === true || measure === 'tree'));
    const mode = measure==='tree' ? (descendants?'family':'tree') : 'leaf';
    args=['-I','-S',join(root,'tests/fixtures/runtime-meter.py'),mode,executable,...args];
    executable='python3';
    stdio.push('pipe');
  }
  const child = spawn(executable,args,{cwd,env,detached:true,stdio});
  const {pid} = child;
  let stopped = false, fallback;
  function killGroup() {
    try { process.kill(-pid,'SIGKILL'); } catch { /* already closed */ }
  }
  function stop() {
    if (stopped || !pid) return;
    stopped = true;
    // Give the meter time to stop descendants in other groups while
    // their parentage is still visible. Bound a stalled supervisor.
    if (measure==='tree') {
      // An orphan holding stderr open must not block 'close' indefinitely.
      const disconnect = () => { for (const pipe of child.stdio) pipe?.destroy(); };
      if (child.exitCode===null && child.signalCode===null) {
        child.once('exit',disconnect);
        if (child.kill('SIGTERM')) {
          fallback = setTimeout(killGroup,8000);
          return;
        }
      } else disconnect();
    }
    killGroup();
  }
  const timer = setTimeout(stop,timeout);
  abort.signal.addEventListener('abort',stop);
  const output = {stdout:[],stderr:[],...(measure?{metrics:[]}:{})};
  for (const [key,chunks] of Object.entries(output)) {
    let bytes = 0;
    const pipe = key==='metrics' ? child.stdio[3] : child[key];
    pipe?.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 1024*1024) stop();
      if (!stopped) chunks.push(chunk);
    });
  }
  try {
    onStart?.(child);
    const [status] = await once(child,'close');
    // A closed test runner can leave a dispatcher parked with no open pipes.
    // Allow normal shutdown, then invalidate the run and stop the entire group.
    if (workers || media || remote || rollback || trial) {
      for (let i = 0; i <= 100; i++) {
        try { process.kill(-pid,0); }
        catch (error) { if (error.code === 'ESRCH') break; throw error; }
        if (i === 50) stopped ? killGroup() : stop();
        await wait(20);
      }
    }
    assert.ok(!stopped && status !== null);
    // Replacement characters could hide a difference in the wire bytes.
    const utf8 = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
    const result = {pid,status,stdout:utf8.decode(Buffer.concat(output.stdout)),stderr:utf8.decode(Buffer.concat(output.stderr))};
    if (!measure) return result;
    assert.equal(status,0);
    const metrics=JSON.parse(utf8.decode(Buffer.concat(output.metrics)));
    for (const key of ['pid','peakBytes']) assert.ok(Number.isSafeInteger(metrics[key]) && metrics[key]>0);
    assert.ok(Number.isFinite(metrics.ms) && metrics.ms>0 && Number.isInteger(metrics.status));
    return {...result,...metrics};
  } finally {
    clearTimeout(timer);
    clearTimeout(fallback);
    abort.signal.removeEventListener('abort',stop);
  }
}

async function check(cwd, owned, registry) {
  stage = 'runtime identity';
  const env = {
    PATH:process.env.PATH.split(delimiter).filter(isAbsolute).join(delimiter),
    HOME:cwd, TMPDIR:cwd, XDG_CONFIG_HOME:cwd,
    npm_config_registry:registry, BUN_CONFIG_REGISTRY:registry,
  };
  // fork with execArgv:[] drops Bun's command-line flags. Exercise that path
  // with conflicting settings and keep the same protections in its cwd.
  for (const file of ['.env','.env.local']) writeFileSync(join(cwd,file),'FOLIO_RUNTIME_CANARY=unexpected\n');
  writeFileSync(join(cwd,'bunfig.toml'),`env = false\n[install]\nauto = "disable"\nregistry = "${registry}"\n`);
  function runner(runtime) {
    const executable = realpathSync(runtime === 'bun' ? bin : process.execPath);
    const flags = runtime === 'bun' ? ['--no-install','--no-env-file'] : [];
    async function run(args, settings={}, options) {
      assert.ok(owned());
      const result = await launch(executable,[...flags,...args],cwd,{...env,...settings},options);
      assert.ok(owned());
      return result;
    }
    return {runtime,executable,run};
  }
  if (rollback || trial) {
    const runners=[runner('node'),runner('bun')];
    const {runtimeVersions}=await import('../tests/fixtures/runtime-suites.mjs');
    const {environment}=await import('../tests/fixtures/runtime-environment.mjs');
    const versions=await runtimeVersions(runners);
    for (const engine of runners) engine.version=versions[engine.runtime];
    const metadata=environment(cwd,versions,runners);
    const note=name=>{stage=name;};
    const result=rollback
      ? await (await import('../tests/fixtures/runtime-rollback.mjs')).checkRollback(cwd,runners,note)
      : await (await import('../tests/fixtures/runtime-qualification.mjs')).trial(cwd,runners,flag.slice(8),note);
    stage='source changed';
    assert.deepEqual(environment(cwd,versions,runners),metadata);
    return {...result,environment:metadata};
  }
  if (agents) {
    const {checkOperations} = await import('../tests/fixtures/runtime-operations.mjs');
    return checkOperations(cwd,{node:runner('node'),bun:runner('bun')},name => { stage = name; });
  }
  if (workers) {
    const {checkWorkers} = await import('../tests/fixtures/runtime-workers.mjs');
    return checkWorkers(cwd,[runner('node'),runner('bun')],name => { stage = name; });
  }
  if (media) {
    const {checkMedia} = await import('../tests/fixtures/runtime-media.mjs');
    return checkMedia(cwd,[runner('node'),runner('bun')],name => { stage = name; });
  }
  if (remote) {
    const {checkRemote} = await import('../tests/fixtures/runtime-remote.mjs');
    return checkRemote(cwd,[runner('node'),runner('bun')],name => { stage = name; },flag === '--remote-tailscale');
  }
  return checkPilot(runner(bun ? 'bun' : 'node'));
}

async function checkPilot({runtime,executable,run}) {
  const preload = fixture('runtime-preload');
  const cli = ['--import',preload,join(root,'src/cli.mjs'),'studio','ops','describe'];
  const result = await run(cli,{FOLIO_TEST_BLOCK_IMPORTS:'./render.mjs,playwright-core,@napi-rs/canvas'});
  assert.equal(result.status,0);
  const identity = JSON.parse(result.stderr);
  const {version} = identity;
  assert.match(version,/^\d+\.\d+\.\d+$/);
  const expected = pid => ({runtime,version,executable,pid});
  assert.deepEqual(identity,expected(result.pid));
  assert.equal(JSON.parse(result.stdout).version,1);

  stage = 'CLI import guard';
  const blocked = await run(cli,{FOLIO_TEST_BLOCK_IMPORTS:'./studio-cli.mjs'});
  assert.equal(blocked.status,1);
  assert.equal(blocked.stdout,'');
  assert.deepEqual(JSON.parse(blocked.stderr.split('\n')[0]),expected(blocked.pid));
  assert.match(blocked.stderr,/^Unexpected CLI import: \.\/studio-cli\.mjs$/m);

  stage = 'missing dependency';
  const missing = 'folio-absent-'+randomUUID();
  const lookup = await run(['-e',`import('${missing}').catch(e=>{
    if (e.code==='ERR_MODULE_NOT_FOUND' && e.message.includes('${missing}')) console.log('absent');
  })`]);
  assert.equal(lookup.status,0);
  assert.equal(lookup.stdout,'absent\n');

  stage = 'Studio host, child and worker';
  const studio = await run([fixture('runtime-studio')]);
  assert.equal(studio.status,0);
  const {host,child,worker} = JSON.parse(studio.stdout);
  stage = 'Studio host identity';
  assert.deepEqual(host,expected(studio.pid));
  stage = 'child identity';
  assert.ok(Number.isSafeInteger(child.pid) && child.pid > 0 && child.pid !== host.pid);
  assert.deepEqual(child,expected(child.pid));
  stage = 'worker identity';
  assert.deepEqual(worker,child);

  stage = 'five-file pilot';
  const args = bun ? ['test','--timeout','24000','--preload',preload] :
    ['--import',preload,'--test','--test-concurrency=2','--test-reporter=tap'];
  const settings = {FOLIO_TEST_RUNTIME:runtime,FOLIO_TEST_VERSION:version,FOLIO_TEST_EXECUTABLE:executable};
  const {status,stdout,stderr} = await run([...args,...pilot],settings,{timeout:60000});
  assert.equal(status,0);
  const output = stdout+'\n'+stderr;
  assert.match(output,/^(?:# )?Folio pilot runtime confirmed$/m);
  if (bun) {
    assert.match(output,/^ 40 pass\n 0 fail\nRan 40 tests across 5 files\./m);
  } else {
    assert.match(output,/^# tests 40\n# suites 0\n# pass 40\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0$/m);
  }
  // A matching total alone could hide the loss of a fault-injection test.
  const passes = output.split('\n').filter(line => /^(?:ok \d+ - |\(pass\) )/.test(line));
  assert.equal(passes.length,40);
  for (const name of ['recheck a torn read','a cleanup error after publication','failure at the publication link']) {
    assert.ok(passes.some(line => line.includes(name)));
  }
  return {runtime,version,roles:['cli','host','child','worker'],tests:40,blockedImport:true};
}

async function main() {
  let registryRequests = 0;
  const server = createServer((request,response) => {
    registryRequests++;
    response.writeHead(404).end();
    abort.abort('unexpected registry access');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const cwd = mkdtempSync(join(realpathSync(tmpdir()),'folio-runtime-'));
    const owned = watchStudioFolders(cwd);
    let result;
    try {
      result = await check(cwd,owned,'http://127.0.0.1:'+server.address().port);
      stage = 'unexpected installation';
      for (const path of ['node_modules','bun.lock','bun.lockb','package-lock.json','package.json']) {
        assert.ok(!existsSync(join(cwd,path)));
      }
    } finally {
      const previous = stage;
      stage = 'temporary cleanup';
      assert.ok(owned() && realpathSync(cwd) === cwd);
      rmSync(cwd,{recursive:true});
      stage = previous;
    }
    return {...result,registryRequests};
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

try {
  const report = await main();
  abort.signal.throwIfAborted();
  console.log(JSON.stringify(report));
} catch {
  const failure = stage === 'temporary cleanup' ? stage : abort.signal.reason ?? stage;
  console.error('Runtime check failed during '+failure+'.');
  process.exitCode = 1;
}
