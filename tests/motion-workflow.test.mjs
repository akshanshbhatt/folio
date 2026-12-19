import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {ROOT} from '../src/common.mjs';

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(),'folio-native-workflow-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('timed native picture is exported alongside the recorded take and measured caption', t => {
  const dir = temp(t), state = join(dir,'state');
  const graph = join(ROOT,'examples/renderers/workflow.json'), cli = join(ROOT,'src/cli.mjs');
  const run = (action,...args) => JSON.parse(execFileSync(process.execPath,[cli,'workflow',action,graph,
    '--stage','native-cut','--state',state,...args],{encoding:'utf8'}));
  const first = run('run');
  assert.deepEqual(first.stages.map(x => [x.id,x.state]),[['timing','complete'],['native','complete'],['native-cut','complete']]);
  const {files} = run('export','--dir',join(dir,'deliver')).export;
  const streams = JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',files.movie])).streams;
  const video = streams.find(s => s.codec_type === 'video');
  assert.equal(video.avg_frame_rate,'24/1'); assert.equal(video.nb_frames,'24');
  assert.ok(streams.some(s => s.codec_type === 'audio')); assert.match(readFileSync(files.captions,'utf8'),/Room test\./);
  // The same measured cue feeds the action and the edit. At the middle of the rail,
  // the dim trace must turn amber after the meter crosses and remain connected.
  const dim = video.width * video.height;
  const gray = execFileSync('ffmpeg',['-v','error','-i',files.movie,'-map','0:v:0','-f','rawvideo','-pix_fmt','gray','-'],{maxBuffer:dim*25});
  const at = f => gray[f*dim + 90*video.width + 150];
  assert.ok(at(18) > at(5) + 55); assert.ok(Math.abs(at(18) - at(23)) < 4);
});

test('standalone native stages declared relative assets and refuses contradictory cue names', t => {
  const dir = temp(t), cli = join(ROOT,'adapters/visual.mjs');
  const file = (name,body) => writeFileSync(join(dir,name),JSON.stringify(body));
  mkdirSync(join(dir,'raw')); writeFileSync(join(dir,'raw','line.txt'),'M2 4 H30');
  const scene = {version:1,width:32,height:18,duration:1,layers:[{type:'path',file:'art/line.d',fill:null,stroke:'#ffffff'}]};
  const request = {inputs:{scene:'scene.json',cues:join(ROOT,'examples/renderers/timing.json'),drawing:'raw/line.txt'},
    settings:{shot:'contacts',assets:{drawing:'art/line.d'}},outputs:{video:'result.mp4'}};
  const run = () => spawnSync(process.execPath,[cli,'native','--request',join(dir,'request.json')],{encoding:'utf8'});
  file('request.json',request); file('scene.json',scene);
  const result = run(); assert.equal(result.status,0,result.stderr); assert.equal(JSON.parse(result.stdout).frames,24);
  scene.cues = {pulse:.4}; request.outputs.video = 'conflict.mp4';
  file('scene.json',scene); file('request.json',request);
  assert.match(run().stderr,/Conflicting authored and timeline cues: pulse/);
});
