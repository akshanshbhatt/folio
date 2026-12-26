// One measured 10-H sample. The driver verifies its own disposable
// assignment. No command output, paths or plan identifiers go in reports.
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {digest, ROOT, write} from '../../src/common.mjs';
import {changeStudio, initStudio, revision, scriptSnapshot, studioContext} from '../../src/studio.mjs';
import {watchStudioFolders} from '../../src/studio-cuts.mjs';
import {studioOperation} from '../../src/studio-operations.mjs';
import {verifyScriptPlan} from '../../src/studio-script.mjs';
import {totals} from './runtime-qualification.mjs';

const cli = [join(ROOT,'src/cli.mjs'),'studio'];
const preload = join(import.meta.dirname,'runtime-agent-preload.mjs');
const grouped = join(import.meta.dirname,'runtime-assignment-batch.mjs');
const video = 'gears', target = 'script', draft = 'Watch the axle stay still.\n';
const config = {note:'PRIVATE',scale:0.75};
const receipt = replayed => ({version:1,target,revision:2,replayed});

// Include directory entries, original Script, Story and lock state. Only
// the single accepted v2 file may differ after the first publication.
function contents(root,except) {
  return digest(readdirSync(root,{recursive:true,withFileTypes:true}).map(entry=>{
    const path = join(entry.parentPath,entry.name);
    assert.ok(entry.isDirectory() || entry.isFile());
    return path === except ? null : [path,entry.isFile() ? digest(readFileSync(path)) : null];
  }).filter(Boolean).sort(([a],[b])=>a<b?-1:a>b?1:0));
}

async function sample(dir,{runtime,version,executable,run},index) {
  const {root} = initStudio(join(dir,'Workshop'));
  await changeStudio(root,{action:'add',data:{id:video,title:'Gears',format:'hd'}});
  for (const name of ['story','script','visuals','audio']) {
    await changeStudio(root,{action:'save',video,target:name,base:0,outputs:{text:'Show the axle.\n',config}});
  }
  const before = contents(root);
  const initial = studioContext(root,video,target);
  const consumers = await studioOperation(root,{version:1,operation:'list',kind:'consumer',
    parent:{kind:'target',video,target}});
  assert.deepEqual(consumers.items.map(row=>[row.id,row.revision]),[['audio',1],['visuals',1]]);
  const read = await studioOperation(root,{version:1,operation:'read',video,target});
  assert.equal(initial.assignment.digest,read.assignmentDigest);
  assert.equal(read.base,1);
  assert.deepEqual(read.inputs,{story:1});
  const ops = [...cli,'ops',root];

  async function timed(args) {
    const result = await run(['--import',preload,...args],{},{measure:true});
    const {pid,status,stdout,stderr,ms,peakBytes} = result;
    assert.equal(status,0);
    assert.ok(Number.isSafeInteger(pid) && pid>0);
    assert.deepEqual(JSON.parse(stderr),{runtime,version,executable,pid});
    assert.ok(Number.isFinite(ms) && ms>0 && Number.isSafeInteger(peakBytes) && peakBytes>0);
    return {stdout,metrics:{ms,peakBytes,bytes:Buffer.byteLength(stdout)}};
  }
  async function command(args,expected,spaces) {
    const {stdout,metrics} = await timed(args);
    assert.equal(stdout,JSON.stringify(expected,null,spaces)+'\n');
    return {stdout,metrics};
  }

  // Alternate the extra Node process around the three reads. It is never
  // part of the measured six-command assignment.
  const node = runtime==='node';
  let batch;
  if (node && index%2) batch = await timed([grouped,root]);
  const context = await command([...cli,'context',root,video,'--target',target],initial,2);
  const listing = await command([...ops,'list','consumers',video,target],consumers);
  const guarded = await command([...ops,'read',video,target],read);
  if (node) {
    batch ??= await timed([grouped,root]);
    assert.equal(batch.stdout,context.stdout+listing.stdout+guarded.stdout);
  }

  const packet = join(dir,'read.json'), text = join(dir,'draft.txt'), approval = join(dir,'plan.json');
  write(packet,guarded.stdout);
  write(text,draft);
  const plan = await timed([...ops,'plan','--read',packet,'--text-file',text]);
  const proposal = JSON.parse(plan.stdout);
  assert.equal(plan.stdout,JSON.stringify(proposal)+'\n');
  const {operationId,planDigest,...intent} = proposal;
  assert.deepEqual(intent,{version:1,video,target,base:1,inputs:{story:1},assignmentDigest:read.assignmentDigest,
    text:draft,changedFields:['outputs.text'],revision:2,status:'draft'});
  const {binding} = scriptSnapshot(root,video);
  const requestFingerprint = verifyScriptPlan(binding,proposal,planDigest);
  assert.equal(contents(root),before);
  write(approval,plan.stdout);
  const apply = [...ops,'apply','--plan',approval,'--accept',planDigest];
  const saved = await command(apply,receipt(false));
  const next = revision(root,video,target,2);
  assert.deepEqual(next,{...initial.items.script.current,version:2,parent:1,status:'draft',created:next.created,
    outputs:{text:draft,config},inputs:{story:1},operation:{operationId,actorId:binding.actorId,requestFingerprint}});
  assert.equal(contents(root,join(root,'videos/gears/stages/script/v2.json')),before);
  const published = contents(root);
  const replay = await command(apply,receipt(true));
  assert.equal(contents(root),published);

  const steps = {context:context.metrics,list:listing.metrics,read:guarded.metrics,
    plan:plan.metrics,save:saved.metrics,replay:replay.metrics};
  return {...steps,...totals(steps),...(node ? {batch:batch.metrics} : {})};
}

export async function assignment(cwd,runner,index) {
  const dir = mkdtempSync(join(cwd,'assignment '));
  const owned = watchStudioFolders(dir);
  try {
    return await sample(dir,runner,index);
  } catch {
    throw Error('Incomplete Script assignment.');
  } finally {
    assert.ok(owned());
    rmSync(dir,{recursive:true});
  }
}
