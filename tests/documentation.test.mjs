import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {ROOT, json} from '../src/common.mjs';
import {inspectSeries} from '../src/series.mjs';

const traversalPages = ['docs/studio-traversal.md', 'docs/studio-consumer-review.md', 'docs/skill-qualification.md',
  'docs/blender-qualification.md', 'docs/look-placement.md', 'docs/look-proof.md', 'docs/workshop-qualification.md',
  'docs/finish-qualification.md', 'docs/look-handoff.md'];
const proposalPages = ['docs/development', 'docs/specs', '.github'].flatMap(dir =>
  readdirSync(join(ROOT, dir), {recursive: true}).filter(file => file.endsWith('.md')).map(file => join(dir, file)));

test('guide, proposal and template links and shared images resolve in a local checkout', () => {
  for (const page of ['README.md', 'docs/README.md', 'docs/architecture.md', 'CHANGELOG.md', ...traversalPages,
    'docs/production.md', 'docs/renderer-comparison.md', 'docs/renderers.md', 'docs/studio.md', 'docs/studio-operations.md',
    'docs/interactive-review.md', 'docs/agent-handoff.md', 'docs/studio-roadmap.md', 'CONTRIBUTING.md', 'NOTICE.md',
    'AGENTS.md', 'docs/studio-identity.md', 'docs/studio-identity-handoff.md', 'docs/skills.md', 'skills/folio-label-placement/SKILL.md',
    'skills/folio-cut-check/SKILL.md','skills/folio-cut-check/references/example.md','skills/guides/ffmpeg/GUIDE.md',
    'skills/folio-keyed-motion/SKILL.md','skills/folio-keyed-motion/references/example.md','skills/guides/blender/GUIDE.md',
    'skills/folio-timed-plate/SKILL.md','skills/folio-timed-plate/references/example.md',
    ...json(join(ROOT, 'skills/registry.json')).guides.map(g => 'skills/guides/'+g.id+'/GUIDE.md'), ...proposalPages]) {
    const source = readFileSync(join(ROOT, page), 'utf8');
    for (const [, target] of source.matchAll(/(?:\]\(|src(?:set)?=")([^")\s#]+)/g)) {
      if (/^https?:/.test(target)) continue;
      assert.ok(existsSync(join(ROOT, dirname(page), target)), `${page} links to missing ${target}`);
    }
    if (page === 'README.md' || page === 'docs/README.md') {
      assert.match(source, /srcset="[^"]*brand\/folio-ivory\.svg"/);
      assert.match(source, /src="[^"]*brand\/folio-ink\.svg"/);
    }
  }
});

test('the copied specification template still reaches process and recovery guidance', () => {
  const template = readFileSync(join(ROOT, 'docs/development/spec-template.md'), 'utf8');
  const links = Array.from(template.matchAll(/\]\(([^)]+)\)/g), match => match[1]);
  for (const dir of ['docs/development', 'docs/specs']) {
    for (const file of ['README.md', 'failure-modes.md']) {
      assert.ok(links.some(target => join(dir, target) === join('docs/development', file)),
        `The template in ${dir} needs a link to docs/development/${file}`);
    }
  }
});

test('pasted PR outlines identify the failure guide without relying on their template directory', () => {
  const guide = 'docs/development/failure-modes.md';
  assert.ok(existsSync(join(ROOT, guide)));
  for (const name of ['pull_request_template.md', 'PULL_REQUEST_TEMPLATE/implementation.md',
    'PULL_REQUEST_TEMPLATE/specification.md']) {
    const outline = readFileSync(join(ROOT, '.github', name), 'utf8');
    const visible = outline.replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(visible.includes(guide), name);
  }
});

