import {createHash,randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,linkSync,lstatSync,mkdtempSync,openSync,readFileSync,realpathSync,
  renameSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {digest,duplicateJsonKey} from './common.mjs';
import {withLock} from './integrity.mjs';
import {beginExecution} from './execution-trace.mjs';

const stat=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});
const identity=s=>s && [s.dev,s.ino].join(':');
const version=s=>s && [identity(s),s.size,s.mtimeNs,s.ctimeNs].join(':');
const sha256=data=>createHash('sha256').update(data).digest('hex');
class DamagedTake extends Error {}
const damaged=()=>new DamagedTake('Cannot verify voice take and receipt. Check provider history. Keep both files and restore a verified pair or supply recordings.');
const changed=()=>Error('Voice cache changed. Review the remaining takes before continuing.');
const unknown='Voice request outcome unknown. Check provider history before approving another request.';
const refusal='Voice request not sent. Correct the local worker setup and review again.';

// A claim has to survive loss of the renderer before it sends a single byte.
// Rename a fully written sidecar. Never replace an existing take on publication.
function publish(path,data,replace) {
  const tmp=path+'.'+randomUUID()+'.tmp';
  const fd=openSync(tmp,'wx',0o600);
  try {
    writeFileSync(fd,data);
    fsyncSync(fd);
  }finally{closeSync(fd);}
  if(replace)renameSync(tmp,path);
  else {linkSync(tmp,path);unlinkSync(tmp);}
}

