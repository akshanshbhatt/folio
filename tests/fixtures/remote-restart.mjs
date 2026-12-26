// Run only with an explicitly selected, disposable browser context.
// The CLI processes share the demo, private pairing folder and port.
// Browser actions (including range requests) travel through the device.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {ROOT} from '../../src/common.mjs';
import {watchStudioFolders} from '../../src/studio-cuts.mjs';
import {createStudioDemo} from '../../src/studio-demo.mjs';
import {jobSnapshot} from '../../src/studio-jobs.mjs';
import {ReviewStore} from '../../src/review-engine.mjs';
import {openStudio,studioContext} from '../../src/studio.mjs';

async function launch(runtime,bin,dir,port) {
  assert.ok(isAbsolute(bin));
  const args=[...runtime==='bun'?['--no-env-file','--no-install']:[],
    '--import',join(ROOT,'tests/fixtures/runtime-agent-preload.mjs'),
    join(ROOT,'src/cli.mjs'),'studio','serve',join(dir,'wheel'),'--tailscale','--port',String(port),'--json'];
  const child=spawn(bin,args,{cwd:dir,env:{HOME:dir,PATH:process.env.PATH,TMPDIR:dir,XDG_CONFIG_HOME:dir},
    stdio:['ignore','pipe','pipe']});
  const closed=once(child,'close');
  async function stop(){
    if(child.exitCode===null && child.signalCode===null)child.kill('SIGTERM');
    const timer=setTimeout(()=>child.kill('SIGKILL'),10000);
    try{assert.equal((await closed)[0],0);}finally{clearTimeout(timer);}
  }
  let identity='',output='';
  try{
    const timer=setTimeout(()=>child.kill('SIGKILL'),20000);
    try {
      await new Promise((resolve,reject)=>{
        child.once('error',reject);
        child.once('close',()=>reject(Error('Host stopped')));
        function ready(){
          if(identity.endsWith('\n') && output.endsWith('\n'))resolve();
        }
        child.stderr.setEncoding('utf8').on('data',part=>{identity+=part;ready();});
        child.stdout.setEncoding('utf8').on('data',part=>{output+=part;ready();});
      });
    }finally{clearTimeout(timer);}
    const observed=JSON.parse(identity),{url,remote}=JSON.parse(output);
    assert.equal(observed.runtime,runtime);
    assert.equal(observed.pid,child.pid);
    assert.ok(observed.executable===realpathSync(bin));
    assert.match(observed.version,/^\d+\.\d+\.\d+$/);
    assert.ok(new URL(url).hostname==='127.0.0.1');
    const {token}=await (await fetch(new URL('/api/studio',url),{signal:AbortSignal.timeout(5000)})).json();
    async function owner(operation,settings={}){
      const headers={'X-Folio-Token':token,'Content-Type':'application/json'};
      const request=operation?{method:'POST',body:JSON.stringify({action:'remote-access',operation,...settings})}:{};
      const response=await fetch(new URL(operation?'/api/studio':'/api/remote',url),{headers,...request,signal:AbortSignal.timeout(5000)});
      assert.equal(response.status,200);
      return response.json();
    }
    return {owner,remote,stop};
  }catch(error){
    await stop().catch(()=>{});
    throw error;
  }
}

async function submit(page,selector,status,key='Enter'){
  const [reply]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'),
    page.press(selector,key),
  ]);
  assert.equal(reply.status(),status);
}

async function playback(desk,url){
  await desk.goto(url);
  await desk.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
  const range=await desk.evaluate(async()=>{
    const response=await fetch(document.querySelector('video').currentSrc,{cache:'no-store',signal:AbortSignal.timeout(5000),headers:{Range:'bytes=0-1023'}});
    return [response.status,(await response.arrayBuffer()).byteLength];
  });
  assert.deepEqual(range,[206,1024]);
  await desk.focus('#overlay');
  await desk.keyboard.press('Space');
  await desk.waitForFunction(()=>{
    const video=document.querySelector('video');
    return video.currentTime>.5 && video.webkitAudioDecodedByteCount>0;
  });
  await desk.keyboard.press('Space');
  await desk.waitForFunction(()=>document.querySelector('video').paused);
  await desk.locator('video').first().evaluate(v=>{v.currentTime=5;});
  await desk.waitForFunction(()=>!document.querySelector('video').seeking);
  await desk.keyboard.press('ArrowRight');
  await desk.waitForFunction(()=>{
    const video=document.querySelector('video');
    return video.currentTime>5 && !video.seeking;
  });
  // The HD wheel is 30 fps. A large seek must not count as one step.
  const time=await desk.locator('video').first().evaluate(v=>v.currentTime);
  assert.ok(Math.abs(time-(5+1/30))<.002);
}

