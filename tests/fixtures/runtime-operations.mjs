// Only the Node driver sets up synthetic projects. Each operation, including
// every retry and continuation, runs in a fresh, identified CLI process.
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {digest, json, ROOT, treeHash, write} from '../../src/common.mjs';
import {withLock} from '../../src/integrity.mjs';
import {changeStudio, initStudio, revision, scriptSnapshot} from '../../src/studio.mjs';
import {describeOperations, validatePacket} from '../../src/studio-operation-schema.mjs';
import {verifyScriptPlan} from '../../src/studio-script.mjs';
import {checkTraversal} from './runtime-traversal.mjs';

const preload = join(import.meta.dirname,'runtime-agent-preload.mjs');
const cli = [join(ROOT,'src/cli.mjs'),'studio','ops'];
const receipt = replayed => ({version:1,target:'script',revision:2,replayed});
const config = {note:'PRIVATE',scale:0.75};

function commands(runners,versions) {
  return async (runtime,kind,args,expected,options={}) => {
    const {executable,run} = runners[runtime];
    const {fault,discard} = options;
    const settings = fault ? {FOLIO_TEST_FAULT:fault} : {};
    const {status,pid,stdout,stderr} = await run(['--import',preload,...args],settings,options);
    const [header,...lines] = stderr.split('\n');
    const actual = JSON.parse(header);
    versions[runtime] ??= actual.version;
    assert.match(versions[runtime],/^\d+\.\d+\.\d+$/);
    assert.deepEqual(actual,{runtime,version:versions[runtime],executable,pid});
    if (fault) assert.equal(lines.shift(),'Injected '+fault);
    const error = lines.join('\n');
    assert.equal(status ? stdout : error,'');
    if (discard) {
      assert.equal(status,0);
      return;
    }
    const raw = status ? error : stdout;
    assert.doesNotMatch(raw,/PRIVATE/);
    const data = JSON.parse(raw);
    assert.equal(raw,JSON.stringify(data)+'\n');
    if (status) validatePacket('error',data);
    else if (kind === 'describe') assert.deepEqual(data,describeOperations());
    else validatePacket(kind === 'apply' ? 'receipt' : kind,data);
    assert.equal(status,data.code ? 1 : 0);
    assert.ok([expected].flat().includes(data.code));
    return data;
  };
}

async function workshop(cwd,command) {
  const dir = mkdtempSync(join(cwd,'agent trial '));
  const {root} = initStudio(join(dir,'Workshop'));
  const video = 'gears';
  await changeStudio(root,{action:'add',data:{id:video,title:'Gears',format:'hd'}});
  const save = (target,base,text) => changeStudio(root,{action:'save',video,target,base,outputs:{text,config}});
  for (const target of ['story','script']) await save(target,0,'Show the axle 🛞.\n');
  const ops = (rt,args,...rest) => command(rt,args[0],[...cli,root,...args],...rest);
  const scope = (rt,args,code) => command(rt,'list',[join(import.meta.dirname,'runtime-scope.mjs'),root,...args],code);
  const folder = join(root,'videos/gears/stages/script');
  const state = join(root,'.folio');
  const original = readFileSync(join(folder,'v1.json'));
  const read = join(dir,'read.json');
  async function plan(rt,name='axle') {
    const before = treeHash(root);
    const packet = await ops(rt,['read',video,'script']);
    write(read,JSON.stringify(packet)+'\n');
    const draft = join(dir,name+'.txt'), file = join(dir,name+'.json');
    const text = 'Watch the '+name+' stay still. 🛞\n';
    write(draft,text);
    const data = await ops(rt,['plan','--read',read,'--text-file',draft]);
    const fingerprint = verifyScriptPlan(scriptSnapshot(root,video).binding,data,data.planDigest);
    assert.equal(data.text,text);
    assert.equal(data.assignmentDigest,packet.assignmentDigest);
    assert.equal(treeHash(root),before);
    write(file,JSON.stringify(data)+'\n');
    return {data,file,draft,fingerprint};
  }
  const apply = (rt,{data,file},...rest) => ops(rt,['apply','--plan',file,'--accept',data.planDigest],...rest);
  function checkSaved({data,fingerprint},neighbors=[]) {
    const saved = revision(root,video,'script',2);
    assert.deepEqual(saved.outputs,{text:data.text,config});
    assert.deepEqual(saved.inputs,{story:1});
    assert.equal(saved.status,'draft');
    assert.equal(saved.operation.operationId,data.operationId);
    assert.equal(saved.operation.requestFingerprint,fingerprint);
    assert.deepEqual(readFileSync(join(folder,'v1.json')),original);
    assert.deepEqual(readdirSync(folder).sort(),['v1.json','v2.json']);
    assert.deepEqual(readdirSync(state),neighbors);
  }
  return {dir,root,folder,state,ops,scope,save,plan,apply,checkSaved};
}

// Damage just one numeric token, leaving the parsed JS number unchanged.
async function rounded(file,field,root,refuse) {
  const original = readFileSync(file,'utf8');
  const damaged = original.replace('"'+field+'": 1','"'+field+'": 1.00000000000000001');
  assert.notEqual(damaged,original);
  writeFileSync(file,damaged);
  const before = treeHash(root);
  await refuse();
  assert.equal(treeHash(root),before);
  writeFileSync(file,original);
}

