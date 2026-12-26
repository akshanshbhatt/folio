// Run the actual Studio listener and search implementation under the selected
// engine. Setup, browser control transport and evidence checks are untimed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {json} from '../../src/common.mjs';
import {searchStudio} from '../../src/studio-queries.mjs';
import {revision} from '../../src/studio.mjs';
import {startStudioServer} from '../../src/studio-server.mjs';
import {launchLocalBrowser} from '../../src/webplate.mjs';
import {identity} from './runtime-identity.mjs';

const [dir,condition,videos,count] = process.argv.slice(2);
const root = join(dir,'Workshop'), video = 'video-1';
const script = i=>i===1?'Name the axle.':'Mark the axle. Revision '+i;

function search(base,scope) {
  const start = performance.now();
  const {results} = searchStudio(root,'axle',scope);
  const ms = performance.now()-start;
  const rows = new Map(results.map(row=>[row.video,row]));
  const expected = scope?1:Number(videos);
  assert.equal(results.length,expected);
  for (let i=1;i<=expected;i++) {
    const row=rows.get('video-'+i), version=i===1?base:1;
    assert.equal(row.target,'script');
    assert.equal(row.version,version);
    assert.equal(row.excerpt,script(version));
  }
  return {ms,bytes:Buffer.byteLength(JSON.stringify(results))};
}

async function save(page,token,base) {
  const op = {action:'save',video,target:'script',base,outputs:{text:script(base+1)}};
  const result = await page.evaluate(async ({token,op})=>{
    const options = {method:'POST',headers:{'Content-Type':'application/json','X-Folio-Token':token},
      body:JSON.stringify(op),signal:AbortSignal.timeout(10000)};
    const start=performance.now();
    const response=await fetch('/api/studio',options);
    const body=await response.text();
    const saved=JSON.parse(body);
    const ms=performance.now()-start;
    return {ms,status:response.status,bytes:new TextEncoder().encode(body).length,saved};
  },{op,token});
  assert.equal(result.status,200);
  assert.equal(result.saved.version,base+1);
  assert.equal(result.saved.outputs.text,op.outputs.text);
  assert.deepEqual(revision(root,video,'script',base+1),result.saved);
  return {ms:result.ms,bytes:result.bytes};
}

// Run in Review Desk. Wait for both the completed seek and the next
// presented frame. Hash outside the timer, on the native proxy grid.
async function seek(frame) {
  const player = document.querySelector('video');
  if (!player.paused || !player.currentSrc.includes('v1-stream') ||
      player.videoWidth!==960 || player.videoHeight!==540) throw Error('Expected a paused proxy');
  let presented;
  const done = new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Proxy seek timed out')),10000);
    let sought=false;
    function finish() {
      if (!sought || !presented) return;
      clearTimeout(timer);
      resolve(performance.now());
    }
    player.addEventListener('seeked',()=>{sought=true;finish();},{once:true});
    player.requestVideoFrameCallback((_,metadata)=>{presented=metadata;finish();});
  });
  const start = performance.now();
  player.currentTime = frame/30+.0001;
  const ms = (await done)-start;
  if (!player.paused || Math.round(presented.mediaTime*30)!==frame) throw Error('Wrong presentation time');
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(player,0,0);
  const pixels = ctx.getImageData(0,0,960,540).data;
  let ordinal=0;
  for (let i=0;i<8;i++) ordinal=2*ordinal+Number(pixels[(60*960+60+120*i)*4]>127);
  if (ordinal!==frame) throw Error('Wrong decoded frame');
  const hash = await crypto.subtle.digest('SHA-256',pixels);
  const picture = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  return {ms,bytes:pixels.byteLength,picture,ordinal};
}

async function run(page,token) {
  const samples = {scoped:[],search:[],edit:[],seek:[]};
  let renderer=null,render,closed;
  const progress = join(dir,'progress');
  const drawn=()=>statSync(progress).size*8;
  try {
    if (condition==='render') {
      const flags = process.versions.bun ? ['--no-env-file','--no-install'] : [];
      render = spawn(process.execPath,[...flags,join(import.meta.dirname,'runtime-interactive-render.mjs'),
        dir,String(process.pid)],{stdio:'ignore'});
      closed = once(render,'close');
      for(let i=0;!existsSync(progress);i++) {
        assert.ok(i<1000 && render.exitCode===null && render.signalCode===null);
        await wait(10);
      }
    }
    let before,after;
    for(let i=-2;i<Number(count);i++) {
      if (i===0 && render) before=drawn();
      const base=i+3;
      const row = {
        scoped:search(base,video),
        search:search(base),
        edit:await save(page,token,base),
        seek:await page.evaluate(seek,(37*i+120)%119+1),
      };
      if (i>=0) for(const key of Object.keys(row)) samples[key].push(row[key]);
    }
    if(render) {
      after=drawn();
      assert.ok(after>before && render.exitCode===null && render.signalCode===null);
      writeFileSync(join(dir,'finish'),'',{flag:'wx'});
      assert.equal((await closed)[0],0);
      renderer = {...json(join(dir,'render.json')),before,after};
      assert.equal(renderer.pid,render.pid);
    }
    return {identity:identity(),samples,renderer};
  } finally {
    if(render && render.exitCode===null && render.signalCode===null) {
      render.kill('SIGKILL');
      await closed;
    }
  }
}

const {server,url,token}=await startStudioServer(root,0);
let browser;
try {
  browser=await launchLocalBrowser();
  const page=await browser.newPage({serviceWorkers:'block'});
  const {origin}=new URL(url);
  let failed=false;
  page.on('pageerror',()=>{failed=true;});
  await page.route('**/*',route=>{
    if (new URL(route.request().url()).origin===origin) return route.continue();
    failed=true;
    return route.abort();
  });
  await page.goto(origin+'/?project='+video);
  await page.selectOption('#quality','stream');
  await page.waitForFunction(()=>{
    const video=document.querySelector('video');
    return video?.currentSrc.includes('v1-stream') && video.readyState>=2 && !video.seeking;
  });
  const report = await run(page,token);
  assert.ok(!failed);
  console.log(JSON.stringify(report));
} finally {
  try { await browser?.close(); }
  finally {
    await new Promise(done=>{server.close(done);server.closeAllConnections();});
  }
}
