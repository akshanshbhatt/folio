import assert from 'node:assert/strict';
import fs, {mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {json} from '../src/common.mjs';
import {traceProduction} from '../src/studio-trace.mjs';

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(),'folio-trace-')));
  t.after(() => rmSync(base,{recursive:true,force:true}));
  const root = join(base,'project'), dir = join(base,'logs');
  mkdirSync(root);
  mkdirSync(dir);
  return {operation:'render',root,dir};
}

const film = {frames:24,bytes:400};
function reuse({onProgress,onMetrics}) {
  onProgress({phase:'checking-cache',message:'Private prompt'});
  for (let i=0;i<800;i++) onProgress({phase:'shots',unit:'shots',completed:i,total:800});
  onProgress({phase:'registering'});
  onMetrics({...film,token:'Private token'});
  return {file:'Private path'};
}

test('07-E · group progress on a verified hit and keep production details out of the file', async t => {
  const spec = fixture(t);
  const probe = t.mock.fn();
  const {result,trace} = await traceProduction(spec,reuse,probe);
  assert.equal(result.file,'Private path');
  assert.equal(probe.mock.callCount(),0);
  assert.equal(trace.status,'complete');
  const file = join(spec.dir,`folio-${trace.id}.json`);
  assert.equal(statSync(file).mode & 0o077,0);
  const data = json(file);
  assert.deepEqual([data.cache,data.queueDelayMs,data.concurrency],['hit',0,1]);
  assert.deepEqual(data.spans.map(s=>s.phase),['checking-cache','shots','registering']);
  assert.equal(data.spans[1].completed,799);
  for (const span of data.spans) {
    assert.equal(span.parent,data.id);
    assert.ok(span.durationMs>=0 && span.durationMs<=data.durationMs);
  }
  assert.doesNotMatch(JSON.stringify([data,trace]),/Private|project|prompt|token|[/]/i);
});

test('07-E · cap spans and discard unknown fields without missing a late assembly',async t=>{
  const spec = fixture(t);
  const {trace} = await traceProduction(spec,({onProgress,onMetrics})=>{
    onProgress({phase:'checking-cache'});
    onProgress({phase:'Private phase',completed:'Private count'});
    for (let i=0;i<1000;i++) onProgress({phase:i%2?'drawing':'shots',unit:'Private'});
    onProgress({phase:'assembling'});
    onMetrics(film);
  });
  const data = json(join(spec.dir,`folio-${trace.id}.json`));
  assert.deepEqual([trace.status,data.status,data.cache,data.spans.length],['incomplete','incomplete','miss',256]);
  assert.doesNotMatch(JSON.stringify(data),/Private/);
});

test('07-E · missing, linked, project and replaced destinations never receive a trace', async t => {
  const spec = fixture(t);
  const link = spec.dir+'-link', file = spec.dir+'-file';
  symlinkSync(spec.dir,link);
  writeFileSync(file,'original');
  for (const dir of [spec.root,link,file,spec.dir+'-missing',spec.dir]) {
    const run = t.mock.fn(hooks=>{
      if (dir===spec.dir) {
        renameSync(dir,dir+'-old');
        mkdirSync(dir);
      }
      return reuse(hooks);
    });
    const {result,trace} = await traceProduction({...spec,dir},run);
    assert.equal(run.mock.callCount(),1);
    assert.deepEqual([result.file,trace.status,trace.saved],['Private path','incomplete',false]);
  }
  for (const dir of [spec.root,spec.dir,spec.dir+'-old']) assert.deepEqual(readdirSync(dir),[]);
  assert.equal(fs.readFileSync(file,'utf8'),'original');
});

test('07-E · failed publication preserves the production error and cleans only the temporary file',async t=>{
  const spec = fixture(t);
  const failure = Error('Private worker error');
  const run = t.mock.fn(()=>{ throw failure; });
  const fault = t.mock.method(fs,'linkSync',(_from,to)=>{
    writeFileSync(to,'other writer');
    throw Object.assign(Error('Private storage path'),{code:'EEXIST'});
  });
  syncBuiltinESMExports();
  try {
    const {trace,error} = await traceProduction(spec,run);
    assert.equal(error,failure);
    assert.equal(run.mock.callCount(),1);
    assert.deepEqual([trace.status,trace.saved],['incomplete',false]);
    assert.doesNotMatch(JSON.stringify(trace),/Private/);
    assert.deepEqual(readdirSync(spec.dir),[`folio-${trace.id}.json`]);
    assert.equal(fs.readFileSync(join(spec.dir,`folio-${trace.id}.json`),'utf8'),'other writer');
  } finally { fault.mock.restore(); syncBuiltinESMExports(); }
});

test('07-E · only requested browser capabilities affect coverage after production', async t => {
  const spec = {...fixture(t),browser:true};
  const supported = {frameCallback:true,playbackQuality:true,h264:true,aac:true};
  for (const [browser,flags] of [['capabilities-only',supported],['partial',{...supported,aac:false}],['unavailable',null]]) {
    let produced = false;
    const {trace,result} = await traceProduction(spec,hooks=>{
      produced = true;
      return reuse(hooks);
    },async()=>{
      if (!produced || !flags) throw Error('Private launch error');
      return {...flags,agent:'Private browser'};
    });
    const data = json(join(spec.dir,`folio-${trace.id}.json`));
    assert.equal(result.file,'Private path');
    assert.deepEqual([trace.browser,data.browser,data.capabilities],[browser,browser,flags]);
    assert.equal(trace.status,flags?.aac?'complete':'incomplete');
    assert.doesNotMatch(JSON.stringify([trace,data]),/Private/);
  }
});

test('07-E · a partial write after a successful operation cannot change its result',async t=>{
  const spec = fixture(t);
  const run = t.mock.fn(reuse);
  const write = fs.writeFileSync;
  const fault = t.mock.method(fs,'writeFileSync',(fd,contents)=>{
    write(fd,contents.slice(0,20));
    throw Object.assign(Error('Private path'),{code:'ENOSPC'});
  });
  syncBuiltinESMExports();
  try {
    const {trace,result} = await traceProduction(spec,run);
    assert.equal(run.mock.callCount(),1);
    assert.equal(fault.mock.callCount(),1);
    assert.equal(result.file,'Private path');
    assert.deepEqual([trace.status,trace.saved,trace.issues],['incomplete',false,['trace-storage']]);
    assert.deepEqual(readdirSync(spec.dir),[]);
  } finally { fault.mock.restore(); syncBuiltinESMExports(); }
});

test('07-E · report a lost publication even if the link call succeeded',async t=>{
  const spec = fixture(t);
  const link = fs.linkSync;
  const fault = t.mock.method(fs,'linkSync',(from,to)=>{
    link(from,to);
    fs.unlinkSync(to);
    writeFileSync(to,'replacement');
  });
  syncBuiltinESMExports();
  try {
    const {trace,result} = await traceProduction(spec,reuse);
    assert.deepEqual([result.file,trace.status,trace.saved],['Private path','incomplete',false]);
    assert.equal(fs.readFileSync(join(spec.dir,`folio-${trace.id}.json`),'utf8'),'replacement');
  } finally { fault.mock.restore(); syncBuiltinESMExports(); }
});
