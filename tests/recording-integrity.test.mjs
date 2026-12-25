import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest, write} from '../src/common.mjs';
import {voiceSession, wav} from '../src/speech.mjs';

function tone(rate,hz) {
  const samples=Buffer.alloc(rate/5);
  for(let i=0;i<samples.length/2;i++)samples.writeInt16LE(Math.round(4000*Math.sin(i*2*Math.PI*hz/rate)),2*i);
  return wav(samples,rate);
}

function fixture(t,rate) {
  const dir=mkdtempSync(join(tmpdir(),'folio-recording-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cache=join(dir,'voice'),take=join(dir,'demo','mark');
  mkdirSync(join(dir,'demo'));
  const input=tone(rate,440);
  writeFileSync(take+'.wav',input);
  const session=voiceSession({cache,recordings:dir});
  const cue=()=>session.cue({id:'demo'},{id:'mark',voice:'Here.'});
  return {cache,take,input,cue};
}

function observeFFmpeg(t,after) {
  const exec=childProcess.execFileSync;
  t.mock.method(childProcess,'execFileSync',(cmd,...args)=>{
    const result=exec(cmd,...args);
    if(cmd==='ffmpeg')after();
    return result;
  });
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});
}

for(const rate of [24000,48000])test('07-C · a cached conversion cannot replace the supplied '+rate+' Hz recording',async t=>{
  const {cache,input,cue}=fixture(t,rate);
  let calls=0;
  observeFFmpeg(t,()=>calls++);
  const first=await cue();
  const old=join(cache,digest(input,'pcm-24k-mono')+'.wav'),other=tone(24000,660);
  writeFileSync(old,other);
  const second=await cue();
  assert.equal(second.bytes.length,4800);
  assert.ok(second.bytes.equals(first.bytes));
  if(rate===24000)assert.deepEqual(wav(second.bytes),input);
  assert.deepEqual(second.spans,[{start:0,end:.1,text:'Here.'}]);
  assert.equal(calls,rate===24000?0:2);
  assert.deepEqual(readFileSync(old),other);
  assert.equal(readdirSync(cache).length,1);
});

test('07-C · timing data cannot supply audio bytes',async t=>{
  const {take,cue}=fixture(t,24000);
  write(take+'.json',{spans:[{text:'Here.',start:0,end:.1}],bytes:[]});
  await assert.rejects(cue(),/timing.*bytes/i);
});

test('07-C · a failed conversion clears its temporary file and can be retried',async t=>{
  const {cache,take,cue,input}=fixture(t,48000);
  writeFileSync(take+'.wav','incomplete');
  await assert.rejects(cue(),/ffmpeg failed/);
  assert.deepEqual(readdirSync(cache),[]);
  writeFileSync(take+'.wav',input);
  assert.equal((await cue()).bytes.length,4800);
  assert.deepEqual(readdirSync(cache),[]);
});

test('07-C · conversion cannot adopt or remove a replacement file',async t=>{
  const {cache,cue}=fixture(t,48000);
  const other=tone(24000,660);
  let path;
  observeFFmpeg(t,()=>{
    path=join(cache,readdirSync(cache)[0]);
    renameSync(path,path+'.moved');
    writeFileSync(path,other);
  });
  await assert.rejects(cue(),/conversion.*changed/i);
  assert.deepEqual(readFileSync(path),other);
});
