import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync, realpathSync, rmSync, renameSync, statSync, writeFileSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {ff,json,write} from '../src/common.mjs';
import {initStudio,changeStudio,studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {agentBook} from '../src/studio-agent-book.mjs';
import {agentService} from '../src/studio-agents.mjs';
import {assignments} from '../src/studio-agent-tasks.mjs';
import {renderRevision} from '../src/studio-revision.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';
import {executionTrace} from '../src/execution-trace.mjs';
import {createAgentTrace} from '../src/studio-trace.mjs';

const profile = (agent='codex') => ({agent,model:agent+'-test',reasoning:'medium',speed:'default'});
const discover = async agent=>({agent,available:true,message:'Connected',defaultModel:agent+'-test',
  models:[{id:agent+'-test',label:agent+' test',reasoning:['default','medium'],defaultReasoning:'medium',speeds:['default']}]});
const plan = id => ({edits:[id==='c002' ? {type:'volume',start:0,end:0.5,value:0.4,text:''} :
  {type:'hold',start:0,end:0,value:1,text:''}],blocked:'',replies:{[id]:'Addressed '+id}});
async function until(fn) {
  for(let i=0;i<500;i++) {const value=fn(); if(value)return value; await wait(25);}
  assert.fail('Timed out waiting for handoff');
}
async function fixture(t,overrides={},serverOptions={}) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(),'folio-agent-test-')));
  const root = join(temp,'project'),dir = join(temp,'host'),video='film';
  t.after(()=>rmSync(temp,{force:true,recursive:true}));
  initStudio(root,{title:'A test',brief:'Keep the graphic legible.'});
  const v = await changeStudio(root,{action:'add',data:{id:video,title:'A test film'}});
  const folder=join(root,'videos',video);
  const file=join(folder,'cuts','v1.mp4'), manifest=join(folder,'manifest.json');
  ff(['-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=2','-f','lavfi','-i','sine=frequency=600:sample_rate=48000:duration=2',
    '-c:v','libx264','-preset','ultrafast','-c:a','aac',file]);
  write(manifest,{scenes:[{scene_id:'intro',t0:0,t1:2}]});
  await registerStudioCut(root,v,{version:'v1',file,manifest});
  for(const target of ['script','scene/intro','release']) await changeStudio(root,{action:'save',video,target,base:0,
    outputs:{text:'Original '+target,config:{private:'unrelated data'}}});
  const requests=[];
  const opts={dir,discover,run:async request=>{
    requests.push(request);
    if(request.schema.properties.text) return {text:'Updated',summary:'New direction'};
    return plan(Object.keys(request.schema.properties.replies.properties)[0]);
  },...overrides};
  const {server,url,token,store}=await startStudioServer(root,0,{...serverOptions,agents:opts});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const book=agentBook(root,dir);
  const state=()=>book.view(video,true);
  const job=()=>state().jobs[0];
  async function post(body,path='/api/studio',expected=200) {
    const response=await fetch(new URL(path,url),{method:'POST',headers:{'X-Folio-Token':token,'content-type':'application/json'},
      body:JSON.stringify({video,base:state().revision,...body})});
    const result=await response.json();
    assert.equal(response.status,expected,result.error);
    return result;
  }
  async function set(target='review',agent='codex',enabled=true,route='auto') {
    await post({action:'agent-discover',agent});
    return post({action:'agent-save',target,profile:profile(agent),enabled,route});
  }
  const submit=async()=>post({round_id:'round-001'},'/api/review/film/submit');
  const add=(payload={})=>store.upsertComment(video,{scope:'global',text:'Hold the end.',...payload});
  return {root,dir,video,folder,state,job,post,set,submit,add,requests,book,store,url,opts};
}

test('stage choices require a local capability match and stay bound to the video on this host',async t=>{
  const {set,post,folder,state,root,dir,video}=await fixture(t);
  assert.equal(state().enabled,false);
  await set('script','codex',false);
  const save={action:'agent-save',target:'script',profile:profile(),enabled:true,route:'script'};
  await post({...save,base:0},undefined,409);
  await post({...save,profile:{...profile(),speed:'turbo'}},undefined,400);
  await post({...save,profile:{...profile(),command:'custom'}},undefined,400);
  await post({...save,route:'auto'},undefined,400);
  await post({...save,route:'audio'},undefined,400);
  await post({action:'agent-discover',agent:'__proto__'},undefined,400);
  const before=state();
  assert.equal(before.revision,1);
  assert.equal(agentBook(root,dir).view(video,true).profiles.script.agent,'codex');
  assert.equal(statSync(dir).mode&0o077,0);
  assert.equal(statSync(join(dir,readdirSync(dir)[0])).mode&0o077,0);
  renameSync(folder,folder+'-old');
  await changeStudio(root,{action:'add',data:{id:video,title:'Replacement'}});
  assert.deepEqual(state().profiles,{});
});

