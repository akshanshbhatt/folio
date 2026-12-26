import {spawn} from 'node:child_process';
import {beginExecution} from './execution-trace.mjs';
import {voiceCache} from './voice-cache.mjs';
import {randomUUID} from 'node:crypto';
import {closeSync,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,readSync,rmSync,statSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {speechSegments} from './cues.mjs';
import {ROOT,digest,duplicateJsonKey,exists,json,run,safeId} from './common.mjs';

export function phrases(text) {
  return [...new Intl.Segmenter('en',{granularity:'sentence'}).segment(text)].map(s=>s.segment.trim()).filter(Boolean);
}
export function pcm(file) {
  return parsePCM(readFileSync(file),file);
}
function parsePCM(data,file,strict=false) {
  if(data.toString('ascii',0,4)!=='RIFF' || data.toString('ascii',8,12)!=='WAVE') throw Error('Invalid PCM WAV: '+file);
  if(strict&&data.readUInt32LE(4)!==data.length-8)throw Error('Incomplete worker WAV');
  let rate,body,channels,bits,codec,i=12;
  while(i+8<=data.length) {
    const key=data.toString('ascii',i,i+4), len=data.readUInt32LE(i+4);
    if(strict&&i+8+len>data.length)throw Error('Invalid worker WAV chunk');
    if(key==='fmt ') {
      if(strict&&(len<16||codec!==undefined))throw Error('Invalid worker WAV format');
      codec=data.readUInt16LE(i+8);channels=data.readUInt16LE(i+10);
      rate=data.readUInt32LE(i+12);bits=data.readUInt16LE(i+22);
      if(strict&&(data.readUInt32LE(i+16)!==rate*2||data.readUInt16LE(i+20)!==2))throw Error('Invalid worker WAV alignment');
    }
    if(key==='data') {
      if(strict&&(body||len%2))throw Error('Invalid worker WAV samples');
      body=data.subarray(i+8,i+8+len);
    }
    i+=8+len+(len%2);
  }
  if(strict&&i!==data.length)throw Error('Incomplete worker WAV chunk');
  if(codec!==1 || bits!==16 || channels!==1 || !body || !rate || !body.length) throw Error('Expected PCM16 mono WAV: '+file);
  return {bytes:body,rate,duration:body.length/2/rate};
}
function wavHeader(size,rate) {
  const h=Buffer.alloc(44); h.write('RIFF');h.writeUInt32LE(size+36,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);
  h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(rate,24);h.writeUInt32LE(rate*2,28);h.writeUInt16LE(2,32);
  h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(size,40);return h;
}
export function wav(bytes,rate=24000) {
  return Buffer.concat([wavHeader(bytes.length,rate),bytes]);
}

// A previously normalized file may contain unrelated, perfectly valid PCM.
// Read Folio's own format directly. Leave all other WAV layouts to FFmpeg.
function recordedBytes(input,cache) {
  const source=openSync(input,'r'),header=Buffer.alloc(44);
  try {
    const size=fstatSync(source).size-44;
    if(size>0&&size%2===0&&size<=0xffffffff-36&&readSync(source,header)===44&&header.equals(wavHeader(size,24000))){
      return readFileSync(source);
    }
  }finally{closeSync(source);}

  // Pass FFmpeg an exclusive descriptor so a moved file cannot redirect output.
  const path=join(cache,randomUUID()+'.pcm'),fd=openSync(path,'wx',0o600);
  const original=fstatSync(fd,{bigint:true});
  const ownsFile=()=>{
    const now=lstatSync(path,{bigint:true,throwIfNoEntry:false});
    return now?.isFile()&&now.dev===original.dev&&now.ino===original.ino;
  };
  try {
    run('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-xerror','-i',input,
      '-ac','1','-ar','24000','-f','s16le','pipe:1'],{stdio:['ignore',fd,'pipe']});
    if(!ownsFile())throw Error('Recording conversion file changed during render.');
    const bytes=readFileSync(path);
    if(!bytes.length||bytes.length%2)throw Error('Invalid converted recording: '+input);
    return bytes;
  }finally{
    try{if(ownsFile())rmSync(path,{force:true});}
    finally{closeSync(fd);}
  }
}
export function validateTimings(timing, duration, name) {
  function valid(row) {
    return row && Number.isFinite(row.start) && Number.isFinite(row.end) &&
      row.start >= 0 && row.end > row.start && row.end <= duration+.001;
  }
  if (!timing || !Array.isArray(timing.spans) || !timing.spans.length)
    throw Error('Empty recording timings: '+name);
  for (const key of ['spans','words']) {
    if (key === 'words' && timing.words === undefined) continue;
    if (!Array.isArray(timing[key]) || !timing[key].length) throw Error('Empty recording '+key+': '+name);
    let end = 0;
    for (const row of timing[key]) {
      if (!valid(row) || row.start < end || typeof row.text !== 'string' || !row.text.trim())
        throw Error('Invalid recording timings in '+key+': '+name);
      end = row.end;
    }
  }
  if (timing.marks !== undefined) {
    if (!Array.isArray(timing.marks)) throw Error('Invalid recording marks: '+name);
    const seen = new Set();
    for (const row of timing.marks) {
      if (!valid(row) || !safeId(row.id) || seen.has(row.id)) throw Error('Invalid or duplicate recording mark: '+name);
      seen.add(row.id);
    }
  }
}