async function recover({root,folder,ops,plan,apply,save,checkSaved},from,to) {
  const first = await plan(from);
  const other = await plan(to,'wheel');
  await rounded(join(folder,'../story/v1.json'),'version',root,() => apply(to,first,'UNAVAILABLE'));
  await apply(to,first,undefined,{discard:true});
  checkSaved(first);
  await save('script',2,'A later edit.');
  const before = treeHash(root);
  const replay = await apply(from,first);
  assert.deepEqual(replay,receipt(true));
  const history = await ops(to,['list','revisions','gears','script']);
  assert.deepEqual(history.items.map(item=>item.id),['v1','v2','v3']);
  await rounded(join(folder,'v2.json'),'story',root,() => apply(from,first,'UNAVAILABLE'));
  write(first.file,{...first.data,text:'Unreviewed'});
  await apply(to,first,'INVALID_REQUEST');
  const {operationId} = first.data;
  const collision = {...other.data,operationId,planDigest:digest(other.fingerprint,operationId)};
  write(other.file,collision);
  await apply(from,{file:other.file,data:collision},'ID_REUSED');
  assert.equal(treeHash(root),before);
  return {recoveredRevision:replay.revision,latestRevision:history.items.at(-1).revision};
}

async function conflict({root,dir,plan,apply,save,folder},from,to) {
  const first = await plan(from);
  await save('story',1,'Show the teeth.');
  const before = treeHash(root);
  const result = await apply(to,first,'STALE_INPUT');
  assert.equal(treeHash(root),before);
  assert.equal(readFileSync(first.draft,'utf8'),first.data.text);
  assert.deepEqual(readdirSync(folder),['v1.json']);
  // Even an identical copy under the original path needs new approval.
  const original = join(dir,'Original');
  renameSync(root,original);
  cpSync(original,root,{recursive:true});
  assert.equal((await apply(to,first,'INVALID_REQUEST')).field,'accept');
  assert.equal(treeHash(root),before);
  assert.equal(treeHash(original),before);
  return result.code;
}

// Hold a real Studio lock until each subprocess has filed its own claim.
// This distinguishes simultaneous writers from two sequential invocations.
async function contend({root,state,apply},writers,cancel=false) {
  const lock = join(state,'studio.lock');
  const children = [];
  let tasks, settled;
  try {
    await withLock(lock,async () => {
      const held = treeHash(root);
      tasks = writers.map(([rt,plan,expected]) => apply(rt,plan,expected,{onStart:child=>children.push(child)}));
      // Observe early exits even if a command fails before claiming its lock.
      settled = Promise.allSettled(tasks);
      const deadline = Date.now()+8000;
      while (readdirSync(state).filter(name=>name.startsWith('studio.lock.claim-')).length !== writers.length+1) {
        assert.ok(Date.now()<deadline && children.every(child=>child.exitCode===null && child.signalCode===null));
        await wait(10);
      }
      if (cancel) {
        assert.ok(children[0].kill('SIGINT'));
        await tasks[0];
        assert.equal(treeHash(root),held);
      }
    });
    return await Promise.all(tasks);
  } finally {
    await settled;
  }
}

async function race(project,same) {
  const {plan,checkSaved} = project;
  const a = await plan('node');
  const b = same ? a : await plan('bun','wheel');
  const expected = same ? undefined : [undefined,'STALE_TARGET'];
  const results = await contend(project,[['node',a,expected],['bun',b,expected]]);
  const winner = results.findIndex(r => r.replayed===false);
  assert.ok(winner>=0);
  assert.deepEqual(results[winner],receipt(false));
  if (same) assert.deepEqual(results[1-winner],receipt(true));
  else assert.equal(results[1-winner].code,'STALE_TARGET');
  checkSaved([a,b][winner]);
}

async function interrupt(project,from,to) {
  const {root,plan,apply,checkSaved} = project;
  const first = await plan(from);
  const before = treeHash(root);
  await contend(project,[[to,first,'CANCELLED']],true);
  assert.equal(treeHash(root),before);
  assert.deepEqual(await apply(from,first),receipt(false));
  checkSaved(first);
}

async function publication({root,state,folder,plan,apply,checkSaved},from,to,fault) {
  const first = await plan(from);
  const neighbor = join(state,'unrelated');
  write(neighbor,'keep');
  const before = treeHash(root);
  const error = await apply(to,first,'UNKNOWN_RESULT',{fault});
  assert.equal(error.field,'revision');
  const published = fault === 'EIO';
  if (!published) assert.equal(treeHash(root),before);
  else assert.equal(json(join(folder,'v2.json')).operation.operationId,first.data.operationId);
  const uncertain = treeHash(root);
  assert.deepEqual(await apply(from,first),receipt(published));
  if (published) assert.equal(treeHash(root),uncertain);
  const saved = treeHash(root);
  assert.deepEqual(await apply(to,first),receipt(true));
  assert.equal(treeHash(root),saved);
  assert.equal(readFileSync(neighbor,'utf8'),'keep');
  checkSaved(first,['unrelated']);
}

export async function checkOperations(cwd,runners,stage) {
  const versions = {node:process.versions.node};
  const command = commands(runners,versions);
  const fresh = () => workshop(cwd,command);
  for (const rt of ['node','bun']) await command(rt,'describe',[...cli,'describe']);
  stage('10-B traversal');
  await checkTraversal(await fresh());
  const directions = [];
  for (const [from,to] of [['node','bun'],['bun','node']]) {
    stage('10-C '+to+' save and '+from+' replay');
    const recovered = await recover(await fresh(),from,to);
    stage('10-C '+to+' stale Story');
    const stale = await conflict(await fresh(),from,to);
    directions.push({plannedBy:from,appliedBy:to,...recovered,conflict:stale});
    stage('10-D '+to+' cancelled lock wait');
    await interrupt(await fresh(),from,to);
    for (const fault of ['ENOSPC','EACCES','EIO']) {
      stage('10-D '+to+' '+fault);
      await publication(await fresh(),from,to,fault);
    }
  }
  stage('10-C concurrent saves');
  for (const same of [true,false]) await race(await fresh(),same);
  return {...versions,directions};
}
