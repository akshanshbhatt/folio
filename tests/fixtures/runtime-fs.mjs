// Preload only for the Bun pilot. Its syncBuiltinESMExports does not update
// named fs bindings when node:test patches the default export. Resolve each
// intercepted method at call time so restoration also takes effect.
import fs from 'node:fs';
import {mock} from 'bun:test';

mock.module('node:fs', () => ({
  ...fs, default:fs,
  readFileSync:(...args) => fs.readFileSync(...args),
  linkSync:(...args) => fs.linkSync(...args),
  unlinkSync:(...args) => fs.unlinkSync(...args),
}));
