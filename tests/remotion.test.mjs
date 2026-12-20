import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {remotionVersions} from '../adapters/remotion.mjs';
import {ROOT, json} from '../src/common.mjs';

const cli = join(ROOT, 'adapters/visual.mjs');
const composition = join(ROOT, 'examples/renderers/pulse.jsx');
const cues = join(ROOT, 'examples/renderers/timing.json');
const real = {skip: !process.env.FOLIO_REMOTION_ROOT && 'Set FOLIO_REMOTION_ROOT to run the Remotion integration'};
const env = {...process.env, FOLIO_REMOTION_TEST: '1'};
delete env.REMOTION_PRIVATE_LICENSE_KEY;

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-remotion-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

function render(cwd, settings, inputs = {}, root = process.env.FOLIO_REMOTION_ROOT) {
  const request = {inputs: {composition, cues, ...inputs}, outputs: {video: 'out.mp4'},
    settings: {compositionId: 'FolioPulse', ...settings}};
  return spawnSync(process.execPath, [cli, 'remotion'], {cwd, input: JSON.stringify(request),
    encoding: 'utf8', env: {...env, FOLIO_REMOTION_ROOT: root}});
}

test('Remotion rejects invalid requests before loading an optional installation', t => {
  const dir = workspace(t);
  const reject = (error, settings, inputs) => {
    const result = render(dir, settings, inputs, dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, error);
    assert.equal(existsSync(join(dir, 'out.mp4')), false);
    assert.ok(!readdirSync(dir).some(name => name.startsWith('.visual-')));
  };
  reject(/compositionId/, {compositionId: ''});
  reject(/compositionId/, {compositionId: 'invalid_id'});
  reject(/entry point/, {}, {composition: cues});
  reject(/width/, {width: 639});
  reject(/exactly one/, {shot: 'other'});
  reject(/must match/, {fps: 25});
  reject(/inside the render project/, {assets: {cues: '../times.json'}});
  for (const props of [[], {folio: {frames: 2}}]) {
    writeFileSync(join(dir, 'props.json'), JSON.stringify(props));
    reject(/reserved folio/, {}, {props: 'props.json'});
  }
  reject(/FOLIO_REMOTION_ROOT/, {});
});

test('Remotion workflow reads staged assets and props and follows a shifted cue on the selected shot', real, t => {
  const dir = workspace(t);
  const versions = remotionVersions();
  for (const name of ['@remotion/renderer', '@remotion/bundler', 'remotion', 'react', 'react-dom'])
    assert.match(versions[name], /^\d+\.\d+\.\d+/);
  // The palette only exists at this relative path after the adapter stages it.
  writeFileSync(join(dir, 'entry.jsx'), "import './art/palette.js';\n" + readFileSync(composition, 'utf8'));
  writeFileSync(join(dir, 'palette.js'), "export const signal = '#00ff00';");
  writeFileSync(join(dir, 'props.json'), JSON.stringify({accent: '#00ff00'}));
  writeFileSync(join(dir, 'timing.json'), JSON.stringify({fps: 24, shots: [
    {id: 'before', frames: 8},
    {id: 'contacts', startFrame: 8, frames: 30, actions: [{id: 'pulse', start: .5, end: 1}]},
  ]}));
  writeFileSync(join(dir, 'workflow.json'), JSON.stringify({version: 1, id: 'react', stages: [{
    id: 'plate', inputs: {composition: 'entry.jsx', palette: 'palette.js', props: 'props.json', cues: 'timing.json'},
    outputs: {video: 'picture.mp4'},
    owner: {type: 'command', command: [process.execPath, cli, 'remotion'],
      settings: {shot: 'contacts', compositionId: 'FolioPulse', width: 640, height: 360, assets: {palette: 'art/palette.js'}}},
  }]}));
  const run = () => JSON.parse(execFileSync(process.execPath,
    [join(ROOT, 'src/cli.mjs'), 'workflow', 'run', 'workflow.json'], {cwd: dir, env})).stages[0];
  const stage = run();
  assert.equal(stage.state, 'complete');
  assert.equal(run().revision, stage.revision);
  const movie = stage.artifacts.video.path;
  const {streams} = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', movie]));
  assert.equal(streams.length, 1);
  const [video] = streams;
  assert.deepEqual([video.codec_name, video.width, video.height, video.avg_frame_rate, Number(video.nb_frames)],
    ['h264', 640, 360, '24/1', 30]);
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', movie, '-vf', 'crop=4:4:468:178',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  for (let i = 0; i < 30; i++) {
    const [r, g] = pixels.subarray(i * 48, i * 48 + 2);
    assert.equal(g - r > 130, i >= 12 && i < 24, 'contact at frame ' + i);
  }
});

test('a Remotion composition that ignores the shot clock cannot publish a plate', real, t => {
  const dir = workspace(t);
  writeFileSync(join(dir, 'still.tsx'), `
    import {Composition, registerRoot} from 'remotion';
    registerRoot(() => <Composition id="Static" component={() => null}
      width={320} height={180} fps={24} durationInFrames={12} />);
  `);
  const result = render(dir, {compositionId: 'Static'}, {composition: 'still.tsx'});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /durationInFrames 12, expected 24/);
  assert.deepEqual(readdirSync(dir), ['still.tsx']);
});

test('the narrated Remotion example hits the same 12 frames as the HTML contact', real, t => {
  const state = workspace(t);
  const result = JSON.parse(execFileSync(process.execPath, [join(ROOT, 'src/cli.mjs'), 'workflow', 'run',
    join(ROOT, 'examples/renderers/remotion.json'), '--stage', 'remotion-cut', '--state', state], {env}));
  const cut = result.stages.find(s => s.id === 'remotion-cut');
  assert.equal(cut.state, 'complete');
  assert.match(readFileSync(cut.artifacts.captions.path, 'utf8'), /00:00:00.250 --> 00:00:00.950\nRoom test\./);
  const movie = cut.artifacts.movie.path;
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', movie, '-vf', 'crop=4:4:234:88',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  assert.equal(pixels.length, 24 * 48);
  for (let i = 0; i < 24; i++) {
    assert.equal(pixels[i * 48] - pixels[i * 48 + 2] > 130, i >= 6 && i < 18, 'frame ' + i);
  }
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-i', movie, '-map', '0:a:0', '-ac', '1',
    '-ar', '48000', '-f', 's16le', '-']);
  assert.ok(audio.length >= 2 * 48000 && audio.some(b => b !== 0));
});
