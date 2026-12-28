import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ROOT,treeHash} from '../src/common.mjs';
import {resolveLook} from '../src/look-preview.mjs';
import {workshop} from './fixtures/identity.mjs';

const {FOLIO_HYPERFRAMES_BIN,HYPERFRAMES_BROWSER_PATH} = process.env;
const quote = path => "'"+path.replaceAll("'","'\\''")+"'";

test('04-E · an isolated HyperFrames proof stops its live browser on cancellation',{
  skip:process.platform==='win32' || !FOLIO_HYPERFRAMES_BIN || !HYPERFRAMES_BROWSER_PATH
    ? 'Set FOLIO_HYPERFRAMES_BIN and HYPERFRAMES_BROWSER_PATH on a POSIX host' : false,
  timeout:35000,
},async t => {
  const {root} = await workshop(t);
  const request = join(ROOT,'examples/looks/pulleys.json'), host = join(ROOT,'examples/skills/timing-host.json');
  const plan = resolveLook(root,{video:'pulleys',shot:'axle',request,host});
  const before = treeHash(root);
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'folio-hyperframes-stop-')));
  const node = join(dir,'node'), browser = join(dir,'browser'), ready = browser+'.pid';
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  // Check the actual CLI environment before it can attempt any global cleanup.
  // Chromium receives a separate, filtered environment from HyperFrames.
  writeFileSync(node,`#!/bin/sh
if [ "$2" = render ]; then
  [ "$HYPERFRAMES_NO_ORPHAN_CLEANUP" = 1 ] &&
  [ "$HYPERFRAMES_NO_TELEMETRY" = 1 ] && [ "$HYPERFRAMES_NO_UPDATE_CHECK" = 1 ] &&
  [ "$HYPERFRAMES_NO_AUTO_INSTALL" = 1 ] && [ "$HYPERFRAMES_NO_OPTIONAL_INSTALL" = 1 ] &&
  [ -z "$HYPERFRAMES_API_KEY$REMOTION_PRIVATE_LICENSE_KEY" ] &&
  [ "$HOME" = "$TMPDIR" ] && [ "$HYPERFRAMES_OWNER" = "\${HOME##*/}" ] || exit 1
  echo isolated > "$0.checked"
fi
exec ${quote(process.execPath)} "$@"
`,{mode:0o700});
  // Ignore the short-lived hardware probe. Record a browser rendering the
  // requested Short and keep its PID through exec.
  writeFileSync(browser,`#!/bin/sh
case " $* " in
  *" --window-size=1080,1920 "*" --hyperframes-owner=folio-look-"*) echo "$$" > "$0.pid" ;;
esac
exec ${quote(HYPERFRAMES_BROWSER_PATH)} "$@"
`,{mode:0o700});
  const env = {PATH:dir+delimiter+process.env.PATH,TMPDIR:dir,FOLIO_HYPERFRAMES_BIN,
    HYPERFRAMES_BROWSER_PATH:browser,HYPERFRAMES_API_KEY:'PRIVATE',REMOTION_PRIVATE_LICENSE_KEY:'PRIVATE'};
  const child = spawn(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','prove-look',root,'pulleys',
    '--target','scene/axle','--request',request,'--host',host,'--preview',plan.previewDigest,'--json'],
    {env,stdio:['ignore','pipe','pipe']});
  const closed = once(child,'close');
  let stdout='',stderr='',pid;
  child.stdout.on('data',chunk=>{stdout+=chunk;});
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  try {
    for (let i=0;i<1500 && child.exitCode===null && !existsSync(ready);i++) await wait(10);
    assert.ok(existsSync(ready),stdout+stderr);
    // Cancel during browser startup while Chromium still writes its profile.
    await wait(40);
    pid = Number(readFileSync(ready,'utf8'));
    assert.ok(Number.isSafeInteger(pid) && pid>1);
    process.kill(pid,0);
    child.kill('SIGTERM');
    assert.deepEqual(await closed,[3,null]);
    for (let i=0;i<150;i++) {
      try { process.kill(pid,0); } catch { break; }
      await wait(10);
    }
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
    pid = undefined;
    assert.doesNotMatch(stdout,/PRIVATE|folio-identity-|folio-hyperframes-stop-/);
    assert.equal(stderr,'');
    const result = JSON.parse(stdout);
    assert.equal(result.blockers[0].code,'PROOF_CANCELLED');
    assert.equal(result.proofDigest,null);
    assert.equal(result.observed,undefined);
    assert.ok(existsSync(node+'.checked'));
    assert.equal(readdirSync(dir).some(f=>f.startsWith('folio-look-')),false);
    assert.equal(treeHash(root),before);
  } finally {
    if (child.exitCode===null && child.signalCode===null) {
      child.kill('SIGTERM');
      await closed;
    }
    if (Number.isSafeInteger(pid) && pid>1) {
      try { process.kill(pid,'SIGKILL'); } catch (error) { if (error.code!=='ESRCH') throw error; }
    }
  }
});