test('automatic routing will not split a single instruction across multiple scene producers',()=>{
  const profiles={'scene/one':profile(),scenes:profile('antigravity')};
  const notes=[{scope:'range',id:'c001',scenes:['one','two']}];
  assert.throws(()=>assignments(profiles,'auto',notes),/different assignments/);
  assert.equal(assignments(profiles,'scenes',notes)[0].profile.agent,'antigravity');
});

test('07-E · a handoff and its retry trace separate queue waits without replaying a cancelled job',async t=>{
  const temp=realpathSync(mkdtempSync(join(tmpdir(),'folio-handoff-')));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const {root}=initStudio(join(temp,'project'));
  const video='film', dir=join(temp,'private');
  await changeStudio(root,{action:'add',data:{id:video,title:'Film'}});
  const events=[], calls=[], records=[], first=Promise.withResolvers();
  const trace={
    queued(id,retry=false) { events.push([id,retry?'retry':'queued']); },
    forget(id) { events.push([id,'forgotten']); },
    async run(id,run) {
      events.push([id,'claim']);
      const timing=executionTrace('parent',performance.now(),new Set(),()=>performance.now());
      const outcome=await timing.run(run);
      records.push(timing.finish());
      events.push([id,outcome]);
      return outcome;
    },
  };
  const service=agentService(root,()=>{},{dir,discover,trace,run:async request=>{
    calls.push(request);
    if (calls.length===1) return first.promise;
    return {text:'Revised draft',summary:'Refined the opening.'};
  }});
  t.after(()=>service.close());
  const change=op=>service.change({video,base:service.view(video).revision,...op});
  await change({action:'agent-discover',agent:'codex'});
  for (const target of ['script','release']) await change({action:'agent-save',profile:profile(),target,enabled:false,route:'auto'});
  const draft=target=>change({action:'agent-draft',target,instruction:'Private direction'});
  const [active]=(await draft('script')).jobs;
  await until(()=>calls.length===1);
  const [waiting]=(await draft('release')).jobs;
  await change({action:'agent-cancel',id:waiting.id});
  first.resolve({text:'',summary:''});
  await until(()=>service.view(video).jobs.find(j=>j.id===active.id).status==='failed');
  await change({action:'agent-retry',id:active.id});
  await until(()=>service.view(video).jobs.find(j=>j.id===active.id).status==='returned');
  assert.equal(calls.length,2);
  assert.deepEqual(events,[
    [active.id,'queued'],[active.id,'claim'],[waiting.id,'queued'],[waiting.id,'forgotten'],
    [active.id,'failure'],[active.id,'retry'],[active.id,'claim'],[active.id,'success'],
  ]);
  assert.equal(studioContext(root,video).items.script.current.outputs.text,'Revised draft');
  const [failed,saved]=records.map(record=>record.executions.find(e=>e.kind==='review'));
  assert.equal(failed.outcome,'failure');
  assert.equal(failed.phaseMs.save,null);
  assert.equal(saved.outcome,'success');
  assert.ok(Number.isFinite(saved.phaseMs.validation) && Number.isFinite(saved.phaseMs.save));
});

