import assert from 'node:assert/strict';
import {mkdtempSync,renameSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ff,write} from '../src/common.mjs';
import {createReviewServer} from '../src/review-server.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {jobSnapshot,projectQueue} from '../src/studio-jobs.mjs';
import {pairingStore} from '../src/studio-pairings.mjs';
import {pairing} from '../src/studio-remote.mjs';
import {changeStudio,getStudio,initStudio,openStudio,studioContext,videoFolder} from '../src/studio.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

const host='127.0.0.1', video='mark', stage='/studio/?video=mark&stage=script';
const script='#editor textarea[name=text]', draft='Watch the chalk mark.';

// Exercise the actual pairing screen, server routes, cookies and editor in
// a browser on loopback. The clock and device identities belong to the test.
async function setup(t,width=1180) {
  let browser;
  try { browser=await launchLocalBrowser(); }
  catch(error) {
    if (!process.env.FOLIO_BROWSER && !process.env.FOLIOFILM_BROWSER && /Executable doesn't exist/i.test(error.message))
      return t.skip('No local browser installed');
    throw error;
  }
  const dir=mkdtempSync(join(tmpdir(),'folio-session-'));
  const errors=[];
  let current,port=0,now=Date.now();
  async function close() {
    if(!current)return;
    current.auth.close();
    await new Promise(done=>{
      current.server.close(done);
      current.server.closeAllConnections();
    });
    current=null;
  }
  t.after(async()=>{
    try { await browser.close(); }
    finally {
      await close();
      rmSync(dir,{recursive:true,force:true});
    }
    assert.deepEqual(errors,[]);
  });
  const client=await browser.newContext({viewport:{width,height:840}});
  client.setDefaultTimeout(12000);
  client.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));
  const page=await client.newPage();
  async function start(name) {
    const previous=current?.root;
    await close();
    if(previous)renameSync(previous,previous+'-old');
    const {root}=initStudio(join(dir,name),{title:name});
    await changeStudio(root,{action:'add',data:{id:video,title:'Mark',format:'hd'}});
    const save=(base,text)=>changeStudio(root,{action:'save',video,target:'script',base,outputs:{text}});
    await save(0,'First version.');
    const writes=[];
    const {storeDir}=openStudio(root);
    const remote={host,peers:new Map([[host,{id:'demo',name:'Demo'}]])};
    let serial=0;
    const studio={
      owns:(id,path)=>id===video&&path===videoFolder(root,id),
      revision:()=>name+':'+serial,changed:()=>name+':'+(++serial),
      read(query) {
        if(query.has('jobs'))return {...jobSnapshot(root,video),version:'v1'};
        if(!query.has('video'))return {...getStudio(root),queue:projectQueue(root)};
        return {...studioContext(root,video,query.get('target')),jobs:{...jobSnapshot(root,video),
          base:'demo',version:'v1',source:'Demo',inputs:{}}};
      },
      change(op) {
        writes.push(op.action);
        // Even a mistaken admission must never start a real render here.
        assert.equal(op.action,'save');
        return changeStudio(root,op);
      },
    };
    const {server,store}=createReviewServer({storeDir,studio,remote});
    await new Promise((done,reject)=>server.once('error',reject).listen(port,host,done));
    port=server.address().port;
    const grant=()=>pairing(port,()=>now,{store:pairingStore(root,port,join(dir,'private')),
      identity:()=>({hostId:'demo',peerId:'demo',name:'Demo'})});
    remote.auth=grant();
    return current={root,server,get auth(){return remote.auth;},store,writes,studio,save,
      restartAccess() {remote.auth.close(); remote.auth=grant();},
      read:()=>studioContext(root,video).items.script.current};
  }
  const first=await start('First');
  const origin='http://'+host+':'+port;
  async function pair(p,remember=false) {
    current.auth.renew(remember);
    const {code}=current.auth.status(true);
    await p.fill('#code',code);
    await p.press('#code','Enter');
    await p.locator('#remoteAccess.connected').waitFor();
  }
  async function renew(p,remember=false) {
    const [next]=await Promise.all([client.waitForEvent('page'),
      p.getByRole('button',{name:'Pair again'}).or(p.getByRole('link',{name:'Pair again'})).press('Enter')]);
    await pair(next,remember);
    await next.close();
    await p.bringToFront();
  }
  await page.goto(origin+stage);
  await pair(page);
  await page.locator(script).waitFor();
  return {...first,origin,client,page,pair,renew,start,
    expire:()=>{now+=24*60*60*1000;},
    revoke:()=>current.auth.revoke(current.auth.status(true).pairings[0].id)};
}

