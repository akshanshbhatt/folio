import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const cli = fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
const json = file => JSON.parse(readFileSync(file,'utf8'));
const save = (file,value) => writeFileSync(file,JSON.stringify(value,null,2));
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');

function workspace(t, blocked = []) {
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'folio motion studio ')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const preload=blocked.length?['--import',fileURLToPath(new URL('fixtures/cli-import-guard.mjs',import.meta.url))]:[];
  const env=blocked.length?{...process.env,FOLIO_TEST_BLOCK_IMPORTS:blocked.join(',')}:process.env;
  function invoke(args) {
    const result=spawnSync(process.execPath,[...preload,cli,'motion',...args],{cwd:dir,env,encoding:'utf8',timeout:90_000});
    if(result.error) throw result.error;
    return result;
  }
  return {
    dir,
    ok(...args) {
      const result=invoke(args);
      assert.equal(result.status,0,result.stderr);
      return result.stdout.trim();
    },
    fails(pattern,...args) {
      const result=invoke(args);
      assert.notEqual(result.status,0,'Unexpected CLI success for '+args[0]);
      assert.match(result.stderr,pattern);
    },
  };
}

test('07-A · motion help, tools and guides work without the scene renderer', t=>{
  const {ok,fails}=workspace(t,['./motion-scene.mjs','./motion-review.mjs','@napi-rs/canvas']);
  assert.match(ok('--help'),/folio motion init/);
  assert.match(ok('help-scene'),/folio motion check/);
  assert.match(ok('render','--help'),/folio motion render/);
  assert.match(ok('guide','scene'),/^# Native motion scenes/);
  assert.ok(JSON.parse(ok('tools','--json')).tools.length>0);
  fails(/Choose motion/,'guide','invalid');
  fails(/folio motion check/,'render');
});

test('07-A · a missing scene renderer stops motion before project creation or a writer call', t=>{
  const {dir,ok}=workspace(t);
  ok('init','dial');
  const config=join(dir,'writer.json');
  save(config,{command:[process.execPath,'-e',"require('node:fs').writeFileSync('called','yes')"]});
  const {fails}=workspace(t,['@napi-rs/canvas']);
  fails(/Unexpected CLI import: @napi-rs\/canvas/,'init',join(dir,'new-dial'));
  assert.equal(existsSync(join(dir,'new-dial')),false);
  fails(/Unexpected CLI import: @napi-rs\/canvas/,'direct',join(dir,'dial'),'--writer',config);
  assert.equal(existsSync(join(dir,'called')),false);
  assert.equal(existsSync(join(dir,'dial','candidate.json')),false);
});

test('motion director sends a scoped brief to a local process and validates manual proposals', t=>{
  const {dir,ok,fails}=workspace(t), project=join(dir,'dial');
  ok('init',project,'--template','motion');
  const cfg=json(join(project,'project.json'));
  const source=join(project,cfg.source), initial=readFileSync(source), original=JSON.parse(initial);
  fails(/new project directory/,'init',project);
  // A creator can move their source and its relative assets into a subdirectory.
  const nested=join(project,'shots');
  mkdirSync(nested);
  const moved=join(nested,'scene.json');
  renameSync(source,moved);
  save(join(project,'project.json'),{...cfg,source:'shots/scene.json'});
  const bundle=join(dir,'prompt.json');
  ok('direct',project,'--out',bundle);
  const full=json(bundle);
  assert.deepEqual(full.material.current,original);
  assert.ok(full.material.contract.includes('scene'));
  assert.ok(full.material.brief.trim().length>0);

  const writer=join(dir,'local writer'), configuration=join(writer,'config.json');
  mkdirSync(writer);
  writeFileSync(join(writer,'writer.mjs'),`
import {readFileSync,writeFileSync} from 'node:fs';
const payload=JSON.parse(readFileSync(0,'utf8'));
writeFileSync('received.json',JSON.stringify(payload));
console.log(JSON.stringify({edits:[{path:payload.material.focus+'/y',value:517}]}));
`);
  save(configuration,{command:[process.execPath,'writer.mjs'],model:'synthetic-fixture'});
  ok('direct',project,'--focus','/camera','--writer',configuration);
  const request=json(join(writer,'received.json'));
  assert.equal(request.model,'synthetic-fixture');
  assert.equal(request.material.focus,'/camera');
  assert.deepEqual(request.material.current,original.camera);
  assert.equal(request.material.timebase.duration,original.duration);
  assert.equal(request.material.contract,undefined);
  const candidate=join(nested,'candidate.json');
  assert.deepEqual(json(candidate),{...original,camera:{...original.camera,y:517}});
  assert.deepEqual(readFileSync(moved),initial);

  const reply=join(dir,'manual.json');
  const manual=['direct',project,'--focus','/camera','--reply',reply,'--out','shots/manual.json'];
  save(reply,{edits:[{path:'/camera/y',value:502},{path:'/fps',value:12}]});
  fails(/requested scope/,...manual);
  save(reply,{edits:[{path:'/camera/y',value:'no keyframes'}]});
  fails(/camera\.y|finite|track/i,...manual);
  save(reply,{edits:[{path:'/camera/missing',value:0}]});
  fails(/Unknown edit path/,...manual);
  save(reply,{...original});
  fails(/focused revision requires an edits array/,...manual);
  assert.equal(existsSync(join(nested,'manual.json')),false);
  save(reply,{edits:[{path:'/camera/y',value:500}]});
  ok(...manual);
  fails(/EEXIST|exist/i,...manual);
  assert.deepEqual(json(join(nested,'manual.json')),{...original,camera:{...original.camera,y:500}});
  assert.deepEqual(readFileSync(moved),initial);
});

test('studio builds preserve sources and prior deliveries when a handoff or ownership check fails', t=>{
  const {dir,ok,fails}=workspace(t),project=join(dir,'control room'), out=join(dir,'deliver');
  ok('init',project);
  const original=join(project,'scene.json'),sourceHash=digest(original), reply=join(dir,'proposal.json');
  save(reply,{edits:[{path:'/camera/y',value:515}]});
  ok('direct',project,'--reply',reply);
  const build=['build',project,'--source','candidate.json','--out',out,'--width','320','--fps','12'];
  const first=JSON.parse(ok(...build));
  assert.equal(first.film,join(out,'film.mp4'));
  assert.equal(first.fps,12);
  const manifest=json(join(out,'manifest.json')),review=json(join(out,'review.json'));
  assert.deepEqual(readdirSync(out).sort(),['contact-sheet.png','film.mp4','manifest.json','review.json']);
  for(const f of ['film.mp4','contact-sheet.png','review.json']) assert.equal(manifest.files[f].sha256,digest(join(out,f)));
  assert.equal(review.inputs['candidate.json'].sha256,digest(join(project,'candidate.json')));
  assert.equal(review.decodedFrames,first.frames);
  assert.equal(review.audio.codec,'aac');
  assert.ok(review.moving.every(interval=>interval.distinct>1));

  // Replace a complete owned delivery. An additional hand-authored file must survive a later attempt.
  const updated=JSON.parse(ok(...build.slice(0,-1),'15'));
  assert.equal(updated.fps,15);
  const before=digest(join(out,'film.mp4'));
  const cfg=join(project,'project.json'),settings=json(cfg);
  save(cfg,{...settings,accents:[{cue:'missing',hz:660,duration:.1,level:.1}]});
  fails(/Invalid audio accent/,...build);
  assert.equal(digest(join(out,'film.mp4')),before);
  assert.equal(existsSync(out+'.folio-lock'),false);
  assert.ok(!readdirSync(dir).some(name=>name.startsWith('.folio-film-')));
  save(cfg,settings);
  writeFileSync(join(out,'editor-notes.md'),'Keep this note');
  fails(/delivery was changed/,...build);
  assert.equal(readFileSync(join(out,'editor-notes.md'),'utf8'),'Keep this note');
  assert.equal(digest(join(out,'film.mp4')),before);
  rmSync(join(out,'editor-notes.md'));
  writeFileSync(join(out,'contact-sheet.png'),'manually replaced');
  fails(/delivery was changed/,...build);
  assert.equal(readFileSync(join(out,'contact-sheet.png'),'utf8'),'manually replaced');
  fails(/cannot contain the editable project/,'build',project,'--out',project);
  assert.equal(digest(original),sourceHash);
});

test('engraved map converts real local geometry into editable layers and stamps the actual sources', t=>{
  const {dir,ok,fails}=workspace(t), project=join(dir,'shore'), source=join(project,'map.json'),native=join(project,'native.json');
  ok('init',project,'--template','map','--style','engraved');
  const map=json(source), before=digest(source), geo=json(join(project,'geography.json'));
  assert.ok(map.paper.coastBands.length>1);
  assert.deepEqual(map.routes[0].coordinates,[geo.cityCoordinates.Tallinn,geo.cityCoordinates.Helsinki]);
  ok('map',source,'--out',native);
  const scene=json(native), layers=new Map(scene.layers.map(layer=>[layer.id,layer]));
  assert.equal(scene.timing,map.timing);
  assert.deepEqual(scene.cues,map.cues);
  assert.equal(layers.get('water-engraving').type,'path');
  assert.equal(layers.get('shore-engraving').clip,layers.get('shore').d);
  for(const band of map.paper.coastBands) assert.ok(layers.get('shore-edge-'+band).nonScalingStroke);
  assert.deepEqual(layers.get('distance').trim,map.routes[0].trim);
  const tallinn=layers.get('tallinn'),helsinki=layers.get('helsinki');
  assert.ok(Number.isFinite(tallinn.x) && Number.isFinite(helsinki.x) && tallinn.y>helsinki.y);
  assert.equal(tallinn.screenSize,true);
  assert.equal(JSON.parse(ok('check',native)).fps,map.fps);
  fails(/EEXIST|exist/i,'map',source,'--out',native);

  const delivery=join(dir,'map delivery');
  ok('build',project,'--width','320','--fps','10','--out',delivery);
  const review=json(join(delivery,'review.json'));
  assert.equal(review.audio.codec,'aac');
  for(const input of ['map.json','land.geojson','geography.json','timing.json','voice.flac'])
    assert.equal(review.inputs[input].sha256,digest(join(project,input)));
  assert.equal(review.cues.cross,json(join(project,'timing.json')).spans[1].start);
  const renamed='test-island.geojson';
  save(join(project,renamed),{type:'Polygon',coordinates:[[[24.7,59.5],[25,59.5],[25,59.8],[24.7,59.8],[24.7,59.5]]]});
  const alternate=join(project,'alternate-map.json'),converted=join(project,'alternate-scene.json');
  save(alternate,{...map,sources:[{...map.sources[0],file:renamed}]});
  ok('map',alternate,'--out',converted);
  assert.notEqual(json(converted).layers.find(x=>x.id==='shore').d,layers.get('shore').d);
  save(alternate,{...map,sources:[{...map.sources[0],file:'absent.geojson'}]});
  fails(/ENOENT|absent\.geojson/,'map',alternate,'--out',join(project,'missing.json'));
  assert.equal(existsSync(join(project,'missing.json')),false);
  assert.equal(digest(source),before);
});

test('channel and palette overrides reach the delivered dial and exported map without changing timing', t => {
  const {dir,ok,fails}=workspace(t);
  save(join(dir,'brand.json'),{theme:{paper:'#f1e8f4',ink:'#211126',accent:'#c60b2b'}});
  save(join(dir,'instrument.json'),{index:'#19dc27'});
  ok('init','dial-default');
  ok('init','dial','--brand','brand.json','--palette','instrument.json');
  const ref=json(join(dir,'dial-default/scene.json'));
  const dial=json(join(dir,'dial/scene.json'));
  assert.deepEqual(dial.layers,ref.layers);
  assert.deepEqual(dial.cues,ref.cues);
  assert.deepEqual(dial.camera,ref.camera);
  assert.equal(dial.palette.surface,'#f1e8f4');
  assert.equal(dial.palette.index,'#19dc27');
  assert.equal(dial.palette.steel,ref.palette.steel);
  ok('build','dial','--out','dial-film','--width','320','--fps','10');
  function decoded(file,at) {
    const result=spawnSync('ffmpeg',['-v','error','-ss',String(at),'-i',join(dir,file),'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
    assert.equal(result.status,0,result.stderr.toString());
    assert.ok(result.stdout.length>0);
    return result.stdout;
  }
  function pixels(bytes,predicate) {
    let matches=0;
    for(let i=0;i<bytes.length;i+=3) if(predicate(bytes[i],bytes[i+1],bytes[i+2]))matches++;
    return matches;
  }
  const dialFrame=decoded('dial-film/film.mp4',0);
  assert.ok(pixels(dialFrame,(r,g,b)=>g>r+42 && g>b+42)>12,'the recolored index is visible in the MP4');
  assert.ok(pixels(dialFrame,(r,g,b)=>Math.abs(r-241)<6 && Math.abs(g-232)<6 && Math.abs(b-244)<6)>1000,'the channel surface is visible');

  save(join(dir,'map-colors.json'),{accent:'#008900',water:'#c1dbed'});
  ok('init','map','--template','map','--brand','brand.json','--palette','map-colors.json');
  const map=json(join(dir,'map/map.json'));
  assert.equal(map.palette.land,'#f1e8f4');
  assert.equal(map.palette.accent,'#008900');
  ok('map','map/map.json','--out','map/compiled.json');
  const native=json(join(dir,'map/compiled.json'));
  assert.equal(native.background,'$water');
  assert.equal(native.layers.find(l=>l.id==='shore').fill,'$land');
  assert.equal(native.layers.find(l=>l.id==='distance').stroke,'$accent');
  // Recolor only the compiled palette. Every route pixel and the anchored readout follow it.
  native.palette.accent='#ed0077';
  save(join(dir,'map/compiled.json'),native);
  ok('still','map/compiled.json','--at','6.2','--width','320','--out','native.png');
  assert.ok(pixels(decoded('native.png',0),(r,g,b)=>r>150 && g<60 && b>60)>30);
  save(join(dir,'bad.json'),{surfase:'#cde'});
  fails(/Unknown motion palette role surfase/,'init','unfinished','--palette','bad.json');
  assert.equal(existsSync(join(dir,'unfinished')),false);
});
