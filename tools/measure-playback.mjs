// Local, opt-in 07-F trial. No path arguments, project overrides or collector.
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {cpus, tmpdir, totalmem} from 'node:os';
import {join} from 'node:path';
import {makePlaybackInput} from './playback-input.mjs';
import {seekFrame, playWindow} from './playback-probe.mjs';
import {playbackPlan, summarize} from './playback-trial.mjs';
import {startReviewServer} from '../src/review-server.mjs';
import {watchStudioFolders} from '../src/studio-cuts.mjs';

let stage = 'Usage: node tools/measure-playback.mjs --sample | --full';
let interrupted = false;
let browser;
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{
  interrupted = true;
  browser?.close().catch(()=>{});
});

async function resources(session) {
  if (!session) return null;
  const result = await session.send('Performance.getMetrics').catch(()=>null);
  if (!result) return null;
  const {metrics} = result;
  const get = name => metrics.find(m=>m.name===name)?.value;
  const cpu = get('ThreadTime'), heap = get('JSHeapUsedSize');
  return Number.isFinite(cpu) && Number.isFinite(heap) ? {cpu,heap} : null;
}

// Page timers stop when the renderer stops responding. The host still owns
// the deadline and closes the page through rendition's finally block.
async function evaluateProbe(page,probe,input) {
  let timer;
  try {
    return await Promise.race([page.evaluate(probe,input),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Probe timeout')),15000+(input.seconds??0)*1000);
    })]);
  } finally { clearTimeout(timer); }
}

async function measure(page,session,input,plan,pass) {
  const seeks = [], plays = [];
  let cpuMs = 0, heapBytes = 0, covered = true;
  for (const frame of plan.targets) {
    seeks.push(await evaluateProbe(page,seekFrame,{...input,frame}));
  }
  for (const {frame,seconds} of plan.windows) {
    await evaluateProbe(page,seekFrame,{...input,frame});
    const before = await resources(session);
    plays.push(await evaluateProbe(page,playWindow,{...input,frame,seconds}));
    const after = await resources(session);
    if (!before || !after || after.cpu<before.cpu) covered = false;
    else {
      cpuMs += (after.cpu-before.cpu)*1000;
      heapBytes = Math.max(heapBytes,before.heap,after.heap);
    }
  }
  return {pass,...summarize(plan,seeks,plays),
    renderer:covered ? {threadCpuMs:+cpuMs.toFixed(3),maxSampledJsHeapBytes:heapBytes} : null};
}

async function rendition({store,url},root,project,cut,plan) {
  const {quality,width,height,file} = cut;
  const version = quality==='original'?'v1':'v2';
  // Separate versions keep the real Review Desk server and controls, while
  // avoiding any change to a project registry to substitute the looped proxy.
  const {manifest} = store.registerVersion({root,project,version,video:file,manifest:{
    is_proxy:quality==='proxy',
    scenes:Array.from({length:150},(_,i)=>({scene_id:'scene-'+i,t0:i*4,t1:i*4+4})),
    transcript:Array.from({length:600},(_,i)=>({text:'Second '+i,t0:i,t1:i+1})),
  }});
  const input = {width,height,fps:plan.fps,path:manifest.video_rel};
  const page = await browser.newPage({viewport:{width:1366,height:850},serviceWorkers:'block'});
  try {
    let failed = false;
    page.on('pageerror',()=>{failed=true;});
    page.on('request',req=>{ if (!req.url().startsWith(url)) failed=true; });
    let session = await page.context().newCDPSession(page).catch(()=>null);
    if (session) await session.send('Performance.enable').catch(()=>{session=null;});
    await page.goto(url+'?project='+project+'&version='+version,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(path=>{
      const v = document.querySelector('video');
      return v?.currentSrc && new URL(v.currentSrc).searchParams.get('path')===path &&
        v.readyState>=2 && !v.seeking;
    },input.path,{timeout:15000});
    const supported = await page.locator('video').evaluate(v=>{
      v.muted = true;
      return !!(v.requestVideoFrameCallback && v.cancelVideoFrameCallback && v.getVideoPlaybackQuality);
    });
    assert.ok(supported);
    await page.locator('#toggleTranscriptBtn').click({timeout:5000});
    const rows = [];
    for (const pass of ['cold','warm']) {
      const row = await measure(page,session,input,plan,pass);
      assert.ok(!failed && !interrupted);
      rows.push({fps:plan.fps,quality,width,height,...row});
    }
    return rows;
  } finally { await page.close(); }
}

async function run(args) {
  assert.ok(args.length===1 && ['--sample','--full'].includes(args[0]));
  const mode = args[0].slice(2);
  stage = 'Cannot create a private temporary directory.';
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-playback-')));
  const owned = watchStudioFolders(dir);
  let host;
  try {
    stage = 'Cannot open the local browser. Check the Chromium installation.';
    // Playwright can leave a profile behind if launch fails before it
    // returns a browser. Keep those files inside this CLI's owned folder.
    process.env.TMPDIR = process.env.TMP = process.env.TEMP = dir;
    const {launchLocalBrowser} = await import('../src/webplate.mjs');
    // Let the CLI finish cleanup before Playwright can exit the process on Ctrl+C.
    assert.ok(!interrupted);
    browser = await launchLocalBrowser({handleSIGINT:false,handleSIGTERM:false});
    assert.ok(!interrupted);
    stage = 'Cannot open the temporary Review Desk.';
    host = await startReviewServer({storeDir:join(dir,'store'),port:0});
    const rows = [];
    for (const fps of [30,60]) {
      assert.ok(!interrupted && owned());
      stage = 'Cannot prepare the '+fps+' fps fixture. Check FFmpeg and temporary storage.';
      const project = 'playback-'+fps, root = join(dir,project);
      mkdirSync(root);
      const cuts = await makePlaybackInput(root,fps);
      const plan = playbackPlan(fps,mode);
      for (const cut of cuts) {
        assert.ok(!interrupted && owned());
        stage = 'Incomplete '+fps+' fps '+cut.quality+' trial. Check browser support and playback.';
        rows.push(...await rendition(host,root,project,cut,plan));
      }
    }
    assert.equal(rows.length,8);
    stage = 'Playback cleanup failed. Inspect the temporary folder.';
    return {schema:1,mode,codec:'h264',audio:'aac',durationSeconds:600,
      host:{platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model,ramBytes:totalmem(),
        node:process.version,browser:browser.version()},rows};
  } finally {
    try { await browser?.close(); }
    finally {
      if (host) await new Promise(resolve=>{
        host.server.close(resolve);
        host.server.closeAllConnections();
      });
      assert.ok(owned());
      rmSync(dir,{recursive:true});
    }
  }
}

try {
  const report = await run(process.argv.slice(2));
  assert.ok(!interrupted);
  console.log(JSON.stringify(report));
} catch (error) {
  const reason = error.message?.match(/\b(Frame mismatch|Seek timeout|Seek interrupted|Playback interrupted|Playback counters incomplete|Playback counters unavailable|Probe timeout)\b/)?.[1];
  console.error(JSON.stringify({error:interrupted?'Playback trial interrupted. Discard partial measurements.':stage,reason}));
  process.exitCode = 1;
}