test('07-E · a retry from another Studio server cannot inherit an earlier queue time',async t=>{
  const temp=realpathSync(mkdtempSync(join(tmpdir(),'folio-retry-')));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const {root}=initStudio(join(temp,'project'));
  const video='film', dir=join(temp,'private');
  await changeStudio(root,{action:'add',data:{id:video,title:'Film'}});
  const first=Promise.withResolvers();
  const run=t.mock.fn(async()=>({text:'Release text',summary:'Saved.'}));
  run.mock.mockImplementationOnce(()=>first.promise);
  const a=agentService(root,()=>{},{dir,discover,run,trace:createAgentTrace({root,dir:temp})});
  const b=agentService(root,()=>{},{dir,discover,run});
  t.after(()=>{a.close();b.close();});
  const change=(service,op)=>service.change({video,base:service.view(video).revision,...op});
  await change(a,{action:'agent-discover',agent:'codex'});
  for (const target of ['script','release']) await change(a,{action:'agent-save',profile:profile(),target,enabled:false,route:'auto'});
  const draft=target=>change(a,{action:'agent-draft',target,instruction:'Private direction'});
  await draft('script');
  await until(()=>run.mock.callCount()===1);
  const [{id}]=(await draft('release')).jobs;
  assert.equal(a.view(video).jobs[0].status,'queued');
  await change(b,{action:'agent-cancel',id});
  await change(b,{action:'agent-retry',id});
  b.close();
  first.resolve({text:'',summary:''});
  const files=()=>readdirSync(temp).filter(name=>name.endsWith('.json'));
  await until(()=>files().length===2);
  const reports=files().map(name=>json(join(temp,name)));
  const retried=reports.find(r=>r.outcome==='success');
  assert.equal(run.mock.callCount(),2);
  assert.equal(retried.queueDelayMs,null);
  assert.equal(retried.retry,null);
  assert.ok(retried.issues.includes('queue-unknown'));
  assert.ok(!JSON.stringify(reports).includes(id));
});

test('Submit sends only assigned notes and frames to two providers and assembles one review copy',async t=>{
  const {set,add,submit,job,store,video,requests,root,post}=await fixture(t);
  await set('scene/intro','antigravity');
  await set('audio','codex');
  await add({scope:'frame',t:0.5,text:'Picture request'});
  await add({scope:'audio',t:0,t_end:0.5,text:'Sound request'});
  await submit();
  await post({round_id:'round-001'},'/api/review/film/submit',409);
  await until(()=>job().status==='returned'||job().status==='failed');
  assert.equal(job().status,'returned',job().message);
  assert.deepEqual(requests.map(r=>r.profile),[profile('antigravity'),profile()]);
  assert.equal(requests[0].images.length,1);
  assert.equal(requests[1].images.length,0);
  for(const [index,r] of requests.entries()) {
    assert.equal(r.prompt.includes(root),false);
    assert.doesNotMatch(r.prompt,/Original release|unrelated data/);
    assert.ok(!r.prompt.includes(index?'Picture request':'Sound request'));
  }
  const {rounds,project}=store.getState(video);
  assert.deepEqual(project.versions.map(v=>v.version),['v1','v2']);
  assert.equal(project.versions[1].duration_sec,3);
  assert.equal(rounds[0].status,'addressed');
  assert.deepEqual(rounds[0].comments.map(n=>n.replies[0].author),['Antigravity · antigravity-test','Codex · codex-test']);
});

test('07-E · offline rounds remain untouched until explicit Send. A failed render retries the saved edit only',async t=>{
  let renders=0;
  const traces=mkdtempSync(join(tmpdir(),'folio-handoff-traces-'));
  t.after(()=>rmSync(traces,{recursive:true,force:true}));
  const {add,submit,post,set,job,store,requests}=await fixture(t,{render:async options=>{
    if(++renders===1)throw Error('private path');
    return renderRevision(options);
  }},{'trace-dir':traces});
  await add();await submit();await set();
  assert.equal(job(),undefined);
  await post({action:'agent-send',round:'round-001'});
  await until(()=>job().status==='failed');
  assert.doesNotMatch(job().message,/private path/);
  assert.equal(store.getState('film').version,'v1');
  await post({action:'agent-retry',id:job().id});
  await until(()=>job().status==='returned');
  assert.equal(requests.length,1);
  assert.equal(renders,2);
  const records=readdirSync(traces).map(name=>json(join(traces,name))).sort((a,b)=>a.retry-b.retry);
  assert.deepEqual(records.map(r=>[r.retry,r.outcome]),[[false,'failure'],[true,'success']]);
  // The injected editor bypasses the provider transport. A zero count
  // cannot prove that it made no submissions. The retry uses a saved plan.
  assert.ok(records[0].issues.includes('provider-coverage'));
  assert.equal(records[1].status,'complete');
  assert.ok(records.every(r=>Number.isFinite(r.queueDelayMs)));
  assert.doesNotMatch(JSON.stringify(records),/private path|Hold the end|Original script/);
  const [failed,saved]=records.map(record=>record.executions.find(e=>e.kind==='review'));
  assert.equal(failed.outcome,'failure');
  assert.ok(Number.isFinite(failed.phaseMs.render));
  assert.equal(saved.outcome,'success');
  assert.ok(Number.isFinite(saved.phaseMs.save));
  assert.equal(records[1].attempts.dispatched,0);
  assert.ok(records[1].executions.some(e=>e.kind==='codex' && e.outcome==='cached'));
  await post({action:'agent-retry',id:job().id},undefined,400);
});

