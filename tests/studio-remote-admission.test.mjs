// Real HTTP and locks on loopback. The optional Tailscale checks exercise
// the same routes on the assigned interface with an isolated browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ff,treeHash} from '../src/common.mjs';
import {withLock} from '../src/integrity.mjs';
import {createReviewServer} from '../src/review-server.mjs';
import {ReviewError,ReviewStore} from '../src/review-engine.mjs';
import {changeStudio,initStudio} from '../src/studio.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {controlJob,jobService} from '../src/studio-jobs.mjs';
import {pairingStore} from '../src/studio-pairings.mjs';
import {pairing} from '../src/studio-remote.mjs';

const host='127.0.0.1';
function fixture(t) {
  const temp=mkdtempSync(join(tmpdir(),'folio-access-'));
  const {root}=initStudio(join(temp,'project'));
  const device={hostId:'current-host',peerId:'current-device',name:'Example'};
  let now=0;
  const credentials=pairingStore(root,8010,join(temp,'private'));
  const auth=pairing(8010,()=>now,{store:credentials,identity:()=>device});
  const remote={host,peers:new Set([host]),auth};
  t.after(()=>{auth.close();rmSync(temp,{recursive:true,force:true});});
  return {root,temp,storeDir:join(root,'.folio/review'),remote,auth,device,credentials,expire:()=>{now=86400000;}};
}

function connect(auth,remember=false) {
  const req={headers:{},socket:{remoteAddress:host}};
  auth.renew(remember);
  auth.pair(req,{setHeader(_,value){req.headers.cookie=value.split(';')[0];}},auth.status(true).code);
  return req;
}

test('10-L · temporary grants cannot follow a replacement device and expiry ends active playback',t=>{
  const {auth,device,expire}=fixture(t);
  const req=connect(auth),original=device.peerId;
  assert.ok(auth.authorized(req));
  const stream=new EventEmitter();
  let interrupted=0;
  stream.destroy=()=>interrupted++;
  auth.accept(req,stream);
  device.peerId='different-device';
  auth.refresh();
  assert.equal(interrupted,1);
  assert.equal(auth.authorized(req),false);
  device.peerId=original;
  const next=connect(auth),response=new EventEmitter();
  let stopped=0;
  response.destroy=()=>stopped++;
  assert.ok(auth.accept(next,response));
  expire();
  assert.equal(auth.authorized(next),false);
  assert.equal(stopped,1);
});

test('10-L · ambiguous saved grants fail closed before restart or revocation',t=>{
  const {auth,credentials,temp}=fixture(t);
  connect(auth,true);
  const file=join(temp,'private',credentials.key+'.json');
  const original=JSON.parse(readFileSync(file,'utf8'));
  for(const field of ['id','hash']){
    const [first]=original.browsers;
    const second={...first,[field]:'a'.repeat(first[field].length)};
    writeFileSync(file,JSON.stringify({...original,browsers:[first,second]}));
    assert.throws(()=>credentials.read(),/pairing folder/i);
  }
});

