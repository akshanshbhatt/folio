import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {closeSync,cpSync,mkdirSync,mkdtempSync,openSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ROOT} from '../src/common.mjs';
import {proofs} from './fixtures/runtime-proofs.mjs';

function folder(t) {
  const dir=mkdtempSync(join(tmpdir(),'folio proof trials '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('10-H · a substitution cannot supply proof timings and leaves no sample',async t=>{
  const dir=folder(t);
  const run=async()=>({status:0,pid:1,stderr:'{}',stdout:'PRIVATE',ms:1,peakBytes:2});
  await assert.rejects(proofs(dir,{run,runtime:'node',executable:process.execPath,version:process.versions.node}));
  assert.deepEqual(readdirSync(dir),[]);
});

function measure(cwd,args) {
  // Bun's spawnSync lacks output[3]. Pass the same fourth descriptor to
  // the supervisor under either runner and read its receipt separately.
  const report=join(cwd,'report');
  const fd=openSync(report,'w');
  try {
    const {status,stdout,stderr}=spawnSync('python3',['-I','-S',...args],{
      cwd,encoding:'utf8',stdio:['ignore','pipe','pipe',fd],env:{PATH:process.env.PATH,HOME:cwd},timeout:5000});
    return {status,stdout,stderr,report:readFileSync(report,'utf8')};
  } finally { closeSync(fd); }
}

for(const mode of ['leaf','tree'])test('10-H · the external clock reports the real process ID and preserves the exit code for '+mode,
  {skip:process.platform==='win32'},t=>{
    const dir=folder(t);
    const child=measure(dir,[join(ROOT,'tests/fixtures/runtime-meter.py'),mode,process.execPath,
      '-e','console.log(process.pid);setTimeout(()=>process.exit(7),100)']);
    assert.equal(child.status,0,child.stderr);
    const {pid,status,ms,peakBytes}=JSON.parse(child.report);
    assert.equal(pid,Number(child.stdout));
    assert.equal(status,7);
    assert.ok(ms>=100&&peakBytes>0);
  });

test('10-H · refuse a meter with no root sample or missing required children',{skip:process.platform==='win32'},t=>{
  const cwd=folder(t), meter=join(ROOT,'tests/fixtures/runtime-meter.py');
  for (const mode of ['tree','family']) {
    const args=[meter,mode,process.execPath,'-e','setTimeout(()=>{},200)'];
    // Simulate a process list that completes successfully but omits the root.
    if(mode==='tree') args.unshift('-c',`
import runpy, subprocess, sys
subprocess.check_output = lambda *args, **kwargs: b''
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0],run_name='__main__')
`);
    const child=measure(cwd,args);
    assert.equal(child.status,1);
    assert.equal(child.report,'');
  }
});

test('10-H · timeout stops a detached child and preserves its unrelated neighbor',{skip:process.platform==='win32'}, async t=>{
  const cwd=folder(t);
  // Exercise the same launch implementation without running a timed suite.
  const source=readFileSync(join(ROOT,'tools/check-runtime.mjs'),'utf8');
  const head=source.slice(0,source.indexOf('async function check('));
  cpSync(join(ROOT,'tests/fixtures/runtime-meter.py'),join(cwd,'tests/fixtures/runtime-meter.py'));
  symlinkSync(join(ROOT,'src'),join(cwd,'src'));
  const entry=join(cwd,'tools','probe.mjs');
  const detached=`
    const fs=require('node:fs');
    process.on('SIGTERM',()=>{});
    fs.writeFileSync('pid',String(process.pid));
    const pulse=setInterval(()=>{
      if(!fs.existsSync('active'))return clearInterval(pulse);
      fs.appendFileSync('beats','.');
    },20);
    setTimeout(()=>process.exit(0),10000).unref();
  `;
  const relay=`
    require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(detached)}],
      {detached:true,stdio:'ignore'}).unref();
    setTimeout(()=>{},10000);
  `;
  const workload=`
    require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(relay)}],
      {detached:true,stdio:'inherit'}).unref();
    setTimeout(()=>{},10000);
  `;
  writeFileSync(join(cwd,'active'),'');
  mkdirSync(join(cwd,'tools'));
  writeFileSync(entry,head+`
    await assert.rejects(launch(process.execPath,['-e',${JSON.stringify(workload)}],process.cwd(),
      {PATH:process.env.PATH},{measure:'tree',timeout:1500}));
  `);
  const neighbor=spawn(process.execPath,['-e','setTimeout(()=>{},20000)'],{cwd,detached:true,stdio:'ignore'});
  try {
    const child=spawnSync(process.versions.bun?'node':process.execPath,[entry,'--trial-proofs',process.execPath],{cwd,encoding:'utf8',timeout:12000});
    assert.equal(child.status,0,child.stderr);
    const pid=Number(readFileSync(join(cwd,'pid')));
    assert.ok(pid>0 && pid!==neighbor.pid);
    const pulses=()=>readFileSync(join(cwd,'beats')).length;
    const first=pulses();
    assert.ok(first>0);
    await new Promise(resolve=>setTimeout(resolve,200));
    assert.equal(pulses(),first);
    // A stopped process could also cease writing while retaining resources.
    const {stdout}=spawnSync('/bin/ps',['-p',String(pid),'-o','stat='],{encoding:'utf8'});
    assert.match(stdout.trim(),/^(?:Z.*)?$/);
    assert.doesNotThrow(()=>process.kill(neighbor.pid,0));
  } finally {
    rmSync(join(cwd,'active'),{force:true});
    neighbor.kill('SIGKILL');
  }
});

test('10-H · real descendants qualify a tree sample',{skip:process.platform==='win32'},t=>{
  const cwd=folder(t);
  const script=`
    const {status}=require('node:child_process').spawnSync(process.execPath,['-e','setTimeout(()=>{},250)']);
    process.exit(status===0?7:1);
  `;
  const child=measure(cwd,[join(ROOT,'tests/fixtures/runtime-meter.py'),'family',process.execPath,'-e',script]);
  assert.equal(child.status,0,child.stderr);
  const {status,ms,peakBytes}=JSON.parse(child.report);
  assert.equal(status,7);
  assert.ok(ms>=250&&peakBytes>0);
});
