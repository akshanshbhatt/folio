// Alternate read strategy for the synthetic Workshop only. Reuse the
// same handlers and formatting as three separate command invocations.
import {studioCli} from '../../src/studio-cli.mjs';

const root = process.argv[2];
await studioCli(['context',root,'gears','--target','script']);
await studioCli(['ops',root,'list','consumers','gears','script']);
await studioCli(['ops',root,'read','gears','script']);
