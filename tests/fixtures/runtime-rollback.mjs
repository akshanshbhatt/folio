// 10-K changes only disposable folders owned by check-runtime. The retained
// installation and the candidate have separate dependency trees.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chmodSync,copyFileSync,cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,
  readdirSync,readFileSync,realpathSync,renameSync} from 'node:fs';
import {homedir,hostname} from 'node:os';
import {delimiter,dirname,isAbsolute,join} from 'node:path';
import {ROOT,digest,ff,json,treeHash,write} from '../../src/common.mjs';
import {finish,jobSnapshot,lockedQueue} from '../../src/studio-queue.mjs';

const fixture=name=>join(import.meta.dirname,'runtime-rollback-'+name+'.mjs');
const preload=join(import.meta.dirname,'runtime-agent-preload.mjs');
const project='tests/fixtures/runtime-rollback-project.mjs';
const video='gears';
const movie=root=>join(root,'videos',video,'cuts','gears.mp4');
const fileHash=file=>digest(readFileSync(file));

// Copy only lock-pinned archives into a private npm cache. npm never writes
// logs to the user's profile, nor does it repair an incomplete source cache.
function offlineCache(cwd) {
  const source=process.env.npm_config_cache ?? join(homedir(),'.npm');
  assert.ok(isAbsolute(source));
  const cache=join(cwd,'cache');
  for(const [name,item] of Object.entries(json(join(ROOT,'package-lock.json')).packages)){
    if (!name) continue;
    const [,encoded]=/^sha512-([a-zA-Z0-9+/]+={0,2})$/.exec(item.integrity);
    const hex=Buffer.from(encoded,'base64').toString('hex');
    const file=join('_cacache/content-v2/sha512',hex.slice(0,2),hex.slice(2,4),hex.slice(4));
    const from=join(source,file),to=join(cache,file);
    if (item.optional && !existsSync(from)) continue;
    assert.ok(lstatSync(from).isFile());
    mkdirSync(dirname(to),{recursive:true});
    copyFileSync(from,to);
    assert.equal(createHash('sha512').update(readFileSync(to)).digest('base64'),encoded);
  }
  return cache;
}

function commands() {
  return async ({runtime,executable,run,version},args)=>{
    const {status,stdout,stderr,pid}=await run(['--import',preload,...args],{},{timeout:60000});
    const [header,...rest]=stderr.trimEnd().split('\n');
    assert.deepEqual(JSON.parse(header),{runtime,version,pid,executable});
    if(status!==0) {
      assert.equal(stdout,'');
      return {error:rest.join('\n')};
    }
    assert.equal(rest.length,0);
    return {data:JSON.parse(stdout)};
  };
}

function checkout(cwd) {
  const dir=mkdtempSync(join(cwd,'Folio install '));
  for(const name of ['src','adapters','package.json','package-lock.json',project]){
    cpSync(join(ROOT,name),join(dir,name),{recursive:true});
  }
  return dir;
}

function fingerprint(dir) {
  return digest(...['src','adapters','node_modules'].map(name=>treeHash(join(dir,name))),
    ...['package.json','package-lock.json',project].map(name=>fileHash(join(dir,name))));
}

export function safeToSwitch({queue,history}) {
  return !queue.length && history.every(job=>['succeeded','cancelled'].includes(job.status));
}
const stable=root=>safeToSwitch(jobSnapshot(root,video));