async function attempt(page,selector,expected) {
  const [reply]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'),page.click(selector)]);
  assert.equal(reply.status(),expected);
  return reply.request();
}

test('10-L · expired Studio draft and render request survive pairing without replay',async t=>{
  const session=await setup(t,390);
  if(!session)return;
  const {page,client,origin,read,root,writes,expire,renew,restartAccess}=session;
  const assembly=await client.newPage();
  const prior={id:'prior-render',kind:'render',profile:'review',version:'v1',video,
    createdAt:new Date().toISOString(),finishedAt:new Date().toISOString(),status:'cancelled'};
  write(join(root,'.folio/studio-jobs',video+'.json'),[prior]);
  const bookmark=origin+'/studio/?video=mark&stage=assembly&job='+prior.id;
  await assembly.goto(bookmark);
  const selected=assembly.locator('#jobStatus[data-status=cancelled]');
  assert.equal(await selected.getAttribute('data-job-id'),prior.id);
  await assembly.check('#trustRender');
  await page.fill(script,draft);
  expire();
  await attempt(page,'#save',401);
  await attempt(assembly,'#startJob',401);
  await page.getByRole('button',{name:'Pair again'}).waitFor();
  assert.equal(await page.inputValue(script),draft);
  assert.equal(read().version,1);
  assert.deepEqual(writes,[]);
  await renew(page,true);
  await page.locator('#liveChanges').waitFor({state:'hidden'});
  await assembly.bringToFront();
  await assembly.locator('#liveChanges').waitFor({state:'hidden'});
  await page.bringToFront();
  assert.equal(await page.inputValue(script),draft);
  assert.equal(await assembly.isChecked('#trustRender'),true);
  assert.equal(assembly.url(),bookmark);
  assert.equal(await selected.getAttribute('data-job-id'),prior.id);
  assert.deepEqual(writes,[]);
  assert.deepEqual(projectQueue(root),[]);
  // A repaired credential must also show its new authorization lifetime.
  await page.click('#remoteAccess');
  assert.equal(await page.textContent('#remoteDisconnect'),'Forget this browser');
  await page.click('#close');
  // The remembered cookie survives, but its old write token must be
  // rejected even before the first revision check after a restart.
  await page.route('**/api/studio/revision',route=>route.abort());
  restartAccess();
  await attempt(page,'#save',403);
  await page.locator('#liveChanges').filter({hasText:/Reconnecting/}).waitFor();
  await page.unroute('**/api/studio/revision');
  await page.locator('#liveChanges').waitFor({state:'hidden'});
  assert.equal(await page.inputValue(script),draft);
  assert.deepEqual(writes,[]);
  await attempt(page,'#save',200);
  await page.locator('.stage-bar .pill').filter({hasText:'v2'}).waitFor();
  await assembly.reload();
  assert.equal(await selected.getAttribute('data-job-id'),prior.id);
  assert.equal(assembly.url(),bookmark);
  assert.equal(read().outputs.text,draft);
  assert.equal(read().version,2);
  assert.deepEqual(writes,['save']);
  const discussion='#comment textarea';
  await page.fill(discussion,'Unsent question');
  await page.click('#remoteAccess');
  await page.click('#remoteDisconnect');
  await page.locator('#toast').filter({hasText:/unfinished/i}).waitFor();
  await page.click('#close');
  assert.equal(await page.inputValue(discussion),'Unsent question');
  await page.fill(discussion,'');
  await page.click('#remoteAccess');
  const logout=await attempt(page,'#remoteDisconnect',200);
  assert.ok(await logout.headerValue('X-Folio-Token'));
  await page.locator('#code').waitFor();
});

