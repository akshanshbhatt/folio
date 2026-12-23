import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {ff,json,probe,run,write} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {ReviewStore} from '../src/review-engine.mjs';
import {changeStudio,initStudio} from '../src/studio.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {renderRevision,revisionSchema,validateRevision} from '../src/studio-revision.mjs';

const outstanding = ['c001','c002'];
const edit = (type,value,start=0,end=0,text='') => ({type,value,start,end,text});
const plan = (...edits) => ({edits,replies:{c001:'Changed one.',c002:'Changed two.'},blocked:''});
const hold = edit('hold',1);

async function setup(t, audio=true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'folio review ')));
  t.after(() => rmSync(root,{force:true,recursive:true}));
  initStudio(root,{title:'A small room'});
  const video = await changeStudio(root,{action:'add',data:{id:'east',title:'East'}});
  const dir = join(root,'videos',video.id);
  const source = join(dir,'cuts','original.mp4');
  ff(['-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=2',
    ...(audio ? ['-f','lavfi','-i','sine=frequency=600:sample_rate=48000:duration=2','-c:a','aac'] : []),
    '-c:v','libx264','-preset','ultrafast',source]);
  const manifest = join(dir,'source.json');
  write(manifest,{
    scenes:[{scene_id:'intro',t0:0,t1:1,sources:['video.json']},
      {scene_id:'ending',t0:1,t1:2,local_t0:1,local_t1:2}],
    transcript:[{text:'Over there.',t0:0.2,t1:1.4}],
  });
  await registerStudioCut(root,video,{file:source,version:'v1',manifest});
  const store = new ReviewStore(join(root,'.folio','review'));
  const render = (result,opts={}) => renderRevision({dir,activeVersion:'v1',version:'v2',outstanding,result,...opts});
  const register = async cut => {
    await registerStudioCut(root,video,{file:join(dir,cut.file),manifest:join(dir,cut.manifest),
      version:cut.version,expectedVersion:'v1'});
    return store.getState(video.id).manifest;
  };
  return {root,dir,source,render,register};
}

function streamHash(file,stream) {
  return run('ffmpeg',['-nostdin','-v','error','-i',file,'-map',stream,'-c','copy','-f','hash','-']);
}

function audioPeak(file,time) {
  const raw = run('ffmpeg',['-nostdin','-v','error','-ss',String(time),'-i',file,'-t','0.1','-f','s16le','-'],{encoding:'buffer'});
  assert.ok(raw.length);
  let max=0;
  for(let i=0;i<raw.length;i+=2) max=Math.max(max,Math.abs(raw.readInt16LE(i)));
  return max;
}

test('the edit contract requires every note, rejects unknown fields, unsafe values and no-ops', () => {
  assert.deepEqual(revisionSchema(outstanding).properties.replies.required,outstanding);
  const original=plan(hold);
  assert.deepEqual(validateRevision(original,outstanding,2),original);
  for(const result of [
    {...original,replies:{c001:'Done'}}, {...original,replies:{c001:'',c002:'Done'}},
    {...original,blocked:'Requires a recording.'}, {...original,file:'other.mp4'},
    plan(),plan(hold,hold),plan(edit('hold',0)),plan(edit('hold',1,0,2)),plan(edit('hold',11)),
    plan(edit('volume',1,0,1)),plan(edit('contrast',1,0,1)),plan(edit('brightness',0,0,1)),
    plan(edit('volume',0.5,0,2),edit('volume',0.4,0.9,1)),plan(edit('zoom',1.5,-1,1)),
    plan(edit('volume','2;movie=remote',0,1)),plan(edit('brightness',NaN,0,1)),
    plan(edit('volume',0,0,2.2)),plan(edit('brightness',0.2,0,0)),
    plan(edit('label',0,0,2,' ')),plan(edit('label',2,0,1,'Hello')),
    plan(edit('label',1,0,1,'multi\nline')),plan(edit('label',1,0,1,'x'.repeat(81))),
    plan({...hold,file:'injected.mp4'}),plan(edit('command',1)),plan(edit('__proto__',1)),
  ]) assert.throws(()=>validateRevision(result,outstanding,2));
});