async function listen(t,options) {
  const {server}=createReviewServer(options);
  await new Promise(resolve=>server.listen(0,host,resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return 'http://'+host+':'+server.address().port;
}

test('10-L · only the current profile can use its edit token and re-pairing rotates it',async t=>{
  const {auth,credentials,remote,storeDir,expire}=fixture(t);
  let writes=0,revisions=0;
  const studio={read:()=>({}),revision:()=> 'initial',changed:()=>String(++revisions),
    change:()=>({writes:++writes})};
  const origin=await listen(t,{remote,storeDir,studio});
  const api=origin+'/api/studio';
  async function pair(cookie) {
    auth.renew();
    const result=await fetch(origin+'/api/remote/pair',{method:'POST',headers:{origin,...cookie?{cookie}:{}},
      body:JSON.stringify({code:auth.status(true).code})});
    assert.equal(result.status,200);
    return result.headers.get('set-cookie').split(';')[0];
  }
  const get=(cookie,path='')=>fetch(api+path,{headers:{cookie}});
  const edit=(cookie,token)=>fetch(api,{method:'POST',headers:{origin,cookie,'X-Folio-Token':token},
    body:JSON.stringify({action:'save'})});
  const first=await pair(),other=await pair();
  const state=await get(first),{token}=await state.json();
  const otherToken=(await (await get(other)).json()).token;
  assert.ok(token&&otherToken&&token!==otherToken);
  assert.ok(state.headers.get('x-folio-project')===credentials.scope);
  const rotated=await pair(first);
  assert.equal((await get(first)).status,401);
  const revision=await get(rotated,'/revision');
  const {token:current,remembered}=await revision.json();
  assert.ok(current&&current!==token&&current!==otherToken);
  assert.equal(remembered,false);
  assert.ok(revision.headers.get('x-folio-project')===credentials.scope);
  for(const stale of [token,otherToken]){
    const refused=await edit(rotated,stale);
    assert.equal(refused.status,403);
    assert.equal((await refused.json()).code,'STALE_TOKEN');
  }
  const forget=await fetch(origin+'/api/remote/logout',{method:'POST',
    headers:{origin,cookie:rotated,'X-Folio-Token':token}});
  assert.equal(forget.status,403);
  assert.equal((await forget.json()).code,'STALE_TOKEN');
  assert.equal(writes,0);
  assert.equal((await edit(rotated,current)).status,200);
  expire();
  assert.equal((await edit(rotated,current)).status,401);
  const blocked=await get(rotated,'/revision');
  assert.equal(blocked.status,401);
  assert.equal(blocked.headers.get('x-folio-project'),null);
  assert.equal((await blocked.json()).token,undefined);
  assert.equal(writes,1);
  for (const committed of [true,false]) {
    const browser=await pair();
    const reply=await get(browser);
    const latest=await reply.json();
    studio.change=async()=>{
      auth.revoke(auth.status(true).pairings[0].id);
      if (!committed) throw new ReviewError('Project conflict details',409);
      return {result:'Project contents'};
    };
    const denied=await edit(browser,latest.token);
    assert.equal(denied.status,401);
    assert.equal(denied.headers.get('x-folio-revision'),null);
    assert.deepEqual(await denied.json(),{error:'Pair this browser again.'});
  }
  assert.equal(revisions,2);
});

const denied=err=>err.statusCode===401;
function challenge() {
  let revoked=false;
  return {check(){if(revoked)throw new ReviewError('Pair again.',401);},revoke(){revoked=true;}};
}

test('10-L · denied Studio saves and queue requests recheck after a writer lock',async t=>{
  const {root}=fixture(t),video='demo';
  await changeStudio(root,{action:'add',data:{id:video,title:'Mark'}});
  const jobs=jobService(root,{});
  t.after(()=>jobs.close());
  const queue=join(root,'.folio/studio-jobs/.start.lock');
  const actions=[
    [join(root,'.folio/studio.lock'),check=>changeStudio(root,{action:'save',video,target:'script',
      base:0,outputs:{text:'Unsent.'}},check)],
    [queue,check=>jobs.start({action:'job',video,kind:'render',profile:'review',trusted:true,base:'previous'},check)],
    [queue,check=>controlJob(root,{action:'job-control',video,control:'cancel',id:'d14d8f56-d6a4-42f6-98d7-a9de65254951'},check)],
  ];
  for(const [lock,write] of actions){
    const {check,revoke}=challenge();
    let result,before;
    await withLock(lock,()=>{
      const names=()=>readdirSync(dirname(lock)).filter(name=>name.includes('.claim-'));
      const count=names().length;
      before=treeHash(join(root,'videos'));
      result=assert.rejects(write(check),denied);
      assert.equal(names().length,count+1);
      revoke();
    });
    await result;
    assert.equal(treeHash(join(root,'videos')),before);
  }
});

async function clip(root) {
  const video=await changeStudio(root,{action:'add',data:{id:'demo',title:'Mark'}});
  const folder=join(root,'videos/demo'),file=join(folder,'cuts/mark.mp4');
  ff(['-f','lavfi','-i','color=s=160x90:r=24:d=1','-c:v','libx264',file]);
  await registerStudioCut(root,video,{file,version:'v1'});
  return {file,folder,video};
}

test('10-L · revoked cut registration stops before media preparation and during each lock wait',async t=>{
  const {root,storeDir}=fixture(t);
  const {file,folder,video}=await clip(root);
  const before=treeHash(join(folder,'review'));
  // An invalid MP4 would trigger a preparation error if the worker ran.
  // Lose access while the asynchronous module import yields.
  const bad=join(folder,'cuts/incomplete.mp4');
  writeFileSync(bad,'incomplete');
  const loading=challenge();
  const pending=registerStudioCut(root,video,{file:bad,version:'v2'},{checkAccess:loading.check});
  loading.revoke();
  await assert.rejects(pending,denied);

  for (const lock of [join(storeDir,'preparation.lock'),join(folder,'.studio-cut.lock'),
    join(storeDir,'registry.lock'),join(folder,'.review-write.lock')]) {
    const {check,revoke}=challenge();
    let result,interrupted=false,scans=0;
    await withLock(lock,async()=>{
      const claims=()=>readdirSync(dirname(lock)).filter(n=>n.startsWith(basename(lock)+'.claim-')).length;
      const initial=claims();
      result=registerStudioCut(root,video,{file,version:'v2'},{
        checkAccess:check,checkCurrent(){scans++;check();},
      }).then(()=>null,error=>error);
      for(let i=0;i<500&&claims()===initial;i++)await wait(10);
      assert.equal(claims(),initial+1,basename(lock));
      revoke();
      // Observe cleanup while the other writer still holds the lock.
      for(let i=0;i<200&&claims()>initial;i++)await wait(10);
      interrupted=claims()===initial;
    });
    assert.equal((await result)?.statusCode,401,basename(lock));
    assert.ok(interrupted,basename(lock));
    assert.equal(scans,1,'Full validation only at entry for '+basename(lock));
    assert.equal(treeHash(join(folder,'review')),before);
  }
});

test('10-L · a stale browser loses range access and cannot submit a waiting review',async t=>{
  const {root,storeDir,remote,auth,expire}=fixture(t);
  const {file,folder}=await clip(root);
  const origin=await listen(t,{storeDir,remote,studio:{read:()=>({}),owns:()=>true,revision:()=> 'initial',changed:()=> 'updated'}});
  const store=new ReviewStore(storeDir);
  await store.upsertComment('demo',{scope:'global',text:'Keep this draft.'});
  const {cookie}=connect(auth).headers;
  const path=origin+'/review-media/demo?path=cuts/mark.mp4';
  const media=path+'&scope='+auth.scope;
  const headers={cookie,origin,Range:'bytes=3-9'};
  for(const url of [path,media+'&scope='+auth.scope,path+'&scope=other',
    origin+'/studio-asset/demo?path=assets/example.png&scope=other']){
    assert.equal((await fetch(url,{headers})).status,409);
    assert.equal((await fetch(url,{headers,method:'HEAD'})).status,409);
  }
  const response=await fetch(media,{headers});
  assert.equal(response.status,206);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),readFileSync(file).subarray(3,10));
  const {token}=await (await fetch(origin+'/api/review/demo',{headers})).json();
  const before=treeHash(join(folder,'review'));
  let pending;
  await store.withProjectLock('demo',async()=>{
    const claims=()=>readdirSync(folder).filter(name=>name.includes('.review-write.lock.claim-')).length;
    const start=claims();
    pending=fetch(origin+'/api/review/demo/submit',{method:'POST',headers:{cookie,origin,'X-Folio-Token':token},
      body:JSON.stringify({round_id:'round-001'})}).catch(()=>null);
    for(let i=0;i<500&&claims()===start;i++)await wait(10);
    assert.equal(claims(),start+1);
    expire();
  });
  const reply=await pending;
  assert.equal(reply?.status,401);
  const stale=await fetch(media,{headers});
  assert.equal(stale.status,401);
  assert.equal(stale.headers.get('content-range'),null);
  assert.equal(treeHash(join(folder,'review')),before);
});

test('10-L · losing permission during capture publishes neither a note nor a new round',async t=>{
  const {root,storeDir}=fixture(t);
  const {folder}=await clip(root);
  const store=new ReviewStore(storeDir);
  const before=treeHash(join(folder,'review'));
  let checks=0;
  const check=()=>{if(++checks>1)throw new ReviewError('Pair again.',401);};
  await assert.rejects(store.upsertComment('demo',{scope:'frame',t:0,text:'Unsent.'},check),denied);
  assert.equal(checks,2);
  assert.equal(treeHash(join(folder,'review')),before);
});