test('an interrupted reply batch resumes only the missing replies on the already registered cut',async t=>{
  const {set,add,submit,job,post,store,requests}=await fixture(t);
  await set();await add();
  const original=ReviewStore.prototype.markCommentAddressed;
  const fault=t.mock.method(ReviewStore.prototype,'markCommentAddressed',()=>{throw Error('interrupted');},{times:1});
  await submit();
  await until(()=>job().status==='failed');
  fault.mock.restore();
  assert.equal(ReviewStore.prototype.markCommentAddressed,original);
  assert.equal(store.getState('film').version,'v2');
  await post({action:'agent-retry',id:job().id});
  await until(()=>job().status==='returned');
  assert.equal(store.getState('film').rounds[0].status,'addressed');
  assert.equal(requests.length,1);
  assert.equal(store.getState('film').project.versions.length,2);
});

test('cancel, stale stage edits and recovery never overwrite text or silently start another provider turn',async t=>{
  const calls=[];
  const {set,root,video,post,job,book,opts}=await fixture(t,{run:async({signal})=>new Promise((resolve,reject)=>{
    calls.push(resolve);
    signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true});
  })});
  await set('script','codex',false);
  const draft={action:'agent-draft',target:'script',instruction:'Write a better opening.'};
  await post(draft);await until(()=>calls.length===1);
  await post({action:'agent-cancel',id:job().id});assert.equal(job().status,'cancelled');
  await post(draft);await until(()=>calls.length===2);
  await changeStudio(root,{action:'save',video,target:'script',base:1,outputs:{text:'Owner edit'}});
  calls[1]({text:'Agent edit',summary:'Revised'});
  await until(()=>job().status==='failed');
  await book.update(video,state=>Object.assign(state.jobs[0],{status:'running',pid:2147483647}));
  const service=agentService(root,()=>{},opts);
  await service.recover();service.close();
  assert.match(job().message,/Interrupted/);
  assert.equal(calls.length,2);
  assert.equal(studioContext(root,video).items.script.current.outputs.text,'Owner edit');
});

test('Studio browser saves a stage assignment, appends a draft, and Submit returns a playable cut with owner controls',async t=>{
  const {url,job,state,root,video,requests}=await fixture(t);
  const browser=await launchLocalBrowser();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1320,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url+'?video=film&stage=script');
  await page.click('#agents');
  await page.selectOption('#agentForm [name=agent]','antigravity');
  await page.selectOption('#agentForm [name=reasoning]','medium');
  await page.selectOption('#agentRoute','script');
  await page.check('#agentEnabled');
  await page.click('#saveAgent');
  await page.click('#draftAgent');
  await page.fill('#agentDraftForm textarea','Shorten the opening.');
  await page.press('#agentDraftForm textarea','Control+Enter');
  await until(()=>job()?.status==='returned');
  assert.equal(state().profiles.script.agent,'antigravity');
  const draft=studioContext(root,video).items.script.current;
  assert.equal(draft.status,'draft');assert.equal(draft.version,2);
  assert.equal(draft.outputs.text,'Updated');assert.deepEqual(draft.outputs.config,{private:'unrelated data'});
  await page.goto(new URL('/?project=film',url).href);
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
  await page.getByText('Auto handoff on',{exact:true}).waitFor();
  await page.click('[data-tool=pin]');await page.click('#overlay');
  await page.getByLabel('Note text').fill('Hold the ending one second longer.');
  await page.click('#saveCommentBtn');
  await page.getByAltText('Annotated frame').waitFor();
  await page.click('#submitRoundBtn');
  await page.locator('#roundStatusPill.addressed').waitFor({timeout:16000});
  await page.locator('.v-pill',{hasText:'v2'}).click();
  await page.waitForFunction(()=>document.querySelector('video').duration===3);
  for(const action of ['approve','reopen']) assert(await page.isEnabled('[data-act='+action+']'));
  assert.equal(requests.length,2);
  assert.deepEqual(errors,[]);
});
