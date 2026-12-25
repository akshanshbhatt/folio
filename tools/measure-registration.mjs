// Offline 07-C probe. Emit a report only after every check and cleanup succeeds.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempSync, readdirSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {promisify} from 'node:util';
import {ROOT, json} from '../src/common.mjs';
import {inspectBundle} from '../src/integrity.mjs';
import {stamp} from '../src/project-file.mjs';
import {ReviewStore} from '../src/review-engine.mjs';

const run = promisify(execFile);
const elapsed = start => +(performance.now() - start).toFixed(2);
let error = 'Usage: node tools/measure-registration.mjs [--samples 1-100]';
let interrupted = false;
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { interrupted = true; });

function timings(samplesMs) {
  const ordered = samplesMs.toSorted((a,b) => a-b);
  const n = ordered.length;
  const medianMs = (ordered[Math.floor((n-1)/2)] + ordered[Math.floor(n/2)]) / 2;
  return {samplesMs, medianMs:+medianMs.toFixed(2), p95Ms:ordered[Math.ceil(n*0.95)-1]};
}

// Identical bytes at the same path can still be a repaint. A fresh encode
// replaces the cached file, while an intact hit leaves its identity alone.
function identity(path) {
  const {dev,ino,ctimeNs,mtimeNs} = statSync(path, {bigint:true});
  return [path,dev,ino,ctimeNs,mtimeNs].join(':');
}

function checkedShot(cache) {
  const dir = join(cache,'shots');
  const files = readdirSync(dir).filter(f => f.endsWith('.mp4'));
  assert.equal(files.length, 1);
  const file = join(dir,files[0]);
  const receipt = json(file+'.sha256.json');
  assert.deepEqual(receipt,{version:1,key:basename(file,'.mp4'),...stamp(file)});
  return identity(file);
}

async function measure(args) {
  if (args.length && (args.length !== 2 || args[0] !== '--samples' || !/^(?:[1-9]\d?|100)$/.test(args[1]))) throw Error();
  const samples = Number(args[1] ?? 3);
  error = 'Check the local renderer, FFmpeg and temporary storage.';
  const {verifyMovie} = await import('../src/render.mjs');
  const renders = {};
  const wall = [], callback = [];
  let media, reference;
  for (let trial=0; trial<samples; trial++) {
    const dir = mkdtempSync(join(tmpdir(),'folio-registration-'));
    try {
      const cache = join(dir,'cache'), out = join(dir,'out');
      let bundle, original;
      for (const [name,shots,output] of [
        ['empty',cache,out], ['both',cache,out],
        ['shotOnly',cache,join(dir,'empty-out')], ['bundleOnly',join(dir,'empty-cache'),out],
      ]) {
        if (interrupted) throw Error();
        error = 'Proof failed. Check the starter take, FFmpeg and the local renderer.';
        const command = [join(ROOT,'src/cli.mjs'), 'proof','rolling-wheel','--shot','fixed-axle',
          '--recordings',join(ROOT,'channels/starter/reference-takes'),'--subs','both','--quiet',
          '--cache',shots,'--out',output];
        const start = performance.now();
        const {stdout} = await run(process.execPath,command,{cwd:dir,timeout:120000});
        const ms = elapsed(start);
        if (interrupted) throw Error();
        error = 'Proof verification failed. Discard this trial and check the local setup.';
        bundle = stdout.trim();
        assert.match(basename(bundle),/^[a-f0-9]{20}$/);
        assert.equal(bundle,join(output,'shot-proofs','fixed-axle','rolling-wheel','review',basename(bundle)));
        const film = join(bundle,'film.mp4');
        const qc = inspectBundle(bundle,{revision:basename(bundle),profile:'review',narration:'recorded',subtitleMode:'both'});
        const {fullDecode,codec,fps,frames,width,height} = verifyMovie(film,qc);
        assert.ok(fullDecode);
        media ??= {codec,fps,frames,width,height};
        const sha256 = stamp(film).sha256;
        reference ??= sha256;
        assert.equal(sha256,reference);
        const shot = checkedShot(shots), movie = identity(film);
        const row = renders[name] ??= {samplesMs:[],repaintedShots:0,reusedShots:0,reusedBundles:0};
        row.samplesMs.push(ms);
        if (original?.shot === shot) row.reusedShots++;
        else row.repaintedShots++;
        if (original?.movie === movie) row.reusedBundles++;
        original ??= {shot,movie};
      }

      error = 'Registration failed. Check the local review tools and temporary storage.';
      const store = new ReviewStore(join(dir,'store'));
      const start = performance.now();
      const turn = new Promise(resolve => setImmediate(() => resolve(elapsed(start))));
      await store.registerCut({bundle,project:'wheel',version:'v1'});
      wall.push(elapsed(start));
      callback.push(await turn);
      const state = store.getState('wheel');
      assert.equal(state.version,'v1');
      assert.equal(state.manifest.video_sha256,reference);
      assert.equal(state.manifest.folio_revision,inspectBundle(bundle).revision);
      assert.ok(state.waveform.peaks.some(peak => peak > 0));
    } finally {
      rmSync(dir,{recursive:true,force:true});
    }
  }
  for (const row of Object.values(renders)) Object.assign(row,timings(row.samplesMs));
  return {samples,node:process.version,platform:process.platform,arch:process.arch,media,renders,
    registration:{callback:timings(callback),wall:timings(wall)}};
}

try {
  const report = await measure(process.argv.slice(2));
  if (interrupted) throw Error();
  console.log(JSON.stringify(report));
} catch {
  console.error(JSON.stringify({error:interrupted ? 'Interrupted. Discard incomplete samples.' : error}));
  process.exitCode = 1;
}
