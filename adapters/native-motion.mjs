import {copyFileSync, constants, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadMotionScene} from '../src/motion-scene.mjs';
import {encodeMotion} from '../src/motion-cli.mjs';

// The workflow snapshots each input under its role. The staged project restores
// authored relative paths, so local fonts, path data and art remain reproducible.
export async function nativeMotion({source, project, output, settings, cues}) {
  if (settings.start !== undefined || settings.duration !== undefined)
    throw Error('Set duration in the native scene or timed shot. To trim its plate, use an import or edit stage.');
  const manifest = join(project, '.folio-scene.json');
  copyFileSync(source, manifest, constants.COPYFILE_EXCL);
  const scene = JSON.parse(readFileSync(manifest, 'utf8'));
  if (cues) {
    scene.duration = cues.duration;
    if (scene.cues !== undefined && (!scene.cues || typeof scene.cues !== 'object' || Array.isArray(scene.cues)))
      throw Error('Scene cues must be an object');
    const named = new Map(Object.entries(scene.cues ?? {}));
    for (const event of cues.actions) {
      for (const [id, time] of [[event.id, event.start], [event.id + '.end', event.end]]) {
        if (named.has(id) && named.get(id) !== time)
          throw Error('Conflicting authored and timeline cues: ' + id);
        named.set(id, time);
      }
    }
    scene.cues = Object.fromEntries(named);
  }
  const engine = await loadMotionScene(manifest, {scene, fps: settings.fps ?? cues?.fps, width: settings.width});
  await encodeMotion(engine, output);
}