test('a fresh ending hold extends only the final scene, keeps cue times, pads sound and leaves v1 intact', async t=>{
  const {dir,source,render,register} = await setup(t);
  const original = stamp(source);
  const result = await render(plan(hold));
  const candidate = join(dir,result.file);
  assert.deepEqual(result.replies,plan(hold).replies);
  assert.deepEqual(stamp(source),original);
  assert.equal(Number(probe(candidate).format.duration),3);
  assert.ok(audioPeak(candidate,1.6)>2000);
  assert.equal(audioPeak(candidate,2.5),0);
  const retry = await render(plan(hold));
  assert.notEqual(retry.file,result.file);
  const metadata = json(join(dirname(candidate),'edits.json'));
  assert.equal(metadata.sourceHash,original.sha256);
  const manifest = await register(result);
  assert.equal(manifest.is_proxy,true);
  assert.equal(manifest.video_rel,result.file);
  assert.equal(manifest.scenes[0].sources[0],'video.json');
  assert.deepEqual(manifest.scenes.map(sc=>[sc.scene_id,sc.t0,sc.t1,sc.local_t1]),[['intro',0,1,1],['ending',1,3,3]]);
  assert.equal(manifest.transcript[0].t1,1.4);
  await assert.rejects(render(plan(hold)),/active cut changed/);
});

test('scoped picture edits render labels as pixels and retain the original audio packets', async t=>{
  const {dir,source,render} = await setup(t);
  const result = await render(plan(
    edit('zoom',1.25,0,1),edit('contrast',1.1,0,1),
    edit('brightness',0.2,1,1.5),edit('saturation',0,0,1),
    edit('label',0,0,1,'[0:v] ; file = ../x'),edit('label',1,1,1.5,'Two'),
  ));
  const candidate = join(dir,result.file);
  assert.equal(streamHash(candidate,'0:a'),streamHash(source,'0:a'));
  assert.notEqual(streamHash(candidate,'0:v'),streamHash(source,'0:v'));
  const sample=(file,time)=>run('ffmpeg',['-v','error','-ss',String(time),'-i',file,'-frames:v','1','-pix_fmt','gray','-f','rawvideo','-'],{encoding:'buffer'});
  const diff=time=>{
    const a=sample(candidate,time),b=sample(source,time);
    assert.equal(a.length,b.length);
    return a.reduce((sum,n,i)=>sum+Math.abs(n-b[i]),0)/a.length;
  };
  assert.ok(diff(0.5)>5 && diff(1.25)>5 && diff(1.75)<4);
});

test('muting an interval changes only the mixed audio track',async t=>{
  const {dir,source,render} = await setup(t);
  const result = await render(plan(edit('volume',0,0.5,1.5)));
  const candidate=join(dir,result.file);
  assert.equal(streamHash(candidate,'0:v'),streamHash(source,'0:v'));
  assert.ok(audioPeak(candidate,0.2)>2000);
  assert.equal(audioPeak(candidate,1),0);
  assert.ok(audioPeak(candidate,1.7)>2000);
});

test('a rounded single-frame interval changes the marked frame without spilling into its neighbors', async t=>{
  const {dir,source,render} = await setup(t,false);
  const result = await render(plan(edit('brightness',0.35,0.0333,0.0667)));
  const frames=file=>run('ffmpeg',['-v','error','-i',file,'-frames:v','3','-pix_fmt','gray','-f','rawvideo','-'],{encoding:'buffer'});
  const before=frames(source), after=frames(join(dir,result.file));
  const size=320*180;
  assert.equal(before.length,3*size);
  assert.equal(after.length,3*size);
  const delta=i=>before.subarray(i*size,(i+1)*size).reduce((sum,n,j)=>sum+Math.abs(n-after[i*size+j]),0)/size;
  assert.ok(delta(0)<4 && delta(1)>30 && delta(2)<4);
  await assert.rejects(render(plan(edit('brightness',0.35,0.041,0.049))),/does not include a video frame/);
});

test('silent videos support holds and reject sound changes, aborted work, stale input and linked output', async t=>{
  const {dir,source,render} = await setup(t,false);
  await assert.rejects(render(plan(edit('volume',0,0.5,1))),/no audio/);
  await assert.rejects(render(plan(hold),{signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.deepEqual(readdirSync(join(dir,'cuts')),['original.mp4']);
  const cut = await render(plan(hold));
  assert.equal(probe(join(dir,cut.file)).streams.length,1);
  const path=join(dir,'cuts');
  renameSync(path,path+'-elsewhere');
  symlinkSync(path+'-elsewhere',path);
  await assert.rejects(render(plan(hold)),/symbolic links/);
  rmSync(path);renameSync(path+'-elsewhere',path);
  appendFileSync(source,'changed');
  await assert.rejects(render(plan(hold)),/changed on disk/);
});
