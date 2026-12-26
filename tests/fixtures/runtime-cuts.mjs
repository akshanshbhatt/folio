import assert from 'node:assert/strict';
import {copyFileSync,mkdtempSync,realpathSync,rmSync,statfsSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {stamp} from '../../src/project-file.mjs';
import {watchStudioFolders} from '../../src/studio-cuts.mjs';

async function execute(runner,action,args) {
  const input = action==='input';
  const script = join(import.meta.dirname,input?'runtime-cuts-input.mjs':'runtime-cuts-worker.mjs');
  const settings = {};
  const browser = process.env.FOLIO_BROWSER || process.env.FOLIOFILM_BROWSER;
  if (action==='verify' && browser) {
    assert.ok(isAbsolute(browser));
    settings.FOLIO_BROWSER = realpathSync(browser);
  }
  // Supervise the browser and encoder even outside the measured interval.
  const options = {measure:'tree',timeout:action==='register'?600000:180000};
  const result = await runner.run(input?[script,...args]:[script,action,...args],settings,options);
  assert.ok(result.status===0 && result.stderr==='', 'Failed cut '+action);
  const {identity,...report} = JSON.parse(result.stdout);
  const {runtime,version,executable} = runner;
  const {pid,ms,peakBytes} = result;
  assert.ok(Number.isSafeInteger(pid) && pid>0);
  assert.deepEqual(identity,{runtime,version,executable,pid});
  if (action==='register') {
    assert.ok(Number.isFinite(ms) && ms>0 && Number.isSafeInteger(peakBytes) && peakBytes>0);
    return {...report,ms,peakBytes};
  }
  return report;
}

// The trial runner owns cwd and removes it on exit. Reuse only its pinned
// pair of movies, so both engines start with byte-identical inputs.
let cached;
async function source(cwd,runner,mode) {
  if (cached?.cwd===cwd && cached.mode===mode && cached.owned()) return cached;
  if (mode==='full') {
    const {bavail,bsize} = statfsSync(cwd);
    assert.ok(bavail*bsize>=2*1024**3,'Insufficient space for cut trial');
  }
  const dir = mkdtempSync(join(cwd,'Wheel ')), owned = watchStudioFolders(dir);
  await execute(runner,'input',[dir,mode]);
  assert.ok(owned());
  const movies = {};
  for (const fps of [30,60]) {
    movies[fps] = stamp(join(dir,'cut'+fps+'.mp4'));
    assert.ok(movies[fps].bytes>0 && movies[fps].bytes<=512*1024**2);
  }
  cached = {cwd,mode,dir,owned,movies,transcript:stamp(join(dir,'transcript.json'))};
  return cached;
}

async function trial(cwd,runner,index,mode) {
  const input = await source(cwd,runner,mode), report = {};
  for (const fps of index%2 ? [60,30] : [30,60]) {
    const dir = mkdtempSync(join(cwd,'Cut ')), owned = watchStudioFolders(dir);
    try {
      const movie = join(dir,'movie.mp4'), transcript = join(dir,'transcript.json');
      assert.ok(input.owned());
      copyFileSync(join(input.dir,'cut'+fps+'.mp4'),movie);
      copyFileSync(join(input.dir,'transcript.json'),transcript);
      const args = [mode,String(fps),dir];
      const {ms,peakBytes,master,proxy} = await execute(runner,'register',args);
      const copy = stamp(join(dir,'review/versions/v1-stream/stream.mp4'));
      assert.ok(copy.bytes>0 && copy.bytes<=256*1024**2 && copy.sha256===proxy,'Invalid cut playback copy');
      assert.deepEqual(stamp(movie),input.movies[fps]);
      assert.equal(master,input.movies[fps].sha256);
      assert.deepEqual(stamp(transcript),input.transcript);
      const checked = await execute(runner,'verify',args);
      assert.equal(checked.frames,fps*(mode==='full'?600:15));
      report['uhd'+fps] = {ms,peakBytes,bytes:input.movies[fps].bytes+copy.bytes,...checked};
    } finally {
      assert.ok(owned());
      rmSync(dir,{recursive:true});
    }
  }
  assert.equal(report.uhd30.audio,report.uhd60.audio);
  return report;
}

export const cuts = (cwd,runner,index)=>trial(cwd,runner,index,'full');
export const excerpt = (cwd,runner,index)=>trial(cwd,runner,index,'excerpt');
