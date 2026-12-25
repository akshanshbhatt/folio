import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ROOT} from '../src/common.mjs';

function probe(t, args, {missingTools = false, status = 0} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-probe-test-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const result = spawnSync(process.execPath, [join(ROOT,'tools/measure-registration.mjs'), ...args], {
    cwd:dir, encoding:'utf8', timeout:180000,
    env:{...process.env, TMPDIR:dir, TMP:dir, TEMP:dir, ...(missingTools ? {PATH:dir} : {})},
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr);
  assert.deepEqual(readdirSync(dir), []);
  for (const path of [dir, ROOT]) assert.ok(!(result.stdout + result.stderr).includes(path));
  return result;
}

test('07-C · distinguish skipped shots from cached shots and repaints on verified renders', t => {
  const result = probe(t, ['--samples','1']);
  assert.equal(result.stderr, '');
  const {samples, media, renders, registration} = JSON.parse(result.stdout);
  assert.equal(samples, 1);
  assert.deepEqual(media, {codec:'h264', fps:30, frames:423, width:720, height:1280});
  for (const measurement of [...Object.values(renders), registration.callback, registration.wall]) {
    assert.equal(measurement.samplesMs.length, 1);
    const [ms] = measurement.samplesMs;
    assert.ok(Number.isFinite(ms) && ms >= 0);
    assert.equal(measurement.medianMs, ms);
    assert.equal(measurement.p95Ms, ms);
  }
  const counts = Object.fromEntries(Object.entries(renders).map(([name, row]) =>
    [name, [row.repaintedShots, row.reusedShots, row.bypassedShots, row.reusedBundles]]));
  assert.deepEqual(counts, {empty:[1,0,0,0], both:[0,0,1,1], shotOnly:[0,1,0,0], bundleOnly:[0,0,1,1]});
});

test('07-C · bad sample counts and missing tools leave no partial result or workspace', t => {
  for (const args of [['--samples','0'], ['--samples','1.5'], ['--samples','101'], ['--root','private']]) {
    const result = probe(t, args, {status:1});
    assert.equal(result.stdout, '');
    assert.match(JSON.parse(result.stderr).error, /--samples/);
  }
  const result = probe(t, ['--samples','1'], {missingTools:true, status:1});
  assert.equal(result.stdout, '');
  assert.match(JSON.parse(result.stderr).error, /proof|FFmpeg/i);
});
