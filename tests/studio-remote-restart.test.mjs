import assert from 'node:assert/strict';
import test from 'node:test';
import {launchLocalBrowser} from '../src/webplate.mjs';
import {restartExercise} from './fixtures/remote-restart.mjs';

const bun=process.env.FOLIO_BUN_BIN;
test('10-L · one paired editor survives Node → Bun → Node on the same project and port',{
  skip:process.env.FOLIO_TAILSCALE_TEST==='1' && bun ? false : 'Set FOLIO_TAILSCALE_TEST=1 and FOLIO_BUN_BIN on the Node host',
},async()=>{
  const browser=await launchLocalBrowser();
  try{
    const report=await restartExercise({browser,bun});
    assert.deepEqual(report.hosts,['node','bun','node']);
    assert.equal(report.separateDevice,false);
    assert.deepEqual(report.versions,[1,2,3]);
    assert.deepEqual(report.playbacks,['bun','node']);
    assert.equal(report.draftNotes,1);
    assert.equal(report.jobs,0);
  }finally{await browser.close();}
});