export async function restartExercise({browser,bun,deviceAddress}) {
  assert.ok(!process.versions.bun);
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'folio-remote-restart-'))),owned=watchStudioFolders(dir);
  let host,context,stage='demo';
  try {
    const {root,video}=await createStudioDemo(join(dir,'wheel'),{format:'hd'});
    const script=()=>studioContext(root,video).items.script.current;
    const hosts=[],versions=[],playbacks=[];
    const store=new ReviewStore(openStudio(root).storeDir);
    let remote;
    async function start(runtime){
      stage=runtime+' launch';
      host=await launch(runtime,runtime==='bun'?bun:process.execPath,dir,remote?new URL(remote).port:0);
      remote??=host.remote;
      assert.ok(host.remote===remote);
      hosts.push(runtime);
    }
    await start('node');
    stage='owner pairing';
    const {hostname,origin}=new URL(remote);
    context=await browser.newContext({viewport:{width:1180,height:800}});
    context.setDefaultTimeout(20000);
    const page=await context.newPage(),editor='#editor textarea[name=text]';
    await page.goto(remote+'?video='+video+'&stage=script');
    const pair=async(tab,remember)=>{
      const {code}=await host.owner('pair',{remember});
      await tab.fill('#code',code);
      await tab.press('#code','Enter');
      await tab.locator('#remoteAccess.connected').waitFor();
    };
    await pair(page,true);
    const grant=async remembered=>{
      const {pairings}=await host.owner();
      assert.equal(pairings.length,1);
      const [entry]=pairings;
      assert.equal(entry.remembered,remembered);
      assert.ok(!entry.needsPairing);
      assert.ok(entry.address===(deviceAddress??hostname));
      assert.equal(entry.address!==hostname,!!deviceAddress);
      return entry.id;
    };
    const first=await grant(true);
    const state=(version,text)=>{
      const current=script(),jobs=jobSnapshot(root,video);
      assert.equal(current.version,version);
      assert.equal(current.outputs.text,text);
      assert.equal(jobs.history.length,0);
      assert.equal(jobs.queue.length,0);
    };
    const original=script().outputs.text;
    state(1,original);
    versions.push(1);
    const repair=async(tab,role)=>{
      const [next]=await Promise.all([context.waitForEvent('page'),tab.getByRole(role,{name:'Pair again'}).press('Enter')]);
      await pair(next,false);
      await next.close();
      await tab.bringToFront();
      assert.ok(await grant(false)!==first);
    };
    let desk;
    for(const [runtime,version,text] of [['bun',2,'Watch the chalk mark.'],['node',3,'Hold the final frame.']]){
      stage=runtime+' draft';
      const before=script().outputs.text;
      await page.fill(editor,text);
      await host.stop();
      host=null;
      assert.equal(await page.inputValue(editor),text);
      await start(runtime);
      stage=runtime+' reconnect';
      assert.ok(await grant(true)===first);
      await page.getByRole('button',{name:'Open latest'}).waitFor();
      assert.equal(await page.inputValue(editor),text);
      state(version-1,before);
      if(version===3){
        stage='revocation';
        const assembly=await context.newPage();
        await assembly.goto(remote+'?video='+video+'&stage=assembly');
        await assembly.check('#trustRender');
        await host.owner('revoke',{id:first});
        await submit(assembly,'#startJob',401);
        await submit(page,editor,401,'Control+Enter');
        state(2,before);
        assert.equal(await page.inputValue(editor),text);
        await repair(page,'button');
        await assembly.bringToFront();
        await assembly.locator('#liveChanges').waitFor({state:'hidden'});
        assert.equal(await assembly.isChecked('#trustRender'),true);
        await assembly.close();
        await page.bringToFront();
        await page.getByRole('button',{name:'Open latest'}).waitFor();
        state(2,before);
      }
      stage=runtime+' explicit save';
      await submit(page,editor,200,'Control+Enter');
      await page.locator('.stage-bar .pill').filter({hasText:'v'+version}).waitFor();
      state(version,text);
      versions.push(version);
      stage=runtime+' playback';
      desk=await context.newPage();
      await playback(desk,origin+'/?project='+video);
      playbacks.push(runtime);
      if(runtime==='bun')await desk.close();
    }
    stage='review revocation';
    await desk.keyboard.press('Shift+P');
    const note='Check the contact point.';
    await desk.fill('#commentInput',note);
    const frame=await desk.locator('video').first().evaluate(v=>v.currentTime);
    await host.owner('revoke',{id:await grant(false)});
    assert.equal(await desk.evaluate(async()=>(
      await fetch(document.querySelector('video').currentSrc,{cache:'no-store',signal:AbortSignal.timeout(5000),headers:{Range:'bytes=0-1'}})).status),401);
    await submit(desk,'#saveCommentBtn',401);
    assert.deepEqual(store.getState(video).rounds,[]);
    stage='review recovery';
    await repair(desk,'link');
    await desk.locator('#reviewRecovery').waitFor({state:'hidden'});
    assert.equal(await desk.inputValue('#commentInput'),note);
    assert.deepEqual(store.getState(video).rounds,[]);
    await submit(desk,'#saveCommentBtn',200);
    const {rounds}=store.getState(video);
    assert.equal(rounds.length,1);
    assert.equal(rounds[0].status,'draft');
    const {comments}=rounds[0];
    assert.equal(comments.length,1);
    assert.equal(comments[0].text,note);
    assert.equal(comments[0].shapes[0].type,'pin');
    assert.ok(Math.abs(comments[0].t-frame)<.01);
    state(3,'Hold the final frame.');
    stage='final revocation';
    await host.owner('revoke',{id:await grant(false)});
    assert.equal((await host.owner()).pairings.length,0);
    await host.owner('disable');
    return {hosts,separateDevice:!!deviceAddress,versions,playbacks,draftNotes:comments.length,jobs:jobSnapshot(root,video).history.length};
  }catch{
    throw Error('Remote restart check failed during '+stage+'.');
  }finally{
    try {await context?.close();}
    finally{
      try {await host?.stop();}
      finally {
        assert.ok(owned());
        rmSync(dir,{recursive:true});
      }
    }
  }
}
