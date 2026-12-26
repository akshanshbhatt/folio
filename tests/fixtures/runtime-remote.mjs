// Test-only HTTP witnesses run beside the private source copy. Never log
// headers, request bodies, pairing details, addresses or browser output.
import assert from 'node:assert/strict';
import {cpSync, lstatSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {passed, runtimeVersions} from './runtime-suites.mjs';

const root = join(import.meta.dirname,'../..');
const loopback = {
  'studio-pairings':[6,'older grants','remembered credentials survive a restart','temporary pairings','revoked locally',
    'redirected pairing storage','full capacity'],
  'studio-remote-admission':[7,'revoked cut registration','replacement device','ambiguous saved grants','re-pairing rotates',
    'after a writer lock','loses range access','permission during capture'],
  'studio-session-recovery':[4,'expired Studio draft','stale Script','Review Desk pin','changed project'],
};
const tailnet = {
  'studio-remote':[5,'only a running Tailscale device','pairing codes rotate','local Studio stays local',
    'video ranges and Review Desk','host revocation blocks a waiting save and render'],
  'studio-remember':[1,'survive a restart and can be revoked independently'],
};

function snapshot(cwd,suites) {
  const dir = mkdtempSync(join(cwd,'Remote sources '));
  for (const name of ['src','assets','adapters','package-lock.json','tools/kokoro_voice.py',
    'tests/fixtures/studio.json','tests/fixtures/runtime-identity.mjs',
    ...('studio-remote' in suites ? ['channels/starter'] : []),
    ...Object.keys(suites).map(name=>'tests/'+name+'.test.mjs')]) {
    cpSync(realpathSync(join(root,name)),join(dir,name),{recursive:true});
  }
  symlinkSync(realpathSync(join(root,'node_modules')),join(dir,'node_modules'),'dir');
  return dir;
}

function instrument(source,cwd,name,tailscale) {
  const dir = mkdtempSync(join(cwd,'Remote trial '));
  cpSync(source,dir,{recursive:true});
  const entry = 'tests/'+name+'.test.mjs', trace = join(dir,'observations');
  const probe = `
    import {identity as runtimeIdentity} from '../tests/fixtures/runtime-identity.mjs';
    import {appendFileSync as saveIdentity} from 'node:fs';
    const witness = (event) => saveIdentity(${JSON.stringify(trace)},
      JSON.stringify({event,...runtimeIdentity(),parent:process.ppid})+'\\n');
  `;
  function patch(file,prefix,...edits) {
    const path=join(dir,file);
    assert.ok(lstatSync(path).isFile());
    let text=readFileSync(path,'utf8');
    for (const [marker,replacement] of edits) {
      assert.equal(text.split(marker).length,2,'Check probe location in '+file);
      text=text.replace(marker,()=>replacement);
    }
    writeFileSync(path,prefix+text);
  }
  patch(entry,probe+"witness('test');\n");
  // Prevent an accidental network opt-in even if a future loopback test
  // tries to switch Studio to the regular host listener.
  if (!tailscale) patch('src/studio-remote.mjs',probe,["async function discover() {",
    "async function discover() { witness('unexpected'); throw Error('Tailscale unavailable in loopback trials.');"]);
  const handler = 'const server = createServer(async (req, res) => {';
  patch('src/review-server.mjs',probe,[handler,handler+`
    if (!remote) witness('local');
    else {
      const {remoteAddress,localAddress} = req.socket;
      const host = remoteAddress === localAddress && localAddress === remote.host;
      const local = host && localAddress === '127.0.0.1';
      const tail = host && localAddress.startsWith('100.') && Number(localAddress.split('.')[1]) >= 64 &&
        Number(localAddress.split('.')[1]) < 128;
      if (!${tailscale?'tail':'local'}) {
        witness('unexpected');
        return res.writeHead(403).end();
      }
      witness(local?'loopback':'same-host');
      const route = req.url.split('?')[0];
      res.once('finish',()=>{
        if (req.method === 'POST') {
          if (route === '/api/remote/pair' && res.statusCode === 200) witness('paired');
          if (route === '/api/studio' || route.startsWith('/api/review/')) {
            if (res.statusCode === 401) witness('expired');
            if (res.statusCode === 403) witness('forbidden');
            if (res.statusCode === 409) witness('conflict');
            if (res.statusCode === 200) witness('saved');
          }
        }
        if (route.startsWith('/review-media/') && req.headers.range && res.statusCode === 206) witness('range');
      });
    }
  `]);
  // Fail at dispatch even if the application catches the error. A regression
  // in the admission checks must never launch a real production worker.
  patch('src/studio-jobs.mjs',probe+`
    function rejectDispatch() {
      witness('job');
      throw Error('Unexpected job dispatch.');
    }
  `,
    ['  validate(op);',"  witness('request'); validate(op);"],
    ['const pid = send(','const pid = rejectDispatch(']);
  patch('src/ffmpeg-pipe.mjs','',["const detached = process.platform !== 'win32';","const detached = false;"]);
  return {file:join(dir,entry),trace};
}

function evidence(trace,name,runner,version,runnerPid) {
  const {runtime,executable} = runner;
  const rows=readFileSync(trace,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  const count=event=>rows.filter(row=>row.event===event).length;
  const {pid,parent}=rows[0];
  assert.ok(Number.isSafeInteger(pid) && pid>0);
  assert.equal(runtime==='bun'?pid:parent,runnerPid);
  for (const {event,...observed} of rows) assert.deepEqual(observed,{runtime,version,executable,pid,parent});
  assert.equal(count('test'),1);
  assert.equal(count('unexpected'),0);
  if (name==='studio-pairings') {
    assert.ok(count('local')>0);
    assert.equal(count('loopback')+count('same-host'),0);
  } else {
    const sameHost=Object.hasOwn(tailnet,name);
    assert.equal(count(sameHost?'loopback':'same-host'),0);
    assert.ok(count(sameHost?'same-host':'loopback')>0);
    assert.ok(count('paired')>0);
  }
  if (name==='studio-remote-admission') {
    assert.ok(count('range')>0 && count('forbidden')>=2 && count('expired')>0);
    assert.equal(count('saved'),1);
  }
  if (name==='studio-remote') {
    assert.ok(count('range')>=2 && count('forbidden')>0 && count('expired')>=2);
  }
  if (name==='studio-remote-admission' || name==='studio-remote') assert.ok(count('request')>0);
  let recovery;
  assert.equal(count('job'),0);
  if (name==='studio-session-recovery') {
    assert.equal(count('paired'),8);
    recovery={expired:count('expired'),forbidden:count('forbidden'),conflicts:count('conflict'),saved:count('saved')};
    assert.deepEqual(recovery,{expired:4,forbidden:1,conflicts:1,saved:2});
  }
  return {jobAdmissions:count('job'),recovery};
}

export async function checkRemote(cwd,runners,stage,tailscale) {
  const versions=await runtimeVersions(runners);
  stage('10-L browser fixtures');
  const suites=tailscale?{...loopback,...tailnet}:loopback;
  const source=snapshot(cwd,suites), tests={};
  let recovery,jobAdmissions=0;
  for (const [name,expected] of Object.entries(suites)) {
    let reference;
    for (const runner of runners) {
      const {runtime,run}=runner;
      stage('10-L '+runtime+' '+name);
      const sameHost=Object.hasOwn(tailnet,name);
      const {file,trace}=instrument(source,cwd,name,sameHost);
      const settings=sameHost?{FOLIO_TAILSCALE_TEST:'1'}:{};
      if (process.env.FOLIO_BROWSER) {
        assert.ok(isAbsolute(process.env.FOLIO_BROWSER));
        settings.FOLIO_BROWSER=realpathSync(process.env.FOLIO_BROWSER);
      }
      const bun=runtime==='bun';
      const flags=bun?['test','--timeout','60000']:['--test','--test-reporter=tap'];
      const result=await run([...flags,file],settings,{timeout:120000});
      const names=passed(result,expected,bun);
      reference ??= names;
      assert.deepEqual(names,reference);
      tests[name]=names.length;
      stage('10-L '+runtime+' '+name+' evidence');
      const observed=evidence(trace,name,runner,versions[runtime],result.pid);
      jobAdmissions+=observed.jobAdmissions;
      if (observed.recovery) {
        recovery ??= observed.recovery;
        assert.deepEqual(observed.recovery,recovery);
      }
    }
  }
  assert.ok(recovery);
  return {...versions,scope:tailscale?'same-host':'loopback',tests,recovery,jobAdmissions};
}
