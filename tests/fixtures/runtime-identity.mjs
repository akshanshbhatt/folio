import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// A new CLI in a nested test folder does not inherit the runner's flags.
export const cliEntry = [
  ...process.versions.bun ? ['--no-install','--no-env-file'] : [],
  fileURLToPath(new URL('../../src/cli.mjs',import.meta.url)),
];

// Bun also supplies a Node compatibility version. Report the engine executing
// this file, never a version inferred from the launcher's name.
export function identity() {
  if ('FOLIO_RUNTIME_CANARY' in process.env) throw Error('Unexpected environment input');
  const {versions,execPath,pid} = process;
  return {runtime:versions.bun ? 'bun' : 'node', version:versions.bun ?? versions.node,
    executable:realpathSync(execPath),pid};
}
