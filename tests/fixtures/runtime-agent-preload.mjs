// Only the synthetic Workshop uses this preload. Keep the identity and fault
// witnesses separate from the command's JSON and never export them in a report.
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {identity} from './runtime-identity.mjs';

console.error(JSON.stringify(identity()));
const fault = process.env.FOLIO_TEST_FAULT;
if (fault) {
  if (process.versions.bun) await import('./runtime-fs.mjs');
  const {linkSync,unlinkSync} = fs;
  const root = process.argv[4];
  function fail() {
    console.error('Injected '+fault);
    throw Object.assign(Error('PRIVATE fault'),{code:fault});
  }
  fs.linkSync = (from,to) => {
    if (fault !== 'EIO' && to === join(root,'videos/gears/stages/script/v2.json')) fail();
    return linkSync(from,to);
  };
  fs.unlinkSync = file => {
    unlinkSync(file);
    if (fault === 'EIO' && file === join(root,'.folio/studio.lock')) fail();
  };
  syncBuiltinESMExports();
}