// Exercise the two sides of the save boundary. The successful attempt has a
// matching receipt in history but the queue removal was interrupted. A second
// fixture loses its dispatcher before that receipt and must stay unresolved.
export async function reconcile(root,cwd,deadPid,trySwitch) {
  async function attempt(project,status) {
    const before=treeHash(project);
    assert.equal(jobSnapshot(project,video).history[0].status,status);
    const outcome=await trySwitch(project);
    assert.equal(outcome,'blocked','Unsafe activation while job status is '+status+'.');
    assert.equal(treeHash(project),before);
    return outcome;
  }
  const stamp=new Date().toISOString();
  const job={id:'first',video,kind:'render',version:'v1',profile:'review',status:'running',
    priority:'normal',startedAt:stamp,createdAt:stamp,updatedAt:stamp,finalizing:true,host:hostname(),pid:process.pid};
  const uncertain=join(cwd,'Lost reply');
  cpSync(root,uncertain,{recursive:true});
  const queueFile='.folio/studio-jobs/.queue.json';
  write(join(uncertain,queueFile),[{...job,pid:deadPid}]);
  const lost=await attempt(uncertain,'unknown');

  write(join(root,queueFile),[job]);
  const active=await attempt(root,'running');
  const result={video,version:'v1',profile:'review',revision:fileHash(movie(root))};
  await lockedQueue(root,queue=>{
    finish(root,queue,queue[0],{status:'succeeded',result});
    // Simulate the crash after archiving the receipt.
    queue.push(job);
  });
  assert.equal(json(join(root,queueFile)).length,1);
  await lockedQueue(root,queue=>assert.equal(queue.length,0));
  const {history}=jobSnapshot(root,video);
  assert.equal(history.length,1);
  assert.deepEqual(history[0].result,result);
  assert.deepEqual(json(join(root,queueFile)),[]);
  assert.ok(stable(root));
  return {active,uncertain:lost,reconciled:history.length};
}

// The only new file permitted on a fresh save is Script v3. Include names
// and directories so removals and unexpected side effects also fail.
export function priorFiles(root) {
  const next=join('videos',video,'stages/script/v3.json');
  return digest(readdirSync(root,{recursive:true}).sort().filter(name=>name!==next).map(name=>{
    const path=join(root,name),stat=lstatSync(path);
    assert.ok(stat.isDirectory() || stat.isFile());
    return [name,stat.isDirectory()?null:fileHash(path)];
  }));
}

function draft(installation,invoke) {
  const {runner,dir}=installation;
  async function run(...args) {
    const {error,data}=await invoke(runner,[join(dir,'src/cli.mjs'),'studio',...args]);
    assert.equal(error,undefined);
    return data;
  }
  async function compare(root) {
    const before=treeHash(root);
    const context=await run('context',root,video,'--target','script');
    assert.equal(context.directory,join(root,'videos',video));
    assert.equal(context.review.active,'v1');
    assert.equal(context.review.rounds.length,1);
    assert.equal(context.review.rounds[0].notes[0].text,'Check the axle.');
    assert.equal(context.review.versions[0].video_rel,'cuts/gears.mp4');
    const saved=context.items.script.current;
    assert.equal(saved.version,2);
    assert.deepEqual(saved.outputs.config.command,['worker','one argument']);
    assert.ok(saved.operation.operationId);
    assert.equal(treeHash(root),before);
    return saved;
  }
  async function save(root,version) {
    assert.ok(stable(root));
    const read=await run('ops',root,'read',video,'script');
    assert.equal(read.base,version-1);
    const request=mkdtempSync(join(dirname(root),'Approval '));
    const input=join(request,'read.json'),text=join(request,'draft.txt'),file=join(request,'plan.json');
    write(input,read);
    const words=version===2?'Hold the axle.':'Let the gears turn.';
    write(text,words);
    const plan=await run('ops',root,'plan','--read',input,'--text-file',text);
    assert.equal(plan.text,words);
    assert.equal(plan.revision,version);
    assert.equal(plan.assignmentDigest,read.assignmentDigest);
    write(file,plan);
    const approved=['apply','--plan',file,'--accept',plan.planDigest];
    const receipt=await run('ops',root,...approved);
    assert.deepEqual(receipt,{version:1,target:'script',revision:version,replayed:false});
    return {approved,receipt,operationId:plan.operationId};
  }
  return {run,compare,save};
}

async function frozen(root,read) {
  const files=[root,...readdirSync(root,{recursive:true}).map(name=>join(root,name))];
  const permissions=files.map(path=>{
    const stat=lstatSync(path);
    assert.ok(stat.isDirectory() || stat.isFile());
    return [path,stat.mode&0o777];
  });
  try {
    for(const [path,mode] of permissions) chmodSync(path,mode&~0o222);
    await read();
  }finally{
    for(const [path,mode] of permissions) chmodSync(path,mode);
  }
}

