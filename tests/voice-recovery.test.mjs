import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ROOT,digest,write} from '../src/common.mjs';
import {voiceSession,wav} from '../src/speech.mjs';
import {traceProduction} from '../src/studio-trace.mjs';
import {executionTrace} from '../src/execution-trace.mjs';

const token = /--approve-voice ([0-9a-f]{64})/;
const spec = {name:'test',speed:1,lang:'en'};
const shot = {id:'step',voice:'A private passage.'};
const episode = {id:'demo',shots:[shot]};

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'folio-voice-recovery-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cache=join(dir,'voice'),workerConfig=join(dir,'worker.json'),mode=join(dir,'mode');
  const worker=join(dir,'Fake service.mjs'),log=join(dir,'log'),take=join(dir,'take.wav');
  writeFileSync(take,wav(Buffer.alloc(24000,7)));
  write(mode,'ok');
  const config={command:[process.execPath,worker,dir,'unchanged arg'],version:'1'};
  write(worker,[
    "import {appendFileSync,copyFileSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs';",
    "import {createInterface} from 'node:readline';",
    "const root=process.argv[2]+'/', record=event=>appendFileSync(root+'log',event+'\\n');",
    "if(process.argv[3]!=='unchanged arg')process.exit(2);",
    "record('start');",
    "for await(const line of createInterface({input:process.stdin})){",
    " const request=JSON.parse(line), mode=readFileSync(root+'mode','utf8');",
    " if(Object.keys(request).some(k=>!['text','voice','speed','lang','output'].includes(k)))process.exit(3);",
    " const {output}=request;",
    " if(mode==='refuse'){console.error('private stderr');console.log(JSON.stringify({ok:false,outcome:'not_sent',error:'private details'}));continue;}",
    " record('admitted');",
    " if(mode==='flood'){process.stdout.write('x'.repeat(128*1024));continue;}",
    " if(mode==='two'){process.stdout.write('{}\\n{}\\n');continue;}",
    " if(mode==='contradiction'){copyFileSync(root+'take.wav',output);console.log(JSON.stringify({ok:true,outcome:'unknown'}));continue;}",
    " if(mode==='drop')process.exit(1);",
    " if(mode==='split'){",
    "   copyFileSync(root+'take.wav',output);",
    "   const reply=JSON.stringify({ok:true});process.stdout.write(reply.slice(0,1));",
    "   await new Promise(r=>setTimeout(r,15));console.log(reply.slice(1));continue;",
    " }",
    " if(mode==='hang'){console.error('private stderr');await new Promise(r=>process.stdin.on('end',r));break;}",
    " if(mode==='timeout'){console.log(JSON.stringify({ok:false,outcome:'unknown',error:'private details'}));continue;}",
    " if(mode==='replace')writeFileSync(root+'voice/'+readFileSync(root+'key','utf8'),'replacement');",
    " if(mode==='conflict'){copyFileSync(root+'take.wav',output);console.log(JSON.stringify({ok:false,outcome:'not_sent'}));continue;}",
    " if(mode==='invalid'){console.log('private details');continue;}",
    " if(mode==='link')symlinkSync(root+'take.wav',output);",
    " else if(mode==='short')writeFileSync(output,readFileSync(root+'take.wav').subarray(0,48));",
    " else if(mode==='alignment'){const data=readFileSync(root+'take.wav');data.writeUInt16LE(0,32);writeFileSync(output,data);}",
    " else if(mode==='trailing'){const data=Buffer.concat([readFileSync(root+'take.wav'),Buffer.alloc(4)]);data.writeUInt32LE(data.length-8,4);writeFileSync(output,data);}",
    " else copyFileSync(root+'take.wav',output);",
    " console.log(JSON.stringify({ok:true}));",
    "}"
  ].join('\n'));
  write(workerConfig,config);
  const key=digest(digest(config.command,config.version,null),shot.voice,spec);
  const file=join(cache,key+'.wav');
  write(join(dir,'key'),key+'.wav.json');
  const settings={cache,brand:{voice:spec},workerConfig};
  async function run(approveVoice,extra={},e=episode) {
    const session=voiceSession({...settings,approveVoice,...extra});
    try {return await session.cue(e,e.shots[0]);}
    finally {session.close();}
  }
  async function review(previous,extra,e) {
    let value;
    await assert.rejects(run(previous,extra,e),err=>{
      assert.doesNotMatch(err.message,/private/i);
      assert.match(err.message,token);
      value=err.message.match(token)[1];
      return true;
    });
    return value;
  }
  const events=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n'):[];
  return {dir,settings,cache,workerConfig,config,file,take,mode,events,run,review};
}

