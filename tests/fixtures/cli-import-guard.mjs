// Preload only in the child under test. Fail at resolution, before a browser,
// renderer or optional package has a chance to run.
import * as modules from 'node:module';
import {isMainThread} from 'node:worker_threads';

const blocked = new Set(process.env.FOLIO_TEST_BLOCK_IMPORTS.split(','));
export function resolve(name, context, next) {
  if (blocked.has(name)) throw Error('Unexpected CLI import: ' + name);
  return next(name, context);
}

if (isMainThread) {
  if (process.versions.bun) {
    Bun.plugin({
      name:'folio-cli-guard',
      setup(build) {
        build.onResolve({filter:/.*/}, ({path}) => {
          if (blocked.has(path)) throw Error('Unexpected CLI import: ' + path);
        });
      },
    });
  } else if (modules.registerHooks) modules.registerHooks({resolve});
  else {
    // Early Node 22 has only asynchronous ESM hooks. Check synchronous
    // CommonJS loads of the native library separately before the child exits.
    modules.register(import.meta.url);
    const require = modules.createRequire(import.meta.url);
    process.on('exit', () => {
      if (blocked.has('@napi-rs/canvas') && require.cache[require.resolve('@napi-rs/canvas')]) {
        throw Error('Unexpected CLI import: @napi-rs/canvas');
      }
    });
  }
}
