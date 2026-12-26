// Run with Node from a trusted checkout. Only the selected engine runs the
// probes. Never relay child logs, filesystem paths or partial results.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {delimiter, isAbsolute, join} from 'node:path';
import {watchStudioFolders} from '../src/studio-cuts.mjs';

const root = join(import.meta.dirname,'..');
const fixture = name => join(root,'tests/fixtures',name+'.mjs');
const pilot = ['studio-operation-races','studio-operations','studio-traversal-scope','review-playback','review-stream']
  .map(name => join(root,'tests',name+'.test.mjs'));
const [flag,bin,...extra] = process.argv.slice(2);
const bun = flag === '--bun';
if (process.versions.bun || process.platform === 'win32' || extra.length ||
    !(bun ? bin && isAbsolute(bin) : flag === '--node' && bin === undefined)) {
  console.error('Usage on POSIX: node tools/check-runtime.mjs --node | --bun /absolute/path/to/bun');
  process.exit(1);
}

const runtime = bun ? 'bun' : 'node';
let stage = 'setup';
const abort = new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => abort.abort('interruption'));

async function launch(executable, args, cwd, env, timeout) {
  abort.signal.throwIfAborted();
  const flags = bun ? ['--no-install','--no-env-file'] : [];
  const child = spawn(executable,[...flags,...args],{cwd,env,detached:true,stdio:['ignore','pipe','pipe']});
  const {pid} = child;
  // Own one POSIX group per command, including any fork and FFmpeg children.
  let stopped = false;
  function stop() {
    if (stopped || !pid) return;
    stopped = true;
    try { process.kill(-pid,'SIGKILL'); } catch { /* already closed */ }
  }
  const timer = setTimeout(stop,timeout);
  abort.signal.addEventListener('abort',stop);
  const output = {stdout:'',stderr:''};
  for (const key of Object.keys(output)) {
    child[key].setEncoding('utf8').on('data', text => {
      if (output[key].length + text.length > 1024*1024) stop();
      if (!stopped) output[key] += text;
    });
  }
  try {
    const [status] = await once(child,'close');
    assert.ok(!stopped && status !== null);
    return {...output,pid,status};
  } finally {
    clearTimeout(timer);
    abort.signal.removeEventListener('abort',stop);
  }
}

async function check(cwd, owned, registry) {
  stage = 'runtime identity';
  const executable = realpathSync(bun ? bin : process.execPath);
  const env = {
    PATH:process.env.PATH.split(delimiter).filter(isAbsolute).join(delimiter),
    HOME:cwd, TMPDIR:cwd, XDG_CONFIG_HOME:cwd,
    npm_config_registry:registry, BUN_CONFIG_REGISTRY:registry,
  };
  // fork with execArgv:[] drops Bun's command-line flags. Exercise that path
  // with conflicting settings and keep the same protections in its cwd.
  for (const file of ['.env','.env.local']) writeFileSync(join(cwd,file),'FOLIO_RUNTIME_CANARY=unexpected\n');
  writeFileSync(join(cwd,'bunfig.toml'),`env = false\n[install]\nauto = "disable"\nregistry = "${registry}"\n`);
  async function run(args, settings={}, timeout=15000) {
    assert.ok(owned());
    const result = await launch(executable,args,cwd,{...env,...settings},timeout);
    assert.ok(owned());
    return result;
  }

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
  const {status,stdout,stderr} = await run([...args,...pilot],settings,60000);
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
  stage = 'unexpected installation';
  for (const path of ['node_modules','bun.lock','bun.lockb','package-lock.json','package.json']) {
    assert.ok(!existsSync(join(cwd,path)));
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
