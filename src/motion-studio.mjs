import {execFileSync,spawnSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';
import {parseArgs} from 'node:util';
import {randomUUID} from 'node:crypto';
import {ROOT,json,write,probe} from './common.mjs';
import {localPath,realFile,stamp} from './project-file.mjs';
import {gulf,mechanism} from '../examples/motion-studio/templates.mjs';
import {starterPalette} from '../examples/motion-studio/palettes.mjs';
import {compileMap,readMap} from './map-motion.mjs';

const dataDir=join(ROOT,'examples/motion-studio/gulf');
const asset=(dir,name)=>realFile(dir,localPath(name,'Project input'));
const help=`folio motion init DIRECTORY [--template motion|map] [--style atlas|engraved] [--brand brand.json] [--palette colors.json]
folio motion direct DIRECTORY [--focus /layers/0] [--writer writer.json | --reply exported.json] [--out candidate.json]
folio motion build DIRECTORY --out DELIVERY [--source candidate.json] [--width N] [--fps N]
folio motion tools [search] [--json]
folio motion map MAP.json --out scene.json
folio motion guide [motion|map|scene|principles|studio-tools|anatomy|loops|launch|specialists|sources|chatgpt]
folio motion check|still|inspect|render … (native scene; run folio motion help-scene)
See docs/motion-studio.md and docs/map-studio.md.`;

function newProject(dir,kind,style,brandFile,paletteFile) {
  if (!['motion','map'].includes(kind)) throw Error('Choose motion or map');
  if(style && (kind!=='map'||!['atlas','engraved'].includes(style)))throw Error('Choose atlas or engraved for a map');
  if(existsSync(dir)) throw Error('Choose a new project directory');
  const palette=starterPalette(kind,style,brandFile===undefined?undefined:json(resolve(brandFile)),
    paletteFile===undefined?undefined:json(resolve(paletteFile)));
  mkdirSync(dirname(dir),{recursive:true});
  const tmp=mkdtempSync(join(dirname(dir),'.folio-init-'));
  try {
    const isMap=kind==='map',source=isMap?'map.json':'scene.json';
    const brief=isMap?'Show how far apart Tallinn and Helsinki are. Pull back to fit both shorelines before drawing the straight-line distance. Preserve the distinction between this measurement and a ferry itinerary.':
      'Open on an assembled rotary dial. Lift the cap, show the spring-loaded ball rise over one tooth, then let the click land as it seats in the next notch. Keep the part readable through the whole movement.';
    writeFileSync(join(tmp,'brief.md'),brief+'\n');
    if(isMap) for(const f of ['land.geojson','geography.json','voice.flac','timing.json'])copyFileSync(join(dataDir,f),join(tmp,f));
    write(join(tmp,source),isMap?gulf(json(join(tmp,'geography.json')),json(join(tmp,'timing.json')),style,palette):mechanism(palette));
    write(join(tmp,'project.json'),{version:1,kind,source,brief:'brief.md',
      review:{moving:isMap?[[1.15,2.5],[2.6,4.7]]:[[.7,1.6],[2.75,3.29],[4.49,5.1]]},
      ...(isMap ? {audio:'voice.flac',references:['geography.json']} :
        {accents:[{cue:'first',hz:690,duration:.115,level:.15},{cue:'second',hz:655,duration:.145,level:.14}]})});
    renameSync(tmp,dir);
  } finally {rmSync(tmp,{recursive:true,force:true});}
  console.log(dir);
}

function config(dir) {
  const project=json(asset(dir,'project.json'));
  if(project.version!==1 || !['motion','map'].includes(project.kind))throw Error('Expected a version 1 motion or map project');
  return project;
}

async function prepare(loadMotionScene,p,file,raw,options={}) {
  const geoInputs=[];
  const native=p.kind==='map'?compileMap(raw,name=>{
    const item=asset(dirname(file),name); geoInputs.push(item);return json(item);
  }):raw;
  const engine=await loadMotionScene(file,{...options,scene:native});
  return {engine,inputs:new Set([...engine.inputs,...geoInputs])};
}

function mux(scene,dir,p,plate,film) {
  if(!p.audio && !p.accents?.length) {renameSync(plate,film);return;}
  const args=['-nostdin','-v','error','-y','-i',plate],filters=[],labels=[];
  if(p.audio) {
    const file=asset(dir,p.audio);
    const info=probe(file),stream=info.streams.find(s=>s.codec_type==='audio');
    if(!stream) throw Error('Project audio has no audio stream');
    if(Number(stream.duration??info.format.duration)>scene.encodedDuration+.02 && !p.audioTrim) throw Error('Audio extends past the picture; extend the scene duration or set audioTrim to true');
    args.push('-i',file);filters.push('[1:a:0]aresample=48000,aformat=channel_layouts=stereo[voice]');labels.push('[voice]');
  }
  for(const [i,hit] of (p.accents??[]).entries()) {
    const t=scene.cues.get(hit.cue);
    if(!Number.isFinite(t)||!(hit.hz>=20&&hit.hz<=18000)||!(hit.duration>0&&hit.duration<=5)||!(hit.level>0&&hit.level<=.75))throw Error('Invalid audio accent '+i);
    const label='hit'+i, delay=Math.round(t*48000);
    const env='(1-exp(-2100*t))*exp(-8*t/'+hit.duration+')';
    const wave=hit.level+'*'+env+'*(sin(2*PI*'+hit.hz+'*t)+0.23*sin(2*PI*'+(hit.hz*2.82)+'*t))';
    filters.push('aevalsrc='+wave+':s=48000:d='+hit.duration+',aformat=channel_layouts=stereo,adelay='+delay+'S:all=1['+label+']');labels.push('['+label+']');
  }
  const samples=Math.round(scene.encodedDuration*48000);
  filters.push(labels.join('')+'amix=inputs='+labels.length+':normalize=0,alimiter=limit=0.93:latency=1,apad,atrim=end_sample='+samples+'[mix]');
  execFileSync('ffmpeg',[...args,'-filter_complex',filters.join(';'),'-map','0:v:0','-map','[mix]','-c:v','copy','-c:a','aac','-b:a','192k','-ar','48000','-movflags','+faststart',film]);
  rmSync(plate);
}

// Repeat exports replace only an intact generated bundle. A failed encode leaves the old release usable.
function checkedOutput(out) {
  if(!existsSync(out)) return;
  const files=readdirSync(out);
  if(!files.length) return;
  if(!files.includes('manifest.json')) throw Error('Output contains unrelated files; choose an empty or new directory');
  const manifest=json(join(out,'manifest.json'));
  const allowed=['film.mp4','contact-sheet.png','review.json'];
  if(manifest.producer!=='folio-motion-v1' || files.length!==allowed.length+1 ||
     !allowed.every(f=>files.includes(f) && stamp(join(out,f)).sha256===manifest.files?.[f]?.sha256))
    throw Error('An existing delivery was changed; choose a fresh output directory');
}

async function build(dir,v,loadMotionScene) {
  const {encodeMotion}=await import('./motion-cli.mjs');
  const {reviewFilm}=await import('./motion-review.mjs');
  const p=config(dir),source=v.source??p.source,out=resolve(v.out);
  const options={...(v.width?{width:Number(v.width)}:{}),...(v.fps?{fps:Number(v.fps)}:{})};
  const file=asset(dir,source),spec=json(file);
  if(out===dir || dir.startsWith(out+sep))throw Error('Output cannot contain the editable project');
  const {engine,inputs}=await prepare(loadMotionScene,p,file,spec,options);
  for(const f of ['project.json',p.brief,...(p.references??[]),p.audio].filter(Boolean))inputs.add(asset(dir,f));
  if([...inputs].some(f=>f===out||f.startsWith(out+sep)))throw Error('An input is inside the output directory');
  const state=Object.fromEntries([...inputs].map(f=>[relative(dir,f),stamp(f)]));
  mkdirSync(dirname(out),{recursive:true});
  const lock=out+'.folio-lock';
  mkdirSync(lock);
  let stage,backup;
  try {
    checkedOutput(out);
    stage=mkdtempSync(join(dirname(out),'.folio-film-'));
    const plate=join(stage,'picture.mp4'),film=join(stage,'film.mp4');
    await encodeMotion(engine,plate);
    mux(engine,dir,p,plate,film);
    const review=await reviewFilm(film,stage,engine,p,async ()=>(await prepare(loadMotionScene,p,file,spec,options)).engine);
    review.inputs=state;
    for(const [rel,old] of Object.entries(state))if(stamp(asset(dir,rel)).sha256!==old.sha256)throw Error('Input changed during render: '+rel);
    write(join(stage,'review.json'),review);
    const files=Object.fromEntries(['film.mp4','contact-sheet.png','review.json'].map(n=>[n,stamp(join(stage,n))]));
    write(join(stage,'manifest.json'),{producer:'folio-motion-v1',files});
    checkedOutput(out);
    if(existsSync(out)){backup=out+'.previous-'+randomUUID();renameSync(out,backup);}
    try {renameSync(stage,out);} catch(err) {if(backup)renameSync(backup,out);throw err;}
    if(backup)rmSync(backup,{recursive:true});
    console.log(JSON.stringify({film:join(out,'film.mp4'),fps:engine.fps,frames:engine.frames,seconds:engine.encodedDuration},null,2));
  } finally {if(stage)rmSync(stage,{recursive:true,force:true});rmSync(lock,{recursive:true,force:true});}
}

async function direct(dir,v,loadMotionScene) {
  const p=config(dir);
  const file=asset(dir,p.source),original=json(file);
  function locate(path) {
    if(typeof path!=='string'||!path.startsWith('/')||/~(?![01])/.test(path))throw Error('Expected a JSON Pointer to an existing property');
    const parts=path.slice(1).split('/').map(s=>s.replace(/~1/g,'/').replace(/~0/g,'~'));
    let node=original,parent;
    for(const part of parts) {
      if(['__proto__','constructor','prototype'].includes(part)||node===null||typeof node!=='object'||!Object.hasOwn(node,part))throw Error('Unknown edit path: '+path);
      parent=node;node=node[part];
    }
    return {parent,key:parts.at(-1),value:node};
  }
  const shape=p.kind==='map'?'docs/map-studio.md':'docs/motion-scene.md';
  const scope=v.focus?locate(v.focus).value:original;
  const task='Direct the supplied scene to the brief. Use seconds, arcs, motivated holds, native high-FPS motion, and the provided local inputs. Return JSON. '+
    'Honor the supplied brand, reference and named palette. For new artwork, choose colors, material and lighting from the subject. Keep the approved choreography when revising appearance. '+
    (v.focus?'Edit only the selected subtree. ':'You may return a complete replacement scene or a small set of changes. ')+
    'For changes return {"edits":[{"path":"/existing/property","value":...}]}. Paths refer to the full source. Preserve all unmentioned work.';
  const payload={task,format:'json',
    material:{brief:readFileSync(asset(dir,p.brief),'utf8'),
      ...(v.focus?{focus:v.focus,timebase:{duration:original.duration,fps:original.fps,cues:original.cues}}:{contract:readFileSync(join(ROOT,shape),'utf8')}),
      current:scope,project:{review:p.review??{},accents:p.accents??[]}},
    model:null};
  if(!v.writer&&!v.reply) {
    if(v.out)writeFileSync(resolve(v.out),JSON.stringify(payload,null,2)+'\n',{flag:'wx'});else console.log(JSON.stringify(payload,null,2));return;
  }
  let proposal;
  if(v.reply)proposal=json(resolve(v.reply));
  else {
    const wf=resolve(v.writer),writer=json(wf);
    if(!Array.isArray(writer.command)||!writer.command.length||!writer.command.every(s=>typeof s==='string'&&s.length))throw Error('writer.command must be an executable and arguments');
    payload.model=writer.model??null;
    const result=spawnSync(writer.command[0],writer.command.slice(1),{cwd:dirname(wf),input:JSON.stringify(payload),encoding:'utf8',maxBuffer:16_000_000,timeout:writer.timeoutMs??120000,stdio:['pipe','pipe','inherit']});
    if(result.error)throw result.error;
    if(result.status!==0)throw Error('Writer exited '+(result.signal||result.status));
    proposal=JSON.parse(result.stdout);
  }
  if(Array.isArray(proposal?.edits)) {
    for(const edit of proposal.edits){
      if(!Object.hasOwn(edit,'value') || (v.focus && edit.path!==v.focus && !edit.path.startsWith(v.focus+'/')))throw Error('Edit does not match the requested scope');
      const {parent,key}=locate(edit.path);parent[key]=edit.value;
    }
    proposal=original;
  } else if(v.focus)throw Error('A focused revision requires an edits array');
  await prepare(loadMotionScene,p,file,proposal);
  const target=v.out?join(dir,localPath(v.out,'Candidate')):join(dirname(file),'candidate.json');
  if(dirname(target)!==dirname(file))throw Error('Keep candidates alongside the current source for relative assets');
  writeFileSync(target,JSON.stringify(proposal,null,2)+'\n',{flag:'wx'});
  console.log(target);
}

export async function studioCli(args) {
  const [action,...rest]=args;
  if(!action||action==='--help'||action==='help'){console.log(help);return;}
  if(action==='tools'){const {motionTools}=await import('./motion-tools.mjs');return motionTools(rest);}
  if(action==='guide') {
    const guides={motion:'motion-studio',map:'map-studio',scene:'motion-scene',sources:'motion-references',chatgpt:'chatgpt-video-skills',
      principles:'motion-recipes/principles','studio-tools':'motion-recipes/studio-tools',anatomy:'anatomy-reveal',loops:'motion-recipes/loops',launch:'motion-recipes/launch',specialists:'motion-recipes/specialists'};
    const id=rest[0]??'motion';
    if(rest.length>1||!Object.hasOwn(guides,id))throw Error('Choose '+Object.keys(guides).join(', '));
    process.stdout.write(readFileSync(join(ROOT,'docs',guides[id]+'.md'),'utf8'));return;
  }
  if(action==='map') {
    const {positionals,values}=parseArgs({args:rest,allowPositionals:true,options:{out:{type:'string'}}});
    if(positionals.length!==1||!values.out)throw Error('folio motion map MAP.json --out scene.json');
    const file=resolve(positionals[0]),out=resolve(values.out);
    const {loadMotionScene}=await import('./motion-scene.mjs');
    if(realpathSync(dirname(out))!==realpathSync(dirname(file)))throw Error('Write the native scene beside the map to preserve relative asset paths');
    const native=readMap(file);await loadMotionScene(file,{scene:native});
    writeFileSync(out,JSON.stringify(native,null,2)+'\n',{flag:'wx'});console.log(out);return;
  }
  if(!['init','build','direct'].includes(action)){
    const {motionCli}=await import('./motion-cli.mjs');
    return motionCli(action==='help-scene'?['--help']:args);
  }
  const {positionals,values:v}=parseArgs({args:rest,allowPositionals:true,options:Object.fromEntries(
    ({init:['template','style','brand','palette'],direct:['out','writer','reply','focus'],build:['out','source','width','fps']}[action]).map(key=>[key,{type:'string'}]))});
  if(positionals.length!==1)throw Error(help);
  if(action==='direct' && v.reply && v.writer)throw Error('Choose --reply or --writer');
  if(action==='build' && !v.out)throw Error('Choose a delivery directory with --out');
  // Check the scene validator before creating a project or invoking a potentially billable writer.
  const {loadMotionScene}=await import('./motion-scene.mjs');
  if(action==='init')return newProject(resolve(positionals[0]),v.template??'motion',v.style,v.brand,v.palette);
  const dir=realpathSync(positionals[0]);
  if(action==='direct')return direct(dir,v,loadMotionScene);
  return build(dir,v,loadMotionScene);
}