class Worker {
  constructor(command,timeoutMs,custom) {
    this.timeoutMs=timeoutMs;
    this.child=spawn(command[0],command.slice(1),{stdio:['pipe','pipe',custom?'ignore':'inherit']});
    for(const stream of [this.child,this.child.stdin,this.child.stdout]){
      stream.on('error',()=>this.fail('Speech worker failed.'));
    }
    this.child.stdout.on('end',()=>{
      if(this.pending)this.fail('Speech worker exited before returning a response');
      this.failed=true;
    });
    this.child.stdout.on('data',chunk=>{
      // Never queue an unsolicited line as the reply to a future request.
      const request=this.pending;
      if(request&&!request.data.length)request.execution?.firstResponse();
      if(!request||chunk.length+request.data.length>65536)return this.fail('Unexpected speech worker output');
      request.data=Buffer.concat([request.data,chunk]);
      const end=request.data.indexOf(10);
      if(end<0)return;
      if(end!==request.data.length-1)return this.fail('Expected one worker response');
      this.pending=null;
      request.execution?.complete();
      request.resolve(request.data);
    });
  }
  fail(message){
    this.failed=true;
    this.pending?.reject(Error(message));
    this.pending=null;
    this.child.stdout.destroy();
    this.child.stdin.destroy();
    if(!this.child.killed&&this.child.exitCode===null&&this.child.signalCode===null)this.child.kill('SIGKILL');
  }
  async render(request,execution) {
    if(this.failed||this.pending)throw Error('Speech worker unavailable');
    let timer;
    try{
      const reply=await new Promise((resolve,reject)=>{
        this.pending={resolve,reject,data:Buffer.alloc(0),execution};
        timer=setTimeout(()=>this.fail('Speech worker timed out.'),this.timeoutMs);
        const payload=JSON.stringify(request)+'\n';
        // A failed spawn can still expose a writable stream before the
        // asynchronous error. No worker received a request in that case.
        if (this.child.pid) execution?.dispatch();
        this.child.stdin.write(payload,execution ? error=>{if(!error)execution.uploaded();} : undefined);
      });
      execution?.phase('validation');
      const line=new TextDecoder('utf-8',{fatal:true}).decode(reply);
      const result=JSON.parse(line);
      if(duplicateJsonKey(line)!==undefined||typeof result?.ok!=='boolean'||
         (result.ok&&('outcome' in result||'error' in result))||
         (!result.ok&&(typeof result.error!=='string'||!result.error.trim())))throw Error('Invalid worker response');
      return result;
    }catch(error){
      this.fail('Speech worker stopped.');
      throw error;
    }finally{clearTimeout(timer);}
  }
  close(){
    this.child.stdin.end();
    const timer=setTimeout(()=>this.fail('Speech worker did not stop.'),5000);
    timer.unref();
    this.child.once('close',()=>clearTimeout(timer));
  }
}

