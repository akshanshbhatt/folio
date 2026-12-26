// Independent cold builds first. Only disposable copies cross engines.
import assert from 'node:assert/strict';
import {cpSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync,
  symlinkSync, writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';
import {digest, json, write} from '../../src/common.mjs';
import {inspectBundle} from '../../src/integrity.mjs';

function snapshot(cwd) {
  const root=join(import.meta.dirname,'../..'), source=mkdtempSync(join(cwd,'Media sources '));
  for (const name of ['src','adapters','assets/fonts','package-lock.json','tests/fixtures/studio.json',
    'tests/fixtures/runtime-identity.mjs','tests/fixtures/runtime-media-voice.mjs','tests/fixtures/runtime-media-render.mjs']) {
    cpSync(realpathSync(join(root,name)),join(source,name),{recursive:true});
  }
  symlinkSync(realpathSync(join(root,'node_modules')),join(source,'node_modules'),'dir');
  // Keep the encoder in the driver's killable process group on timeout.
  const pipe=join(source,'src/ffmpeg-pipe.mjs'), original=readFileSync(pipe,'utf8');
  const marker="const detached = process.platform !== 'win32';";
  assert.equal(original.split(marker).length,2);
  writeFileSync(pipe,original.replace(marker,'const detached = false;'));
  return join(source,'tests/fixtures');
}

function setup(dir,fixtures,node) {
  const channel=join(dir,'channel');
  write(join(dir,'voice.json'),{version:'offline',command:[
    node,join(fixtures,'runtime-media-voice.mjs'),'one argument','--offline']});
  write(join(channel,'brand.json'),{...json(join(fixtures,'studio.json')),voice:{name:'offline'}});
  write(join(channel,'episodes/mark.json'),{id:'mark',title:'The mark',question:'Where is it?',format:'short',
    sources:[{id:'ruler',title:'Ruler',url:'https://example.org/ruler',locator:'fixture',support:'One mark.'}],
    shots:[{id:'tick',heading:'Mark',voice:'Watch the mark.',direction:'Move the mark.',
      component:'mark',refs:['ruler'],continuous:true,lead:0,hold:0}]});
  write(join(channel,'components/offset.mjs'),'export const x=120;');
  write(join(channel,'components/mark.mjs'),`import {appendFileSync} from 'node:fs';
    import {x} from './offset.mjs';
    export default function draw(c,{time,theme}) {
      appendFileSync('draws','.');
      c.fillStyle=theme.accent;
      c.fillRect(x+0,220+time*200,120,120);
    }`);
}

// A verified hit must keep the same files, even if a rewrite would produce
// identical bytes. Compare times on the driver to avoid rounding across APIs.
function files(dir) {
  return Object.fromEntries(readdirSync(dir,{recursive:true}).sort().flatMap(name=>{
    const path=join(dir,name), stat=lstatSync(path,{bigint:true});
    if(stat.isDirectory()) return [];
    assert.ok(stat.isFile());
    return [[name,{inode:stat.ino,ctime:stat.ctimeNs,mtime:stat.mtimeNs,digest:digest(readFileSync(path))}]];
  }));
}

function verify(dir,out,result) {
  const {bundle,decoded}=result;
  assert.equal(bundle,join(dir,out,'mark/review',basename(bundle)));
  const qc=inspectBundle(bundle,{fullDecode:true,frames:30,fps:30,subtitleMode:'both',narration:'custom worker'});
  assert.equal(basename(bundle),qc.inputDigest);
  assert.equal(decoded.frames,qc.frames);
  assert.match(decoded.pictures,/^[a-f0-9]{64}$/);
  assert.match(decoded.audio,/^SHA256=[a-f0-9]{64}$/);
  assert.equal(qc.revision,json(join(bundle,'../latest.json')).revision);
  const {captions}=json(join(bundle,'timeline.json'));
  assert.deepEqual(captions,[{start:0,end:1,text:'Watch the mark.'}]);
  return {decoded,captions:captions.length,receipt:json(join(bundle,'receipt.json'))};
}

export async function checkMedia(cwd,runners,stage) {
  const versions={}, preload=join(import.meta.dirname,'runtime-agent-preload.mjs');
  async function invoke({runtime,executable,run},args=[]) {
    const {pid,status,stdout,stderr}=await run(args.length?['--import',preload,...args]:[preload],{},{timeout:30000});
    assert.equal(status,0);
    const {version,...actual}=JSON.parse(stderr);
    assert.match(version,/^\d+\.\d+\.\d+$/);
    versions[runtime] ??= version;
    assert.equal(version,versions[runtime]);
    assert.deepEqual(actual,{runtime,executable,pid});
    return stdout;
  }
  for(const runner of runners) assert.equal(await invoke(runner),'');
  stage('10-G media setup');
  const fixtures=snapshot(cwd), original={}, directions=[];
  const log=join(cwd,'voices'), paint=join(cwd,'draws');
  write(log,'');
  write(paint,'');
  const events=()=>readFileSync(log,'utf8').split('\n').filter(Boolean);
  const calls=()=>events().filter(row=>row==='request').length;
  let inputs, reference;
  async function build(runner,dir,mode,...args) {
    stage('10-G '+runner.runtime+' '+mode);
    const before=events(), start=lstatSync(paint).size;
    const result=JSON.parse(await invoke(runner,[join(fixtures,'runtime-media-render.mjs'),mode,dir,...args]));
    if(mode!=='cold') assert.deepEqual(events(),before);
    const draws=lstatSync(paint).size-start;
    assert.equal(draws,({cold:30,repair:60,fresh:30})[mode]??0);
    if(mode==='plan' || mode==='damaged') return result;
    assert.equal(result.draws+(result.edited?.draws??0),draws);
    inputs ??= result.inputs;
    assert.deepEqual(result.inputs,inputs);
    const observed=verify(dir,['cold','warm','cross'].includes(mode)?'out':mode,result);
    if(mode==='fresh') return observed;
    reference ??= observed;
    assert.deepEqual(observed,reference);
    return result;
  }
  for(const runner of runners) {
    const dir=mkdtempSync(join(cwd,'Cold '+runner.runtime+' '));
    setup(dir,fixtures,runners[0].executable);
    const before=events().length;
    const {approval}=await build(runner,dir,'plan');
    assert.match(approval,/^[0-9a-f]{64}$/);
    const first=await build(runner,dir,'cold',approval);
    const [worker,...requests]=events().slice(before), identity=JSON.parse(worker);
    assert.ok(Number.isSafeInteger(identity.pid) && identity.pid>0);
    assert.deepEqual(identity,{runtime:'node',version:versions.node,executable:runners[0].executable,pid:identity.pid});
    assert.deepEqual(requests,['request']);
    const coldVoiceCalls=requests.length, saved=files(first.bundle), cache=files(join(dir,'cache'));
    const warm=await build(runner,dir,'warm');
    assert.deepEqual(files(first.bundle),saved);
    assert.deepEqual(files(join(dir,'cache')),cache);
    original[runner.runtime]={dir,bundle:first.bundle,saved,cache,coldVoiceCalls,warmDraws:warm.draws};
  }

  for(const [writer,reader] of [runners,runners.toReversed()]) {
    const createdBy=writer.runtime, readBy=reader.runtime;
    const {dir:source,bundle,saved,cache,coldVoiceCalls,warmDraws}=original[createdBy];
    const dir=mkdtempSync(join(cwd,'Copy for '+readBy+' ')), before=calls();
    cpSync(source,dir,{recursive:true});
    const copied=join(dir,'out/mark/review',basename(bundle)), local=join(dir,'cache');
    const accepted=files(copied), entries=files(local), voice=files(join(local,'voice'));
    const cross=await build(reader,dir,'cross');
    assert.deepEqual(files(copied),accepted);
    assert.deepEqual(files(local),entries);
    await build(reader,dir,'shots');
    assert.deepEqual(files(local),entries);
    const repair=await build(reader,dir,'repair');
    const repaired=files(local);
    for(const [name,file] of Object.entries(entries)) assert.equal(repaired[name].digest,file.digest);
    const edited=verify(dir,'edited',repair.edited);
    assert.equal(repair.draws,30);
    assert.equal(repair.edited.draws,30);
    assert.notEqual(edited.decoded.pictures,reference.decoded.pictures);
    assert.equal(edited.decoded.audio,reference.decoded.audio);
    renameSync(join(local,'shots'),join(local,'previous'));
    assert.deepEqual(await build(writer,dir,'fresh'),edited);
    assert.deepEqual(files(join(local,'voice')),voice);

    // Damage one sample in a playable WAV on a separate copy. The cached
    // film remains valid evidence, independent of the bad voice entry.
    const bad=mkdtempSync(join(cwd,'Bad take '));
    cpSync(source,bad,{recursive:true});
    const takes=Object.keys(voice).filter(file=>file.endsWith('.wav'));
    assert.equal(takes.length,1);
    const take=join(bad,'cache/voice',takes[0]), data=readFileSync(take);
    data[data.length-1]^=1;
    writeFileSync(take,data);
    const damaged=files(bad);
    assert.deepEqual(await build(reader,bad,'damaged'),{refused:true});
    assert.deepEqual(files(bad),damaged);
    assert.deepEqual(files(copied),accepted);
    assert.deepEqual(files(bundle),saved);
    assert.deepEqual(files(join(source,'cache')),cache);
    directions.push({createdBy,readBy,frames:cross.decoded.frames,captions:reference.captions,
      coldVoiceCalls,extraVoiceCalls:calls()-before,warmDraws,crossDraws:cross.draws,
      repairDraws:repair.draws,editedDraws:repair.edited.draws});
  }
  const {ffmpeg,ffprobe,canvas,playwright}=inputs.tools;
  for(const version of [canvas,playwright]) assert.match(version,/^\d+\.\d+\.\d+$/);
  const version=(tool,line)=>{
    const number=line.split(' ')[2];
    assert.ok(line.startsWith(tool+' version ') && /\d/.test(number) && /^[a-zA-Z0-9.+-]+$/.test(number));
    return number;
  };
  return {...versions,tools:{ffmpeg:version('ffmpeg',ffmpeg),ffprobe:version('ffprobe',ffprobe),canvas,playwright},directions};
}