async function observeVoice(f,run) {
  const dir=join(f.dir,'traces'),root=join(f.dir,'project');
  mkdirSync(dir,{recursive:true});
  mkdirSync(root,{recursive:true});
  const {trace,error}=await traceProduction({operation:'render',root,dir},run);
  assert.equal(trace.saved,true);
  const source=readFileSync(join(dir,'folio-'+trace.id+'.json'),'utf8');
  assert.doesNotMatch(source,/private|unchanged arg|worker\.json|take\.wav|approve-voice/i);
  assert.ok(!source.includes(f.dir));
  return {error,...JSON.parse(source)};
}

test('07-E · voice timing separates a warm worker from reuse without publishing private text',async t=>{
  const f=fixture(t),script={...episode,shots:[{...shot,voice:'A private passage. A private follow-up.'}]};
  write(f.mode,'split');
  const approval=await f.review(undefined,{},script);
  const first=await observeVoice(f,()=>f.run(approval,{},script));
  assert.ifError(first.error);
  assert.equal(first.attempts.dispatched,2);
  assert.equal(first.attempts.potentiallyBillable,2);
  assert.equal(first.attempts.unknown,0);
  const requests=first.executions.filter(e=>e.kind==='voice-custom');
  assert.equal(requests.length,2);
  assert.ok(Number.isFinite(requests[0].phaseMs.launch));
  assert.equal(requests[1].phaseMs.launch,null);
  for(const e of requests){
    assert.equal(e.outcome,'success');
    assert.equal(e.phaseMs.handshake,null);
    for(const ms of [e.phaseMs.queue,e.phaseMs.validation,e.phaseMs.save,e.uploadMs,e.firstResponseMs,e.completionMs])
      assert.ok(Number.isFinite(ms)&&ms>=0);
    assert.ok(e.firstResponseMs<=e.completionMs);
  }
  const second=await observeVoice(f,()=>f.run(undefined,{},script));
  assert.ifError(second.error);
  assert.equal(second.attempts.dispatched,0);
  assert.deepEqual(second.executions.filter(e=>e.kind==='voice-custom').map(e=>e.outcome),['cached','cached']);
  assert.deepEqual(f.events(),['start','admitted','admitted']);
});

test('07-E · time for earlier shots stays separate from speech preparation and dispatch',async t=>{
  const f=fixture(t),approval=await f.review(),issues=new Set();
  let ms=0;
  const trace=executionTrace('render',ms,issues,()=>ms);
  await trace.run(async()=>{
    await assert.rejects(f.run(approval,{async beforeRequest(){
      ms+=700;
      throw Error('Earlier shot failed');
    }}),/Earlier shot failed/);
    assert.deepEqual(f.events(),[]);
    await f.run(approval,{async beforeRequest(){ms+=900;}});
  });
  const {executions,attempts}=trace.finish();
  const [blocked,ready]=executions.filter(e=>e.kind==='voice-custom');
  assert.equal(blocked.phaseMs.prerequisite,700);
  assert.equal(blocked.phaseMs.prepare,null);
  assert.equal(blocked.dispatched,false);
  assert.equal(ready.phaseMs.prerequisite,900);
  assert.equal(ready.phaseMs.prepare,0);
  assert.equal(ready.firstResponseMs,0);
  assert.equal(attempts.dispatched,1);
  assert.deepEqual(f.events(),['start','admitted']);
  assert.deepEqual([...issues],[]);
});

