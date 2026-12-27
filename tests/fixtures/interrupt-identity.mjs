import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {studioCli} from '../../src/studio-cli.mjs';

// Stop only this disposable writer, with both locks held and no cleanup.
const [root, phase, ...args] = process.argv.slice(2);
const destination = join(root, '.folio/identity/gears/axle/v2.json');
const {linkSync} = fs;
fs.linkSync = (from, to) => {
  if (to !== destination) return linkSync(from, to);
  if (phase === 'after') linkSync(from, to);
  process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();
await studioCli(['identity', root, 'gears', '--target', 'scene/axle', ...args]);
