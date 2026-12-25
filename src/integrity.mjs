import {createHash,randomUUID} from 'node:crypto';
import {hostname} from 'node:os';
import {basename,join,dirname,relative,sep} from 'node:path';
import {openSync,readSync,closeSync,readdirSync,lstatSync,statSync,writeFileSync,mkdirSync,linkSync,unlinkSync,renameSync,rmSync,readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {duplicateJsonKey,exists,inside,json,write} from './common.mjs';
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
export function sealBundle(bundle,projectHashes={}){
  const q=json(join(bundle,'qc.json')),files=paths(bundle);required(bundle,q,files);
  const hashes=Object.fromEntries(files.map(f=>[f,stamp(join(bundle,f))]));
  for(const [f,expected] of Object.entries(projectHashes))if(hashes[f]?.sha256!==expected)throw Error('Packaged source differs from render input: '+f);
  write(join(bundle,'receipt.json'),{version:1,revision:q.revision,algorithm:'sha256',files:hashes});
}
export function inspectBundle(bundle,expected={}){
  const receipt=json(join(bundle,'receipt.json')), q=json(join(bundle,'qc.json')),files=paths(bundle);
  if(receipt.version!==1||receipt.algorithm!=='sha256'||receipt.revision!==q.revision||!receipt.files)throw Error('Invalid integrity receipt: '+bundle);
  for(const [k,v] of Object.entries(expected))if(q[k]!==v)throw Error('Wrong bundle '+k);
  required(bundle,q,files);
  if(files.length!==Object.keys(receipt.files).length)throw Error('Bundle file inventory changed');
  for(const f of files){
    const r=receipt.files[f];
    if(!r||statSync(join(bundle,f)).size!==r.bytes||stamp(join(bundle,f)).sha256!==r.sha256)throw Error('Bundle failed SHA-256 check: '+f);
  }
  return q;
}
const revPattern=/^[0-9a-f]{20}$/;
export function findBundle(folder,input,expected) {
  const index=join(folder,'.by-input',input+'.json'), names=[];
  try{const r=json(index).revision;if(revPattern.test(r))names.push(r);}catch{}
  if(!names.includes(input))names.push(input);
  for(const revision of names){
    const file=join(folder,revision);
    if(!exists(join(file,'receipt.json')))continue;
    try{inspectBundle(file,{revision,inputDigest:input,...expected});return {revision,file};}catch{}
  }
  return null;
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
  try{unlinkSync(path);}catch(error){if(error.code!=='ENOENT')throw error;}
}
// Use an atomic hard link to a fully written token. A second lock elects one
// reaper if an owner dies. A different host's active lock is always respected.
export async function withLock(lock,task,{signal,deadline=Date.now()+30*60*1000}={}) {
  signal?.throwIfAborted();
  mkdirSync(dirname(lock),{recursive:true});
  const owner={host:hostname(),pid:process.pid,id:randomUUID()}, token=lock+'.claim-'+owner.id;
  const contents=JSON.stringify(owner);
  writeFileSync(token,contents,{flag:'wx'});
  const original=lstatSync(token,{bigint:true});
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
        await withLock(lock+'.reap-'+previous.id,()=>releaseLockFile(lock,identity,record),{signal,deadline});
        continue;
      }
      await wait(Math.min(150, deadline-Date.now()),undefined,{signal});
    }
    return await task();
  }finally{
    try{if(held)releaseLockFile(lock,original,contents);}
    finally{releaseLockFile(token,original,contents);}
  }
}
export async function publishBundle({folder,input,tmp,expected,checkInputs=()=>{},projectHashes={}}) {
  return withLock(join(folder,'.publish.lock'),()=>{
    checkInputs();
    let result=findBundle(folder,input,expected);
    if(!result){
      if(!tmp)return null;
      const revision=exists(join(folder,input))?randomUUID().replaceAll('-','').slice(0,20):input;
      const file=join(folder,revision);
      for(const name of ['timeline.json','qc.json']){
        const f=join(tmp,name);write(f,{...json(f),revision});
      }
      sealBundle(tmp,projectHashes);checkInputs();renameSync(tmp,file);result={revision,file};
    }
    const pointer={revision:result.revision,inputDigest:input,profile:expected.profile,subtitles:expected.subtitleMode};
    write(join(folder,'.by-input',input+'.json'),pointer);write(join(folder,'latest.json'),pointer);
    return result.file;
  });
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
  function entries(){
    const folder=lstatSync(dirname(target),{throwIfNoEntry:false});
    if(folder&&!folder.isDirectory())throw Error('Expected a directory for the shot cache.');
    return {movie:shotFile(target),record:shotFile(receipt)};
  }
  function intact(){
    const {movie,record}=entries();
    if(!movie?.size||!record?.size||record.size>4096)return false;
    try{
      const source=readFileSync(receipt,'utf8');
      const r=JSON.parse(source);
      if(duplicateJsonKey(source)!==undefined)return false;
      return r?.version===1&&r.key===key&&r.bytes===Number(movie.size)&&r.sha256===stamp(target).sha256;
    }catch(error){
      if(error instanceof SyntaxError||error.code==='ENOENT')return false;
      throw error;
    }
  }
  if(intact())return;
  shotFile(target+'.lock');
  await withLock(target+'.lock',async ()=>{
    if(intact())return;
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
    }finally{if(ownsFolder())rmSync(fresh,{force:true});}
  });
}
