// Bun's syncBuiltinESMExports leaves named imports unchanged after node:test
// patches the default export. Resolve only the media test hooks at call time.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import {mock} from 'bun:test';

mock.module('node:fs',()=>({
  ...fs,default:fs,
  openSync:(...args)=>fs.openSync(...args),
  lstatSync:(...args)=>fs.lstatSync(...args),
  readFileSync:(...args)=>fs.readFileSync(...args),
}));
mock.module('node:child_process',()=>({
  ...childProcess,default:childProcess,
  execFileSync:(...args)=>childProcess.execFileSync(...args),
}));
