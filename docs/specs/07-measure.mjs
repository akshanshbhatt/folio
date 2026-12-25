// Reproduce the proposal's synthetic baseline. No project argument or provider.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../../src/common.mjs';
import {initStudio, changeStudio, getStudio, stages, studioContext} from '../../src/studio.mjs';
import {searchStudio} from '../../src/studio-queries.mjs';
import {startStudioServer} from '../../src/studio-server.mjs';
import {launchLocalBrowser} from '../../src/webplate.mjs';

const root = mkdtempSync(join(tmpdir(),'folio-measure-'));
const selected = 'video-1';
const operations = [...stages.map(s => s.id), ...[1,2,3,4].map(id => 'scene/shot-'+id)];
async function sample(run) {
  const times = [];
  for (let i = 0; i < 13; i++) {
    const start = performance.now();
    await run();
    if (i >= 2) times.push(+(performance.now()-start).toFixed(2));
  }
  return {medianMs:times.toSorted((a,b) => a-b)[5], samplesMs:times};
}

async function measure(count, browser) {
  const report = {count};
  report.list = await sample(() => assert.equal(getStudio(root).videos.length,count));
  report.global = await sample(() => assert.equal(searchStudio(root,'axle').results.length,count));
  report.scoped = await sample(() => assert.equal(searchStudio(root,'axle',selected).results.length,1));
  report.context = await sample(() => assert.equal(studioContext(root,selected,'script').assignment.base,1));
  const expected = studioContext(root,selected,'script');
  report.directProcess = await sample(() => {
    const program = "import {studioContext} from './src/studio.mjs';" +
      "console.log(JSON.stringify(studioContext(process.argv[1],process.argv[2],'script'), null, 2))";
    const result = execFileSync(process.execPath,['--input-type=module','-e',program,root,selected],{cwd:ROOT});
    assert.deepEqual(JSON.parse(result),expected);
  });
  report.cli = await sample(() => {
    const result = execFileSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','context',root,selected,'--target','script']);
    assert.deepEqual(JSON.parse(result),expected);
  });
  const {server,url} = await startStudioServer(root,0);
  try {
    report.localApi = await sample(async () => {
      const response = await fetch(new URL('/api/studio',url));
      assert.equal(response.status,200);
      assert.equal((await response.json()).data.videos.length,count);
    });
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    try {
      report.gallery = await sample(async () => {
        await page.goto(url,{waitUntil:'domcontentloaded'});
        await page.waitForFunction(n => document.querySelectorAll('.card h2').length === n,count,{timeout:10000});
      });
    } finally { await page.close(); }
  } finally { await new Promise(done => server.close(done)); }
  console.log(JSON.stringify(report));
}

let browser;
try {
  initStudio(root);
  browser = await launchLocalBrowser();
  console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,browser:browser.version()}));
  for (let i = 1; i <= 300; i++) {
    const video = 'video-'+i;
    await changeStudio(root,{action:'add',data:{id:video,title:'Workshop '+i,format:'hd'}});
    for (const target of operations) {
      const text = target === 'script' ? 'Name the axle.' : 'Check the diagram.';
      await changeStudio(root,{action:'save',video,target,base:0,outputs:{text}});
    }
    if ([10,100,300].includes(i)) await measure(i,browser);
  }
} finally {
  try { await browser?.close(); }
  finally { rmSync(root,{recursive:true,force:true}); }
}
