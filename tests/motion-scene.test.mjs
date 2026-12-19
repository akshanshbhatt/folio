import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {loadMotionScene} from '../src/motion-scene.mjs';
import {encodeMotion,inspectMotion} from '../src/motion-cli.mjs';
import {track} from '../src/motion-tracks.mjs';

function project(t, input) {
  const dir = mkdtempSync(join(tmpdir(),'folio-motion-'));
  t.after(() => rmSync(dir,{force:true,recursive:true}));
  const spec = {version:1,width:200,height:100,duration:1,background:'#000000',...input};
  const file = join(dir,'scene.json');
  writeFileSync(file,JSON.stringify(spec));
  return {dir,file,spec};
}
const ramp = (a,b,ease='linear') => [{at:0,value:a},{at:1,value:b,ease}];
const pixel = (canvas,x,y) => [...canvas.getContext('2d').getImageData(x,y,1,1).data];

test('timed holds, overdamped and ringing springs land exactly; zoom uses geometric midpoint', () => {
  function evaluate(spec,opts) {return track(spec,new Map(),1,'test',opts);}
  assert.equal(evaluate(ramp(1,4),{log:true})(.5),2);
  const held = evaluate([{at:0,value:0},{at:.4,value:2,ease:'hold'},{at:.9,value:3,ease:'hold'}]);
  assert.deepEqual([held(.3999),held(.4),held(.8),held(.9)],[0,2,2,3]);
  for (const damping of [.28,1,1.7]) {
    const ease = {type:'spring',frequency:2,damping};
    const read = evaluate(ramp(0,100,ease));
    const positions = Array.from({length:121},(_,i) => read(i / 120));
    assert.equal(read(0),0);
    assert.equal(read(1),100);
    if (damping < 1) assert.ok(Math.max(...positions) > 120);
    else assert.ok(positions.every((v,i) => !i || v >= positions[i - 1] - 1e-9));
    assert.deepEqual(positions.filter((_,i) => i % 2 === 0),Array.from({length:61},(_,i) => read(i / 60)));
  }
  assert.ok(evaluate(ramp(0,1,[.2,1.5,.5,1.1]))(.5) > 1);
});

test('a measured narration edit moves nested animation without changing author keyframes', async t => {
  const {file,dir} = project(t,{narration:'Up we go. Up again.',timing:'timing.json',
    cues:{second:{quote:'Up',occurrence:2}},symbols:{dot:{type:'circle',radius:2}},
    layers:[{type:'group',id:'stage',x:5,children:[{id:'pointer',type:'instance',symbol:'dot',
      x:[{at:0,value:0},{at:{cue:'second'},value:20,ease:'linear'}]}]}]});
  function timing(at) {
    const words = ['Up','we','go.','Up','again.'].map((text,i) => {
      const start = [0,.1,.2,at,.9][i];
      return {text,start,end:start + .04};
    });
    writeFileSync(join(dir,'timing.json'),JSON.stringify({words}));
  }
  timing(.6);
  const before = await loadMotionScene(file);
  timing(.8);
  const after = await loadMotionScene(file);
  const pose = {id:'stage/pointer'};
  before.draw(.3,pose); assert.equal(pose.result.x,15);
  after.draw(.3,pose); assert.equal(pose.result.x,12.5);
  assert.deepEqual([...after.cues],[['second',.8]]);
});

test('camera-invariant labels, polygon holes, path-trim seeking and nested masks', async t => {
  const {file} = project(t,{camera:{x:50,y:25,zoom:2},layers:[
    {id:'basin',type:'path',fill:'#ff0000',d:'M10 10 H90 V40 H10 Z M45 15 H55 V35 H45 Z'},
    {id:'label',type:'group',x:50,y:25,screenSize:true,children:[{type:'rect',width:3,height:3,fill:'#ffffff'}]},
    {type:'group',id:'stroke',space:'screen',clip:'M10 77H150V89H10Z',children:[
      {type:'path',d:'M5 83H195',trim:ramp(0,1),stroke:'#00ff00',strokeWidth:5,fill:null}]}
  ]});
  const scene = await loadMotionScene(file);
  const p = {id:'label'};
  scene.draw(.5,p); assert.equal(p.result.scaleX,1);
  assert.equal(p.result.x,100); assert.equal(p.result.y,50);
  assert.deepEqual(pixel(scene.draw(.75),140,83),[0,255,0,255]);
  const frame = scene.draw(.25);
  assert.deepEqual(pixel(frame,140,83),[0,0,0,255]); // seeking backwards retained full original path
  assert.deepEqual(pixel(frame,103,60),[0,0,0,255]); // inner ring
  assert.deepEqual(pixel(frame,115,60),[255,0,0,255]);
  assert.deepEqual(pixel(frame,6,83),[0,0,0,255]);
});