test('07-E · a refusal and a lost voice reply have different attempt counts and never retry',async t=>{
  const f=fixture(t);
  write(f.mode,'refuse');
  const approval=await f.review();
  const refusal=await observeVoice(f,()=>f.run(approval));
  assert.match(refusal.error.message,/not sent/i);
  assert.equal(refusal.attempts.notSent,1);
  assert.equal(refusal.attempts.potentiallyBillable,0);
  assert.equal(refusal.attempts.unknown,0);
  const next=await f.review(approval);
  write(f.mode,'drop');
  const lost=await observeVoice(f,()=>f.run(next));
  assert.match(lost.error.message,/unknown/i);
  assert.equal(lost.attempts.unknown,1);
  assert.equal(lost.attempts.potentiallyBillable,1);
  const request=lost.executions.find(e=>e.kind==='voice-custom');
  assert.equal(request.outcome,'unknown');
  assert.equal(request.firstResponseMs,null);
  assert.equal(request.completionMs,null);
  const stopped=await observeVoice(f,()=>f.run(next));
  assert.match(stopped.error.message,/unknown.*history/i);
  assert.equal(stopped.attempts.dispatched,0);
  assert.equal(stopped.executions[0].outcome,'approval');
  assert.deepEqual(f.events(),['start','start','admitted']);
});

test('07-E · a supplied recording reports validation without a worker dispatch',async t=>{
  const f=fixture(t),recordings=join(f.dir,'takes');
  mkdirSync(join(recordings,episode.id),{recursive:true});
  cpSync(f.take,join(recordings,episode.id,shot.id+'.wav'));
  const report=await observeVoice(f,()=>f.run(undefined,{recordings,workerConfig:undefined}));
  assert.ifError(report.error);
  assert.equal(report.attempts.dispatched,0);
  assert.equal(report.executions[0].kind,'recording');
  assert.equal(report.executions[0].outcome,'success');
  assert.ok(Number.isFinite(report.executions[0].phaseMs.validation));
  assert.equal(report.executions[0].phaseMs.launch,null);
  assert.deepEqual(f.events(),[]);
});

test('10-G · review each missing passage once and bind the decision to the cache, selection and command',async t=>{
  const {dir,cache,config,workerConfig,file,events,review,run}=fixture(t);
  const first=await review();
  const copy=join(dir,'other');
  cpSync(cache,copy,{recursive:true});
  assert.notEqual(await review(first,{cache:copy}),first);
  const changed={...episode,shots:[{...shot,voice:'Different.'}]};
  assert.notEqual(await review(first,{},changed),first);
  write(workerConfig,{...config,version:'2'});
  assert.notEqual(await review(first),first);
  write(workerConfig,config);
  assert.deepEqual(events(),[]);
  const result=await run(first);
  assert.deepEqual(await run(),result);
  assert.deepEqual(events(),['start','admitted']);
  for(const f of readdirSync(cache).filter(name=>name.endsWith('.json'))) {
    const data=readFileSync(join(cache,f),'utf8');
    assert.ok(!data.includes(dir));
    assert.doesNotMatch(data,/private|unchanged arg/i);
  }
  writeFileSync(file,wav(Buffer.alloc(24000,3)));
  await assert.rejects(run(first),/verify|integrity|damaged/i);
  assert.deepEqual(readFileSync(file),wav(Buffer.alloc(24000,3)));
  rmSync(file);
  await assert.rejects(run(first),/verify|integrity|damaged/i);
  rmSync(cache,{recursive:true});
  assert.notEqual(await review(first),first);
  assert.deepEqual(events(),['start','admitted']);
});

test('10-G · older WAVs without a receipt and redirected takes stay untouched',async t=>{
  const {cache,file,take,events,run}=fixture(t);
  mkdirSync(cache);
  cpSync(take,file);
  await assert.rejects(run(),/receipt|verify/i);
  assert.deepEqual(readFileSync(file),readFileSync(take));
  rmSync(file);
  symlinkSync(take,file);
  await assert.rejects(run(),/regular|verify/i);
  assert.deepEqual(events(),[]);
});

