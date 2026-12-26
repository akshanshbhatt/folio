import {resolveActions,measuredSentences} from './cues.mjs';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync,rmSync,cpSync,mkdtempSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT,digest,treeHash,json,exists,write,run,ff,probe,inside,mediaLimits} from './common.mjs';
import {validate} from './model.mjs';
import {voiceSession,wav,pcm,phrases} from './speech.mjs';
import {captions,subtitleText} from './subtitles.mjs';
import {loadComponent,sizes} from './stage.mjs';
import {studioMasterSize} from './render-size.mjs';
import {plugins} from './extensions.mjs';
import {encodeShot,plateSize} from './video.mjs';
import {pictureSource,renderPlate} from './scene-renderers.mjs';
import {ensureShot,publishBundle} from './integrity.mjs';
import {watchOutputFiles} from './export-files.mjs';
import {inputFiles} from './input-files.mjs';
import {stageBrand} from './channel-fonts.mjs';

import {spawnSync} from 'node:child_process';
const sha256=data=>createHash('sha256').update(data).digest('hex');
const jsonHash=value=>sha256(JSON.stringify(value,null,2)+'\n');
// Relative imports and plug-ins keep their original module IDs across renders.
const loadedSources=new Map();
function checkModules(sources,{pin=false}={}){
  for(const [file,hash] of sources){
    const path=realpathSync(file);
    if(loadedSources.has(path)&&loadedSources.get(path)!==hash)
      throw Error('Drawing module changed after import. Restart the render process: '+file);
    if(pin)loadedSources.set(path,hash);
  }
}
async function plannedDraw(component,id){
  checkModules(component.sources,{pin:true});
  // Bun 1.4 strips the query from file: URLs, caching the old drawing under
  // the edited source's key. Its absolute path imports respect the query.
  const entry=process.versions.bun ? component.file : pathToFileURL(component.file).href;
  const {default:draw}=await import(entry+'?folio='+component.key);
  if(typeof draw!=='function')throw Error('Component must export a draw function: '+id);
  return draw;
}
function moduleHash(file,inputs,sources) {
  const seen=new Set();
  function scan(path){
    if(seen.has(path)) return '';
    seen.add(path);
    if(process.versions.bun&&path.includes('?'))
      throw Error('Bun treats ? as a query in a drawing path. Use Node or rename the path.');
    const contents=inputs.text(path);
    if(sources)sources.set(path,sha256(contents));
    // Compact imports and comments before the specifier are legal too.
    const relativeImport=/\b(?:from|import)(?:\s|\(|\/\/[^\r\n]*[\r\n]|\/\*(?:[^*]|\*(?!\/))*\*\/)*['"](\.[^'"]+)['"]/g;
    const imports=[...contents.matchAll(relativeImport)];
    return digest(contents,...imports.map(m=>scan(resolve(dirname(path),m[1]))));
  }
  // Legacy component and plug-in keys can describe stale code. Keep the
  // same new key on both runtimes without invalidating unrelated plates.
  const key=scan(file);
  return sources?digest('folio-drawing-v2',key):key;
}
function measure(file) {
  const r=spawnSync('ffmpeg',['-nostdin','-hide_banner','-nostats','-i',file,'-vn','-af','loudnorm=I=-17:TP=-2:LRA=8:print_format=json','-f','null','-'],{encoding:'utf8',maxBuffer:2e6,...mediaLimits});
  if(r.error)throw Error(r.error.code==='ETIMEDOUT'?'Audio measurement timed out.':'Audio measurement failed.');
  if(r.status!==0) throw Error('Audio measurement failed: '+r.stderr.slice(-450));
  const match=r.stderr.match(/\{\s*"input_i"\s*:[^}]+\}/);
  if(!match) throw Error('Missing loudness measurement');
  const data=JSON.parse(match[0]);
  return {integratedLUFS:Number(data.input_i),truePeakDBTP:Number(data.input_tp),loudnessRange:Number(data.input_lra),threshold:Number(data.input_thresh),offset:Number(data.target_offset)};
}
const maxTruePeak=-.8;
const targetIntegrated=-17;
const allowedLoudnessError=2;
class EncodedAudioLevelError extends Error {
  constructor(levels) {
    super('Encoded audio outside target: '+JSON.stringify(levels));
    this.levels=levels;
  }
}
export function verifyMovie(file,expected,checkpoint) {
  checkpoint?.();
  const info=probe(file), video=info.streams.find(t=>t.codec_type==='video'),audio=info.streams.find(t=>t.codec_type==='audio');
  if(!video||!audio||info.streams.length!==2)throw Error('Expected one video stream and one audio stream');
  const ratio=value=>{const [n,d]=String(value).split('/').map(Number);return n/d;};
  const seconds=expected.frames/expected.fps, pictureSeconds=Number(video.duration), audioSeconds=Number(audio.duration);
  if(!Number.isSafeInteger(expected.frames)||expected.frames<=0||!Number.isSafeInteger(expected.fps)||expected.fps<=0)throw Error('Invalid expected duration');
  if(video.width!==expected.width||video.height!==expected.height||Number(video.nb_frames)!==expected.frames)throw Error('Picture geometry/frame count mismatch');
  if(video.codec_name!=='h264'||video.pix_fmt!=='yuv420p'||audio.codec_name!=='aac'||Number(audio.sample_rate)!==48000||audio.channels!==1)throw Error('Expected H.264 YUV420P and mono 48 kHz AAC');
  const nominal=ratio(video.r_frame_rate), average=ratio(video.avg_frame_rate);
  if(!Number.isFinite(nominal)||!Number.isFinite(average)||Math.abs(nominal-expected.fps)>.01||Math.abs(average-expected.fps)>.01)throw Error('Wrong encoded frame rate');
  if(!Number.isFinite(pictureSeconds)||!Number.isFinite(audioSeconds)||Math.abs(pictureSeconds-seconds)>.5/expected.fps||Math.abs(audioSeconds-seconds)>1/expected.fps+.025)throw Error('Audio/video duration mismatch');
  for(const stream of [video,audio])if(!Number.isFinite(Number(stream.start_time))||Math.abs(Number(stream.start_time))>1/expected.fps)throw Error('Unexpected stream start time');
  checkpoint?.();
  ff(['-xerror','-threads','4','-i',file,'-map','0:v:0','-map','0:a:0','-f','null','-']);
  checkpoint?.();
  const m=measure(file);
  checkpoint?.();
  if(!Number.isFinite(m.integratedLUFS)||!Number.isFinite(m.truePeakDBTP)||m.truePeakDBTP>maxTruePeak||Math.abs(m.integratedLUFS-targetIntegrated)>allowedLoudnessError)throw new EncodedAudioLevelError(m);
  return {...expected,seconds:Number(video.duration),audioSeconds:Number(audio.duration),codec:video.codec_name,...m,fullDecode:true};
}
function masterMovie({movie,picture,narration,levels,title,expected,onProgress,checkpoint,outputs,checkAssembly}) {
  const {frames,fps}=expected;
  let attenuation=0,ceiling=-2;
  const corrections=[];
  for(;;) {
    const filter='loudnorm=I=-17:TP='+ceiling+':LRA=8:linear=true:measured_I='+levels.integratedLUFS+
      ':measured_TP='+levels.truePeakDBTP+':measured_LRA='+levels.loudnessRange+
      ':measured_thresh='+levels.threshold+':offset='+levels.offset+
      ',aresample=48000,apad,atrim=end_sample='+Math.round(frames/fps*48000)+',asetpts=N/SR/TB'+
      (attenuation?',volume=-'+attenuation+'dB':'');
    onProgress?.({phase:'encoding',message:corrections.length?'Correcting audio peaks':'Combining picture and sound'});
    checkpoint?.();
    checkAssembly();
    ff([...picture,'-i',narration,'-map','0:v','-map','1:a','-c:v','copy','-af',filter,'-ar','48000','-c:a','aac','-b:a','160k','-metadata','title='+title,'-movflags','+faststart',movie]);
    outputs.add(movie);
    onProgress?.({phase:'verifying',message:'Checking the encoded film and audio levels'});
    try {
      outputs.check();
      const qc=verifyMovie(movie,expected,checkpoint);
      if(corrections.length)qc.audioRemaster=corrections;
      return qc;
    }catch(error) {
      outputs.check();
      if(!(error instanceof EncodedAudioLevelError)||corrections.length>=2)throw error;
      const {truePeakDBTP,integratedLUFS}=error.levels;
      if(!Number.isFinite(truePeakDBTP)||truePeakDBTP<=maxTruePeak||!Number.isFinite(integratedLUFS)||
          Math.abs(integratedLUFS-targetIntegrated)>allowedLoudnessError)throw error;
      // Record the overshoot on the decoded AAC. Re-encode from the original
      // PCM with extra headroom; all attempts stream-copy the same H.264 shots.
      const reduction=truePeakDBTP-maxTruePeak+.6;
      const headroom=Math.max(0,integratedLUFS-(targetIntegrated-allowedLoudnessError+.5));
      const trim=Math.min(reduction,headroom);
      attenuation=Number((attenuation+trim).toFixed(2));
      // With a quiet programme, reduce peak transients instead of moving
      // average loudness past its lower bound. FFmpeg's minimum TP is -9.
      ceiling=Math.max(-9,Number((ceiling-(reduction-trim)).toFixed(2)));
      corrections.push({integratedLUFS,truePeakDBTP,attenuationDb:attenuation,pcmCeilingDBTP:ceiling});
    }
  }
}
export async function render({channel,e,brand,profile='review',subs='sidecar',cache,out,recordings,voiceWorker,approveVoice,
  quiet=false,trackDefinitions=false,onProgress,checkpoint,inputs=inputFiles(channel)}) {
  checkpoint?.();
  onProgress?.({phase:'preparing',message:'Checking render settings and components'});
  validate(e,channel);
  if(!['master','review'].includes(profile)||!['none','sidecar','burn','both'].includes(subs)) throw Error('Choose master/review and none/sidecar/burn/both');
  const fps=profile==='master'?60:30;
  const [width,height]=(profile==='master'&&studioMasterSize(e)) || sizes(e.format,profile);
  // The stage, media overlays and captions share a 16:9 or 9:16 canvas.
  // Draw at the smallest even, exact-aspect size that covers the fitted image.
  const [x,y]=e.format==='short'?[9,16]:[16,9];
  const scale=2*Math.ceil(Math.min(width/x,height/y)/2);
  const canvasWidth=x*scale, canvasHeight=y*scale;
  const needsFit=canvasWidth!==width||canvasHeight!==height;
  // Limit decode distance on the final UHD picture. Fitted masters get
  // their keyframes on the fit pass, never on the intermediate shots.
  const uhd=profile==='master' && Math.max(width,height)===3840 && Math.min(width,height)===2160;
  const keyframeInterval=uhd?fps/2:null;
  const shotInterval=needsFit?null:keyframeInterval;
  // Proofs carry a visible label. Keep ordinary non-Studio shot keys stable.
  const pictureContext=(e.proofOf||e.studio?.schema===1)?[Boolean(e.proofOf)]:[];
  if(shotInterval)pictureContext.push({keyframeInterval:shotInterval});
  // A stage plug-in receives the whole episode (including title and question).
  // Its picture can change even if the individual shot stayed the same.
  if(brand.plugins?.stage?.[brand.stage])pictureContext.push(e);
  const burn=['burn','both'].includes(subs), side=['sidecar','both'].includes(subs);
  const runtime=inputFiles(ROOT);
  for(const module of ['motion','stage','video','extensions','webplate'])moduleHash(join(ROOT,'src',module+'.mjs'),runtime);
  if(brand.fonts?.length)moduleHash(join(ROOT,'src/channel-fonts.mjs'),runtime);
  const runtimeSources=runtime.projectHashes('');
  const packages=json(join(ROOT,'package-lock.json')).packages;
  const families=digest(treeHash(join(ROOT,'assets/fonts')),packages['node_modules/@napi-rs/canvas'].version,packages['node_modules/playwright-core'].version);
  const pictureCore=digest(runtimeSources,families,run('ffmpeg',['-version']).split('\n')[0]);
  const folder=join(out,e.id,profile), shotCache=join(cache,'shots');
  mkdirSync(out,{recursive:true});
  for(const path of [join(out,e.id),folder]){
    mkdirSync(path,{recursive:true});
    if(!lstatSync(path).isDirectory())throw Error('Expected a local render folder.');
  }
  const archiveTakes=Boolean(recordings||voiceWorker||e.shots.some(s=>s.actions?.length));
  const tmp=mkdtempSync(join(folder,'.build-'));
  const scratch=lstatSync(tmp,{bigint:true});
  const ownsScratch=()=>{
    const now=lstatSync(tmp,{bigint:true,throwIfNoEntry:false});
    return now?.isDirectory()&&now.dev===scratch.dev&&now.ino===scratch.ino&&now.birthtimeNs===scratch.birthtimeNs;
  };
  const checkScratch=()=>{
    if(!ownsScratch())throw Error('Render folder changed during preparation.');
  };
  // Studio can park the worker at any progress update or checkpoint.
  const guard=callback=>callback && (value=>{callback(value);checkScratch();});
  checkpoint=guard(checkpoint);
  onProgress=guard(onProgress);
  let session;
  try{
    const modules=new Map(),outputs=watchOutputFiles('render verification');
    const componentFile=id=>brand.modules.map(dir=>inside(channel,join(dir,id+'.mjs'))).find(exists);
    if(trackDefinitions){inputs.watchJSON(join(channel,'episodes',e.id+'.json'),e);inputs.watchJSON(join(channel,'brand.json'),brand);}
    const paintedBrand=stageBrand(channel,brand,inputs);
    const checkInputs=()=>{
      checkScratch();
      for(const [id,{file}] of modules){
        if(componentFile(id)!==file)throw Error('Component selection changed during render: '+id);
      }
      runtime.check();inputs.check();session.check();outputs.check();
    };
    const pluginFiles=Object.values(brand.plugins||{}).flatMap(reg=>Object.values(reg));
    const pluginSources=new Map();
    const extKey=digest(...pluginFiles.map(f=>moduleHash(inside(channel,f),inputs,pluginSources)));
    const soundtrack=[], subsAll=[], timeline=[], pictures=[], keys=[], archivedTiming=[], takeHashes={};
    const samplesPerFrame=24000/fps; let total=0;
    const shotsReady=completed=>onProgress?.({phase:'shots',unit:'shots',completed,total:e.shots.length,
      message:completed===e.shots.length?'Shots ready':'Preparing shots and narration'});
    // Resolve each input once. Delay component imports and painting until
    // the finished bundle misses, or a later voice needs a new request.
    const pending=[],shotChecks=[];
    async function acquireShots(){
      if(!pending.length)return;
      checkInputs();
      checkModules(pluginSources,{pin:true});
      for(const {shot,index,renderer,output,frames,cues} of pending){
        checkpoint?.();
        const component=modules.get(shot.component);
        if(!renderer&&component&&componentFile(shot.component)!==component.file)
          throw Error('Component selection changed during render: '+shot.component);
        const draw=renderer ? null : component ? await plannedDraw(component,shot.component)
          : await loadComponent(channel,brand,shot.component);
        const onFrames=onProgress && ((completed,total)=>onProgress({
          phase:'drawing',unit:'frames',completed,total,
          message:'Drawing shot '+(index+1)+' of '+e.shots.length+' · '+shot.id,
        }));
        const checkShot=await ensureShot({output,channel,brand:paintedBrand,e,shot,index,draw,width:canvasWidth,height:canvasHeight,
          fps,profile,frames,cues,burn,onFrames,checkpoint,keyframeInterval:shotInterval,
          plugins:await plugins(channel,brand,shot)},
        async options=>{
          if(renderer){
            onProgress?.({phase:'drawing',message:'Rendering '+shot.id+' with '+renderer.name});
            options.plate=await renderPlate(renderer,options,tmp,plateSize(options));
          }
          try { await encodeShot(options); checkInputs(); }
          finally { if(options.plate&&ownsScratch())rmSync(options.plate,{force:true}); }
        });
        shotChecks.push(checkShot);
        shotsReady(index+1);
      }
      pending.length=0;
    }
    session=voiceSession({cache:join(cache,'voice'),brand,recordings,workerConfig:voiceWorker,approveVoice,checkpoint,checkInputs,
      async beforeRequest(){
        // A broken earlier picture must still stop later billable work.
        await acquireShots();
        checkpoint?.();
        checkInputs();
        // An approved miss may still need drawing with a stale helper.
        // A finished film hit bypasses this check and all module imports.
        checkModules(pluginSources);
        for(const {sources} of modules.values())checkModules(sources);
      },
    });
    shotsReady(0);
    for(const [index,original] of e.shots.entries()) {
      checkpoint?.();
      const shot={...original};
      delete shot.resolvedActions;
      const external=['media','web'].includes(shot.component);
      if(!external&&shot.component&&!modules.has(shot.component)) {
        const file=componentFile(shot.component),sources=new Map();
        const key=moduleHash(file,inputs,sources);
        sources.delete(file);
        modules.set(shot.component,{file,key,sources});
      }
      const voice=await session.cue(e,shot), lead=shot.lead??.12, hold=shot.hold??.45;
      checkpoint?.();
      checkScratch();
      if(shot.motionAt){
        const {sentence,edge='start',offset=0}=shot.motionAt;
        const span=measuredSentences(shot,voice,phrases(shot.voice))[sentence-1];
        if(!Number.isInteger(sentence)||!Number.isFinite(span?.[edge])||!['start','end'].includes(edge)||!Number.isFinite(offset))
          throw Error('Invalid measured motion cue: '+shot.id);
        shot.motionStart=Math.max(0,lead+span[edge]+offset);
      }
      if(archiveTakes){
        const key='project/takes/'+e.id+'/'+shot.id;
        const take=join(tmp,key),audio=wav(voice.bytes);
        mkdirSync(dirname(take),{recursive:true});
        writeFileSync(take+'.wav',audio);
        const {bytes,...timing}=voice;
        const sidecar=timing.words || timing.marks ? timing : timing.spans;
        write(take+'.json',sidecar);
        takeHashes[key+'.wav']=sha256(audio);
        takeHashes[key+'.json']=jsonHash(sidecar);
        archivedTiming.push(sidecar);
      }
      const leadSamples=Math.round(lead*24000), raw=voice.bytes.length/2;
      let effect=Buffer.alloc(0);
      if(shot.audioAfter){
        const a=shot.audioAfter, clip=inside(channel,a.file), dest=join(tmp,'effect.wav');
        inputs.digestFiles([clip]);
        ff(['-i',clip,'-vn','-af','volume='+(a.gainDb??0)+'dB','-ar','24000','-ac','1','-c:a','pcm_s16le',dest]);
        effect=pcm(dest).bytes;rmSync(dest);
      }
      const frames=Math.ceil((leadSamples+raw+effect.length/2+Math.round(hold*24000))/samplesPerFrame), duration=frames/fps;
      if(shot.actions?.length)shot.resolvedActions=resolveActions(shot,voice,{lead:leadSamples/24000,frames,fps});
      const pad=(frames*samplesPerFrame-leadSamples-raw-effect.length/2)*2;
      soundtrack.push(Buffer.alloc(2*leadSamples),voice.bytes,effect,Buffer.alloc(pad));
      const cues=captions(voice.spans,voice.bytes).map(c=>({...c,start:c.start+lead,end:c.end+lead}));
      if(shot.audioAfter?.caption && effect.length)cues.push({start:lead+raw/24000,end:lead+(raw+effect.length/2)/24000,text:shot.audioAfter.caption});
      subsAll.push(...cues.map(c=>({...c,start:c.start+total/fps,end:c.end+total/fps})));
      const renderer=pictureSource(shot,channel,inputs);
      const mediaKey=external?inputs.digestFiles([inside(channel,shot.params.file)]):'';
      const componentKey=renderer ? renderer.key : external?shot.component:modules.get(shot.component).key;
      const assetKey=inputs.digestFiles((shot.params?.dependencies||[]).map(f=>inside(channel,f)));
      // The selected source and its settings are in componentKey. An explicit
      // return to Folio can reuse a picture first rendered using the default.
      const pictureShot={...shot};
      if(!brand.plugins?.stage?.[brand.stage]){
        delete pictureShot.rendererDefault;
        delete pictureShot.renderer;
        delete pictureShot.renderers;
      }
      const key=digest(pictureCore,componentKey,extKey,assetKey,paintedBrand,e.format,e.shots.length,pictureShot,index,shot.refs.map(k=>e.sources.find(s=>s.id===k).title),width,height,fps,frames,burn?cues:null,mediaKey,...pictureContext);
      const output=join(shotCache,key+'.mp4');
      if(!quiet) process.stderr.write(e.id+'  '+(index+1)+'/'+e.shots.length+'  '+shot.heading+'\n');
      pending.push({shot,index,renderer,output,frames,cues});
      const directed = shot.resolvedActions ? {objects:shot.objects ?? {},actions:shot.resolvedActions.map(event => ({
        ...event,filmStartFrame:total+event.startFrame,filmEndFrame:total+event.endFrame
      }))} : {};
      const backend=renderer ? {renderer:renderer.name, rendererVersions:renderer.versions} : {};
      timeline.push({id:shot.id,startFrame:total,frames,...directed,...backend,motionStart:total/fps+(shot.motionStart||0),voiceStart:total/fps+lead,voiceEnd:total/fps+lead+raw/24000,heading:shot.heading,direction:shot.direction,component:shot.component,refs:shot.refs});
      pictures.push(output);keys.push(key);total+=frames;
    }
    if(e.format==='short' && total/fps>180) throw Error('Portrait short exceeds three minutes: '+e.id);
    const bytes=Buffer.concat(soundtrack), narration=join(tmp,'narration.wav');
    soundtrack.length=0;
    const narrationMode=recordings?'recorded':voiceWorker?'custom worker':'Kokoro';
    const projectHashes=inputs.projectHashes();
    const hash=digest(e,brand,profile,subs,narrationMode,projectHashes,keys,digest(bytes),subsAll,archivedTiming,readFileSync(new URL(import.meta.url))).slice(0,20);
    // A receipt establishes internal consistency. Match the generated files
    // against this request too, including Studio's compiled episode and palette.
    const audio=wav(bytes);
    const timelineFor=revision=>({fps,revision,shots:timeline,captions:subsAll});
    const packagedHashes={...projectHashes,...takeHashes,
      'project/brand.json':jsonHash(brand),
      ['project/episodes/'+e.id+'.json']:jsonHash(e),
      'narration.wav':sha256(audio),
    };
    const expected={profile,subtitleMode:subs,narration:narrationMode,width,height,fps,frames:total,fullDecode:true,runtimeSources};
    checkInputs();
    onProgress?.({phase:'checking-cache',message:'Looking for a matching verified render'});
    checkpoint?.();
    const publication={folder,input:hash,expected,checkInputs,checkpoint,
      projectHashes:revision=>({...packagedHashes,'timeline.json':jsonHash(timelineFor(revision))})};
    const reusable=await publishBundle({...publication,onReuse(){
      for(const {index} of pending)shotsReady(index+1);
      checkpoint?.();
    }});
    if(reusable)return reusable;
    checkpoint?.();
    await acquireShots();
    checkpoint?.();
    checkInputs();
    writeFileSync(narration,audio);
    const assembly=watchOutputFiles('film assembly');
    assembly.add(narration);
    const checkAssembly=()=>{
      assembly.check();
      for(const check of shotChecks)check();
    };
    onProgress?.({phase:'assembling',message:'Assembling shots and measuring narration'});
    // All concat paths are generated hex keys; a workspace directory may contain quotes.
    const quote=p=>"'"+p.replaceAll("'","'\\''")+"'";
    const list=join(tmp,'shots.ffconcat');
    write(list,'ffconcat version 1.0\n'+pictures.map(p=>'file '+quote(p)).join('\n')+'\n');
    assembly.add(list);
    const levels=measure(narration);
    checkpoint?.();
    checkAssembly();
    if(!Number.isFinite(levels.integratedLUFS)) throw Error('Narration is silent');
    const movie=join(tmp,'film.mp4');
    let picture=['-f','concat','-safe','0','-i',list];
    const fitted=join(tmp,'fitted.mp4');
    if(needsFit){
      // Fit once, before any AAC correction passes. Ordinary masters and
      // review cuts keep the original stream-copy path.
      const filter=`scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,format=yuv444p,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;
      const keyframes=keyframeInterval?['-g',String(keyframeInterval)]:[];
      ff([...picture,'-an','-filter_threads','2','-vf',filter,'-c:v','libx264','-preset','ultrafast','-crf','15','-threads','4',...keyframes,fitted]);
      assembly.add(fitted);
      picture=['-i',fitted];
    }
    const qc=masterMovie({movie,picture,narration,levels,title:e.title,expected:{width,height,fps,frames:total},onProgress,checkpoint,outputs,checkAssembly});
    checkAssembly();
    if(exists(fitted))rmSync(fitted);
    rmSync(list);
    onProgress?.({phase:'packaging',message:'Saving the poster, timeline and project files'});
    outputs.check();
    ff(['-ss',String(Math.min(1,total/fps/2)),'-i',movie,'-frames:v','1',join(tmp,'poster.png')]);
    if(side) {write(join(tmp,'captions.srt'),subtitleText(subsAll));write(join(tmp,'captions.vtt'),subtitleText(subsAll,true));}
    write(join(tmp,'script.md'),'# '+e.title+'\n\n'+e.shots.map(s=>s.voice).join('\n\n')+'\n');
    write(join(tmp,'direction.md'),'# '+e.title+'\n\n'+timeline.map((s,i)=>'## '+(i+1)+'. '+s.heading+'\n\n'+(s.startFrame/fps).toFixed(2)+' s · '+(s.renderer||s.component)+'\n\n'+s.direction+'\n\nEvidence · '+s.refs.join(', ')).join('\n\n')+'\n');
    const fontCredits=(brand.fonts||[]).map(f=>[f.family,f.credit,f.license&&'License in project/'+f.license].filter(Boolean).join(' · '));
    write(join(tmp,'sources.md'),'# Evidence and credits\n\n'+e.sources.map(s=>'## '+s.title+'\n\n'+s.support+'\n\n'+s.locator+' · [Source]('+s.url+')').join('\n\n')+'\n\n'+e.shots.flatMap(s=>[...(['media','web'].includes(s.component)?[s.params]:[]),...(s.audioAfter?[s.audioAfter]:[])]).map(a=>a.credit+' · '+a.rights).join('\n')+(fontCredits.length?'\n\n## Channel fonts\n\n'+fontCredits.join('\n')+'\n':''));
    write(join(tmp,'timeline.json'),timelineFor(hash));
    write(join(tmp,'qc.json'),{revision:hash,inputDigest:hash,runtimeSources,profile,subtitleMode:subs,editorialStatus:'review-cut',narration:narrationMode,...qc});
    const source=join(tmp,'project');write(join(source,'brand.json'),brand);write(join(source,'episodes',e.id+'.json'),e);
    for(const dir of brand.modules){
      checkpoint?.();
      cpSync(inside(channel,dir),inside(source,dir),{recursive:true,dereference:true});
    }
    for(const path of Object.keys(projectHashes)){
      checkpoint?.();
      const file=path.slice('project/'.length),dest=inside(source,file);
      if(!exists(dest)){mkdirSync(dirname(dest),{recursive:true});cpSync(inside(channel,file),dest,{dereference:true});}
    }
    onProgress?.({phase:'verifying',message:'Verifying and saving the render bundle'});
    checkpoint?.();
    return await publishBundle({...publication,tmp});
  }finally{session?.close();if(ownsScratch())rmSync(tmp,{recursive:true,force:true});}
}
