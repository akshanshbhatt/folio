// Prepare an independent copy outside each measured server process.
// Only the fixed-size trial is reachable from the qualification command.
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {ff} from '../../src/common.mjs';
import {changeStudio,initStudio,openStudio,stages} from '../../src/studio.mjs';
import {registerStudioCut,watchStudioFolders} from '../../src/studio-cuts.mjs';
import {ReviewStore} from '../../src/review-engine.mjs';
import {prepareStream} from '../../src/review-stream.mjs';

async function workshop(dir,count) {
  const {root} = initStudio(join(dir,'Workshop'));
  const targets = [...stages.map(s=>s.id), ...[1,2,3,4].map(i=>'scene/shot-'+i)];
  let first;
  for(let i=1;i<=count;i++) {
    const id = 'video-'+i;
    const video = await changeStudio(root,{action:'add',data:{id,title:'Workshop '+i,format:'hd'}});
    first ??= video;
    for(const target of targets) {
      const text = target==='script'?'Name the axle.':'Check the diagram.';
      await changeStudio(root,{action:'save',video:id,target,base:0,outputs:{text}});
    }
  }

  // Stamp an eight-bit frame ordinal in the image before making the proxy.
  // Presentation timestamps alone cannot detect a stale decoded picture.
  const file = join(root,'videos',first.id,'cuts','counter.mp4');
  const bits = Array.from({length:8},(_,i)=>
    "drawbox=x="+(i*160)+":y=0:w=160:h=160:c=white:t=fill:enable='bitand(n,"+(128>>i)+")'");
  ff(['-f','lavfi','-i','testsrc2=size=1280x720:rate=30:duration=4','-vf',
    ['drawbox=x=0:y=0:w=iw:h=160:c=black:t=fill',...bits].join(','),
    '-c:v','libx264','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p',file]);
  await registerStudioCut(root,first,{version:'v1',file});
  const proxy = await prepareStream(new ReviewStore(openStudio(root).storeDir),first.id,'v1');
  assert.equal(proxy.stream_for,'v1');
  assert.deepEqual([proxy.fps,proxy.width,proxy.height],[30,960,540]);
}

export function checkCondition(result,runner,condition,count) {
  assert.ok(result.status===0 && result.stderr==='' && Number.isSafeInteger(result.peakBytes) && result.peakBytes>0);
  const {identity,samples,renderer} = JSON.parse(result.stdout);
  const {runtime,version,executable} = runner;
  assert.ok(Number.isSafeInteger(result.pid) && result.pid>0);
  assert.deepEqual(identity,{runtime,version,executable,pid:result.pid});
  if(condition==='render') {
    const {pid,before,after,frames,...observed} = renderer;
    assert.deepEqual(observed,{runtime,version,executable});
    assert.ok(Number.isSafeInteger(pid) && pid>0 && pid!==identity.pid);
    assert.ok([before,after,frames].every(Number.isSafeInteger) && before>0 && before<after && after<=frames);
  } else assert.equal(renderer,null);

  const report = {};
  for (const name of ['scoped','search','edit','seek']) {
    assert.equal(samples[name].length,count);
    report[name] = samples[name].map(({ms,bytes,picture,ordinal},i)=>{
      assert.ok(Number.isFinite(ms) && ms>=0 && Number.isSafeInteger(bytes) && bytes>0);
      const entry = {ms,bytes,peakBytes:result.peakBytes};
      if(name==='seek') {
        assert.equal(ordinal,(37*i+1)%119+1);
        assert.equal(bytes,960*540*4);
        assert.match(picture,/^[a-f0-9]{64}$/);
        entry.picture = picture;
      }
      return entry;
    });
  }
  assert.equal(new Set(report.seek.map(row=>row.picture)).size,count);
  return report;
}

async function trial(cwd,runner,index,smoke) {
  const worker = join(import.meta.dirname,'runtime-interactive-worker.mjs');
  const settings = {};
  const browser = process.env.FOLIO_BROWSER || process.env.FOLIOFILM_BROWSER;
  if (browser) {
    assert.ok(isAbsolute(browser));
    settings.FOLIO_BROWSER = realpathSync(browser);
  }
  const conditions = index%2 ? ['render','idle'] : ['idle','render'];
  const report = {};
  const count = smoke ? 3 : 100, videos = smoke ? 3 : 300;
  for (const condition of conditions) {
    const dir = mkdtempSync(join(cwd,'Interactive trial '));
    const owned = watchStudioFolders(dir);
    try {
      await workshop(dir,videos);
      const result = await runner.run([worker,dir,condition,String(videos),String(count)],settings,
        {measure:'tree',timeout:180000});
      report[condition] = checkCondition(result,runner,condition,count);
    } finally {
      assert.ok(owned());
      rmSync(dir,{recursive:true});
    }
  }
  assert.deepEqual(report.idle.seek.map(row=>row.picture),report.render.seek.map(row=>row.picture));
  return report;
}

export const interactive = (cwd,runner,index)=>trial(cwd,runner,index,false);
export const interactiveSmoke = (cwd,runner)=>trial(cwd,runner,0,true);
