import {createHash,randomUUID} from 'node:crypto';
import {hostname} from 'node:os';
import {basename,join,dirname,relative,sep} from 'node:path';
import {openSync,readSync,closeSync,readdirSync,lstatSync,statSync,mkdirSync,linkSync,unlinkSync,renameSync,rmSync,readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {duplicateJsonKey,inside,json,write,writeExclusive} from './common.mjs';
import {watchOutputFiles} from './export-files.mjs';
import {subtitleText} from './subtitles.mjs';
import {studioMasterSize} from './render-size.mjs';
import {rendererFiles} from './scene-renderers.mjs';

function stamp(file) {
  const hash=createHash('sha256'), block=Buffer.allocUnsafe(1024*1024), fd=openSync(file,'r');
  let bytes=0;
  try {
    for(let n;(n=readSync(fd,block,0,block.length,null));){hash.update(block.subarray(0,n));bytes+=n;}
  }finally{closeSync(fd);}
  return {bytes,sha256:hash.digest('hex')};
}
function paths(root,relative=''){
  return readdirSync(join(root,relative),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
    if(['.DS_Store','Thumbs.db','desktop.ini'].includes(entry.name))return [];
    const name=relative?relative+'/'+entry.name:entry.name;
    if(entry.isDirectory())return paths(root,name);
    if(!entry.isFile())throw Error('Unexpected non-file inside bundle: '+name);
    return name==='receipt.json'?[]:[name];
  });
}
function required(bundle,q,files) {
  const required=['film.mp4','poster.png','narration.wav','script.md','direction.md','sources.md','timeline.json','qc.json','project/brand.json'];
  const episodes=files.filter(f=>/^project\/episodes\/[^/]+\.json$/.test(f));
  if(episodes.length!==1)throw Error('Bundle needs exactly one source episode');
  const e=json(join(bundle,episodes[0])),b=json(join(bundle,'project/brand.json')),t=json(join(bundle,'timeline.json'));
  const master=q.profile==='master';
  const [wide,narrow]=master?[2560,1440]:[1280,720];
  const [width,height]=(master&&studioMasterSize(e)) || (e.format==='short'?[narrow,wide]:[wide,narrow]);
  if(!['master','review'].includes(q.profile)||!['short','long'].includes(e.format)||q.fps!==(master?60:30)||q.width!==width||q.height!==height)throw Error('Bundle profile geometry mismatch');
  if(t.revision!==q.revision||t.fps!==q.fps||t.shots.length!==e.shots.length||!Array.isArray(t.captions))throw Error('Bundle timeline and technical receipt disagree');
  let next=0;
  for(const [i,s] of t.shots.entries()){
    if(s.id!==e.shots[i].id||s.startFrame!==next||!Number.isSafeInteger(s.frames)||s.frames<1)throw Error('Invalid shot interval in bundle: '+s.id);
    next+=s.frames;
  }
  if(next!==q.frames)throw Error('Bundle timeline and frame count disagree');
  if(!['none','burn','both','sidecar'].includes(q.subtitleMode))throw Error('Unknown subtitle mode in bundle');
  let end=0;
  for(const c of t.captions){
    if(typeof c.text!=='string'||!c.text.trim()||!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<end-.00001||c.end<=c.start||c.end>next/q.fps+.001)throw Error('Invalid caption interval in bundle');
    end=c.end;
  }
  const side=['sidecar','both'].includes(q.subtitleMode);
  for(const f of ['captions.srt','captions.vtt']){
    if(side)required.push(f);
    else if(files.includes(f))throw Error('Unexpected sidecar for '+q.subtitleMode+': '+f);
  }
  if(q.narration==='recorded'||q.narration==='custom worker') {
    for(const s of e.shots){const base='project/takes/'+e.id+'/'+s.id;required.push(base+'.wav',base+'.json');}
  }
  const project=join(bundle,'project');
  for(const font of b.fonts||[])for(const f of [font.file,font.license].filter(Boolean))required.push('project/'+relative(project,inside(project,f)).split(sep).join('/'));
  for(const f of Object.values(b.plugins||{}).flatMap(r=>Object.values(r)))required.push('project/'+f);
  for(const s of e.shots){
    for(const choice of Object.values(s.renderers ?? {}))for(const f of rendererFiles(choice))required.push('project/'+f);
    if(['media','web'].includes(s.component))required.push('project/'+s.params.file);
    else if(s.component ? !b.modules.some(dir=>files.includes('project/'+dir+'/'+s.component+'.mjs')) : !s.renderers?.[s.renderer])
      throw Error('Missing source component: '+s.component);
    if(s.audioAfter)required.push('project/'+s.audioAfter.file);
    for(const asset of s.params?.dependencies||[])required.push('project/'+asset);
  }
  for(const f of required)if(!files.includes(f)||statSync(inside(bundle,f)).size===0)throw Error('Missing or empty bundle file: '+f);
  if(side)for(const ext of ['srt','vtt']){
    if(readFileSync(join(bundle,'captions.'+ext),'utf8')!==subtitleText(t.captions,ext==='vtt'))throw Error('Caption file differs from measured timeline: '+ext);
  }
}
function checkProject(hashes,projectHashes,revision){
  // A repaired revision has a fresh name that also appears in its timeline.
  const requested=typeof projectHashes==='function'?projectHashes(revision):projectHashes;
  for(const [f,expected] of Object.entries(requested)){
    if(!Object.hasOwn(hashes,f)||hashes[f].sha256!==expected)throw Error('Packaged source differs from render input: '+f);
  }
}
export function sealBundle(bundle,projectHashes={}){
  const files=paths(bundle),check=watchBundleFiles(bundle,files,false);
  const q=json(join(bundle,'qc.json'));required(bundle,q,files);
  const hashes=Object.fromEntries(files.map(f=>[f,stamp(join(bundle,f))]));
  checkProject(hashes,projectHashes,q.revision);
  check();
  write(join(bundle,'receipt.json'),{version:1,revision:q.revision,algorithm:'sha256',files:hashes});
}
const entry=path=>lstatSync(path,{throwIfNoEntry:false});
const revisionId=value=>typeof value==='string'&&/^[0-9a-f]{20}$/.test(value);
function metadata(file){
  if(!entry(file)?.isFile())throw Error('Expected regular bundle metadata: '+file);
  const source=readFileSync(file,'utf8'),data=JSON.parse(source);
  if(duplicateJsonKey(source)!==undefined)throw Error('Ambiguous bundle metadata: '+file);
  return data;
}
function checkExpected(q,expected){
  for(const [k,v] of Object.entries(expected))if(!isDeepStrictEqual(q[k],v))throw Error('Wrong bundle '+k);
}
function watchBundleFiles(bundle,files,receipt=true){
  const watched=watchOutputFiles('bundle verification');
  if(receipt)watched.add(join(bundle,'receipt.json'));
  for(const file of files)watched.add(join(bundle,file));
  return ()=>{
    if(!entry(bundle)?.isDirectory()||paths(bundle).length!==files.length)throw Error('Bundle file inventory changed');
    watched.check();
  };
}
function verifyBundle(bundle,expected,projectHashes){
  if(!entry(bundle)?.isDirectory())throw Error('Expected a render bundle directory.');
  const files=paths(bundle),check=watchBundleFiles(bundle,files);
  const receipt=metadata(join(bundle,'receipt.json')),q=metadata(join(bundle,'qc.json'));
  if(receipt?.version!==1||receipt.algorithm!=='sha256'||!revisionId(receipt.revision)||receipt.revision!==q.revision||
    !receipt.files||typeof receipt.files!=='object'||Array.isArray(receipt.files))throw Error('Invalid integrity receipt: '+bundle);
  checkExpected(q,expected);
  required(bundle,q,files);
  if(files.length!==Object.keys(receipt.files).length)throw Error('Bundle file inventory changed');
  for(const f of files){
    const r=receipt.files[f];
    if(!r||statSync(join(bundle,f)).size!==r.bytes||stamp(join(bundle,f)).sha256!==r.sha256)throw Error('Bundle failed SHA-256 check: '+f);
  }
  checkProject(receipt.files,projectHashes,q.revision);
  return {q,check};
}
export function inspectBundle(bundle,expected={},projectHashes={}){
  const {q,check}=verifyBundle(bundle,expected,projectHashes);
  check();
  return q;
}
function candidateBundle(folder,input,expected,projectHashes) {
  if(!revisionId(input)||!entry(folder)?.isDirectory())return null;
  const index=join(folder,'.by-input'), names=[];
  // The index is a hint. A malformed entry cannot select another path or
  // prevent checking the original content-addressed revision.
  if(entry(index)?.isDirectory())try{
    const pointer=metadata(join(index,input+'.json'));
    if(revisionId(pointer.revision)&&pointer.inputDigest===input)names.push(pointer.revision);
  }catch{}
  if(!names.includes(input))names.push(input);
  for(const revision of names){
    const file=join(folder,revision);
    if(!entry(file)?.isDirectory())continue;
    let verified;
    try{verified=verifyBundle(file,{...expected,revision,inputDigest:input},projectHashes);}
    catch{continue;}
    return {revision,file,check:verified.check};
  }
  return null;
}
export function findBundle(folder,input,expected={},projectHashes={}) {
  const result=candidateBundle(folder,input,expected,projectHashes);
  if(!result)return null;
  result.check();
  return {revision:result.revision,file:result.file};
}
function alive(pid){
  try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}
}
// While a task is suspended the entire folder can move. The same name, or
// even a copied token, is insufficient evidence that the link is still ours.
function sameLockFile(path,original,contents) {
  try {
    const current=lstatSync(path,{bigint:true});
    return current.isFile()&&current.dev===original.dev&&current.ino===original.ino&&
      current.size===original.size&&readFileSync(path,'utf8')===contents;
  }catch(error){if(error.code==='ENOENT')return false;throw error;}
}
function releaseLockFile(path,original,contents) {
  if(!sameLockFile(path,original,contents))return;
  try{unlinkSync(path);}catch(error){
    if(error.code==='ENOENT')return;
    // Leaving our live PID on a lock can strand the next writer. Retry
    // cleanup once, never the task, and still report the storage failure.
    if(error.code==='ENOSPC'||error.code==='EDQUOT'){
      try{if(sameLockFile(path,original,contents))unlinkSync(path);}
      catch{ /* Preserve the original failure. */ }
    }
    throw error;
  }
}
// Use an atomic hard link to a fully written token. A second lock elects one
// reaper if an owner dies. A different host's active lock is always respected.
export async function withLock(lock,task,{signal,deadline=Date.now()+30*60*1000,checkpoint}={}) {
  signal?.throwIfAborted();
  mkdirSync(dirname(lock),{recursive:true});
  const owner={host:hostname(),pid:process.pid,id:randomUUID()}, token=lock+'.claim-'+owner.id;
  const contents=JSON.stringify(owner);
  const original=writeExclusive(token,contents);
  let held=false;
  try{
    while(!held) {
      signal?.throwIfAborted();
      if(Date.now()>=deadline)throw Object.assign(Error('Timed out waiting for another writer: '+lock),{code:'LOCK_TIMEOUT'});
      if(!sameLockFile(token,original,contents))throw Error('Writer claim changed while waiting for the lock.');
      try{linkSync(token,lock);held=true;continue;}
      catch(e){if(e.code!=='EEXIST')throw e;}
      let previous,identity,record;
      try{
        identity=lstatSync(lock,{bigint:true});
        if(!identity.isFile()||identity.size>4096)throw Error('Expected a small regular lock file.');
        record=readFileSync(lock,'utf8');
        previous=JSON.parse(record);
      }catch(e){if(e.code==='ENOENT')continue;throw e;}
      if(typeof previous?.host!=='string'||typeof previous.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(previous.id)||
          !Number.isSafeInteger(previous.pid)||previous.pid<=0)throw Error('Invalid writer lock. Inspect it before retrying.');
      if(previous.host===owner.host&&!alive(previous.pid)){
        await withLock(lock+'.reap-'+previous.id,()=>releaseLockFile(lock,identity,record),{signal,deadline,checkpoint});
        checkpoint?.();
        continue;
      }
      await wait(Math.min(150, deadline-Date.now()),undefined,{signal});
      // A paused job must not own the lock while it waits to be resumed.
      checkpoint?.();
    }
    return await task();
  }finally{
    try{if(held)releaseLockFile(lock,original,contents);}
    finally{releaseLockFile(token,original,contents);}
  }
}
export async function publishBundle({folder,input,tmp,expected,checkInputs=()=>{},projectHashes={},onReuse,checkpoint}) {
  if(!revisionId(input))throw Error('Expected a render input digest.');
  const index=join(folder,'.by-input'),byInput=join(index,input+'.json'),latest=join(folder,'latest.json');
  function checkDestinations(){
    for(const path of [folder,index]){
      const dir=entry(path);
      if(dir&&!dir.isDirectory())throw Error('Expected a render output directory: '+path);
    }
    for(const path of [byInput,latest]){
      const file=entry(path);
      if(file&&!file.isFile())throw Error('Expected a regular render pointer: '+path);
    }
  }
  checkDestinations();
  // Reporting progress can pause the job. Keep that wait outside the
  // publisher lock. Pin a verified candidate until the final checks below.
  let result;
  if(!tmp){
    checkInputs();
    result=candidateBundle(folder,input,expected,projectHashes);
    if(!result){checkInputs();return null;}
    onReuse?.();
  }
  return withLock(join(folder,'.publish.lock'),()=>{
    checkInputs();
    if(tmp){
      // Another writer may have finished the same render during assembly.
      result=candidateBundle(folder,input,expected,projectHashes);
      checkInputs();
    }
    checkDestinations();
    if(result)result.check();
    else{
      const revision=entry(join(folder,input))?randomUUID().replaceAll('-','').slice(0,20):input;
      const file=join(folder,revision);
      if(!entry(tmp)?.isDirectory())throw Error('Expected a staged render directory.');
      for(const name of ['timeline.json','qc.json']){
        const f=join(tmp,name),data=metadata(f);
        if(name==='qc.json')checkExpected(data,{...expected,inputDigest:input});
        write(f,{...data,revision});
      }
      sealBundle(tmp,projectHashes);
      const checkFiles=watchBundleFiles(tmp,paths(tmp));
      checkInputs();
      checkDestinations();
      checkFiles();
      renameSync(tmp,file);
      result={revision,file};
    }
    const pointer={revision:result.revision,inputDigest:input,profile:expected.profile,subtitles:expected.subtitleMode};
    write(byInput,pointer);
    write(latest,pointer);
    return result.file;
  },{checkpoint});
}
function shotFile(path) {
  const info=lstatSync(path,{bigint:true,throwIfNoEntry:false});
  if(info&&!info.isFile())throw Error('Expected a regular file in the shot cache.');
  return info;
}