for(const mode of ['drop','timeout','invalid','short','link','hang','conflict','contradiction','two','flood','alignment','trailing'])test('10-J · '+mode+' after admission leaves one unknown attempt across restart',async t=>{
  const f=fixture(t);
  write(f.mode,mode);
  const first=await f.review();
  await assert.rejects(f.run(first,{timeoutMs:mode==='hang'?1000:10000}),e=>{
    assert.match(e.message,/unknown.*history/i);
    assert.doesNotMatch(e.message,/private/i);
    return true;
  });
  assert.equal(existsSync(f.file),false);
  write(f.mode,'ok');
  const next=await f.review(first);
  assert.notEqual(next,first);
  assert.deepEqual(f.events(),['start','admitted']);
  assert.equal((await f.run(next)).bytes.length,24000);
  assert.deepEqual(f.events(),['start','admitted','start','admitted']);
});

test('10-J · a local refusal reports no submission and cannot silently spend on retry',async t=>{
  const f=fixture(t);
  write(f.mode,'refuse');
  const first=await f.review();
  await assert.rejects(f.run(first),/not sent/i);
  write(f.mode,'ok');
  const next=await f.review(first);
  assert.deepEqual(f.events(),['start']);
  await f.run(next);
  assert.deepEqual(f.events(),['start','start','admitted']);
});

test('10-J · concurrent approvals for the same take admit only one request',async t=>{
  const f=fixture(t),approval=await f.review();
  const results=await Promise.allSettled([f.run(approval),f.run(approval)]);
  assert.ok(results.some(r=>r.status==='fulfilled'));
  for(const r of results)if(r.status==='rejected')assert.match(r.reason.message,/review|changed|unknown/i);
  await f.run();
  assert.deepEqual(f.events(),['start','admitted']);
});

test('10-J · a worker configuration changed while waiting for an earlier picture cannot spend',async t=>{
  const f=fixture(t),approval=await f.review();
  await assert.rejects(f.run(approval,{beforeRequest:()=>write(f.workerConfig,{...f.config,version:'2'})}),/changed/i);
  assert.deepEqual(f.events(),[]);
});

const engine=process.versions.bun?'bun':'node';
const node=process.versions.bun?process.env.FOLIO_NODE_BIN:process.execPath;
const bun=process.versions.bun?process.execPath:process.env.FOLIO_BUN_BIN;
for(const [start,restart] of [[engine,engine],['node','bun'],['bun','node']]){
  test('10-J · kill after service admission, reopen '+start+' → '+restart,
    {skip:start!==restart&&(!bun||!node)?'Set FOLIO_BUN_BIN and FOLIO_NODE_BIN for rollback checks':false},async t=>{
    const f=fixture(t);
    write(f.mode,'hang');
    const args=(runtime,approval)=>[runtime==='bun'?bun:node,[
      ...runtime==='bun'?['--no-install','--no-env-file']:[],
      '--import',join(ROOT,'tests/fixtures/runtime-agent-preload.mjs'),join(ROOT,'src/cli.mjs'),'proof','rolling-wheel','--shot','one-turn','--quiet',
      '--cache',join(f.dir,'cache'),'--out',join(f.dir,'out'),'--voice-worker',f.workerConfig,
      ...approval?['--approve-voice',approval]:[],
    ],{cwd:f.dir,env:{PATH:process.env.PATH,HOME:f.dir},encoding:'utf8',timeout:20000}];
    function verify(runtime,stderr,pid) {
      assert.doesNotMatch(stderr,/private stderr/);
      const {version,...observed}=JSON.parse(stderr.split('\n')[0]);
      assert.match(version,/^\d+\.\d+\.\d+$/);
      assert.deepEqual(observed,{pid,runtime,executable:realpathSync(runtime==='bun'?bun:node)});
    }
    function blocked(runtime,approval) {
      const result=spawnSync(...args(runtime,approval));
      assert.ifError(result.error);
      assert.equal(result.status,1,result.stderr);
      assert.equal(result.stdout,'');
      verify(runtime,result.stderr,result.pid);
      assert.match(result.stderr,/3 missing voice request/);
      if(approval)assert.match(result.stderr,/unknown.*history/i);
      assert.match(result.stderr,token);
      return result.stderr.match(token)[1];
    }
    const before=blocked(start);
    assert.deepEqual(f.events(),[]);
    const child=spawn(...args(start,before));
    let stderr='';
    child.stderr.setEncoding('utf8').on('data',chunk=>stderr+=chunk);
    const exited=once(child,'close');
    try{
      for(let i=0;i<500&&!f.events().includes('admitted')&&child.exitCode===null;i++)await wait(20);
      assert.deepEqual(f.events(),['start','admitted']);
    }finally{
      child.kill('SIGKILL');
      await exited;
    }
    assert.equal(child.signalCode,'SIGKILL');
    verify(start,stderr,child.pid);
    write(f.mode,'ok');
    const after=blocked(restart,before);
    assert.notEqual(after,before);
    assert.equal(blocked(start,before),after);
    assert.deepEqual(f.events(),['start','admitted']);
  });
}

