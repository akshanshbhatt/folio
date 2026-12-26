import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {stamp} from '../../src/project-file.mjs';
import {statfsSync} from 'node:fs';
import {arch,cpus,platform,release} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../../src/common.mjs';

export function environment(cwd,versions,runners) {
  const git=(...args)=>execFileSync('git',['-C',ROOT,...args],{encoding:'utf8',timeout:8000,
    stdio:['ignore','pipe','ignore'],env:{PATH:process.env.PATH,GIT_OPTIONAL_LOCKS:'0'}}).trim();
  const revision=git('rev-parse','HEAD');
  assert.match(revision,/^[a-f\d]{40,64}$/);
  const id=process.env.FOLIO_TRIAL_ID;
  const power=process.env.FOLIO_TRIAL_POWER;
  const binaries=Object.fromEntries(runners.map(({executable,runtime})=>[runtime,stamp(executable).sha256]));
  return {versions,binaries,revision,clean:!git('status','--porcelain'),
    lock:stamp(join(ROOT,'package-lock.json')).sha256,
    platform:platform(),arch:arch(),os:release(),cpu:cpus()[0].model,
    storage:String(statfsSync(cwd).type),power:['ac','battery'].includes(power)?power:'unknown',
    cohort:/^[a-f0-9]{32}$/.test(id)?id:'unassigned'};
}
