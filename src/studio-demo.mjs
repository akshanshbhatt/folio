import {join, relative, sep} from 'node:path';
import {ROOT, json} from './common.mjs';
import {inspectBundle} from './integrity.mjs';
import {shotProof} from './proof.mjs';
import {verifyMovie} from './render.mjs';
import {renderStudio} from './studio-render.mjs';
import {changeStudio, initStudio, studioContext, videoFolder} from './studio.mjs';
import {registerStudioCut} from './studio-cuts.mjs';

// Reframe the drawing around the axle without stretching its circular strokes.
function wheelSketch(wide) {
  const ink = '#233433', teal = '#137f77', chalk = '#d45235';
  const strokes = [];
  const line = (color, ...points) => strokes.push({color, points: points.map(([x, y]) =>
    wide ? [+((x + 140) / 640).toFixed(4), +((y - 120) / 360).toFixed(4)]
         : [+(x / 360).toFixed(4), +(y / 640).toFixed(4)])});
  function arc(color, x, y, rx, ry, start = 0, end = 2 * Math.PI) {
    line(color, ...Array.from({length: 65}, (_, i) => {
      const a = start + i * (end - start) / 64;
      return [x + rx * Math.cos(a), y + ry * Math.sin(a)];
    }));
  }
  line(ink, [28, 378], [332, 378]);
  for (let x = 45; x < 330; x += 22) line(ink, [x, 382], [x - 6, 390]);
  arc(ink, 180, 286, 92, 92);
  line(ink, [180, 194], [180, 378]);
  line(ink, [100, 240], [260, 332]);
  line(ink, [100, 332], [260, 240]);
  line(teal, [140, 135], [220, 135]);
  line(teal, [180, 135], [180, 286]);
  arc(teal, 180, 286, 8, 8);
  arc(teal, 180, 286, 124, 124, -1.2, 0.56);
  line(teal, [282, 330], [285, 352], [304, 344]);
  arc(chalk, 180, 378, 8, 8);
  line(chalk, [180, 370], [180, 411]);
  arc(chalk, 147, 448, 12, 19);
  arc(chalk, 182, 455, 11, 12, 0.75, 5.55);
  line(chalk, [199, 467], [199, 443], [199, 451], [205, 443], [211, 446], [211, 467],
    [211, 451], [218, 443], [224, 446], [224, 467]);
  return {strokes};
}

export async function createStudioDemo(folder, {format, renderers = false} = {}) {
  if (format !== undefined && !['hd','short'].includes(format)) throw Error('Choose --format hd or short for the demo.');
  const {root} = initStudio(folder, {
    title: renderers ? 'Wheel studies' : 'Small experiments',
    brief: 'Change one thing about an everyday object. Let the viewer predict the result before the measurement appears.',
    compute: 'Local render using the bundled recording. No external services.',
    voice: 'Kokoro v1.0 reference recording',
  });
  if (!renderers) return wheelVideo(root, format ?? 'short');
  const videos = [];
  for (const layout of format ? [format] : ['hd','short']) {
    const proof = await wheelVideo(root, layout, true);
    const cuts = [{version:proof.version, renderer:'folio', file:proof.file}];
    const video = proof.video, target = 'scene/fixed-axle';
    for (const renderer of ['remotion','hyperframes','blender']) {
      const version = 'v' + (cuts.length + 1);
      const {items} = studioContext(root, video);
      const revise = (key, outputs) => changeStudio(root, {
        action:'save', video, target:key, base:items[key].current.version, outputs,
        agent:'Folio starter', status:'ready', summary:'Compare ' + renderer + ' in ' + version,
      });
      const {text, config} = items[target].current.outputs;
      await revise(target, {text, config:{...config,shot:{renderer}}});
      await revise('assembly', {text:'Keep the original recording, camera moves and captions.', config:{subs:'both'}});
      try {
        const {file} = await renderStudio(root,video,{version});
        cuts.push({version,renderer,file});
      } catch (error) {
        throw Error(video + ' · ' + renderer + ' failed. Earlier cuts are intact. Retry in Assembly. ' + error.message);
      }
    }
    videos.push({video,format:layout,cuts});
  }
  return {root, videos};
}