test('10-J · a late reply cannot overwrite a changed receipt',async t=>{
  const f=fixture(t);
  write(f.mode,'replace');
  const first=await f.review();
  await assert.rejects(f.run(first),/unknown/i);
  assert.equal(readFileSync(f.file+'.json','utf8'),'replacement');
  assert.equal(existsSync(f.file),false);
  await assert.rejects(f.run(first),/verify/i);
  assert.deepEqual(f.events(),['start','admitted']);
});

test('10-J · restoring the old preflight over an uncertain receipt cannot replay the original approval',async t=>{
  const f=fixture(t),first=await f.review();
  const copy=join(f.dir,'old');
  cpSync(f.file+'.json',copy);
  write(f.mode,'drop');
  await assert.rejects(f.run(first),/unknown/i);
  renameSync(copy,f.file+'.json');
  write(f.mode,'ok');
  assert.notEqual(await f.review(first),first);
  assert.deepEqual(f.events(),['start','admitted']);
});

test('10-G · a corrupt local entry can be rebuilt offline while keeping the previous bytes',async t=>{
  const f=fixture(t);
  mkdirSync(f.cache);
  const {voiceCache}=await import('../src/voice-cache.mjs');
  const {pcm}=await import('../src/speech.mjs');
  let calls=0;
  const local=voiceCache({cache:f.cache,custom:false,check:()=>{},decode:data=>data,
    send:async({output})=>{
      calls++;
      cpSync(f.take,output);
      return {ok:true};
    }});
  const key=digest('offline'),file=join(f.cache,key+'.wav');
  const original=await local.get(key,{});
  assert.equal(pcm(file).rate,24000);
  assert.deepEqual(await local.get(key,{}),original);
  assert.equal(calls,1);
  const other=wav(Buffer.alloc(24000,8));
  writeFileSync(file,other);
  assert.deepEqual(await local.get(key,{}),original);
  assert.equal(calls,2);
  const rejected=readdirSync(f.cache).find(path=>path.startsWith(key+'.wav.')&&!path.includes('.json.')&&path.endsWith('.rejected'));
  assert.deepEqual(readFileSync(join(f.cache,rejected)),other);
  rmSync(file);
  symlinkSync(f.take,file);
  await assert.rejects(local.get(key,{}),/verify/);
  assert.equal(calls,2);
  assert.deepEqual(readFileSync(f.take),original);
});

test('10-J · missing executable leaves a recoverable attempt without a process error or disclosure',async t=>{
  const f=fixture(t);
  write(f.workerConfig,{version:'1',command:[join(f.dir,'private-missing')]});
  const approval=await f.review();
  const report=await observeVoice(f,()=>f.run(approval));
  assert.match(report.error.message,/unknown.*history/i);
  assert.equal(report.attempts.dispatched,0);
  assert.equal(report.attempts.potentiallyBillable,0);
  const launch=report.executions.find(e=>e.kind==='voice-custom');
  assert.ok(Number.isFinite(launch.phaseMs.launch));
  assert.equal(launch.uploadMs,null);
  assert.notEqual(await f.review(approval),approval);
  assert.deepEqual(f.events(),[]);
});

test('10-J · stop while waiting for a competing reviewer prevents dispatch',async t=>{
  const {withLock}=await import('../src/integrity.mjs');
  const f=fixture(t),approval=await f.review();
  let cancelled=false;
  await withLock(f.file+'.lock',async()=>{
    const attempt=f.run(approval,{checkpoint(){if(cancelled)throw Error('Cancelled');}});
    await wait(30);
    cancelled=true;
    const deadline=AbortSignal.timeout(5000);
    await assert.rejects(Promise.race([attempt,once(deadline,'abort')]),/Cancelled/);
  });
  assert.deepEqual(f.events(),[]);
});

