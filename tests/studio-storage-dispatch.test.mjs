import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {hostname,tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT,json,write} from '../src/common.mjs';
import {changeStudio,initStudio} from '../src/studio.mjs';
import {jobHistory,projectQueue} from '../src/studio-queue.mjs';

// Keep the real claim, worker, checkpoint and completion protocol. Inject
// one storage failure in a private copy so the archive can still be saved.
for (const [when,code] of [['checkpoint','ENOSPC'],['worker','EDQUOT'],['saving','ENOSPC'],['other','EINVAL']]) {
  test('07-D · dispatcher handles '+code+' during '+when+' without replay',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'folio-dispatch-space-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const {root}=initStudio(join(dir,'Study'));
    await changeStudio(root,{action:'add',data:{id:'axle',title:'Axle'}});
    const trace=join(dir,'trace');
    function patch(name,marker,replacement) {
      const source=readFileSync(join(ROOT,'src',name),'utf8');
      assert.equal(source.split(marker).length,2);
      write(join(dir,name),source.replaceAll("from './","from '"+new URL('../src/',import.meta.url).href)
        .replace(marker,replacement));
    }
    const checkpoint='answer = await atCheckpoint(root,original,message);';
    patch('studio-dispatch.mjs',checkpoint,`
      if (id==='first' && message.progress?.phase==='drawing' && ${when==='checkpoint'})
        throw Object.assign(Error('PRIVATE'),{code:'ENOSPC',statusCode:507});
      ${checkpoint}`);
    patch('studio-job-runner.mjs','  checkQueuedInputs();',`
      const {appendFileSync}=await import('node:fs');
      const log=event=>appendFileSync(${JSON.stringify(trace)},job.id+' '+event+'\\n');
      log('started');
      try {
        if (job.id==='first' && ${when==='checkpoint'||when==='saving'}) {
          // Even a component that swallows a failed progress update must
          // never gain permission to publish after storage has failed.
          if (${when==='checkpoint'}) try { gate({phase:'drawing'}); } catch { log('denied'); }
          gate(null,true);
          log('permission');
        }
        throw Object.assign(Error('PRIVATE'),{code:${JSON.stringify(code)}});
      } finally { log('cleaned'); }
    `);
    const child=fork(join(dir,'studio-dispatch.mjs'),[],{execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
    const exited=once(child,'exit');
    t.after(async()=>{
      if(child.exitCode===null && child.signalCode===null) child.kill('SIGKILL');
      await exited;
    });
    const jobs=['first','next'].map((id,i)=>({id,version:'v'+(i+1),profile:i?'master':'review',
      video:'axle',kind:'render',status:'queued',createdAt:new Date().toISOString(),host:hostname(),pid:child.pid}));
    const queue=join(root,'.folio/studio-jobs/.queue.json');
    write(queue,jobs);
    const notices=[];
    child.on('message',message=>notices.push(message));
    for (const job of jobs) child.send({root,job});
    // Closing the host must not prevent safe cleanup after a failure.
    const connected=when==='checkpoint'||when==='worker';
    if (!connected) child.disconnect();
    const deadline=setTimeout(()=>child.kill('SIGKILL'),15000);
    const [exit]=await exited.finally(()=>clearTimeout(deadline));
    const storage=code!=='EINVAL';
    const events=['first started'];
    if(when==='saving') events.push('first permission');
    if(when==='checkpoint') events.push('first denied');
    events.push('first cleaned');
    if(!storage)events.push('next started','next cleaned');
    assert.deepEqual(readFileSync(trace,'utf8').trim().split('\n'),events);
    assert.equal(exit,storage?1:0);
    assert.deepEqual(notices,connected?[{storageFailure:code}]:[]);
    assert.deepEqual(projectQueue(root),[]);
    const history=jobHistory(root,'axle').history;
    assert.equal(history.length,2);
    const first=history.find(row=>row.id==='first');
    assert.equal(first.status,when==='saving'?'unknown':'failed');
    if (storage) {
      assert.doesNotMatch(first.error,/PRIVATE/);
      assert.match(first.error,when==='saving'?/final save/i:/storage|disk|quota/i);
      assert.deepEqual(json(queue).map(row=>[row.id,row.status]),[['next','queued']]);
    } else assert.deepEqual(json(queue),[]);
  });
}