function passages(shot,brand) {
  const spec={...brand.voice,...shot.speaker};
  const captions=phrases(shot.voice),spoken=phrases(shot.spoken||shot.voice);
  if(spoken.length!==captions.length)throw Error('Pronunciation override needs the same number of sentences: '+shot.id);
  const groups=speechSegments(shot,captions).map((parts,i)=>{
    if(parts.length>1&&spoken[i]!==captions[i])
      throw Error(shot.id+': use a timed recording for an inside-sentence cue with a pronunciation override');
    return parts.map(part=>({part,text:parts.length===1?spoken[i]:part}));
  });
  return {spec,captions,groups};
}
export function voiceSession({cache,recordings,brand,workerConfig,beforeRequest,checkInputs,checkpoint,approveVoice,timeoutMs=300000}) {
  cache=resolve(cache);
  mkdirSync(cache,{recursive:true});
  let worker;
  // Recordings can live outside the channel. Also remember the absence of a
  // timing file, since adding one changes the effective narration and cues.
  const sources=new Map();
  function signature(file){
    const s=statSync(file,{bigint:true,throwIfNoEntry:false});
    return s&&[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');
  }
  function check(){
    for(const [file,before] of sources){
      if(signature(file)!==before)throw Error('Narration source changed during render. Check the take and timings.');
    }
  }
  if(workerConfig)sources.set(workerConfig,signature(workerConfig));
  let config;
  if(workerConfig){
    try{
      const source=readFileSync(workerConfig,'utf8');
      config=JSON.parse(source);
      if(duplicateJsonKey(source)!==undefined)throw Error();
    }catch{throw Error('Check the voice worker configuration. Supply valid JSON with unique keys.');}
  }
  if(workerConfig && (!Array.isArray(config?.command)||!config.command.length||!config.command.every(arg=>typeof arg==='string')||!config.command[0]||!config.version)) throw Error('Voice config needs command array and version');
  const fingerprint=config ? digest(config.command,config.version,config.identity||null) : digest(readFileSync(join(ROOT,'tools/kokoro_voice.py')),'kokoro-v1-int8');
  const takes=voiceCache({cache,custom:Boolean(config),approveVoice,beforeRequest,checkpoint,check:checkInputs??check,
    decode(data){
      const audio=parsePCM(data,'worker output',true);
      if(audio.rate!==24000)throw Error('Speech workers must emit 24 kHz PCM16 mono');
      return audio;
    },
    async send(request,execution){
      if(!worker){
        const cmd=config?.command || [join(ROOT,process.platform==='win32'?'.voice/Scripts/python.exe':'.voice/bin/python'),join(ROOT,'tools/kokoro_voice.py')];
        if(!config && !exists(cmd[0]))throw Error('Run python3 tools/setup_voice.py or supply --recordings or --voice-worker.');
        execution?.phase('launch');
        worker=new Worker(cmd,timeoutMs,Boolean(config));
        execution?.phase(null);
      }
      const result=await worker.render(request,execution);
      if(!config&&!result.ok)throw Error('Speech worker: '+result.error);
      return result;
    },
  });
  const key=(text,spec)=>digest(fingerprint,text,spec);
  let reviewed=false;
  function recordedCue(episode,shot) {
    const execution=beginExecution('recording');
    let outcome='failure';
    try {
      execution?.phase('prepare');
      const base=resolve(recordings,episode.id), input=join(base,shot.id+'.wav');
      if(!exists(input)) throw Error('Missing recorded cue: '+input);
      const timingFile=join(base,shot.id+'.json');
      sources.set(input,signature(input));
      sources.set(timingFile,signature(timingFile));
      if (shot.actions?.length && !exists(timingFile)) throw Error(shot.id + ': supply recorded phrase/word timings or named marks beside the WAV');
      const bytes=recordedBytes(input,cache), duration=bytes.length/48000;
      execution?.phase('validation');
      const timing = exists(timingFile) ? json(timingFile) : [{start:0,end:duration,text:shot.voice}];
      const measured = Array.isArray(timing) ? {spans:timing} : timing;
      validateTimings(measured,duration,timingFile);
      if(Object.hasOwn(measured,'bytes'))throw Error('Recording timings cannot supply audio bytes: '+timingFile);
      outcome='success';
      return {bytes,...measured};
    }finally{execution?.finish(outcome);}
  }
  async function cue(episode,shot) {
    if(recordings)return recordedCue(episode,shot);
    if(config&&!reviewed){
      const selection=(episode.shots??[shot]).map(s=>{
        const {spec,groups}=passages(s,brand);
        return {id:s.id,keys:groups.flat().map(({text})=>key(text,spec))};
      });
      await takes.review(episode.id,selection);
      reviewed=true;
    }
    const {spec,captions,groups}=passages(shot,brand);
    let samples=0;
    const spans=[], words=[], buffers=[];
    for (const [i,parts] of groups.entries()) {
      if (i) { const pause=Buffer.alloc(2*3600); buffers.push(pause); samples+=pause.length/2; }
      const start = samples/24000;
      for (const {part,text} of parts) {
        const audio=await takes.get(key(text,spec),{text,voice:spec.name,speed:spec.speed,lang:spec.lang});
        const partStart = samples/24000;
        buffers.push(audio.bytes);
        samples += audio.bytes.length/2;
        words.push({start:partStart,end:samples/24000,text:part});
      }
      spans.push({start,end:samples/24000,text:captions[i]});
    }
    return {bytes:Buffer.concat(buffers),spans,...(shot.actions?.length ? {words} : {})};
  }
  return {cue,check,close:()=>worker?.close()};
}