test('10-L · stale Script base remains pinned when the owner changes a draft during revocation',async t=>{
  const session=await setup(t);
  if(!session)return;
  const {page,client,save,read,revoke,renew,studio,writes}=session;
  await page.fill(script,draft);
  revoke();
  await attempt(page,'#save',401);
  await save(1,'Host revision.');
  studio.changed();
  await renew(page);
  const [latest]=await Promise.all([client.waitForEvent('page'),
    page.getByRole('button',{name:'Open latest'}).press('Enter')]);
  assert.equal(await latest.inputValue(script),'Host revision.');
  await page.bringToFront();
  assert.equal(await page.textContent('.stage-bar .pill'),'v1');
  assert.equal(await page.inputValue(script),draft);
  assert.deepEqual(writes,[]);
  await attempt(page,'#save',409);
  assert.equal(read().version,2);
  assert.equal(read().outputs.text,'Host revision.');
  assert.equal(await page.inputValue(script),draft);
  // A discussion may also start after the request leaves the editor.
  await latest.bringToFront();
  const pending=Promise.withResolvers();
  await latest.route('**/api/remote/logout',route=>pending.resolve(route));
  await latest.click('#remoteAccess');
  await latest.click('#remoteDisconnect');
  const route=await pending.promise;
  await latest.click('#close');
  await latest.fill('#comment textarea','Unsent question');
  revoke();
  const [denied]=await Promise.all([latest.waitForResponse('**/api/remote/logout'),route.continue()]);
  assert.equal(denied.status(),401);
  await latest.getByRole('button',{name:'Pair again'}).waitFor();
  assert.equal(await latest.inputValue('#comment textarea'),'Unsent question');
});

async function review(page,root,origin,color='blue') {
  const file=join(root,'videos',video,'cuts','mark.mp4');
  ff(['-f','lavfi','-i','color='+color+':s=320x180:r=30:d=2','-c:v','libx264',file]);
  await registerStudioCut(root,{id:video,title:'Mark'},{version:'v1',file});
  await page.goto(origin+'/?project=mark');
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
}

const olderKey='folio-review-draft::mark::v1';
async function olderDraft(page,keepCurrent=false) {
  await page.evaluate(({legacy,keepCurrent})=>{
    const key=Object.keys(localStorage).find(k=>k.startsWith(legacy+'::'));
    localStorage.setItem(legacy,localStorage.getItem(key));
    if(!keepCurrent)localStorage.removeItem(key);
  },{legacy:olderKey,keepCurrent});
}

test('10-L · Review Desk pin and text remain on their frame after revocation',async t=>{
  const session=await setup(t,390);
  if(!session)return;
  const {root,store,page,origin,revoke,renew}=session;
  await review(page,root,origin);
  await page.focus('#overlay');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(()=>document.querySelector('video').currentTime>0&&!document.querySelector('video').seeking);
  await page.keyboard.press('Shift+P');
  const note='Check the contact point.';
  await page.fill('#commentInput',note);
  await olderDraft(page);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
  assert.equal(await page.inputValue('#commentInput'),'');
  await page.getByRole('button',{name:'Recover older draft'}).press('Enter');
  assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Keep separate');
  await page.keyboard.press('Enter');
  assert.equal(await page.inputValue('#commentInput'),'');
  assert.ok(await page.evaluate(key=>localStorage.getItem(key)!==null,olderKey));
  await page.getByRole('button',{name:'Recover older draft'}).press('Enter');
  await page.getByRole('button',{name:'Move draft to this cut'}).press('Enter');
  await page.waitForFunction(text=>document.querySelector('#commentInput').value===text,note);
  assert.ok(await page.evaluate(key=>localStorage.getItem(key)===null,olderKey));
  assert.deepEqual(store.getState(video).rounds,[]);
  revoke();
  await attempt(page,'#saveCommentBtn',401);
  assert.deepEqual(store.getState(video).rounds,[]);
  await page.getByRole('link',{name:'Pair again'}).waitFor();
  assert.ok(await page.locator('#reviewRecovery').evaluate(banner=>banner.getBoundingClientRect().top>=0));
  await renew(page);
  await page.locator('#reviewRecovery').waitFor({state:'hidden'});
  assert.deepEqual(store.getState(video).rounds,[]);
  assert.equal(await page.inputValue('#commentInput'),note);
  await attempt(page,'#saveCommentBtn',200);
  const [round]=store.getState(video).rounds;
  assert.equal(round.status,'draft');
  assert.equal(round.comments.length,1);
  const [comment]=round.comments;
  assert.equal(comment.text,note);
  assert.equal(comment.shapes[0].type,'pin');
  assert.equal(Math.round(comment.t*30),1);
});

