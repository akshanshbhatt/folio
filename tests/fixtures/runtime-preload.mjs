import {identity} from './runtime-identity.mjs';

const actual = identity();
if (process.env.FOLIO_TEST_BLOCK_IMPORTS) {
  console.error(JSON.stringify(actual));
  await import('./cli-import-guard.mjs');
} else {
  if (actual.runtime !== process.env.FOLIO_TEST_RUNTIME || actual.version !== process.env.FOLIO_TEST_VERSION ||
      actual.executable !== process.env.FOLIO_TEST_EXECUTABLE) {
    throw Error('Unexpected pilot runtime');
  }
  if (actual.runtime === 'bun') await import('./runtime-fs.mjs');
  console.error('Folio pilot runtime confirmed');
}
