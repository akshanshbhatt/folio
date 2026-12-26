import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ff, json, ROOT, write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {changeStudio, initStudio, openStudio, studioContext} from '../src/studio.mjs';
import {watchStudioFolders} from '../src/studio-cuts.mjs';
import {jobHistory, jobSettings, projectQueue} from '../src/studio-jobs.mjs';
import {lockedQueue} from '../src/studio-queue.mjs';
import {nativeCut, renderStudio} from '../src/studio-render.mjs';
import {identity} from './fixtures/runtime-identity.mjs';

// Inject faults only into a disposable copy. The actual dispatcher, worker,
// commit, application locks and both atomic renames still run in production code.
async function instrument(dir, when) {
  for (const name of ['src','adapters/remotion.mjs','assets/fonts','tools/kokoro_voice.py','package-lock.json']) {
    cpSync(join(ROOT,name),join(dir,name),{recursive:true});
  }
  symlinkSync(realpathSync(join(ROOT,'node_modules')),join(dir,'node_modules'),'junction');
  const entry = join(dir,'src/studio-jobs.mjs');
  const probe = `
    import {identity as runtime} from ${JSON.stringify(new URL('./fixtures/runtime-identity.mjs',import.meta.url).href)};
    import {appendFileSync as record} from 'node:fs';
    const trace = (role,id) => record(${JSON.stringify(join(dir,'trace'))},
      JSON.stringify({role,id,...runtime()})+'\\n');
  `;
  function patch(module, marker, replacement, prefix = probe) {
    const file = join(dir,'src',module+'.mjs');
    const source = readFileSync(file,'utf8');
    assert.equal(source.split(marker).length,2,'Check fault location in '+module);
    write(file,prefix + source.replace(marker,replacement));
  }
  patch('studio-jobs','child = next;','child = dispatcher = next;','export let dispatcher;\n');
  patch('studio-job-runner','const cancelled =',`trace('worker',job.id); const cancelled =`);
  const stop = `trace('dispatcher',id); process.kill(process.pid,'SIGKILL');`;
  if (when === 'before final save') {
    const marker = 'answer = await atCheckpoint';
    patch('studio-dispatch',marker,`if (message.commit && !requests.get(id).job.retryOf) { ${stop} } ${marker}`);
  } else if (when === 'after final save permission') {
    // The finalizing flag is durable but the waiting worker cannot yet publish.
    const marker = 'answer = await atCheckpoint(root,original,message);';
    patch('studio-dispatch',marker,`${marker} if (message.commit && answer === 'continue') { ${stop} }`);
  } else if (when === 'before recording completion') {
    const marker = 'await complete(root,request.job,result);';
    patch('studio-dispatch',marker,`if (result.status === 'succeeded') { ${stop} } ${marker}`);
  } else {
    const marker = 'archive(root,job);';
    patch('studio-queue',marker,`${marker} if (job.status === 'succeeded') { const id = job.id; ${stop} }`);
  }
  return import(pathToFileURL(entry).href);
}