// A successful decode cannot identify the requested picture. Older receipts
// contain no shot key, so repaint once and keep the original for inspection.
export async function ensureShot(options,encode) {
  const target=options.output,receipt=target+'.sha256.json',key=basename(target,'.mp4');
  function pin(){
    const files=watchOutputFiles('shot assembly');
    files.add(target);
    files.add(receipt);
    return files.check;
  }
  function entries(){
    const folder=lstatSync(dirname(target),{throwIfNoEntry:false});
    if(folder&&!folder.isDirectory())throw Error('Expected a directory for the shot cache.');
    return {movie:shotFile(target),record:shotFile(receipt)};
  }
  function intact(){
    const {movie,record}=entries();
    if(!movie?.size||!record?.size||record.size>4096)return false;
    try{
      const check=pin();
      const source=readFileSync(receipt,'utf8');
      const r=JSON.parse(source);
      if(duplicateJsonKey(source)!==undefined)return false;
      if(r?.version!==1||r.key!==key||r.bytes!==Number(movie.size)||r.sha256!==stamp(target).sha256)return false;
      check();
      return check;
    }catch(error){
      if(error instanceof SyntaxError||error.code==='ENOENT')return false;
      throw error;
    }
  }
  const hit=intact();
  if(hit)return hit;
  shotFile(target+'.lock');
  return withLock(target+'.lock',async ()=>{
    const hit=intact();
    if(hit)return hit;
    const folder=dirname(target);
    const original=lstatSync(folder,{bigint:true});
    const ownsFolder=()=>{
      const now=lstatSync(folder,{bigint:true,throwIfNoEntry:false});
      return now?.isDirectory()&&now.dev===original.dev&&now.ino===original.ino&&now.birthtimeNs===original.birthtimeNs;
    };
    const version=file=>file&&[file.dev,file.ino,file.ctimeNs,file.mtimeNs,file.size].join(':');
    const before=entries(),lock=version(shotFile(target+'.lock'));
    const id=randomUUID(),fresh=target+'.candidate-'+id+'.mp4';
    try {
      await encode({...options,output:fresh});
      if(!ownsFolder())throw Error('Shot cache changed during encoding.');
      const {movie,record}=entries();
      if(version(shotFile(target+'.lock'))!==lock||version(movie)!==version(before.movie)||version(record)!==version(before.record)){
        throw Error('Shot cache changed during encoding.');
      }
      if(!shotFile(fresh)?.size)throw Error('Missing or empty shot cache candidate.');
      const next={version:1,key,...stamp(fresh)};
      if(movie)linkSync(target,target+'.damaged-'+id);
      if(record)linkSync(receipt,receipt+'.damaged-'+id);
      renameSync(fresh,target);
      write(receipt,next);
      return pin();
    }finally{if(ownsFolder())rmSync(fresh,{force:true});}
  },{checkpoint:options.checkpoint});
}
