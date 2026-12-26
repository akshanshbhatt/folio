// A custom command pinned to the Node driver, even when Bun renders the clip.
import assert from 'node:assert/strict';
import {appendFileSync, writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {wav} from '../../src/speech.mjs';
import {identity} from './runtime-identity.mjs';

appendFileSync('voices',JSON.stringify(identity())+'\n');
assert.deepEqual(process.argv.slice(2),['one argument','--offline']);
for await (const line of createInterface({input:process.stdin})) {
  appendFileSync('voices','request\n');
  const {text,voice,output}=JSON.parse(line);
  assert.equal(text,'Watch the mark.');
  assert.equal(voice,'offline');
  const samples=Buffer.alloc(48000);
  for(let i=0;i<24000;i++) samples.writeInt16LE(Math.round(4000*Math.sin(i*Math.PI/24)),2*i);
  writeFileSync(output,wav(samples),{flag:'wx'});
  console.log(JSON.stringify({ok:true}));
}