async function wheelVideo(root, format, comparison = false) {
  const wide = format === 'hd';
  const video = await changeStudio(root, {action: 'add', data: {
    id: comparison && wide ? 'rolling-wheel-wide' : 'rolling-wheel',
    title: 'One turn, zero distance' + (comparison ? (wide ? ' · 16:9' : ' · 9:16') : ''), format,
  }});
  const dir = videoFolder(root, video.id);
  const channel = join(ROOT, 'channels/starter'), episodeId = 'rolling-wheel';
  const bundle = await shotProof({
    channel, episodeId, format: wide ? 'long' : 'short', shotId: 'fixed-axle', profile: 'review', subs: 'both',
    recordings: join(channel, 'reference-takes'), quiet: true,
    out: join(dir, 'renders'), cache: join(root, '.folio', 'render-cache'),
  });
  const receipt = inspectBundle(bundle, {profile: 'review', narration: 'recorded', subtitleMode: 'both'});
  const file = join(bundle, 'film.mp4');
  const qc = verifyMovie(file, receipt);
  const episode = json(join(bundle, 'project/episodes', episodeId + '.json'));
  const [shot] = episode.shots, [source] = episode.sources;
  const {shots, captions} = json(join(bundle, 'timeline.json'));
  if (!captions.length || captions.map(c => c.text).join(' ') !== shot.voice) {
    throw Error('The captions do not match the starter narration.');
  }
  const {version, manifest} = await registerStudioCut(root, video, {version: 'v1', bundle});
  const [scene] = manifest.scenes;
  const asset = name => relative(dir, join(bundle, name)).split(sep).join('/');
  const save = (target, text, extra = {}, status = 'ready') => changeStudio(root, {
    action: 'save', video: video.id, target, base: 0, agent: 'Folio starter', status, outputs: {text, ...extra},
  });

  await save('idea', 'Can a wheel turn all the way around without moving forward? Watch where a single chalk dot lands.');
  await save('story', `Pin the axle. Let the dot make a full turn, then push in on the floor. The two prints overlap because the rim slips against the floor.

This is a shot proof from “A wheel that prints its own ruler”, shot ${episode.proofOf.ordinal} of ${episode.proofOf.shotCount}.

${source.title} · ${source.locator}
${source.url}`);
  await save('script', shot.voice);
  await save('visuals', 'Keep the axle fixed above the chalk mark. The teal arrow shows the turn. Orange marks the contact point and the final measurement in this sketch. The original Folio proof uses grayscale.', {board: wheelSketch(wide)});
  await save('scenes', 'One continuous shot. Start wide enough to see the support and end close enough to read the distance.');
  await save('scene/' + scene.scene_id, shot.direction, {config: {
    identity: shot.heading, elements: scene.elements,
    recipe: `From the video folder, copy ${manifest.source_project_rel} to a new .review-edit folder. Edit the copy, then run\n${scene.rebuild_cmd}`,
  }});
  const cues = shots[0].actions.map(a => `${a.start.toFixed(2)} s · “${a.source.text}” · ${a.type} ${a.target || a.scale + '×'}`);
  await save('audio', ['Use the supplied synthetic voice take. Follow the measured words for the camera moves and the reveal.', ...cues].join('\n'));
  await save('assembly', `${wide ? 'Widescreen' : 'Portrait'} shot proof · ${qc.width} × ${qc.height} · ${qc.fps} fps · ${qc.seconds.toFixed(2)} s. Captions appear in the picture and in the SRT and WebVTT files.`, {config: {
    video: manifest.video_rel, captions: asset('captions.srt'), vtt: asset('captions.vtt'),
  }});
  await save('review', 'Watch the push toward the floor. Can you see the dot return before “0 cm” appears?', {}, 'draft');
  await save('thumbnail', 'Crop around the axle and chalk dot. Leave room above the rim for “How far?”', {}, 'draft');
  await save('release', 'This shot proof is for review. Check the complete episode, credits and usage rights before publishing.', {config: {
    title: video.title,
    description: `What happens when a wheel spins against the floor with its axle fixed? A shot study from Folio’s “A wheel that prints its own ruler”.\n\n${source.title} · ${source.locator}\n${source.url}`,
    tags: 'physics, rolling motion, friction',
    assets: 'Folio starter script and wheel diagram. DM Sans by The DM Sans Project Authors, SIL Open Font License 1.1. See Folio’s NOTICE.md.',
    music: 'No music.',
    voices: 'Kokoro v1.0 synthetic reading supplied with Folio in channels/starter/reference-takes/rolling-wheel/fixed-axle.wav. See NOTICE.md.',
  }}, 'draft');
  return {root, video: video.id, version, bundle, file, seconds: qc.seconds, audioSeconds: qc.audioSeconds, captions: captions.length};
}
