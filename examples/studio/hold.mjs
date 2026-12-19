// Trusted, local example for the bundled Studio demo. One exact operation,
// no inference. Leave every other request for a human or another adapter.
import {dirname, join, relative} from 'node:path';
import {json, write} from '../../src/common.mjs';
import {realFile} from '../../src/project-file.mjs';
import {inspectBundle} from '../../src/integrity.mjs';
import {render, verifyMovie} from '../../src/render.mjs';
import {manifestFromFolioBundle} from '../../src/review-engine.mjs';

let input = '';
for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
const {video, context, activeVersion, outstanding, round} = JSON.parse(input);
const note = round.comments.find(c => c.comment_id === outstanding[0]);
if (video.id !== 'rolling-wheel' || outstanding.length !== 1 ||
    !/^hold the ending one second longer[.!]?$/i.test(note.text.trim())) {
  throw Error('This example only handles a single “Hold the ending one second longer” request for the wheel demo.');
}

const current = context.review.versions.find(v => v.version === activeVersion);
const original = dirname(realFile(process.cwd(), current.video_rel));
inspectBundle(original);
const channel = join(original, 'project');
const e = json(join(channel, 'episodes', 'rolling-wheel.json'));
if (e.shots.length !== 1 || e.shots[0].id !== 'fixed-axle' || !Number.isFinite(e.shots[0].hold)) {
  throw Error('Expected the fixed-axle shot proof.');
}
e.shots[0].hold += 1;
const version = 'v' + (1 + Math.max(...context.review.versions.map(v => parseInt(v.version.slice(1), 10))));
const bundle = await render({
  channel, e, brand:json(join(channel, 'brand.json')), recordings:join(channel,'takes'),
  cache:join(process.cwd(), '.folio', 'cache'), out:join(process.cwd(), 'renders', 'revisions'),
  profile:'review', subs:'both', quiet:true,
});
const {video:file, root, manifest} = manifestFromFolioBundle(bundle);
const qc = verifyMovie(file, inspectBundle(bundle));
if (Math.abs(qc.seconds - current.duration_sec - 1) > 0.001) throw Error('The new duration was unexpected.');
// Source paths in the manifest are relative to root. Keep it outside the sealed bundle.
const path = join(root, 'review-' + version + '.json');
manifest.assembly_cmd = manifest.assembly_cmd.replace(/ --out \.\.$/, '');
write(path, manifest);
console.log(JSON.stringify({
  version, file:relative(process.cwd(), file), manifest:relative(process.cwd(), path),
  replies:{[note.comment_id]: 'Added one second to the final hold. The cut now runs ' + qc.seconds + ' seconds.'},
}));