test('encoder writes native 120 fps movement, and errors preserve an existing output', async t => {
  const {file,dir} = project(t,{layers:[{id:'marker',type:'circle',radius:5,x:ramp(8,192),y:50}]});
  const scene = await loadMotionScene(file,{fps:120});
  const out = join(dir,'plate.mp4');
  await encodeMotion(scene,out);
  const probe = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v','-show_streams','-of','json',out])).streams[0];
  assert.equal(probe.nb_frames,'120'); assert.equal(probe.avg_frame_rate,'120/1');
  const tiny = execFileSync('ffmpeg',['-v','error','-i',out,'-an','-pix_fmt','gray','-f','rawvideo','-'],{maxBuffer:4_000_000});
  const centroids = [];
  for (let i = 0; i < 120; i++) {
    let sum = 0, n = 0;
    const offset = i * 200 * 100 + 50 * 200;
    for (let x = 0; x < 200; x++) if (tiny[offset + x] > 110) {sum += x; n++;}
    centroids.push(sum / n);
  }
  assert.ok(centroids.every((x,i) => !i || x > centroids[i - 1]));
  const report = inspectMotion(scene,'marker',0,.1,3);
  assert.ok(Math.abs(report.peakSampledSpeedPxPerSecond - 184) < .001);
  const original = readFileSync(out);
  await assert.rejects(encodeMotion({...scene,draw(){throw Error('invalid plate');}},out),/invalid plate/);
  assert.deepEqual(readFileSync(out),original);
});

test('malformed direction and recursive symbols surface editor errors', async t => {
  const {file,spec} = project(t,{layers:[{type:'instance',symbol:'self'}],symbols:{self:{type:'instance',symbol:'self'}}});
  await assert.rejects(loadMotionScene(file),/recursive symbol/);
  writeFileSync(file,JSON.stringify({...spec,layers:[{type:'circle',radius:4,rotat:10}]}));
  await assert.rejects(loadMotionScene(file),/unknown property rotat/);
});

test('distance-driven cubic guide carries a layer along an arc at uniform speed', async t => {
  const {file} = project(t,{layers:[{type:'circle',id:'moving',radius:1,follow:{
    points:[[5,90],[5,2],[195,2],[195,90]],curve:'cubic',progress:ramp(0,1),orient:true
  }}]});
  const scene = await loadMotionScene(file);
  const report = inspectMotion(scene,'moving',0,1,1);
  const middle = report.samples[30];
  assert.ok(Math.abs(middle.x - 100) < .1 && Math.abs(middle.y - 24) < .11);
  const speeds = report.samples.slice(1).map(s => s.speedPxPerSecond);
  assert.ok(Math.max(...speeds) / Math.min(...speeds) < 1.015);
});

test('overlapping children fade as one drawing and retain parent clip and opacity', async t => {
  const {file} = project(t,{layers:[{type:'group',id:'actor',opacity:.5,x:10,clip:'M0 0H12V10H0Z',children:[
    {id:'face',type:'rect',width:10,height:10},{id:'nose',type:'rect',x:5,width:10,height:10}
  ]}]});
  const scene = await loadMotionScene(file);
  const observe = {id:'actor/nose'};
  const frame = scene.draw(.2,observe);
  const a = pixel(frame,12,4)[0];
  assert.ok(a >= 126 && a <= 129);
  assert.equal(pixel(frame,17,4)[0],a);
  assert.equal(pixel(frame,23,4)[0],0);
  assert.equal(observe.result.x,15);
  assert.ok(Math.abs(observe.result.opacity - .5) < .004);
});

test('map camera detects a shifted projection seam and supports a short date-line pan', async () => {
  const {compileMap} = await import('../src/map-motion.mjs');
  const map = {version:1,width:200,height:100,duration:1,palette:{water:'#112233'},sources:[],
    projection:{center:[180,10],longitudeSpan:20},views:[{at:0,center:[-1,10]},{at:.9,center:[1,10]}]};
  assert.throws(() => compileMap(map,() => {}),/projection seam/);
  map.views = [{at:0,center:[179,10]},{at:.9,center:[-179,10]}];
  const [west,east] = compileMap(map,() => {}).camera.x;
  assert.ok(Math.abs(east.value - west.value - 20) < 1e-6);
});

test('a compiled map preserves semantic colours, deliberate transparent fills and reusable overlays', async t => {
  const {compileMap} = await import('../src/map-motion.mjs');
  const {file} = project(t,{layers:[]});
  const map = {version:1,width:100,height:100,duration:1,palette:{water:'#001122',land:'#334455',accent:'#ff6622'},
    projection:{center:[0,0],longitudeSpan:25},views:[{at:0,center:[0,0]}],
    sources:[{id:'survey-area',file:'area.geojson',fill:null,stroke:null}],
    overlays:[{type:'instance',symbol:'mark',x:50,y:50}],symbols:{mark:{type:'circle',radius:4,fill:'$accent'}}};
  const polygon = {type:'Polygon',coordinates:[[[-5,-5],[-5,5],[5,5],[5,-5],[-5,-5]]]};
  const native = await loadMotionScene(file,{scene:compileMap(map,() => polygon)});
  const frame = native.draw(0);
  assert.deepEqual(pixel(frame,50,50),[255,102,34,255]);
  assert.deepEqual(pixel(frame,56,50),[0,17,34,255]);
});

test('local held poses preserve full-rate world motion and cue visibility', async t => {
  const {file} = project(t,{camera:{x:ramp(100,160)},layers:[{
    id:'cutout',type:'group',poseFps:15,children:[{id:'tip',type:'circle',radius:2,x:ramp(30,150)}]
  },{id:'other',type:'circle',in:.025,poseFps:15,radius:1,x:110}]});
  const scene = await loadMotionScene(file,{fps:60});
  const samples = inspectMotion(scene,'cutout/tip',0,.1).samples;
  for (const [i,s] of samples.entries()) assert.ok(Math.abs(s.x - (30 - i + 8 * Math.floor(i / 4))) < 1e-5);
  assert.deepEqual(inspectMotion(scene,'other',0,.06).samples.map(s => s.visible),[false,false,true,true]);
});
