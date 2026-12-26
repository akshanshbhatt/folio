// Disposable proposal evidence. The Node driver times both CLIs from outside.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {lstatSync, mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {ROOT, digest} from '../../src/common.mjs';
import {inspectBundle} from '../../src/integrity.mjs';
import {stamp} from '../../src/project-file.mjs';
import {changeStudio, initStudio, stages, studioContext} from '../../src/studio.mjs';
import {searchStudio} from '../../src/studio-queries.mjs';

const run = promisify(execFile);
const video = 'video-1';
const elapsed = start => +(performance.now() - start).toFixed(3);
const order = i => i % 2 ? ['bun','node'] : ['node','bun'];

// Loaded by each runtime via -e. Keep hashing and output outside the timer.
export function batch(n) {
  const root = join(process.cwd(),'Workshop');
  const checks = {}, samples = {};
  const tasks = {
    context:() => studioContext(root,video,'script'),
    scoped:() => searchStudio(root,'axle',video),
    global:() => searchStudio(root,'axle'),
  };
  for (let i=-2; i<n; i++) {
    for (const [name,read] of Object.entries(tasks)) {
      const start = performance.now();
      const result = read();
      const ms = elapsed(start);
      if (name === 'context') assert.equal(result.assignment.base,1);
      else assert.equal(result.results.length,name === 'scoped' ? 1 : 300);
      const hash = digest(result);
      checks[name] ??= hash;
      assert.equal(hash,checks[name]);
      if (i >= 0) (samples[name] ??= []).push(ms);
    }
  }
  console.log(JSON.stringify({bun:!!process.versions.bun,checks,samples}));
}

function stats(samplesMs) {
  const sorted = samplesMs.toSorted((a,b) => a-b), n = sorted.length;
  const medianMs = (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2;
  return {samplesMs,medianMs,p95Ms:sorted[Math.ceil(n*0.95)-1]};
}

let stage = 'Usage: node docs/specs/10-measure.mjs [--quick]';
let interrupted = false;
async function measure(dir,quick) {
  const root = join(dir,'Workshop');
  const cli = join(ROOT,'src/cli.mjs');
  const results = {node:{},bun:{}};
  const versions = {node:process.versions.node};
  const env = {PATH:process.env.PATH,HOME:dir,TMPDIR:dir};
  async function launch(rt,args) {
    if (interrupted) throw Error();
    const flags = rt === 'bun' ? ['--no-env-file','--no-install'] : [];
    const exe = rt === 'bun' ? 'bun' : process.execPath;
    const start = performance.now();
    const {stdout,stderr} = await run(exe,[...flags,...args],{cwd:dir,env,timeout:120000});
    const ms = elapsed(start);
    assert.equal(stderr,'');
    return {stdout,ms};
  }

  stage = 'Check the local Bun installation.';
  versions.bun = (await launch('bun',['-e','console.log(process.versions.bun)'])).stdout.trim();
  assert.match(versions.bun,/^\d+\.\d+\.\d+/);
  stage = 'Check temporary storage and the Workshop fixture.';
  initStudio(root);
  const targets = [...stages.map(s => s.id), ...[1,2,3,4].map(i => 'scene/shot-'+i)];
  for (let i=1; i<=300; i++) {
    if (interrupted) throw Error();
    const id = 'video-'+i;
    await changeStudio(root,{action:'add',data:{id,title:'Workshop '+i,format:'hd'}});
    for (const target of targets) {
      const text = target === 'script' ? 'Name the axle.' : 'Check the diagram.';
      await changeStudio(root,{action:'save',video:id,target,base:0,outputs:{text}});
    }
  }

  stage = 'Fresh CLI read failed or output differed.';
  const expected = {};
  for (let i=-3; i<(quick ? 1 : 100); i++) {
    for (const [name,args] of Object.entries({
      cliContext:['context',root,video,'--target','script'],
      cliRead:['ops',root,'read',video,'script'],
    })) {
      for (const rt of order(i)) {
        const {stdout,ms} = await launch(rt,[cli,'studio',...args]);
        const json = JSON.parse(stdout);
        assert.equal(json.assignment?.base ?? json.base,1);
        expected[name] ??= stdout;
        assert.equal(stdout,expected[name]);
        if (i >= 0) (results[rt][name] ??= []).push(ms);
      }
    }
  }

  stage = 'In-process read failed or output differed.';
  const code = `import(${JSON.stringify(import.meta.url)}).then(m => m.batch(${quick ? 1 : 25}))`;
  for (let i=0; i<(quick ? 1 : 4); i++) {
    for (const rt of order(i)) {
      const {bun,checks,samples} = JSON.parse((await launch(rt,['-e',code])).stdout);
      assert.equal(bun,rt === 'bun');
      expected.batch ??= checks;
      assert.deepEqual(checks,expected.batch);
      for (const [name,times] of Object.entries(samples)) (results[rt][name] ??= []).push(...times);
    }
  }

  stage = 'Proof failed. Check FFmpeg, the recorded take, movie bytes and reuse.';
  const {verifyMovie} = await import('../../src/render.mjs');
  for (let i=0; i<(quick ? 1 : 6); i++) {
    for (const rt of order(i)) {
      const out = join(dir,rt+i), cache = out+'-cache';
      let original;
      for (const name of ['render','reuse']) {
        const {stdout,ms} = await launch(rt,[cli,'proof','rolling-wheel','--shot','fixed-axle',
          '--recordings',join(ROOT,'channels/starter/reference-takes'),'--subs','both','--quiet',
          '--out',out,'--cache',cache]);
        const bundle = stdout.trim(), revision = basename(bundle);
        assert.match(revision,/^[a-f0-9]{20}$/);
        assert.equal(bundle,join(out,'shot-proofs','fixed-axle','rolling-wheel','review',revision));
        const film = join(bundle,'film.mp4');
        const qc = inspectBundle(bundle,{revision,profile:'review',narration:'recorded',subtitleMode:'both'});
        assert.ok(verifyMovie(film,qc).fullDecode);
        const hash = stamp(film).sha256;
        expected.film ??= hash;
        assert.equal(hash,expected.film);
        const {dev,ino,mtimeNs,ctimeNs} = lstatSync(film,{bigint:true});
        const identity = [film,dev,ino,mtimeNs,ctimeNs];
        original ??= identity;
        assert.deepEqual(identity,original);
        (results[rt][name] ??= []).push(ms);
      }
    }
  }
  for (const row of Object.values(results)) {
    for (const key of Object.keys(row)) row[key] = stats(row[key]);
  }
  return {quick,versions,platform:process.platform,arch:process.arch,results};
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    assert.ok(!process.versions.bun && (!args.length || (args.length === 1 && args[0] === '--quick')));
    for (const signal of ['SIGINT','SIGTERM']) process.on(signal,() => { interrupted = true; });
    stage = 'Check temporary storage.';
    const dir = mkdtempSync(join(realpathSync(tmpdir()),'folio-runtimes-'));
    let report;
    try { report = await measure(dir,args.length === 1); }
    finally {
      try { rmSync(dir,{recursive:true,force:true}); }
      catch { stage = 'Temporary cleanup failed. Inspect the disposable project.'; throw Error(); }
    }
    if (interrupted) throw Error();
    console.log(JSON.stringify(report));
  } catch {
    console.error(interrupted ? 'Interrupted. Discard incomplete samples.' : stage);
    process.exitCode = 1;
  }
}
