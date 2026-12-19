#!/usr/bin/env node
import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {run} from '../src/common.mjs';
import {encodeRgbaFrames} from '../src/motion-cli.mjs';
import {launchLocalBrowser} from '../src/webplate.mjs';

const revision = 'dd01e1c04559d79002da07862e26f8a5c2a07644';
const sha256 = '2d50c779ee42f633c8866f8a6466d3582616bff44d964da0ad9f5577ac632dce';
const archiveURL = 'https://codeload.github.com/annnguyentt/anatomy-reveal-skill/tar.gz/' + revision;
const ratios = {'9:16':[540,960], '4:5':[540,675], '1:1':[540,540], '16:9':[960,540]};
const help = `node tools/anatomy-reveal.mjs init <new-project-dir> [--archive upstream.tar.gz]
node tools/anatomy-reveal.mjs render <project-dir> --out plate.mp4 [--fps 60] [--ratio 9:16] [--width 1080] [--duration 10] [--samples 8] [--no-plate]
See docs/anatomy-reveal.md for editing geometry, mechanics, camera shots and interactive output.`;

async function initialize(target, localArchive) {
  if (existsSync(target)) throw Error('Project directory already exists: ' + target);
  mkdirSync(dirname(target), {recursive:true});
  const temp = mkdtempSync(join(dirname(target), '.folio-anatomy-'));
  try {
    let bytes;
    if (localArchive) {
      bytes = readFileSync(localArchive);
    } else {
      const response = await fetch(archiveURL, {signal:AbortSignal.timeout(90_000)});
      if (!response.ok) throw Error('Upstream returned HTTP ' + response.status + '. For offline setup use --archive.');
      bytes = Buffer.from(await response.arrayBuffer());
    }
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw Error('Upstream archive failed its pinned SHA-256 check');
    const archive = join(temp, 'upstream.tar.gz');
    writeFileSync(archive, bytes);
    run('tar', ['-xzf', archive, '-C', temp]);
    const extracted = join(temp, 'anatomy-reveal-skill-' + revision);
    const project = join(temp, 'project');
    cpSync(join(extracted, 'template'), project, {recursive:true});
    for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'SKILL.md', 'references']) {
      cpSync(join(extracted, file), join(project, file), {recursive:true});
    }
    cpSync(join(extracted, 'README.md'), join(project, 'UPSTREAM.md'));
    writeFileSync(join(project, 'upstream.json'), JSON.stringify({repo:'annnguyentt/anatomy-reveal-skill', revision, archiveURL, sha256}, null, 2) + '\n');
    renameSync(project, target);
  } finally {
    rmSync(temp, {recursive:true, force:true});
  }
  console.log('Created editable Anatomy Reveal project at ' + target);
}

function numberOption(text, fallback, min, max, name, integer = true) {
  const value = Number(text ?? fallback);
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max)
    throw Error(name + ' must be ' + (integer ? 'an integer' : 'a number') + ' between ' + min + ' and ' + max);
  return value;
}

