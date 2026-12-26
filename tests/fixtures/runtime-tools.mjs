// Check actual tools in both isolated environments before and after timing.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {ROOT,json,run} from '../../src/common.mjs';
import {launchLocalBrowser} from '../../src/webplate.mjs';
import {identity} from './runtime-identity.mjs';

const version=tool=>/ version ([0-9][\w.-]*)/.exec(run(tool,['-version']))[1];
const canvas=json(join(ROOT,'node_modules/@napi-rs/canvas/package.json')).version;
assert.equal(canvas,json(join(ROOT,'package-lock.json')).packages['node_modules/@napi-rs/canvas'].version);
const browser=await launchLocalBrowser();
try {
  console.log(JSON.stringify({identity:identity(),tools:{
    ffmpeg:version('ffmpeg'),ffprobe:version('ffprobe'),browser:browser.version(),canvas,
  }}));
}finally{await browser.close();}