function verifyBackup(folder,expected) {
  for(const name of ['',...readdirSync(folder,{recursive:true})]){
    const stat=lstatSync(join(folder,name));
    assert.ok(stat.isDirectory() || stat.isFile(),'Backup contains a redirected file.');
  }
  assert.ok(treeHash(folder)===expected,'Backup changed. Preserve both copies.');
}
export function restoreCopy(cwd,backup,expected) {
  verifyBackup(backup,expected);
  const restore=join(mkdtempSync(join(cwd,'Restore ')),'project');
  cpSync(backup,restore,{recursive:true,errorOnExist:true,force:false});
  verifyBackup(restore,expected);
  return restore;
}

async function backup(cwd,root,saved,retained,invoke) {
  const copy=mkdtempSync(join(cwd,'Backup '));
  const expected=treeHash(root);
  cpSync(root,copy,{recursive:true});
  const api=draft(retained,invoke);
  verifyBackup(copy,expected);
  await frozen(copy,async()=>{
    const read=await api.run('ops',copy,'read',video,'script');
    assert.equal(read.base,2);
    assert.equal(read.text,'Hold the axle.');
  });
  const restore=restoreCopy(cwd,copy,expected);
  // Only a disposable restore can be rebound. The untouched backup retains
  // every original byte, including its registry's absolute project path.
  const path=join(restore,'.folio/review/projects.json'),registry=json(path);
  assert.equal(registry.projects[video].project_root,join(root,'videos',video));
  registry.projects[video].project_root=join(restore,'videos',video);
  write(path,registry);
  const restored=await api.compare(restore);
  assert.equal(restored.operation.operationId,saved.operationId);
  const before=treeHash(restore);
  const {error}=await invoke(retained.runner,[join(retained.dir,'src/cli.mjs'),'studio','ops',restore,...saved.approved]);
  assert.equal(JSON.parse(error).code,'INVALID_REQUEST');
  assert.equal(JSON.parse(error).field,'accept');
  assert.equal(treeHash(restore),before);
  // Corrupt only this extra copy. A mismatched backup cannot be restored.
  write(movie(restore),'incomplete');
  assert.throws(()=>restoreCopy(cwd,restore,before),/backup changed/i);
  assert.equal(treeHash(copy),expected);
  assert.equal(treeHash(root),expected);
}