test('10-J · an approved plan rechecks the project immediately before dispatch',async t=>{
  const f=fixture(t),approval=await f.review();
  let prepared=false;
  await assert.rejects(f.run(approval,{
    beforeRequest(){prepared=true;},
    checkInputs(){if(prepared)throw Error('Project changed');}
  }),/Project changed/);
  assert.deepEqual(f.events(),[]);
});

test('10-G/J · Studio review and unknown attempts leave the active version alone',async t=>{
  const {changeStudio,initStudio,studioContext}=await import('../src/studio.mjs');
  const {json}=await import('../src/common.mjs');
  const f=fixture(t),channel=join(f.dir,'channel');
  const {root}=initStudio(join(f.dir,'project')),video='demo';
  await changeStudio(root,{action:'add',data:{id:video,title:'Test take',format:'hd'}});
  await changeStudio(root,{action:'save',video,target:'script',base:0,status:'ready',outputs:{text:shot.voice}});
  write(join(channel,'brand.json'),{...json(join(ROOT,'tests/fixtures/studio.json')),voice:spec});
  write(join(channel,'components/mark.mjs'),'export default c=>c.fillRect(300,300,60,60);');
  write(join(channel,'episodes/demo.json'),{
    id:video,title:'Test take',format:'long',question:'What changed?',
    sources:[{id:'square',title:'Mark',url:'https://example.org',locator:'Test',support:'Square.'}],
    shots:[{...shot,heading:'Mark',direction:'Draw.',component:'mark',refs:['square'],motion:0}],
  });
  const tone=Buffer.alloc(48000);
  for(let i=0;i<24000;i++)tone.writeInt16LE(Math.round(4000*Math.sin(i*.1)),2*i);
  writeFileSync(f.take,wav(tone));
  const dir=join(f.dir,'traces'),traces=[];
  mkdirSync(dir);
  function render(version,approval,expected) {
    const result=spawnSync(process.execPath,[
      ...process.versions.bun?['--no-env-file','--no-install']:[],
      join(ROOT,'src/cli.mjs'),'studio','render',root,video,'--channel',channel,'--version',version,
      '--voice-worker',f.workerConfig,...approval?['--approve-voice',approval]:[],'--trace-dir',dir,'--json',
    ],{cwd:f.dir,env:{PATH:process.env.PATH,HOME:f.dir},encoding:'utf8',timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,expected?1:0,result.stderr);
    const reply=JSON.parse(expected?result.stderr:result.stdout);
    traces.push(json(join(dir,'folio-'+reply.trace.id+'.json')));
    if(!expected)return reply;
    const {error}=reply;
    assert.match(error,expected);
    return error.match(token)?.[1];
  }
  const approval=render('v1',undefined,token);
  assert.deepEqual(f.events(),[]);
  assert.equal(studioContext(root,video).review,null);
  const cut=render('v1',approval),movie=readFileSync(cut.file);
  assert.equal(studioContext(root,video).review.active,'v1');
  await changeStudio(root,{action:'save',video,target:'script',base:1,status:'ready',outputs:{text:'Changed.'}});
  const next=render('v2',approval,token);
  write(f.mode,'timeout');
  render('v2',next,/unknown.*history/);
  assert.notEqual(render('v2',next,/unknown.*history/),next);
  assert.equal(studioContext(root,video).review.active,'v1');
  assert.deepEqual(readFileSync(cut.file),movie);
  assert.deepEqual(f.events(),['start','admitted','start','admitted']);
  assert.deepEqual(traces.map(row=>row.attempts.dispatched),[0,1,0,1,0]);
  assert.deepEqual(traces.map(row=>row.attempts.unknown),[0,0,0,1,0]);
  assert.ok(!JSON.stringify(traces).includes(approval));
  assert.doesNotMatch(JSON.stringify(traces),/private|unchanged arg|worker\.json|take\.wav|approve-voice/i);
});