async function run(copy, root, source, op) {
  const service = copy.jobService(root,source);
  try {
    const job = await service.start(op);
    const child = copy.dispatcher;
    const exited = once(child,'exit',{signal:AbortSignal.timeout(45000)});
    service.close();
    child.ref();
    const [code,signal] = await exited;
    if (op.retry) assert.equal(code,0);
    else assert.equal(signal,'SIGKILL');
    return job;
  } finally {
    service.close();
    const child = copy.dispatcher;
    if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
}

async function fixture(dir, kind) {
  const {root} = initStudio(join(dir,'study'));
  const source = {channel:join(dir,'channel'),recordings:join(dir,'takes'),episode:'axle'};
  write(join(source.channel,'brand.json'),json(join(ROOT,'tests/fixtures/studio.json')));
  write(join(source.channel,'components/box.mjs'),'export default c => c.fillRect(300,210,400,400)');
  write(join(source.channel,'episodes/axle.json'),{
    id:'axle', title:'Study', format:'long', question:'What shape is this?',
    sources:[{id:'box', title:'Drawing', url:'https://example.org/box', locator:'Fixture', support:'Four sides.'}],
    shots:[{id:'square', heading:'Box', direction:'Center the square.', component:'box',
      refs:['box'], voice:'A square.', lead:0, hold:0, motion:0}],
  });
  const take = join(source.recordings,'axle/square');
  write(take+'.json',[{start:0,end:1,text:'A square.'}]);
  ff(['-f','lavfi','-i','sine=sample_rate=24000:duration=1',take+'.wav']);
  await changeStudio(root,{action:'add',data:{id:'axle',title:'Axle',format:'custom',width:320,height:180}});
  await changeStudio(root,{action:'save',video:'axle',target:'script',base:0,status:'ready',outputs:{text:'A square.'}});
  const version = kind === 'render' ? 'v1' : 'v2';
  await renderStudio(root,'axle',{...source,version,profile:'master'});
  const op = kind === 'render' ? {profile:'master',trusted:true} : {suffix:'client-2'};
  const request = () => ({video:'axle',kind,...op,base:jobSettings(root,studioContext(root,'axle'),source).base});
  return {root,source,request};
}

function checkOutput(dir, root, kind, published) {
  const ctx = studioContext(root,'axle');
  const versions = kind === 'render' ? (published ? ['v1','v2'] : ['v1']) : ['v2'];
  assert.deepEqual(ctx.review.versions.map(row=>row.version),versions);
  assert.equal(ctx.review.active,versions.at(-1));
  const {film,receiptHash,qc} = nativeCut(ctx,ctx.review.active);
  const delivered = kind === 'deliver' && published;
  const name = 'study-axle-v2-client-2';
  assert.deepEqual(readdirSync(dir).filter(file=>file.startsWith('study-')),delivered ? [name] : []);
  const movie = delivered ? join(dir,name,'film.mp4') : film;
  if (delivered) {
    const delivery = json(join(dir,name,'delivery.json'));
    assert.deepEqual([delivery.version,delivery.revision,delivery.receipt],['v2',qc.revision,receiptHash]);
    for (const [file,expected] of Object.entries(delivery.files)) assert.deepEqual(stamp(join(dir,name,file)),expected);
    assert.deepEqual(stamp(movie),stamp(film));
  }
  ff(['-xerror','-i',movie,'-map','0:v:0','-map','0:a:0','-f','null','-']);
}

const interruptions = [
  {when:'before final save',status:'failed',published:false},
  {when:'after final save permission',status:'unknown',published:false},
  {when:'before recording completion',status:'unknown',published:true},
  {when:'after recording completion',status:'succeeded',published:true},
];

for (const kind of ['render','deliver']) {
  for (const {when,status,published} of interruptions) {
    test(`10-F · ${kind} dispatcher exits ${when}`, async t => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-interruption-')));
      const owns = watchStudioFolders(dir);
      t.after(() => {
        assert.ok(owns(),'Scratch folder was replaced');
        rmSync(dir,{recursive:true,force:true});
      });
      const copy = await instrument(dir,when);
      const {root,source,request} = await fixture(dir,kind);
      const job = await run(copy,root,source,request());
      assert.equal(job.version,'v2');
      const trace = () => readFileSync(join(dir,'trace'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
      const expected = ['worker','dispatcher'].map(role=>({role,id:job.id,...identity(),pid:copy.dispatcher.pid}));
      assert.deepEqual(trace(),expected);
      const jobs = join(root,'.folio/studio-jobs');
      const [stranded] = json(join(jobs,'.queue.json'));
      assert.equal(stranded.id,job.id);
      assert.equal(!!stranded.finalizing,status !== 'failed');
      assert.equal(existsSync(join(jobs,'axle.json')),status === 'succeeded');

      openStudio(root);
      checkOutput(dir,root,kind,published);
      assert.deepEqual(projectQueue(root),[]);
      const {history} = jobHistory(root,'axle');
      assert.deepEqual(history.map(row=>row.id),[job.id]);
      assert.equal(history[0].status,status);
      const settings = () => jobSettings(root,studioContext(root,'axle'),source);
      if (kind === 'render') assert.equal(settings().version,status === 'failed' ? 'v2' : 'v3');
      await lockedQueue(root,queue => assert.deepEqual(queue,[]));
      assert.deepEqual(json(join(jobs,'.queue.json')),[]);
      assert.deepEqual(json(join(jobs,'axle.json')),history);
      const retry = {...request(),retry:job.id};
      if (status !== 'failed') {
        const reopened = copy.jobService(root,source);
        try {
          const conflict = {statusCode:409,message:/unknown/i};
          await assert.rejects(reopened.start(retry),status === 'succeeded' ? {statusCode:400} : conflict);
          if (kind === 'deliver' && status === 'unknown') {
            await assert.rejects(reopened.start({...request(),suffix:'CLIENT-2'}),conflict);
            await assert.rejects(reopened.start({...retry,suffix:'copy'}),conflict);
          }
          assert.equal(copy.dispatcher.pid,expected[0].pid,'A retry must not launch another dispatcher');
        } finally { reopened.close(); }
        assert.deepEqual(jobHistory(root,'axle').history,history);
      } else {
        const next = await run(copy,root,source,retry);
        expected.push({role:'worker',id:next.id,...identity(),pid:copy.dispatcher.pid});
        const [done,prior] = jobHistory(root,'axle').history;
        assert.deepEqual([done.id,done.retryOf,done.status],[next.id,job.id,'succeeded']);
        assert.deepEqual(prior,history[0]);
      }
      assert.deepEqual(trace(),expected);
      checkOutput(dir,root,kind,published || status === 'failed');
    });
  }
}
