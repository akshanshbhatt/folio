import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {ROOT, json} from '../src/common.mjs';

test('README links and shared documentation images resolve in a local checkout', () => {
  for (const page of ['README.md', 'docs/README.md', 'docs/architecture.md',
    'docs/interactive-review.md', 'CONTRIBUTING.md', 'NOTICE.md']) {
    const source = readFileSync(join(ROOT, page), 'utf8');
    for (const [, target] of source.matchAll(/(?:\]\(|src(?:set)?=")([^")\s#]+)/g)) {
      if (/^https?:/.test(target)) continue;
      assert.ok(existsSync(join(ROOT, dirname(page), target)), `${page} links to missing ${target}`);
    }
    if (page.endsWith('README.md')) {
      assert.match(source, /srcset="[^"]*brand\/folio-ivory\.svg"/);
      assert.match(source, /src="[^"]*brand\/folio-ink\.svg"/);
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