test('10-L · changed project on the same address cannot receive the previous draft',async t=>{
  const session=await setup(t);
  if(!session)return;
  const {page,start,origin,client,pair,root}=session;
  await page.fill(script,draft);
  const desk=await client.newPage();
  await review(desk,root,origin);
  await desk.fill('#commentInput','First project note.');
  const source=await desk.locator('video').evaluate(v=>v.currentSrc);
  const range={headers:{Range:'bytes=8-23'}};
  assert.equal((await client.request.get(source,range)).status(),206);
  const tab=await client.newPage();
  await tab.goto(origin+'/studio/?video=mark&stage=review');
  assert.ok(await tab.locator('.cut video').evaluate(v=>v.src)===source);
  // Start a player without buffered data to exercise an actual media retry.
  const interrupted=await client.newPage();
  await interrupted.route('**/review-media/**',route=>route.abort());
  await interrupted.goto(origin+'/?project=mark');
  await interrupted.locator('#retryPlayback').waitFor();
  await interrupted.unroute('**/review-media/**');
  await olderDraft(desk,true);
  // Same address, folder path, video id, version and media filename.
  const other=await start('First');
  await tab.goto(origin+'/studio/');
  await pair(tab);
  await review(tab,other.root,origin,'red');
  const refused=await client.request.get(source,range);
  assert.equal(refused.status(),409);
  assert.ok(!refused.headers()['content-range']);
  const replacement=await tab.locator('video').evaluate(v=>v.currentSrc);
  assert.ok(source!==replacement);
  assert.equal((await client.request.get(replacement,range)).status(),206);
  const [again]=await Promise.all([interrupted.waitForResponse(r=>r.url()===source),interrupted.click('#retryPlayback')]);
  assert.equal(again.status(),409);
  await interrupted.close();
  assert.equal(await tab.inputValue('#commentInput'),'');
  assert.ok(await tab.evaluate(key=>JSON.parse(localStorage.getItem(key))?.text==='First project note.',olderKey));
  await tab.fill('#commentInput','Second project note.');
  await tab.close();
  await page.bringToFront();
  await page.getByText(/different project/i).first().waitFor();
  await page.click('#save');
  await page.locator('#toast').filter({hasText:/different project/i}).waitFor();
  assert.equal(await page.inputValue(script),draft);
  assert.equal(other.read().version,1);
  assert.deepEqual(other.writes,[]);
  await desk.bringToFront();
  await desk.locator('#reviewRecovery').filter({hasText:/different project/i}).waitFor();
  await desk.click('#saveCommentBtn');
  await desk.locator('#toast').filter({hasText:/different project/i}).waitFor();
  assert.equal(await desk.inputValue('#commentInput'),'First project note.');
  assert.deepEqual(other.store.getState(video).rounds,[]);
  assert.equal(await desk.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('folio-review-draft::')).length),3);
});
