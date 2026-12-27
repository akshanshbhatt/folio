// Synthetic local measurements. Publish only after all checks and cleanup.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {lstatSync, mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT} from '../../src/common.mjs';
import {initStudio, changeStudio, getStudio, stages, studioContext} from '../../src/studio.mjs';
import {searchStudio} from '../../src/studio-queries.mjs';
import {startStudioServer} from '../../src/studio-server.mjs';
import {launchLocalBrowser} from '../../src/webplate.mjs';

const selected = 'video-1';
const script = 'Name the axle.';
const operations = [...stages.map(s => s.id), ...[1,2,3,4].map(id => 'scene/shot-'+id)];

export function checkVideos(videos, count) {
  const expected = new Map(Array.from({length:count},(_,i) => ['video-'+(i+1),'Workshop '+(i+1)]));
  for (const {id,title} of videos) {
    assert.equal(title,expected.get(id));
    assert.ok(expected.delete(id));
  }
  assert.equal(expected.size,0);
}

export function checkSearch(rows, count) {
  checkVideos(rows.map(({video,title,target,version,excerpt}) => {
    assert.equal(target,'script');
    assert.equal(version,1);
    assert.equal(excerpt,script);
    return {id:video,title};
  }),count);
}

// Keep result validation outside the timed operation.
async function sample(run, check) {
  const times = [];
  for (let i = 0; i < 13; i++) {
    const start = performance.now();
    const result = await run();
    if (i >= 2) times.push(+(performance.now()-start).toFixed(2));
    await check(result);
  }
  return {medianMs:times.toSorted((a,b) => a-b)[5], samplesMs:times};
}

async function measure(dir, root, count, browser) {
  const report = {count};
  const videos = data => checkVideos(data.videos,count);
  report.list = await sample(() => getStudio(root),videos);
  report.global = await sample(() => searchStudio(root,'axle'),data => checkSearch(data.results,count));
  report.scoped = await sample(() => searchStudio(root,'axle',selected),data => checkSearch(data.results,1));
  const context = () => studioContext(root,selected,'script');
  const expected = context();
  checkVideos([expected.video],1);
  assert.equal(expected.assignment.target,'script');
  assert.equal(expected.assignment.base,1);
  assert.equal(expected.items.script.current.outputs.text,script);
  report.context = await sample(context,data => assert.deepEqual(data,expected));

  const launch = args => execFileSync(process.execPath,args,{
    cwd:ROOT,env:{PATH:process.env.PATH,HOME:dir,TMPDIR:dir},stdio:'pipe',timeout:30000,killSignal:'SIGKILL',
  });
  const sameContext = result => assert.deepEqual(JSON.parse(result),expected);
  const program = "import {studioContext} from './src/studio.mjs';" +
    "console.log(JSON.stringify(studioContext(process.argv[1],process.argv[2],'script'), null, 2))";
  report.directProcess = await sample(() => launch(['--input-type=module','-e',program,root,selected]),sameContext);
  report.cli = await sample(() => launch([join(ROOT,'src/cli.mjs'),'studio','context',root,selected,'--target','script']),sameContext);

  const {server,url} = await startStudioServer(root,0,{
    agents:{dir:join(dir,'agents')},pairingDir:join(dir,'pairings'),
  });
  try {
    report.localApi = await sample(async () => {
      const response = await fetch(new URL('/api/studio',url),{signal:AbortSignal.timeout(10000)});
      assert.equal(response.status,200);
      return (await response.json()).data;
    },videos);
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    try {
      report.gallery = await sample(async () => {
        await page.goto(url,{waitUntil:'domcontentloaded',timeout:10000});
        await page.waitForFunction(n => document.querySelectorAll('.card h2').length === n,count,{timeout:10000});
      },async () => {
        const cards = await page.locator('.card h2 a').evaluateAll(links => links.map(a => ({
          id:new URL(a.href).searchParams.get('video'),title:a.textContent,
        })));
        checkVideos(cards,count);
      });
    } finally { await page.close(); }
  } finally {
    await new Promise(done => { server.close(done); server.closeAllConnections(); });
  }
  return report;
}

export async function withFixture(run) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()),'folio-measure-'));
  const identity = () => {
    const {dev,ino,birthtimeNs} = lstatSync(dir,{bigint:true});
    return [dev,ino,birthtimeNs];
  };
  const owned = identity();
  try { return await run(dir); }
  finally {
    assert.deepEqual(identity(),owned);
    rmSync(dir,{recursive:true});
  }
}

async function collect(dir) {
  const {root} = initStudio(join(dir,'Workshop'));
  // Playwright may leave a profile behind if the executable cannot start.
  Object.assign(process.env,{TMPDIR:dir,TMP:dir,TEMP:dir});
  const browser = await launchLocalBrowser();
  try {
    const rows = [{node:process.version,platform:process.platform,arch:process.arch,browser:browser.version()}];
    for (let i = 1; i <= 300; i++) {
      const video = 'video-'+i;
      await changeStudio(root,{action:'add',data:{id:video,title:'Workshop '+i,format:'hd'}});
      for (const target of operations) {
        const text = target === 'script' ? script : 'Check the diagram.';
        await changeStudio(root,{action:'save',video,target,base:0,outputs:{text}});
      }
      if ([10,100,300].includes(i)) rows.push(await measure(dir,root,i,browser));
    }
    return rows;
  } finally { await browser.close(); }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length,2);
    const rows = await withFixture(collect);
    console.log(rows.map(row => JSON.stringify(row)).join('\n'));
  } catch {
    console.error('Studio measurement failed. Check local setup, browser and temporary storage. Discard incomplete results.');
    process.exitCode = 1;
  }
}