export async function checkRollback(cwd,[node,bun],stage) {
  const versions={node:node.version,bun:bun.version},invoke=commands();
  stage('10-K offline setup');
  const cache=offlineCache(cwd);
  const cli=realpathSync(process.env.PATH.split(delimiter).filter(isAbsolute)
    .map(dir=>join(dir,'npm')).find(file=>existsSync(file)));
  const version=await node.run([cli,'--version'],{npm_config_offline:'true',npm_config_update_notifier:'false'});
  assert.equal(version.status,0);
  const npm=version.stdout.trim();
  assert.match(npm,/^\d+\.\d+\.\d+$/);
  const lock=fileHash(join(ROOT,'package-lock.json'));
  async function install(runner,mode='clean') {
    const dir=checkout(cwd);
    const {data}=await invoke(node,[fixture('install'),cli,dir,cache,mode]);
    assert.equal(fileHash(join(dir,'package-lock.json')),lock);
    assert.ok(!existsSync(join(dir,'bun.lock')) && !existsSync(join(dir,'bun.lockb')));
    return {dir,runner,installed:data.installed};
  }
  async function activate({dir,runner,installed},...projects) {
    if (!projects.every(stable) || !installed || !existsSync(join(dir,'node_modules/.package-lock.json')) ||
        fileHash(join(dir,'package-lock.json'))!==lock) return 'blocked';
    const {data,error}=await invoke(runner,[join(dir,project),'startup']);
    if (error) {
      assert.match(error,/@napi-rs\/canvas/);
      return 'blocked';
    }
    assert.equal(data.ready,true);
    return 'verified';
  }
  stage('10-K offline Node installation');
  const retained=await install(node);
  assert.equal(await activate(retained),'verified');
  const pinned=fingerprint(retained.dir),reference=draft(retained,invoke);
  async function create(installation,kind) {
    const root=join(cwd,kind+' project');
    const {data}=await invoke(installation.runner,[join(installation.dir,project),'create',root,kind]);
    assert.equal(data.bytes,lstatSync(movie(root)).size);
    const saved=await draft(installation,invoke).save(root,2);
    return {root,saved,kind};
  }
  stage('10-K existing project');
  const existing=await create(retained,'existing');
  const jobs=await reconcile(existing.root,cwd,version.pid,root=>activate(retained,root));
  assert.equal(await activate(retained,existing.root),'verified');
  await backup(cwd,existing.root,existing.saved,retained,invoke);
  const before=treeHash(existing.root);

  stage('10-K interrupted installation');
  const partial=await install(bun,'interrupt');
  const interrupted=await activate(partial,existing.root);
  assert.equal(interrupted,'blocked');
  assert.equal(treeHash(existing.root),before);
  await reference.compare(existing.root);

  stage('10-K failed startup');
  const candidate=await install(bun);
  const canvas=join(candidate.dir,'node_modules/@napi-rs/canvas');
  const removed=join(cwd,'Held dependency');
  renameSync(canvas,removed);
  const startupFailure=await activate(candidate,existing.root);
  assert.equal(startupFailure,'blocked');
  assert.equal(treeHash(existing.root),before);
  renameSync(removed,canvas);

  stage('10-K clean upgrade');
  const upgrade=await activate(candidate,existing.root);
  assert.equal(upgrade,'verified');
  await frozen(existing.root,()=>draft(candidate,invoke).compare(existing.root));
  assert.equal(treeHash(existing.root),before);
  const fresh=await create(candidate,'fresh');
  await backup(cwd,fresh.root,fresh.saved,retained,invoke);

  stage('10-K return to Node');
  assert.equal(fingerprint(retained.dir),pinned);
  assert.equal(await activate(retained,existing.root,fresh.root),'verified');
  assert.equal(treeHash(existing.root),before);
  const projects={};
  let mediaChecks=0,recoveredReceipts=0;
  for(const {root,saved,kind} of [existing,fresh]){
    assert.ok(stable(root));
    const snapshot=treeHash(root);
    await frozen(root,()=>reference.compare(root));
    ff(['-v','error','-xerror','-i',movie(root),'-f','null','-']);
    mediaChecks++;
    const replay=await reference.run('ops',root,...saved.approved);
    assert.deepEqual(replay,{...saved.receipt,replayed:true});
    assert.equal(treeHash(root),snapshot);
    recoveredReceipts++;
    const folder=join(root,'videos',video,'stages/script');
    assert.deepEqual(readdirSync(folder).sort(),['v1.json','v2.json']);
    const earlier=priorFiles(root);
    const v3=await reference.save(root,3);
    assert.deepEqual(readdirSync(folder).sort(),['v1.json','v2.json','v3.json']);
    assert.equal(priorFiles(root),earlier);
    assert.ok(lstatSync(join(folder,'v3.json')).isFile());
    const latest=json(join(folder,'v3.json'));
    assert.equal(latest.operation.operationId,v3.operationId);
    assert.equal(latest.outputs.text,'Let the gears turn.');
    assert.deepEqual(latest.outputs.config,json(join(folder,'v2.json')).outputs.config);
    projects[kind]=[1,2,3].map(v=>json(join(folder,'v'+v+'.json')).version);
  }
  assert.ok(stable(existing.root) && stable(fresh.root));
  jobs.replayed=jobSnapshot(existing.root,video).history.length+jobSnapshot(fresh.root,video).history.length-jobs.reconciled;
  assert.equal(jobs.replayed,0);
  return {...versions,npm,upgrade,interrupted,startupFailure,jobs,
    backups:{verified:2,damaged:'blocked',oldApproval:'blocked'},projects,recoveredReceipts,mediaChecks};
}