export function voiceCache({cache,custom,approveVoice,decode,beforeRequest,checkpoint,check,send}) {
  const folder=stat(cache);
  if(!folder?.isDirectory())throw Error('Expected a local voice cache directory.');
  const origin=realpathSync(cache),cwd=realpathSync(process.cwd()),working=identity(stat(cwd));
  function guard(){
    if(identity(stat(cache))!==identity(folder)||realpathSync(cache)!==origin||
       realpathSync(process.cwd())!==cwd||identity(stat(cwd))!==working)throw changed();
  }
  function entry(key) {
    const file=join(cache,key+'.wav');
    return {key,file,receipt:file+'.json',lock:file+'.lock'};
  }
  function inspect({key,file,receipt}) {
    guard();
    const audio=stat(file),meta=stat(receipt);
    if(audio&&!audio.isFile()||meta&&(!meta.isFile()||meta.size>4096n))throw damaged();
    if(!meta&&!audio)return {};
    if(!meta)throw damaged();
    const source=readFileSync(receipt,'utf8');
    let record;
    try{record=JSON.parse(source);}catch{throw damaged();}
    if(duplicateJsonKey(source)!==undefined||record?.schema!==1||record.key!==key||
       !['review','unknown','not_sent','ready'].includes(record.state)||
       typeof record.id!=='string'||!/^[a-f0-9-]{36}$/.test(record.id))throw damaged();
    let take;
    if(record.state==='ready'){
      if(!audio||!Number.isSafeInteger(record.bytes)||audio.size!==BigInt(record.bytes))throw damaged();
      const data=readFileSync(file);
      if(sha256(data)!==record.sha256||version(stat(file))!==version(audio))throw damaged();
      try{take=decode(data);}catch{throw damaged();}
    }else if(audio)throw damaged();
    if(version(stat(receipt))!==version(meta))throw changed();
    return {record,take,revision:digest(record,version(meta))};
  }
  function save(item,state,data) {
    guard();
    const record={schema:1,key:item.key,state,id:randomUUID(),time:new Date().toISOString()};
    if(data)Object.assign(record,{bytes:data.length,sha256:sha256(data)});
    publish(item.receipt,JSON.stringify(record)+'\n',true);
    // Persist the new name before exposing an approved request to a worker.
    if(state==='unknown'&&process.platform!=='win32'){
      const fd=openSync(cache,'r');
      try{fsyncSync(fd);}finally{closeSync(fd);}
    }
  }

  // Review the distinct misses for the selected shots together. A random
  // id per miss prevents a copied command authorizing a later cold cache.
  let approved;
  async function review(episode,selection) {
    if(!custom||approved)return;
    const execution=beginExecution('voice-review');
    let outcome='failure';
    try {
      execution?.phase('validation');
      const pending=new Map(),shots=new Set(),seen=new Set();
      let uncertain=false,refused=false;
      for(const {id,keys} of selection)for(const key of keys){
        if(seen.has(key))continue;
        seen.add(key);
        checkpoint?.();
        guard();
        const item=entry(key);
        if(!stat(item.lock)&&inspect(item).take)continue;
        execution?.phase('queue');
        const {record,revision}=await withLock(item.lock,()=>{
          execution?.phase('validation');
          if(!inspect(item).record){
            execution?.phase('save');
            save(item,'review');
            execution?.phase('validation');
          }
          return inspect(item);
        },{checkpoint});
        if(record.state==='ready')continue;
        uncertain ||= record.state==='unknown';
        refused ||= record.state==='not_sent';
        pending.set(key,revision);
        shots.add(id);
      }
      if(pending.size){
        const token=digest('voice-review-v1',origin,identity(folder),cwd,working,episode,selection,[...pending]);
        if(token!==approveVoice){
          const warning=uncertain?unknown:refused?refusal:'Check provider history and cost before approving.';
          outcome='approval';
          throw Error(warning+' Review '+pending.size+' missing voice request'+(pending.size===1?'':'s')+' for '+episode+
            ' ('+[...shots].join(', ')+'). To authorize this selection, repeat with --approve-voice '+token);
        }
      }
      approved=pending;
      outcome='success';
    }finally{execution?.finish(outcome);}
  }

  async function get(key,request) {
    const execution=beginExecution(custom?'voice-custom':'voice-local');
    let outcome='failure';
    try {
      execution?.phase('validation');
      const item=entry(key);
      let hit;
      try{hit=inspect(item).take;}catch(error){if(custom||!(error instanceof DamagedTake))throw error;}
      if(hit){outcome='cached';return hit;}
      // The renderer may draw earlier shots before allowing this request.
      if(beforeRequest)execution?.phase('prerequisite');
      await beforeRequest?.();
      execution?.phase('validation');
      guard();
      execution?.phase('queue');
      return await withLock(item.lock,async()=>{
        execution?.phase('validation');
        guard();
        check();
        let current;
        try{current=inspect(item);}
        catch(error){
          if(custom||!(error instanceof DamagedTake))throw error;
          // Preserve old or corrupt local outputs. An untrusted link or
          // directory is never a writable cache entry, even for Kokoro.
          for(const path of [item.file,item.receipt]){
            const s=stat(path);
            if(s&&!s.isFile())throw error;
          }
          for(const path of [item.file,item.receipt]){
            if(stat(path))renameSync(path,path+'.'+randomUUID()+'.rejected');
          }
          current={};
        }
        if(current.take){outcome='cached';return current.take;}
        if(custom&&(!current.record||approved?.get(key)!==current.revision))throw changed();
        const scratch=mkdtempSync(join(cache,'.request-')),owned=identity(stat(scratch));
        const output=join(scratch,'take.wav');
        try {
          if(custom){
            execution?.phase('save');
            save(item,'unknown');
            outcome='unknown';
          }
          execution?.phase('prepare');
          const lock=version(stat(item.lock)),receipt=version(stat(item.receipt));
          const ensureOwner=()=>{
            guard();
            if(identity(stat(scratch))!==owned||version(stat(item.lock))!==lock||
               version(stat(item.receipt))!==receipt)throw changed();
          };
          let notSent=false;
          try {
            const result=await send({...request,output},execution);
            ensureOwner();
            const original=stat(output);
            if(custom&&result.ok===false&&result.outcome==='not_sent'&&!original&&!stat(item.file)){
              execution?.phase('save');
              save(item,'not_sent');
              notSent=true;
              outcome='not_sent';
              throw Error(refusal);
            }
            if(result.ok!==true||!original?.isFile()||original.nlink!==1n)throw damaged();
            const data=readFileSync(output),take=decode(data);
            if(version(stat(output))!==version(original))throw changed();
            execution?.phase('save');
            publish(item.file,data,false);
            ensureOwner();
            save(item,'ready',data);
            if(identity(stat(scratch))===owned&&version(stat(output))===version(original))unlinkSync(output);
            outcome='success';
            return take;
          }catch(error){throw custom&&!notSent?Error(unknown):error;}
        }finally{
          if(identity(stat(scratch))===owned){
            try{rmdirSync(scratch);}catch(error){if(error.code!=='ENOTEMPTY')throw error;}
          }
        }
      },{checkpoint});
    }finally{execution?.finish(outcome);}
  }
  return {review,get};
}
