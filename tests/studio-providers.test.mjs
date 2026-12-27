import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {discoverProvider, ProviderError, runProvider} from '../src/studio-providers.mjs';
import {executionTrace} from '../src/execution-trace.mjs';

// No real account, agent or network access. Use real child processes to check
// the wire protocol, authentication boundary, timeouts and resource cleanup.
const helper = String.raw`
import {createInterface} from 'node:readline';
import {appendFileSync, readFileSync} from 'node:fs';
const [trace,scenario,...args] = process.argv.slice(2);
const record = data => appendFileSync(trace,JSON.stringify(data)+'\n');
record({args,cwd:process.cwd(),keys:Object.keys(process.env)});
if (args[0]==='login') {
  console.log('Signed in as hidden@example.invalid ('+(scenario==='key'?'Gemini API key':'Google OAuth')+').');
  process.exit(0);
}
const acp=args[0]==='acp';
const send = data => console.log(JSON.stringify(acp ? {jsonrpc:'2.0',...data}:data));
const sessionId='local-id';
const threadId='temporary-id';
const turn={id:'turn',status:'completed'};
let selected='atlas',effort='low',mode=scenario==='auto'?'auto':'default';
const options=()=>[
  {id:'mode',currentValue:mode,options:[{value:'default'},{value:'auto'}]},
  {id:'model',currentValue:selected,options:[{group:'Models',options:[{value:'atlas',name:'Atlas'},{value:'vector',name:'Vector'}]}]},
  {id:'thought_level',currentValue:effort,options:(selected==='atlas'?['low','high']:['medium']).map(value=>({value}))},
];
const model={model:'atlas',displayName:'Atlas',defaultReasoningEffort:'low',isDefault:true,
  supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}],inputModalities:['text','image'],
  serviceTiers:[{id:'priority'}]};
if(acp)record({agent:readFileSync('.agents/agents/folio-editor.md','utf8')});
for await (const line of createInterface({input:process.stdin})) {
 const request=JSON.parse(line);
 const {method,id,params}=request;
 record(request);
 const result=value=>send({id,result:value});
 const event=(method,params)=>send({method,params});
 if(scenario==='timeout'){process.on('SIGTERM',()=>{});continue;}
 if(scenario==='error'){
   console.error('credential from stderr');
   send({id,error:{message:'credential from response'}});
   continue;
 }
 if(scenario==='broken') {console.log('credential from malformed line');continue;}
 if(scenario==='large') {process.stdout.write('x'.repeat(9*1024*1024));continue;}
 if(scenario==='permission'){send({id:60,method:'session/request_permission',params:{}});continue;}
 switch(method){
 case 'initialize':result({protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true}}});break;
 case 'initialized':break;
 case 'account/read':result({account:{type:scenario==='key'?'apiKey':'chatgpt',email:'hidden@example.invalid'}});break;
 case 'model/list':
   if (!params.cursor) result({data:[model],nextCursor:'next'});
   else result({data:[{...model,model:'vector',displayName:'Vector',isDefault:false,serviceTiers:[],inputModalities:['text']}]});
   break;
 case 'thread/start':
   result({thread:{id:threadId},model:params.model,modelProvider:'openai',approvalPolicy:'never',sandbox:{type:'readOnly'},
     serviceTier:scenario==='mismatch'?'priority':params.serviceTier,reasoningEffort:params.config.model_reasoning_effort});
   break;
 case 'turn/start': {
   const early=scenario==='early' || scenario==='wrong-early';
   if (!early) result({turn});
   event('item/completed',{threadId:'other',item:{type:'agentMessage',text:'ignored'}});
   if(scenario==='partial'){
     event('item/agentMessage/delta',{threadId,delta:'incomplete private response'});
     process.stdin.destroy();
     break;
   }
   if(scenario==='tools')event('item/started',{threadId,item:{type:'commandExecution'}});
   if (scenario==='wrong-delta') event('item/agentMessage/delta',{threadId,turnId:'other',delta:'ignored'});
   const turnId=scenario==='wrong-item'||scenario==='wrong-early'?'other':early?turn.id:undefined;
   event('item/completed',{threadId,turnId,item:{type:'agentMessage',text:scenario==='bad-result'?'credential':'{"edit":"one"}'}});
   if (early) result({turn});
   const status=scenario==='malformed'?undefined:scenario==='failed'?'failed':turn.status;
   event('turn/completed',{threadId,turn:{...turn,status}});
   break;
 }
 case 'session/new':result({sessionId,configOptions:options()});break;
 case 'session/set_config_option':
   if (params.configId==='mode')mode=params.value;
   if (scenario!=='mismatch' && params.configId==='model')selected=params.value;
   effort=params.configId==='thought_level'?params.value:selected==='atlas'?'low':'medium';
   result({configOptions:options()});break;
 case 'session/prompt':
   if(scenario==='rerouted'){
     selected='vector';
     event('session/update',{sessionId,update:{sessionUpdate:'config_option_update',configOptions:options()}});
   }
   for(const text of ['{"edit":','"two"}'])event('session/update',{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}});
   if(scenario==='tools')event('session/update',{sessionId,update:{sessionUpdate:'tool_call'}});
   result({stopReason:scenario==='malformed'?undefined:scenario==='failed'?'cancelled':'end_turn'});break;
 default:send({id,error:{message:'unexpected method'}});
 }
}
`;