test('complete JSON examples in traversal guides, proposals and templates parse', () => {
  for (const page of [...traversalPages, ...proposalPages]) {
    const source = readFileSync(join(ROOT, page), 'utf8');
    for (const [, , block] of source.matchAll(/^(`{3,}|~{3,})json\s*\n([\s\S]*?)^\1\s*$/gm)) {
      assert.doesNotThrow(() => JSON.parse(block), page);
    }
  }
});

test('the production diagrams are self-contained and name the renderer example’s backends', () => {
  for (const name of ['production-routing', 'stage-handoffs', 'scene-context']) {
    const svg = readFileSync(join(ROOT, 'docs/diagrams', name + '.svg'), 'utf8');
    assert.match(svg, /<title\b[^>]*>[^<]+<\/title>/);
    assert.match(svg, /<desc\b[^>]*>[^<]+<\/desc>/);
    assert.doesNotMatch(svg, /<(?:script|image|foreignObject)\b|href="(?!#)|url\((?!#)/i);
  }
  const routing = readFileSync(join(ROOT, 'docs/diagrams/production-routing.svg'), 'utf8');
  assert.match(routing, />Recordings · TTS services<\/text>/);
  assert.match(routing, />Open-source voice models<\/text>/);
  const stages = ['workflow.json', 'remotion.json'].flatMap(file => json(join(ROOT, 'examples/renderers', file)).stages);
  const renderers = stages.filter(s => s.inputs.cues?.stage === 'timing').map(s => s.owner.command.at(-1));
  for (const [name, label] of [['native', 'Folio'], ['blender', 'Blender'], ['hyperframes', 'HyperFrames'], ['remotion', 'Remotion']]) {
    assert.ok(renderers.includes(name), `Missing example for ${name}`);
    assert.ok(routing.includes(label), `Missing renderer ${label}`);
  }
});

test('the handoff illustration follows the kitchen workflow’s shared story and cut inputs', () => {
  const {stages} = json(join(ROOT, 'examples/kitchen-series/workflow-flashback.json'));
  const svg = readFileSync(join(ROOT, 'docs/diagrams/stage-handoffs.svg'), 'utf8');
  const cut = stages.find(s => s.id === 'cut');
  const story = stages.find(s => s.seriesContext?.role === 'writer');
  for (const [role, output, count] of [['animator', 'plate', 2], ['mixer', 'mix', 1]]) {
    const sources = stages.filter(s => s.seriesContext?.role === role);
    assert.equal(sources.length, count);
    for (const stage of sources) {
      assert.equal(stage.inputs.story.stage, story.id);
      assert.ok(Object.values(cut.inputs).some(i => i.stage === stage.id && i.output === output));
      assert.ok(svg.includes(stage.outputs[output]), `Check ${stage.id} output`);
    }
  }
  for (const file of [story.outputs.story.path, cut.outputs.movie, cut.outputs.captions.path, cut.outputs.cover]) {
    assert.ok(svg.includes(file), `Missing handoff of ${file}`);
  }
});

test('Window Seat shows the resolved camera, prop and duration for each storyboard panel', () => {
  const series = join(ROOT, 'examples/kitchen-series');
  const {shots} = inspectSeries(join(series, 'series.json'), {episode: 'flashback', role: 'animator'});
  const board = readFileSync(join(series, 'editorial/flashback-board.svg'), 'utf8');
  const svg = readFileSync(join(ROOT, 'docs/diagrams/scene-context.svg'), 'utf8').toLowerCase();
  const [first, second] = shots.map(shot => shot.roles.animator.decisions.camera);
  assert.ok(first.locked && !second.locked);
  assert.equal(first.history[0].value, second.value);
  for (const {id, roles} of shots) {
    const {decisions: {camera, fps}, assets} = roles.animator;
    const panel = board.match(new RegExp(`<g id="${id}" data-frames="(\\d+)"`));
    assert.ok(panel, `Missing panel ${id}`);
    const frames = Number(panel[1]);
    const mug = assets.find(item => item.asset === 'mug');
    for (const label of [`${frames} frames · ${frames / fps.value} s`, `${mug.variant} mug`,
      `${camera.value} framing ${camera.locked ? 'locked' : 'returns'}`]) {
      assert.ok(svg.includes(label), `Check ${id} for ${label}`);
    }
  }
});

// Compare just the symbol with the approved artwork. Blue distinguishes ivory
// from both the dark background and an amber pupil. Ignore font and UI changes.
async function mark(file, x, y, size) {
  const ctx = createCanvas(32, 32).getContext('2d');
  ctx.fillStyle = '#151619';
  ctx.fillRect(0, 0, 32, 32);
  ctx.drawImage(await loadImage(join(ROOT, file)), x, y, size, size, 0, 0, 32, 32);
  return ctx.getImageData(0, 0, 32, 32).data.filter((_, i) => i % 4 === 2);
}

test('both documentation screenshots show the monochrome Viewfinder symbol', async () => {
  const expected = await mark('assets/brand/folio-ivory.svg', 4, 7, 90);
  for (const [name, x, y, size] of [['studio-storyboard', 62, 42, 45], ['review-frame', 26, 28, 56]]) {
    const actual = await mark(`docs/diagrams/${name}.png`, x, y, size);
    const difference = actual.reduce((sum, blue, i) => sum + Math.abs(blue - expected[i]), 0);
    assert.ok(difference / actual.length < 14, `Check the logo and crop in ${name}`);
  }
});

test('the illustrated edit follows the selected transcript lines and keeps both knocks', () => {
  const session = join(ROOT, 'examples/studio-session');
  const {beats, select} = json(join(session, 'editorial/story.json'));
  const {segments, marks} = json(join(session, 'material/transcript.json'));
  const line = id => segments.find(row => row.text === beats.find(beat => beat.id === id).from);
  const start = line(select.from).start, end = line(select.through).end;
  const svg = readFileSync(join(ROOT, 'docs/diagrams/interview-edit.svg'), 'utf8');
  assert.ok(start < marks.firstKnock && marks.firstKnock < marks.secondKnock && marks.secondKnock < end);
  for (const label of [`In · ${start.toFixed(2)} s`, `Out · ${end.toFixed(2)} s`,
    `${(end - start).toFixed(2)} s selected`]) {
    assert.ok(svg.includes(label), `Check the timing of ${label}`);
  }
});
