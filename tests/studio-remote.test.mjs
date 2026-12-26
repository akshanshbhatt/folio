import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {treeHash,write} from '../src/common.mjs';
import {withLock} from '../src/integrity.mjs';
import {tmpdir} from 'node:os';
import {prepareStream} from '../src/review-stream.mjs';
import {pairing,tailnet} from '../src/studio-remote.mjs';
import {createStudioDemo} from '../src/studio-demo.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {changeStudio,initStudio,studioContext} from '../src/studio.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'folio-pair-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  return root;
}

test('only a running Tailscale device with the assigned interface can host', () => {
  const host = '100.64.1.1', peer = '100.127.254.4';
  const status = {BackendState:'Running', Self:{Online:true,ID:'host',HostName:'Desktop',TailscaleIPs:[host,'::1']},
    Peer:{first:{ID:'peer',HostName:'Laptop',TailscaleIPs:[peer,'192.168.0.2'],AllowedIPs:['0.0.0.0/0']}}};
  const network = {utun:[{address:host}]};
  assert.deepEqual(tailnet(status,network),{host,peers:new Map([
    [host,{id:'host',name:'Desktop'}],[peer,{id:'peer',name:'Laptop'}],
  ])});
  assert.throws(()=>tailnet(status,{}),/Connect Tailscale/);
  assert.throws(()=>tailnet({...status,BackendState:'Stopped'},network),/Connect Tailscale/);
  for (const address of ['0.0.0.0','127.0.0.1','192.168.1.2','100.63.1.1','100.128.1.1','::']) {
    const Self = {Online:true,TailscaleIPs:[address]};
    assert.throws(()=>tailnet({...status,Self},{local:[{address}]}),/Connect Tailscale/);
  }
});

test('pairing codes rotate, expire, lock after eight failures and grant one address a revocable session', () => {
  let now = 0, header;
  const auth = pairing(8000,()=>now);
  const req = {headers:{},socket:{remoteAddress:'100.64.1.2'}};
  const res = {setHeader(name,value) { assert.equal(name,'Set-Cookie'); header=value; }};
  const first = auth.status(true).code;
  assert.equal(auth.status(false).code,undefined);
  auth.renew();
  assert.throws(()=>auth.pair(req,res,first),/match/);
  for(let i=0;i<6;i++) assert.throws(()=>auth.pair(req,res,'wrong'),/match/);
  assert.throws(()=>auth.pair(req,res,'wrong'),e=>e.statusCode===429);
  assert.equal(auth.status(true).code,undefined);
  auth.renew();
  const old = auth.status(true).code;
  now += 600001;
  assert.throws(()=>auth.pair(req,res,old),/new code/);
  function pair() {
    auth.renew();
    const code = auth.status(true).code;
    auth.pair(req,res,code.replaceAll('-',' ').toLowerCase());
    assert.ok(header.includes('HttpOnly') && header.includes('SameSite=Strict'));
    req.headers.cookie = 'irrelevant=1; '+header.split(';')[0];
    assert.equal(auth.status(true).code,undefined);
    assert.throws(()=>auth.pair(req,res,code),/new code/);
    assert.equal(auth.authorized(req),true);
  }
  pair();
  assert.equal(auth.authorized({...req,socket:{remoteAddress:'100.64.1.3'}}),false);
  auth.renew();
  assert.equal(auth.authorized(req),true);
  now += 86400001;
  assert.equal(auth.authorized(req),false);
  pair();
  auth.logout(req,res);
  assert.equal(auth.authorized(req),false);
  pair();
  auth.revoke(auth.status(true).pairings[0].id);
  assert.equal(auth.authorized(req),false);
});

