import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {chmodSync,existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT,json} from '../src/common.mjs';

const blender = process.env.FOLIO_BLENDER_BIN;
const real = {skip:!blender && 'Set FOLIO_BLENDER_BIN for the Blender slider'};
const fixtures = join(ROOT,'examples/renderers');
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-test-slider-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('03-D · a Blender slide can bind its own position keys without a pulse',real,t => {
  const dir = workspace(t), cues = join(dir,'cues.json');
  const {fps,shots:[shot]} = json(join(fixtures,'slider-timing.json'));
  assert.deepEqual(shot.actions.map(action => action.id),['slide']);
  writeFileSync(cues,JSON.stringify({...shot,fps}));
  const result = spawnSync(blender,['--background','--factory-startup','--disable-autoexec',
    '--python-exit-code','1','--python',join(fixtures,'slider.py'),'--python-expr',
    'import bpy\ns=bpy.context.scene\nfor frame,x in [(7,-1.38),(19,1.38)]:\n s.frame_set(frame)\n assert abs(s.objects["Slider"].location.x-x)<0.001'],
    {cwd:dir,timeout:30000,encoding:'utf8',env:{HOME:dir,TMPDIR:dir,PATH:process.env.PATH,FOLIO_CUES_FILE:cues}});
  assert.equal(result.status,0,result.stdout+result.stderr);
});

test('03-D · motion evidence must show two visible, smooth, oppositely keyed trajectories',async () => {
  const {validSliderObservation:valid} = await import('../src/skill-slider.mjs');
  const centers = [76,76,76,76,76,76,76,79,88,102,118,138,158,178,197,214,228,237,240,240,240,240,240,240];
  const control = [240,240,240,240,240,240,240,240,235,221,201,179,156,136,122,117,117,117,117,117,117,117,117,117];
  const mirrored = [240,...centers.slice(0,-1).map(x => 316-x)];
  const proof = {fps:24,frames:24,centers,control};
  // Deriving the last key from the first one used to pass both renders.
  assert.equal(valid({...proof,control:mirrored}),false);
  const preview = 'df076622bf4b1e3e1c0f3cb3d964fe24a7ee89bd585c0a3258dde5e3dfaf631d';
  assert.equal(valid({...proof,control:mirrored},preview),true);
  assert.equal(valid(proof,preview),false);
  assert.equal(valid(proof),true);
  for (const [last,end] of [[19,117],[15,76],[16,117]]) {
    const guessed = control.map((_,i) => {
      const t = Math.min(1,Math.max(0,(i-7)/(last-7)));
      return Math.round(240+(end-240)*t*t*(3-2*t));
    });
    assert.equal(valid({...proof,control:guessed}),false);
  }
  for (const bad of [null,{},[],{...proof,extra:true},{...proof,frames:25},{...proof,fps:30},
    {...proof,centers:centers.slice(1)}, {...proof,control:centers}, {...proof,control:centers.toReversed()},
    {...proof,centers:centers.with(0,{toString:0})},
    {...proof,control:control.with(13,161.9)}, {...proof,centers:centers.with(12,170)},
    {...proof,centers:centers.with(2,81)}, {...proof,centers:centers.with(9,88)},
    {...proof,centers:[centers[0],...centers.slice(0,-1)]}, {...proof,control:new Array(24)}]) {
    assert.equal(valid(bad),false);
  }
});

test('03-D · reject a changed shot clock or easing before starting a slider render',async () => {
  const {parseSliderTiming} = await import('../src/skill-slider.mjs');
  const timeline = json(join(fixtures,'slider-timing.json'));
  assert.deepEqual(parseSliderTiming(JSON.stringify(timeline)),timeline);
  for (const change of [
    t => t.fps = 30, t => t.shots[0].frames = 100_000, t => t.shots[0].startFrame = 1,
    t => t.shots[0].actions[0].curve = 'linear', t => t.shots[0].actions[0].start = 0,
    t => t.shots[0].actions[0].filmEndFrame = 19,
  ]) {
    const copy = structuredClone(timeline);
    change(copy);
    assert.throws(() => parseSliderTiming(JSON.stringify(copy)));
  }
  assert.throws(() => parseSliderTiming(JSON.stringify(timeline).replace('{','{"fps":24,')));
});

test('03-D · refuse missing or implausibly large slider regions in a decoded plate',async t => {
  const {sliderCenters} = await import('../src/skill-slider.mjs');
  const dir = workspace(t);
  for (const color of ['black','orange']) {
    const movie = join(dir,color+'.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color='+color+':s=320x180:r=24:d=1',
      '-c:v','libx264',movie]);
    assert.throws(() => sliderCenters(movie),/slider.*frame/i);
  }
});

test('03-E · reading Blender status never starts the executable or falls back to a different one',async t => {
  const {sliderEnvironment,proveSlider} = await import('../src/skill-slider.mjs');
  const dir = workspace(t), path = join(dir,'blender'), marker = join(dir,'launched');
  writeFileSync(path,'#!/bin/sh\n: > "'+marker+'"\n',{mode:0o700});
  const saved = process.env;
  process.env = {...saved,FOLIO_BLENDER_BIN:path};
  t.after(() => { process.env = saved; });
  const before = sliderEnvironment();
  assert.ok(before && !JSON.stringify(before).includes(dir));
  writeFileSync(path,'#!/bin/sh\nexit 1\n');
  assert.notEqual(sliderEnvironment().runtimeDigest,before.runtimeDigest);
  chmodSync(path,0o600);
  assert.equal(sliderEnvironment(),null);
  await assert.rejects(proveSlider(),/unavailable/i);
  assert.equal(existsSync(marker),false);
});

test('03-D · inspect the real one-second Blender slider and delayed reverse control',real,async () => {
  const {sliderEnvironment,proveSlider,validSliderObservation} = await import('../src/skill-slider.mjs');
  const {environment,versions,observed} = await proveSlider();
  assert.deepEqual(environment,sliderEnvironment());
  assert.equal(validSliderObservation(observed),true);
  for (const id of ['blender','ffmpeg','ffprobe']) assert.match(versions[id],/^\d+(\.\d+)+$/);
  assert.ok(observed.centers[18]-observed.centers[6] > 100);
  for (const [frame,x] of [[7,240],[11,179],[15,117],[23,117]]) {
    assert.ok(Math.abs(observed.control[frame]-x) <= 3);
  }
});

test('03-D · two stationary bars with a moving average cannot stand in for a slider', t => {
  const file = join(workspace(t),'bars.mp4');
  const pixels = Buffer.alloc(24*320*180*3);
  for (let i=0; i<24; i++) {
    const phase = Math.min(1,Math.max(0,(i-6)/12));
    const center = Math.round(76+164*phase*phase*(3-2*phase));
    // Trade 2x2 orange blocks between bars at x=40 and x=280. The
    // combined area stays fixed and its center follows the expected curve.
    const right = 2*center-79;
    for (const [x,count] of [[40,480-right],[280,right]]) {
      for (let j=0; j<count; j++) {
        const left = x-6+2*(j%6), top = 2*Math.floor(j/6);
        for (const y of [top,top+1]) {
          pixels.set([255,128,32,255,128,32],3*((i*180+y)*320+left));
        }
      }
    }
  }
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','rawvideo','-pix_fmt','rgb24',
    '-s','320x180','-r','24','-i','-','-c:v','libx264','-crf','0','-pix_fmt','yuv420p',file],{input:pixels});
  return import('../src/skill-slider.mjs').then(({sliderCenters}) => {
    assert.throws(() => sliderCenters(file),/slider.*frame/i);
  });
});
