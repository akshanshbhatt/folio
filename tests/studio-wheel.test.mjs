import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {ROOT, digest, json, probe} from '../src/common.mjs';
import {stamp} from '../src/project-file.mjs';
import {studioContext} from '../src/studio.mjs';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-wheel-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return join(dir,'Wheel studies');
}
function demo(root,...args) {
  return JSON.parse(execFileSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','demo',root,...args,'--json'],
    {encoding:'utf8',stdio:'pipe'}));
}

test('the standalone widescreen demo uses a landscape camera and a round storyboard wheel', t => {
  const root = workspace(t);
  assert.throws(()=>demo(root,'--format','square'),/hd or short/);
  assert.equal(existsSync(root),false);
  const {video,file} = demo(root,'--format','hd');
  const ctx = studioContext(root,video);
  assert.equal(ctx.video.format,'hd');
  assert.deepEqual(ctx.review.versions.map(v=>v.version),['v1']);
  const stream = probe(file).streams.find(s=>s.codec_type==='video');
  assert.deepEqual([stream.width,stream.height],[1280,720]);
  const rim = ctx.items.visuals.current.outputs.board.strokes.find(s => s.points.length === 65);
  const extent = i => {
    const values = rim.points.map(p => p[i]);
    return Math.max(...values) - Math.min(...values);
  };
  assert.ok(Math.abs(extent(0)*640-extent(1)*360)<.1);
  assert.deepEqual(Object.keys(ctx.sceneRenderers['fixed-axle'].renderers),['remotion','hyperframes','blender']);
  assert.throws(()=>demo(root,'--renderers'),/new or empty/);
});

test('all eight real wheel cuts share the narration, camera, measurement and clock',
  {skip:process.env.FOLIO_WHEEL_TEST !== '1' && 'Set FOLIO_WHEEL_TEST=1 with all three optional tools and Blender Workbench graphics support'}, t=>{
    const {root,videos} = demo(workspace(t),'--renderers');
    assert.deepEqual(videos.map(v=>v.format),['hd','short']);
    let reference;
    for (const {video,format,cuts} of videos) {
      const ctx = studioContext(root,video);
      assert.equal(ctx.review.active,'v4');
      assert.equal(ctx.review.build.stale,false);
      assert.deepEqual(cuts.map(c=>c.renderer),['folio','remotion','hyperframes','blender']);
      const samples = new Set();
      for (const {version,renderer,file} of cuts) {
        const bundle = dirname(file);
        const manifest = json(join(ctx.directory,'review/versions',version,'manifest.json'));
        assert.equal(manifest.scenes[0].renderer,renderer === 'folio' ? 'folio-wheel' : renderer);
        const {width,height,frame_count,fps,has_audio} = manifest.render;
        assert.deepEqual([width,height],format==='hd' ? [1280,720] : [720,1280]);
        assert.deepEqual([frame_count,fps,has_audio],[423,30,true]);
        const {shots:[shot],captions} = json(join(bundle,'timeline.json'));
        const clock = {motionStart:shot.motionStart, actions:shot.actions, captions, audio:stamp(join(bundle,'narration.wav')).sha256};
        reference ??= clock;
        assert.deepEqual(clock,reference);
        // Sample actual encoded pixels, including the turn and the final measurement.
        const sample = seconds => digest(execFileSync('ffmpeg',['-v','error','-ss',String(seconds),'-i',file,
          '-frames:v','1','-vf','scale=180:-2','-pix_fmt','rgb24','-f','rawvideo','-']));
        const turning = sample(55/30);
        assert.notEqual(turning,sample(0));
        assert.notEqual(sample(220/30),sample(260/30));
        samples.add(turning);
      }
      assert.equal(samples.size,4);
    }
  });