async function render(project, options) {
  if (!options.out || !options.out.toLowerCase().endsWith('.mp4')) throw Error('Choose --out with an .mp4 extension');
  const ratio = options.ratio ?? '9:16';
  if (!Object.hasOwn(ratios, ratio)) throw Error('Supported ratios: ' + Object.keys(ratios).join(', '));
  const [cssWidth, cssHeight] = ratios[ratio];
  const width = numberOption(options.width, cssWidth * 2, 64, 4096, '--width');
  const height = Math.round(width * cssHeight / cssWidth);
  if (width % 2 || height % 2 || width * cssHeight !== height * cssWidth) throw Error('Choose a width that yields exact even dimensions at ' + ratio);
  const fps = numberOption(options.fps, 60, 1, 120, '--fps');
  const duration = numberOption(options.duration, 10, 3, 60, '--duration', false);
  const samples = numberOption(options.samples, 8, 1, 40, '--samples');
  if (!existsSync(join(project, 'object', 'geometry.mjs'))) throw Error('Expected an editable Anatomy Reveal project, e.g. from the init command');
  for (const [file, args] of [
    ['object/test-page.mjs', ['--light']], ['object/build.mjs', ['--light']],
    ['motion/build.mjs', ['--ratio', ratio, '--duration', String(duration), ...(options['no-plate'] ? ['--no-plate'] : [])]],
  ]) {
    process.stderr.write(run(process.execPath, [file, ...args], {cwd:project}));
  }
  const browser = await launchLocalBrowser();
  try {
    const dpr = width / cssWidth;
    const page = await browser.newPage({viewport:{width:cssWidth, height:cssHeight}, deviceScaleFactor:dpr});
    await page.route(/^https?:/, route => route.abort());
    page.on('pageerror', error => process.stderr.write('Anatomy page error: ' + error.message + '\n'));
    const html = join(project, 'motion', 'motion.html');
    await page.goto(pathToFileURL(html).href);
    await page.waitForFunction(() => window.ready);
    const actual = await page.evaluate(async () => {
      await document.fonts.ready;
      const bounds = document.querySelector('.mo').getBoundingClientRect();
      return {x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height,duration:window.DURATION};
    });
    if (actual.x !== 0 || actual.y !== 0 || actual.width !== cssWidth || actual.height !== cssHeight || Math.abs(actual.duration - duration) > 1e-8)
      throw Error('Upstream film viewport or duration differs from the render settings: ' + JSON.stringify(actual));

    const frames = Math.ceil(duration * fps - 1e-9);
    const counts = await page.evaluate(({frames,fps,samples,dpr}) =>
      Array.from({length:frames}, (_, index) =>
        Math.max(1, Math.min(samples, Math.ceil(window.speed(index / fps, 1 / fps) * dpr / 2 / 4)))),
    {frames,fps,samples,dpr}); // Upstream speed() measures displacement at its nominal 2× output.
    if (counts.some(count => !Number.isInteger(count))) throw Error('Invalid speed from the authored timeline');
    const canvas = createCanvas(width,height);
    const brush = canvas.getContext('2d');
    let flaggedSamples = 0;
    const flaggedFrames = new Set();
    const draw = async time => {
      const index = Math.round(time * fps);
      const count = counts[index];
      for (let j = 0; j < count; j++) {
        const sample = Math.max(0, Math.min(duration, time + (((j + .5) / count) - .5) * .5 / fps));
        const stats = await page.evaluate(t => window.frame(t), sample);
        if (stats.forced || stats.unseparated) {
          flaggedFrames.add(index);
          flaggedSamples++;
        }
        const pixels = await page.screenshot({type:'png', scale:'device', timeout:60_000});
        brush.globalAlpha = 1 / (j + 1);
        brush.drawImage(await loadImage(pixels), 0, 0);
      }
      return canvas;
    };
    const report = await encodeRgbaFrames({width,height,fps,frames,draw}, options.out);
    const quality = {subframes:counts.reduce((a,b) => a+b,0), peakSamples:Math.max(...counts), flaggedSamples, flaggedFrames:[...flaggedFrames]};
    console.log(JSON.stringify({...report, sourceRevision:revision, ...quality}, null, 2));
  } finally {
    await browser.close();
  }
}

try {
  const [action, ...rest] = process.argv.slice(2);
  if (!action || ['-h','--help','help'].includes(action)) console.log(help);
  else {
    const options = action === 'init' ? {archive:{type:'string'}} : {
      out:{type:'string'}, fps:{type:'string'}, ratio:{type:'string'}, width:{type:'string'}, duration:{type:'string'},
      samples:{type:'string'}, 'no-plate':{type:'boolean'},
    };
    const {values, positionals} = parseArgs({args:rest, allowPositionals:true, options});
    if (!['init','render'].includes(action) || positionals.length !== 1) throw Error(help);
    if (action === 'init') await initialize(resolve(positionals[0]), values.archive);
    else await render(resolve(positionals[0]), values);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
