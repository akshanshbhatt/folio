// The collector refuses partial comparisons. The evaluator also checks files
// from disk independently and never executes a command found in a report.
import assert from 'node:assert/strict';
import {realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';

export const sizes={agents:100,interactive:1,proofs:6,cuts:3};
export function totals({context,list,read,plan,save,replay}) {
  const combine=(...steps)=>({
    ms:steps.reduce((n,row)=>n+row.ms,0),
    peakBytes:Math.max(...steps.map(row=>row.peakBytes)),
    bytes:steps.reduce((n,row)=>n+row.bytes,0),
  });
  const individual=combine(context,list,read);
  return {individual,assignment:combine(individual,plan,save,replay)};
}
const order=(run,i)=>(i+run)%2?'bun':'node';
const hex=/^[a-f0-9]{64}$/;
const version=/^\d+\.\d+\.\d+$/;
const metrics=['ms','peakBytes','bytes'];
const fields=(record,expected)=>assert.deepEqual(Object.keys(record).sort(),[...expected].sort());
const positive=n=>assert.ok(Number.isSafeInteger(n)&&n>0);
function metric(sample,extras=[]){
  fields(sample,[...metrics,...extras]);
  assert.ok(Number.isFinite(sample.ms)&&sample.ms>0&&sample.ms<=Number.MAX_SAFE_INTEGER);
  positive(sample.bytes);
  positive(sample.peakBytes);
  if (extras.includes('picture')) assert.match(sample.picture,hex);
}

// Alternate the lead engine, including the first pair in the second run.
// Interactive samples are collected in blocks to keep one render active.
export async function collect(kind,runners,measure) {
  const runs=[];
  for(let run=0;run<2;run++){
    const pairs=[];
    for(let i=kind==='agents'?-3:0;i<sizes[kind];i++){
      const first=order(run,i), pair={first,index:i};
      for(const engine of first==='node'?runners:runners.toReversed()){
        pair[engine.runtime]=await measure(engine,i+run);
      }
      if(i>=0)pairs.push(pair);
    }
    runs.push(pairs);
  }
  return runs;
}

function verify(report,kind){
  fields(report,['kind','version','runs','environment','tools','failed','skipped','providerRequests','registryRequests']);
  fields(report.tools,['ffmpeg','ffprobe','canvas','browser']);
  assert.equal(report.kind,kind);
  assert.equal(report.version,1);
  assert.equal(report.failed,0);
  assert.equal(report.skipped,0);
  assert.equal(report.providerRequests,0);
  assert.equal(report.registryRequests,0);
  for(const tool of ['ffmpeg','ffprobe','canvas','browser'])assert.match(report.tools[tool],/^\d+(\.\d+){1,3}[-\w.]*$/);
  assert.equal(report.runs.length,2);
  const pictures=new Map();
  function same(key,value){
    if(!pictures.has(key)) pictures.set(key,value);
    assert.equal(pictures.get(key),value);
  }
  return report.runs.map((pairs,run)=>{
    assert.equal(pairs.length,sizes[kind]);
    const rows={};
    function add(name,a,b,extras=[]){
      metric(a,extras);
      (rows[name]??={node:[],bun:[]}).node.push(a);
      if(name==='batch')return;
      metric(b,extras);
      assert.equal(a.bytes,b.bytes);
      rows[name].bun.push(b);
    }
    for(const [i,pair] of pairs.entries()){
      fields(pair,['index','first','node','bun']);
      assert.equal(pair.index,i);
      assert.equal(pair.first,order(run,i));
      const {node,bun}=pair;
      if(kind==='agents'){
        const jobs=['context','list','read','plan','save','replay','individual','assignment'];
        fields(node,[...jobs,'batch']);
        fields(bun,jobs);
        for(const job of jobs)add(job,node[job],bun[job]);
        add('batch',node.batch);
        assert.equal(node.individual.bytes,node.batch.bytes);
        for(const row of [node,bun]){
          const {individual,assignment}=row;
          assert.deepEqual({individual,assignment},totals(row));
        }
      } else if(kind==='interactive'){
        for(const row of [node,bun])fields(row,['idle','render']);
        for(const mode of ['idle','render']){
          for(const row of [node,bun])fields(row[mode],['scoped','search','edit','seek']);
          for(const field of ['scoped','search','edit','seek']){
            const a=node[mode][field],b=bun[mode][field];
            assert.equal(a.length,100);
            assert.equal(b.length,100);
            for(let j=0;j<100;j++){
              add(mode+'.'+field,a[j],b[j],field==='seek'?['picture']:[]);
              assert.equal(a[j].peakBytes,node[mode].scoped[0].peakBytes);
              assert.equal(b[j].peakBytes,bun[mode].scoped[0].peakBytes);
              if(field==='seek'){
                assert.equal(a[j].bytes,960*540*4);
                for(const rows of [a,b])same(j,rows[j].picture);
              }
            }
          }
          assert.equal(new Set(node[mode].seek.map(s=>s.picture)).size,100);
        }
      } else if(kind==='proofs'){
        for(const row of [node,bun])fields(row,['cold','warm']);
        for(const cache of ['cold','warm']){
          add(cache,node[cache],bun[cache],['picture']);
          same('proof-bytes',node[cache].bytes);
          for(const row of [node,bun])same('proof',row[cache].picture);
        }
      } else {
        for(const row of [node,bun])fields(row,['uhd30','uhd60']);
        assert.notEqual(node.uhd30.picture,node.uhd60.picture);
        for(const fps of [30,60]){
          const job='uhd'+fps;
          add(job,node[job],bun[job],['frames','picture','audio','dropped','total','playbackSeconds']);
          for(const s of [node[job],bun[job]]){
            assert.match(s.audio,hex);
            same(job,s.picture);
            same(job+'-bytes',s.bytes);
            same('audio',s.audio);
            assert.equal(s.frames,600*fps);
            assert.ok(Number.isFinite(s.playbackSeconds)&&s.playbackSeconds>=9&&s.playbackSeconds<=601);
            positive(s.total);
            const expected=s.playbackSeconds*fps;
            assert.ok(Math.abs(s.total-expected)<=expected*.1 && s.total<=s.frames);
            assert.ok(Number.isSafeInteger(s.dropped)&&s.dropped>=0&&s.dropped<=s.total);
          }
        }
      }
    }
    return rows;
  });
}

function summary(samples) {
  const times=samples.map(s=>s.ms).sort((a,b)=>a-b), count=times.length;
  const medianMs=(times[Math.floor((count-1)/2)]+times[Math.floor(count/2)])/2;
  return {count,medianMs,p95Ms:times[Math.ceil(count*.95)-1],
    peakBytes:Math.max(...samples.map(s=>s.peakBytes)),maxMs:times.at(-1)};
}

function compare(rows,index,reasons) {
  const output={};
  for(const [job,{node,bun}] of Object.entries(rows)){
    const base=summary(node);
    if(job==='batch'){ output.batch={node:base};continue; }
    const candidate=summary(bun);
    output[job]={node:base,bun:candidate};
    const fail=issue=>reasons.push('Run '+(index+1)+' '+job+' · '+issue);
    const limit={context:70,read:70,assignment:80}[job];
    if(limit && candidate.medianMs*100>base.medianMs*limit)fail('median improvement below target');
    if(candidate.peakBytes*10>base.peakBytes*11)fail('peak memory regression');
    const time=base.count<100?'medianMs':'p95Ms';
    if(candidate[time]*10>base[time]*11)fail(time+' regression');
    for(const [engine,stats,samples] of [['node',base,node],['bun',candidate,bun]]){
      if(job.endsWith('.edit')&&stats.p95Ms>=150)fail(engine+' save latency');
      if(job.endsWith('.seek')&&stats.p95Ms>=100)fail(engine+' seek latency');
      if(job.startsWith('uhd')){
        stats.maxDropRate=Math.max(...samples.map(s=>s.dropped/s.total));
        if(stats.maxDropRate>=.01)fail(engine+' playback drops');
      }
    }
  }
  return output;
}

function checkHost(env) {
  fields(env,['versions','binaries','revision','lock','clean','platform','arch','cpu','os','storage','power','cohort']);
  fields(env.versions,['node','bun']);
  fields(env.binaries,['node','bun']);
  assert.match(env.revision,/^[a-f0-9]{40,64}$/);
  assert.match(env.lock,hex);
  assert.match(env.cohort,/^[a-f0-9]{32}$/);
  assert.equal(env.clean,true);
  for(const key of ['node','bun']){
    assert.match(env.versions[key],version);
    assert.match(env.binaries[key],hex);
  }
  assert.notEqual(env.binaries.node,env.binaries.bun);
  for(const key of ['cpu','os','storage'])assert.ok(typeof env[key]==='string'&&env[key].length);
  assert.ok(['ac','battery'].includes(env.power));
  assert.ok(['darwin','linux'].includes(env.platform));
  assert.ok(['arm64','x64'].includes(env.arch));
}

function restored(report,env){
  assert.match(report.npm,version);
  assert.deepEqual(report,{...env.versions,environment:env,npm:report.npm,upgrade:'verified',
    interrupted:'blocked',startupFailure:'blocked',jobs:{active:'blocked',uncertain:'blocked',reconciled:1,replayed:0},
    backups:{verified:2,damaged:'blocked',oldApproval:'blocked'},projects:{existing:[1,2,3],fresh:[1,2,3]},
    recoveredReceipts:2,mediaChecks:2,registryRequests:0});
}

export function assess(records) {
  const reasons=[],runs=[{},{}];
  const env=records.agents?.environment;
  try{ checkHost(env); }catch{ reasons.push('Check the source, host and build record'); }
  try{ restored(records.rollback,env); }catch{ reasons.push('10-K · rollback incomplete or blocked'); }
  for(const kind of Object.keys(sizes)){
    try{
      const report=records[kind];
      assert.deepEqual(report.environment,env);
      assert.deepEqual(report.tools,records.agents.tools);
      verify(report,kind).forEach((rows,i)=>Object.assign(runs[i],compare(rows,i,reasons)));
    }catch{ reasons.push('10-H · missing or invalid '+kind+' comparison'); }
  }
  return {decision:reasons.length?'keep-node':'ready-for-review',reasons,runs};
}

async function toolVersions({run,runtime,executable,version}){
  const browser=process.env.FOLIO_BROWSER||process.env.FOLIOFILM_BROWSER;
  if(browser)assert.ok(isAbsolute(browser));
  const settings=browser?{FOLIO_BROWSER:realpathSync(browser)}:{};
  const result=await run([join(import.meta.dirname,'runtime-tools.mjs')],settings,{timeout:30000,measure:'tree'});
  assert.equal(result.status,0);
  assert.equal(result.stderr,'');
  const {identity,tools}=JSON.parse(result.stdout);
  assert.deepEqual(identity,{pid:result.pid,runtime,executable,version});
  return tools;
}

export async function trial(cwd,runners,kind,stage){
  stage('10-H prerequisites');
  const tools=await toolVersions(runners[0]);
  assert.deepEqual(await toolVersions(runners[1]),tools);
  const name={agents:'assignment',interactive:'interactive',proofs:'proofs',cuts:'cuts'}[kind];
  const measure=(await import('./runtime-'+name+'.mjs'))[name];
  const runs=await collect(kind,runners,async (runner,index)=>{
    stage('10-H '+kind+' '+runner.runtime+' pair '+(index+1));
    return measure(cwd,runner,index);
  });
  stage('10-H '+kind+' verification');
  const report={kind,version:1,runs,failed:0,skipped:0,providerRequests:0,tools};
  verify({...report,environment:null,registryRequests:0},kind);
  for(const runner of runners)assert.deepEqual(await toolVersions(runner),tools);
  return report;
}