function fixture(t, scenario = '') {
  const dir = mkdtempSync(join(tmpdir(),'folio-provider-check-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const script = join(dir,'simulated provider.mjs');
  const trace = join(dir,'calls');
  const photo = join(dir,'review.jpg');
  writeFileSync(photo, Buffer.from([255,216,255,217]));
  writeFileSync(script,helper);
  const options = {command:[process.execPath,script,trace,scenario],timeoutMs:5_000};
  const log = () => existsSync(trace) ? readFileSync(trace,'utf8').trim().split('\n').map(line=>JSON.parse(line)) : [];
  const request = (agent, config={}) => ({
    profile:{agent,model:'atlas',reasoning:'high',speed:'default',...config},
    prompt:'Review the opening.',schema:{type:'object',properties:{edit:{type:'string'}}},images:[photo],
  });
  return {options,log,request};
}

async function traceTurn(t,agent,scenario='') {
  const {options,request,log}=fixture(t,scenario);
  const issues=new Set();
  const trace=executionTrace('parent',performance.now(),issues,()=>performance.now());
  await trace.run(async()=>{
    if (scenario && scenario!=='early') {
      await assert.rejects(runProvider(request(agent),options),ProviderError);
      return;
    }
    const result=await runProvider(request(agent),options);
    assert.equal(result.edit,agent==='codex'?'one':'two');
  });
  const record=trace.finish();
  assert.deepEqual([...issues],[]);
  assert.equal(record.executions.length,1);
  assert.equal(record.executions[0].kind,agent);
  assert.equal(record.attempts.dispatched,log().filter(c=>['turn/start','session/prompt'].includes(c.method)).length);
  assert.doesNotMatch(JSON.stringify(record),/private|opening|temporary-id|local-id|atlas|credential|base64|example.invalid/);
  return record;
}

test('07-E · real local transports time one turn per prompt and exclude handshake replies',async t=>{
  for (const agent of ['codex','antigravity']) {
    const record=await traceTurn(t,agent);
    const [turn]=record.executions;
    assert.equal(turn.outcome,'success');
    assert.deepEqual(record.attempts,{dispatched:1,potentiallyBillable:1,notSent:0,unknown:0});
    for (const ms of [turn.phaseMs.launch,turn.phaseMs.handshake,turn.phaseMs.validation,
      turn.uploadMs,turn.firstResponseMs,turn.completionMs]) assert.ok(Number.isFinite(ms) && ms>=0);
    assert.ok(turn.firstResponseMs<=turn.completionMs);
  }
});

test('07-E · a rejected account sends no prompt and a lost turn is never automatically repeated',async t=>{
  const denied=await traceTurn(t,'codex','key');
  assert.equal(denied.attempts.dispatched,0);
  assert.equal(denied.executions[0].firstResponseMs,null);
  const lost=await traceTurn(t,'codex','partial');
  assert.deepEqual(lost.attempts,{dispatched:1,potentiallyBillable:1,notSent:0,unknown:1});
  assert.ok(Number.isFinite(lost.executions[0].firstResponseMs));
  assert.equal(lost.executions[0].completionMs,null);
});

for (const agent of ['codex','antigravity']) {
  test('07-E · '+agent+' distinguishes malformed completions from confirmed failures',async t=>{
    const malformed=await traceTurn(t,agent,'malformed');
    assert.equal(malformed.executions[0].completionMs,null);
    assert.deepEqual(malformed.attempts,{dispatched:1,potentiallyBillable:1,notSent:0,unknown:1});
    const failed=await traceTurn(t,agent,'failed');
    assert.ok(Number.isFinite(failed.executions[0].completionMs));
    assert.deepEqual(failed.attempts,{dispatched:1,potentiallyBillable:1,notSent:0,unknown:0});
  });
}

test('07-E · Codex binds early and late output to the requested turn',async t=>{
  const early=await traceTurn(t,'codex','early');
  assert.ok(Number.isFinite(early.executions[0].firstResponseMs));
  assert.equal(early.attempts.unknown,0);
  for (const scenario of ['wrong-item','wrong-delta','wrong-early']) {
    const rejected=await traceTurn(t,'codex',scenario);
    assert.equal(rejected.executions[0].firstResponseMs,null);
    assert.equal(rejected.executions[0].completionMs,null);
    assert.deepEqual(rejected.attempts,{dispatched:1,potentiallyBillable:1,notSent:0,unknown:1});
  }
});

test('Codex discovers a paged model list with explicit speeds and no account details', async t => {
  const {options,log}=fixture(t);
  const info=await discoverProvider('codex',options);
  assert.equal(info.available,true,info.message);
  assert.equal(info.defaultModel,'atlas');
  assert.equal(info.models.length,2);
  assert.deepEqual(info.models[0],{id:'atlas',label:'Atlas',reasoning:['default','low','high'],speeds:['default','priority'],defaultReasoning:'low'});
  assert.deepEqual(info.models[1].speeds,['default']);
  assert.doesNotMatch(JSON.stringify(info),/hidden@/);
  const [start,...calls]=log();
  assert.equal(existsSync(start.cwd),false);
  // The macOS runtime can supply a locale hint after spawn.
  assert.ok(start.keys.every(key=>['PATH','HOME','TMPDIR','LANG','LOGNAME','USER','__CF_USER_TEXT_ENCODING'].includes(key)));
  assert.deepEqual(calls.map(c=>c.method),['initialize','initialized','account/read','model/list','model/list']);
});

test('Codex starts one read-only structured turn with the exact settings and embedded image',async t=>{
  const {options,log,request}=fixture(t);
  const req=request('codex',{speed:'priority'});
  assert.deepEqual(await runProvider(req,options),{edit:'one'});
  const start=log().find(c=>c.method==='thread/start').params;
  assert.equal(start.ephemeral,true);
  assert.equal(start.sandbox,'read-only');
  assert.equal(start.serviceTier,'priority');
  const {params}=log().find(c=>c.method==='turn/start');
  assert.equal(params.model,'atlas');
  assert.equal(params.effort,'high');
  assert.equal(params.serviceTier,'priority');
  assert.equal(params.approvalPolicy,'never');
  assert.deepEqual(params.sandboxPolicy,{type:'readOnly',networkAccess:false});
  assert.deepEqual(params.outputSchema,req.schema);
  assert.match(params.input[1].url,/^data:image\/jpeg;base64,/);
  assert.ok(!JSON.stringify(params).includes(req.images[0]));
});

test('Antigravity queries each ACP model’s thought levels and switches back without sending a prompt',async t=>{
  const {options,log}=fixture(t);
  const info=await discoverProvider('antigravity',options);
  assert.equal(info.available,true,info.message);
  assert.deepEqual(info.models.map(m=>m.reasoning),[['default','low','high'],['default','medium']]);
  assert.deepEqual(info.models.map(m=>m.speeds),[['default'],['default']]);
  assert.equal(info.defaultModel,'atlas');
  const calls=log();
  assert.deepEqual(calls[0].args,['login','--status']);
  assert.ok(calls[1].args.includes('--sandbox'));
  assert.match(calls[2].agent,/excludeDefaultComponents: true/);
  assert.match(calls[2].agent,/tools: \[\]/);
  assert.ok(calls.slice(3).every(c=>c.jsonrpc==='2.0'));
  assert.deepEqual(calls.filter(c=>c.method==='session/set_config_option').map(c=>c.params.value),['vector','atlas']);
  assert.ok(!calls.some(c=>c.method==='session/prompt'));
});

test('Antigravity selects the exact model and thought level and assembles the streamed JSON',async t=>{
  const {options,log,request}=fixture(t);
  const req=request('antigravity');
  assert.deepEqual(await runProvider(req,options),{edit:'two'});
  assert.equal(log().find(c=>c.method==='session/set_config_option').params.value,'high');
  const prompt=log().find(c=>c.method==='session/prompt').params.prompt;
  assert.ok(prompt[0].text.includes(JSON.stringify(req.schema)));
  assert.equal(prompt[1].type,'image');
  assert.equal(prompt[1].mimeType,'image/jpeg');
  assert.deepEqual(await runProvider(request('antigravity',{model:'vector',reasoning:'default'}),options),{edit:'two'});
  assert.equal(log().filter(c=>c.method==='session/set_config_option').at(-1).params.value,'vector');
});

test('Antigravity leaves Auto before prompting and rejects changes to the model mid-turn',async t=>{
  const {options,log,request}=fixture(t,'auto');
  await runProvider(request('antigravity'),options);
  const config=log().filter(c=>c.method==='session/set_config_option');
  assert.deepEqual(config.map(c=>[c.params.configId,c.params.value]),[['mode','default'],['thought_level','high']]);
  const second=fixture(t,'rerouted');
  await assert.rejects(runProvider(second.request('antigravity'),second.options),/unavailable/);
});

for (const agent of ['codex','antigravity']) {
  test(agent+' rejects API keys, unconfirmed or unsupported settings before sharing a prompt',async t=>{
    for (const scenario of ['key','mismatch','unsupported','wrong-model']){
      const {options,log,request}=fixture(t,scenario);
      const config=scenario==='unsupported'?{speed:'unavailable'}:
        scenario==='wrong-model'?{model:'invalid'}:
          agent==='antigravity'?{model:'vector',reasoning:'medium'}:{};
      await assert.rejects(runProvider(request(agent,config),options),e=>e instanceof ProviderError && /Sign in|unavailable|confirm/.test(e.message));
      assert.ok(!log().some(c=>['turn/start','session/prompt'].includes(c.method)));
    }
  });
  test(agent+' rejects partial, tool-using and permission-requesting turns',async t=>{
    for (const scenario of ['tools','failed','permission']){
      const {options,request}=fixture(t,scenario);
      await assert.rejects(runProvider(request(agent),options),ProviderError);
    }
  });
}

test('Provider errors, malformed lines and oversized output never leak diagnostics or account details',async t=>{
  for (const scenario of ['broken','error','large','bad-result']) {
    const {options,request}=fixture(t,scenario);
    await assert.rejects(runProvider(request('codex'),options),e=>e instanceof ProviderError && !/credential|hidden@/.test(e.message));
  }
  const {message,available}=await discoverProvider('codex',{command:[join(tmpdir(),'missing-credential','codex')]});
  assert.equal(available,false);
  assert.doesNotMatch(message,/credential/);
});

test('A stalled provider can be cancelled or timed out and loses its temporary directory',async t=>{
  const {options,log,request}=fixture(t,'timeout');
  const controller=new AbortController();
  const promise=runProvider({...request('codex'),signal:controller.signal},options);
  const deadline = Date.now()+4_000;
  while (!log().length && Date.now()<deadline) await wait(10);
  controller.abort();
  await assert.rejects(promise,/cancelled/);
  assert.equal(existsSync(log()[0].cwd),false);
  await assert.rejects(runProvider(request('codex'),{...options,timeoutMs:300}),/timed out/);
  assert.equal(existsSync(log().filter(c=>c.cwd).at(-1).cwd),false);
});
