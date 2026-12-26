import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {assignment} from './fixtures/runtime-assignment.mjs';

function project(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-assignment-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(join(dir,'samples'));
  return join(dir,'samples');
}

// Run real commands. Substitute deterministic counters for timings, since
// the test suite should make the same decision regardless of machine load.
function probe(dir,runtime='node',edit=()=>{}) {
  const executable = realpathSync(runtime==='node' ? process.execPath : process.env.FOLIO_BUN_BIN);
  const flags = runtime==='node' ? [] : ['--no-install','--no-env-file'];
  // A runtime may create platform caches in its isolated home.
  const env = {PATH:process.env.PATH,HOME:dirname(dir),TMPDIR:dirname(dir)};
  const version = runtime==='node' ? process.versions.node :
    spawnSync(executable,[...flags,'--version'],{cwd:dir,env,encoding:'utf8'}).stdout.trim();
  const calls = [];
  return {executable,runtime,version,calls,async run(args,settings,options) {
    assert.equal(options.measure,true);
    const result = spawnSync(executable,[...flags,...args],{cwd:dir,env:{...env,...settings},encoding:'utf8',timeout:10000});
    assert.equal(result.status,0);
    calls.push(args);
    const observation = {...result,ms:calls.length,peakBytes:1000-calls.length};
    edit(observation,calls.length,args);
    return observation;
  }};
}

test('10-H · time the six-command assignment separately from the equivalent grouped Node reads',async t=>{
  const dir = project(t), runner = probe(dir);
  const report = await assignment(dir,runner,0);
  const commands = runner.calls.map(args=>args.includes('studio') ? args[4]==='ops' ? args[6] : args[4] : 'batch');
  assert.deepEqual(commands,['context','list','read','batch','plan','apply','apply']);
  assert.deepEqual(runner.calls[5],runner.calls[6]);
  assert.equal(report.context.ms,1);
  assert.deepEqual([report.list.ms,report.plan.ms,report.save.ms,report.replay.ms],[2,5,6,7]);
  assert.equal(report.read.ms,3);
  assert.equal(report.individual.ms,6);
  assert.equal(report.batch.ms,4);
  assert.equal(report.assignment.ms,24);
  assert.equal(report.assignment.peakBytes,999);
  assert.equal(report.batch.peakBytes,996);
  assert.equal(report.individual.bytes,report.batch.bytes);
  assert.ok(report.assignment.bytes > report.individual.bytes);
  assert.doesNotMatch(JSON.stringify(report),/gears|axle|PRIVATE|\//i);
  assert.deepEqual(readdirSync(dir),[]);
  const rotated = probe(dir);
  const next = await assignment(dir,rotated,1);
  assert.equal(next.batch.ms,1);
  assert.equal(next.context.ms,2);
  assert.equal(next.assignment.bytes,report.assignment.bytes);
  assert.deepEqual(readdirSync(dir),[]);
});

test('10-H · reject a mismatched batch, missing peak, wrong engine or changed replay without publishing data',async t=>{
  const dir = project(t);
  for (const [at,change] of [
    [4,result=>{result.stdout+='PRIVATE';}],
    [2,result=>{delete result.peakBytes;}],
    [1,result=>{result.stderr=result.stderr.replace('"node"','"bun"');}],
    [7,(_result,args)=>writeFileSync(join(args[5],'unexpected'),'PRIVATE')],
    [7,result=>{result.stdout=result.stdout.replace('true','false');}],
  ]) {
    let injected = false;
    const runner = probe(dir,'node',(result,n,args)=>{
      if (n===at) { injected=true; change(result,args); }
    });
    await assert.rejects(assignment(dir,runner,0),error=>!String(error).includes('PRIVATE'));
    assert.ok(injected);
    assert.deepEqual(readdirSync(dir),[]);
  }
});

test('10-H · Bun completes the same assignment with equal reply lengths and no Node batch', {
  skip:!process.env.FOLIO_BUN_BIN && 'Set FOLIO_BUN_BIN to the candidate executable',
},async t=>{
  const dir = project(t);
  const node = await assignment(dir,probe(dir),0);
  const runner = probe(dir,'bun');
  const bun = await assignment(dir,runner,0);
  assert.equal(runner.calls.length,6);
  assert.equal(bun.assignment.ms,21);
  assert.equal(bun.batch,undefined);
  for (const name of ['context','read','individual','assignment']) assert.equal(bun[name].bytes,node[name].bytes);
  assert.deepEqual(readdirSync(dir),[]);
});