test('local Studio stays local without the setting and protects pairing details',async t=>{
  const {root} = initStudio(fixture(t));
  const {url,server,token,remote} = await startStudioServer(root,0,{pairingDir:join(fixture(t),'private')});
  t.after(()=>new Promise(done=>server.close(done)));
  assert.equal(server.address().address,'127.0.0.1');
  assert.deepEqual(remote,{enabled:false,local:true});
  const get = headers=>fetch(new URL('/api/remote',url),{headers});
  assert.equal((await get({})).status,403);
  assert.equal((await get({'X-Folio-Token':token,'x-forwarded-for':'192.168.0.2'})).status,403);
  assert.deepEqual(await (await get({'X-Folio-Token':token})).json(),{...remote,pairings:[]});
  const action = new URL('/api/studio',url);
  const body = JSON.stringify({action:'remote-access',operation:'enable'});
  assert.equal((await fetch(action,{method:'POST',body})).status,403);
  assert.equal((await fetch(action,{method:'POST',headers:{'X-Folio-Token':token,origin:'https://invalid.example'},body})).status,403);
});

// Deliberately opt-in. Only the disposable demo is reachable during this test.
test('Tailscale pairing gates Studio, video ranges and Review Desk and writes back to the host', {
  skip:process.env.FOLIO_TAILSCALE_TEST !== '1' && 'Set FOLIO_TAILSCALE_TEST=1 to open a temporary Tailscale listener',
}, async t=>{
  const demo = await createStudioDemo(fixture(t),{format:'hd'});
  const {url,server,store,token} = await startStudioServer(demo.root,0,{pairingDir:join(fixture(t),'private')});
  const playback = await prepareStream(store,demo.video);
  const outside = fixture(t);
  copyFileSync(demo.file,join(outside,'other.mp4'));
  await store.registerCut({project:'other',root:outside,video:'other.mp4',version:'v1'});
  const browser = await launchLocalBrowser();
  t.after(async()=>{await browser.close();await new Promise(done=>server.close(done));});
  const local = await browser.newPage();
  const client = await browser.newPage({viewport:{width:390,height:844}});
  const errors = [];
  for (const page of [local,client]) {
    page.setDefaultTimeout(15000);
    page.on('pageerror',err=>errors.push(err.message));
  }
  const stage = '?video=rolling-wheel&stage=idea';
  await local.goto(url+stage);
  await local.click('#remoteAccess');
  await local.click('#remoteEnable');
  await local.waitForSelector('#remoteCode:visible');
  const remote = await local.inputValue('#remoteUrl');
  const code = await local.inputValue('#remoteCode');
  const {origin} = new URL(remote);
  assert.equal(new URL(remote).port,new URL(url).port);
  const media = '/review-media/rolling-wheel?path='+encodeURIComponent(store.getState(demo.video).manifest.video_rel);
  const stream = '/review-media/rolling-wheel?path='+encodeURIComponent(playback.video_rel);
  for (const path of ['/api/studio','/api/studio/revision','/api/review/projects','/api/review/rolling-wheel',media,stream,
    '/studio-asset/rolling-wheel?path=assets/cover.png','/studio/studio.js']) {
    const response = await fetch(origin+path);
    assert.equal(response.status,401);
    assert.equal((await response.json()).token,undefined);
  }
  const pair = (from,value) => fetch(origin+'/api/remote/pair',{method:'POST',headers:{origin:from,'Content-Type':'application/json'},body:JSON.stringify({code:value})});
  assert.equal((await pair('https://invalid.example',code)).status,403);
  await client.goto(remote+stage);
  await client.fill('#code','not a code');
  await client.press('#code','Enter');
  await client.waitForSelector('[role=alert]:visible');
  await client.fill('#code',code);
  await client.press('#code','Enter');
  await client.waitForSelector('#remoteAccess.connected');
  assert.equal((await pair(origin,code)).status,401);
  const api = client.context().request;
  const snapshot = await api.get(origin+'/api/studio');
  const state = await snapshot.json();
  const scope = '&scope='+snapshot.headers()['x-folio-project'];
  assert.deepEqual(state.remote,{local:false,enabled:true});
  assert.ok(!JSON.stringify(state).includes(code) && state.token !== token);
  const listing = await (await api.get(origin+'/api/review/projects')).json();
  assert.deepEqual(listing.projects.map(p=>p.project_id),[demo.video]);
  assert.equal((await api.get(origin+'/api/review/other')).status(),404);
  assert.equal((await api.get(origin+'/review-media/other?path=other.mp4'+scope)).status(),404);
  const headers = {origin, 'X-Folio-Token':state.token};
  assert.equal((await api.get(origin+'/api/remote',{headers})).status(),403);
  const post = (path,data,options=headers) => api.post(origin+path,{headers:options,data});
  const agentState = await api.get(origin+'/api/studio/agents?video=rolling-wheel',{headers});
  assert.equal((await agentState.json()).local,false);
  for (const action of ['agent-discover','agent-save','agent-send','agent-draft','agent-cancel','agent-retry']) {
    assert.equal((await post('/api/studio',{action,video:demo.video,agent:'codex'})).status(),403);
  }
  for (const h of [headers,{...headers,origin:'https://invalid.example'},{origin}]) {
    assert.equal((await post('/api/studio',{action:'remote-access',operation:'disable'},h)).status(),403);
  }
  assert.equal((await post('/api/review/rolling-wheel/start',{},headers)).status(),403);
  const range = await api.get(origin+media+scope,{headers:{Range:'bytes=0-1023'}});
  assert.equal(range.status(),206);
  assert.equal((await range.body()).length,1024);
  const probe = await api.get(origin+stream+scope,{headers:{Range:'bytes=0-1'}});
  assert.equal(probe.status(),206);
  assert.equal(probe.headers()['content-range'],'bytes 0-1/'+playback.bytes);
  assert.equal((await probe.body()).length,2);
  await local.click('#close');
  const editor = '#editor [name=text]';
  const write = async (from,to,value) => {
    await from.fill(editor,value);
    await from.click('#save');
    await to.waitForFunction(({editor,value})=>document.querySelector(editor)?.value===value,{editor,value});
    assert.equal(studioContext(demo.root,demo.video).items.idea.current.outputs.text,value);
  };
  await write(client,local,'Changed remotely');
  await write(local,client,'Revised on the host');
  await client.goto(remote+'?video=rolling-wheel&stage=review');
  await client.getByRole('link',{name:/Open Review Desk/}).click();
  await client.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
  const video = client.locator('video').first();
  assert.equal(await client.getByLabel('Playback quality').inputValue(),'stream');
  assert.ok(await video.evaluate(v=>v.currentSrc)===origin+stream+scope);
  // A decoded poster and a successful range probe do not prove playback.
  await client.click('#playBtn');
  await client.waitForFunction(()=>document.querySelector('video').currentTime > 0.25);
  await client.click('#playBtn');
  await video.evaluate(v=>{ v.currentTime=5; });
  await client.waitForFunction(()=>!document.querySelector('video').seeking);
  await client.click('[data-tool=pin]');
  await client.click('#overlay');
  await client.fill('#commentInput','Check the contact point.');
  await client.click('#saveCommentBtn');
  await client.getByAltText('Annotated frame').evaluate(img=>img.decode());
  await client.click('#submitRoundBtn');
  await client.waitForSelector('#roundStatusPill.submitted');
  const [round] = store.getState(demo.video).rounds;
  assert.equal(round.status,'submitted');
  assert.equal(round.version,demo.version);
  assert.equal(round.comments[0].shapes[0].type,'pin');
  await client.goto(remote);
  await client.click('#folder');
  await client.waitForSelector('#modal textarea[readonly]');
  assert.equal(await client.inputValue('#modal textarea[readonly]'),demo.root);
  await client.click('#close');
  await client.click('#remoteAccess');
  await client.click('#remoteDisconnect');
  await client.waitForSelector('#code');
  assert.equal((await api.get(origin+media)).status(),401);
  await local.click('#remoteAccess');
  await local.click('#remoteNewCode');
  await local.waitForFunction(first=>document.querySelector('#remoteCode').value && document.querySelector('#remoteCode').value!==first,code);
  await client.fill('#code',await local.inputValue('#remoteCode'));
  await client.press('#code','Enter');
  await client.waitForSelector('#remoteAccess.connected');
  await local.click('#remoteDisable');
  await local.waitForSelector('#remoteEnable:visible');
  await assert.rejects(fetch(origin+media,{signal:AbortSignal.timeout(2000)}));
  assert.equal((await fetch(url)).status,200);
  assert.deepEqual(errors,[]);
});

