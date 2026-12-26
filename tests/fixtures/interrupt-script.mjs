import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {studioOperation} from '../../src/studio-operations.mjs';

// Stop only this disposable writer, without unwinding either finally block.
const [root, phase] = process.argv.slice(2);
const destination = join(root, 'videos/gears/stages/script/v2.json');
const {linkSync} = fs;
fs.linkSync = (from, to) => {
  if (to !== destination) return linkSync(from, to);
  if (phase === 'after') linkSync(from, to);
  process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();
await studioOperation(root, JSON.parse(fs.readFileSync(0, 'utf8')));