test('10-L · host revocation blocks a waiting save and render before admission', {
  skip:process.env.FOLIO_TAILSCALE_TEST !== '1' && 'Set FOLIO_TAILSCALE_TEST=1 to open a temporary Tailscale listener',
}, async t=>{
  const temp=fixture(t),channel=join(temp,'channel'),video='mark';
  const {root}=initStudio(join(temp,'project'));
  await changeStudio(root,{action:'add',data:{id:video,title:'Mark'}});
  write(join(channel,'brand.json'),{});
  const {url,token,remote,server}=await startStudioServer(root,0,{tailscale:true,channel,pairingDir:join(temp,'private')});
  t.after(()=>new Promise(done=>server.close(done)));
  const local=new URL('/api/studio',url);
  async function host(operation,opts={}) {
    const response=await fetch(local,{method:'POST',headers:{origin:local.origin,'X-Folio-Token':token},
      body:JSON.stringify({action:'remote-access',operation,...opts})});
    assert.equal(response.status,200);
    return response.json();
  }
  const {origin}=new URL(remote.url);
  const {code}=await host('pair',{remember:true});
  const paired=await fetch(origin+'/api/remote/pair',{method:'POST',headers:{origin},
    body:JSON.stringify({code})});
  assert.equal(paired.status,200);
  const cookie=paired.headers.get('set-cookie').split(';')[0];
  const info=await fetch(new URL('/api/remote',url),{headers:{'X-Folio-Token':token}});
  const [{id}]=(await info.json()).pairings;
  const api=origin+'/api/studio';
  const initial=await (await fetch(api+'?video='+video,{headers:{cookie}})).json();
  const submit=body=>fetch(api,{method:'POST',headers:{cookie,origin,'X-Folio-Token':initial.token},
    body:JSON.stringify({video,...body})});
  const lock=join(root,'.folio/studio.lock'),queue=join(root,'.folio/studio-jobs/.start.lock');
  const claims=path=>readdirSync(dirname(path)).filter(name=>name.includes('.claim-')).length;
  const before=treeHash(join(root,'videos'));
  let attempts;
  await withLock(lock,()=>withLock(queue,async()=>{
    const counts=[claims(lock),claims(queue)];
    attempts=Promise.all([
      submit({action:'save',target:'script',base:0,outputs:{text:'An unsaved line.'}}),
      submit({action:'job',base:initial.data.jobs.base,kind:'render',profile:'review',trusted:true}),
    ]);
    for(let i=0;i<500&&(claims(lock)===counts[0]||claims(queue)===counts[1]);i++)await wait(10);
    assert.deepEqual([claims(lock),claims(queue)],counts.map(n=>n+1));
    const revoked=await host('revoke',{id});
    assert.equal(revoked.pairings.length,0);
  }));
  for(const response of await attempts) {
    assert.equal(response.status,401);
    assert.equal((await response.json()).token,undefined);
  }
  assert.equal(treeHash(join(root,'videos')),before);
  assert.deepEqual(readdirSync(dirname(queue)),[]);
  const current=await (await fetch(local+'?video='+video)).json();
  assert.equal(current.revision,initial.revision);
  assert.deepEqual(current.data.jobs.history,[]);
  assert.deepEqual(current.data.jobs.queue,[]);
  assert.equal((await fetch(api,{headers:{cookie}})).status,401);
});
