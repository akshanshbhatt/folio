import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pairingStore} from '../src/studio-pairings.mjs';
import {pairing} from '../src/studio-remote.mjs';
import {initStudio} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(),'folio-credentials-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const {root} = initStudio(join(temp,'project'));
  const dir = join(temp,'private');
  const device = {hostId:'desktop-id',peerId:'laptop-id',name:'Laptop'};
  const req = {headers:{'user-agent':'Safari/605'},socket:{remoteAddress:'100.64.1.9'}};
  let now = 0;
  function open(port=8000) {
    const store = pairingStore(root,port,dir);
    return pairing(port,()=>now,{store,identity:()=>device});
  }
  function issue(auth,remember = true) {
    auth.renew(remember);
    const {code} = auth.status(true);
    let header;
    auth.pair(req,{setHeader(_,value){header=value;}},code);
    req.headers.cookie = header.split(';')[0];
    return {header,code};
  }
  return {root,dir,device,req,open,issue,days:n=>{now+=86400000*n;}};
}

test('remembered credentials survive a restart and renew only for the original Tailscale device', t=>{
  const {open,issue,req,days,device,dir} = fixture(t);
  let auth = open();
  assert.ok(!existsSync(dir));
  const {header,code} = issue(auth);
  assert.match(header,/HttpOnly; SameSite=Strict; Max-Age=31536000/);
  const file = join(dir,readdirSync(dir)[0]);
  const raw = readFileSync(file,'utf8');
  assert.ok(!raw.includes(code) && !raw.includes(req.headers.cookie.split('=')[1]));
  if (process.getuid) {
    assert.equal(statSync(dir).mode & 0o777,0o700);
    assert.equal(statSync(file).mode & 0o777,0o600);
  }
  const result = auth.status(true);
  assert.equal(result.remember,false);
  assert.equal(result.pairings[0].name,'Laptop · Safari');
  assert.equal(result.pairings[0].hash,undefined);
  assert.ok(!JSON.stringify(result).includes(device.peerId));
  auth.close();
  days(30);
  auth = open();
  assert.equal(auth.authorized(req),true);
  for (const field of ['hostId','peerId']) {
    const original = device[field];
    device[field] = 'different';
    assert.equal(auth.authorized(req),false);
    delete device[field];
    assert.equal(auth.authorized(req),false);
    device[field] = original;
  }
  assert.equal(auth.authorized({...req,socket:{remoteAddress:'100.64.1.10'}}),false);
  const media = new EventEmitter();
  let updates = 0, interrupted = false;
  media.setHeader = (_,value)=>{ assert.equal(value,header); updates++; };
  media.destroy = ()=>{ interrupted = true; };
  // A delayed POST could otherwise overwrite a newer pairing on refusal.
  assert.ok(auth.accept({...req,method:'POST'},media));
  assert.equal(updates,0);
  const grant = auth.accept(req,media);
  assert.equal(grant.remembered,true);
  assert.ok(grant.token);
  assert.equal(updates,1);
  days(350);
  assert.deepEqual(auth.accept(req,media),grant);
  assert.equal(updates,2);
  assert.equal(readFileSync(file,'utf8'),raw);
  auth.revoke(result.pairings[0].id);
  assert.ok(interrupted);
  assert.equal(open().authorized(req),false);
  assert.ok(!existsSync(file));
});

test('temporary pairings stay in memory, and permanent grants cannot follow a different project or port', t=>{
  const {open,issue,req,dir,root,device} = fixture(t);
  const auth = open();
  const {header} = issue(auth,false);
  assert.match(header,/Max-Age=86400/);
  assert.ok(!existsSync(dir));
  assert.equal(open().authorized(req),false);
  delete device.peerId;
  assert.throws(()=>issue(auth),/identify/);
  assert.ok(!existsSync(dir));
  device.peerId = 'new-id';
  issue(auth);
  assert.equal(open(8001).status(true).devices,0);
  renameSync(root,root+'-previous');
  mkdirSync(root);
  assert.equal(open().status(true).devices,0);
  assert.equal(auth.authorized(req),false);
  assert.throws(()=>issue(auth),/project folder changed/);
});

test('a saved browser can be revoked locally with Tailscale disabled', async t=>{
  const {open,issue,req,dir,root} = fixture(t);
  const {url,port,token,server} = await startStudioServer(root,0,{pairingDir:dir});
  t.after(()=>new Promise(done=>server.close(done)));
  const auth = open(port);
  issue(auth);
  auth.close();
  const headers = {'X-Folio-Token':token,origin:new URL(url).origin};
  const state = await (await fetch(new URL('/api/remote',url),{headers})).json();
  assert.equal(state.enabled,false);
  const [{id}] = state.pairings;
  const revoke = id => fetch(new URL('/api/studio',url),{method:'POST',headers,
    body:JSON.stringify({action:'remote-access',operation:'revoke',id})});
  assert.equal((await revoke()).status,404);
  assert.equal(open(port).authorized(req),true);
  assert.deepEqual((await (await revoke(id)).json()).pairings,[]);
  assert.equal(open(port).authorized(req),false);
});

test('insecure, unreadable or redirected pairing storage fails closed without granting access', t=>{
  const {open,issue,req,dir,root} = fixture(t);
  const auth = open();
  symlinkSync(root,dir,'dir');
  assert.throws(()=>issue(auth),/private Studio/);
  assert.equal(auth.status(true).devices,0);
  assert.equal(req.headers.cookie,undefined);
  rmSync(dir);
  issue(auth);
  const file = join(dir,readdirSync(dir)[0]);
  if (process.getuid) {
    chmodSync(file,0o644);
    assert.throws(open,/private Studio/);
    chmodSync(file,0o600);
  }
  renameSync(file,file+'.original');
  symlinkSync(file+'.original',file);
  assert.throws(open,/private Studio/);
  assert.throws(()=>auth.revoke(auth.status(true).pairings[0].id),/private Studio/);
  assert.equal(auth.status(true).devices,1);
  rmSync(file);
  writeFileSync(file,'{"schema":1}',{mode:0o600});
  assert.throws(open,/private Studio/);
});

test('10-L · older grants and a reused folder identifier need a fresh owner code', t=>{
  const {open,issue,req,dir,root} = fixture(t);
  let auth = open();
  issue(auth);
  auth.close();
  const file = join(dir,readdirSync(dir)[0]);
  // Simulate a pre-upgrade record, then the same storage key on a
  // replacement volume or after the filesystem reuses an inode.
  for (const project of [undefined,'a'.repeat(64)]) {
    const saved = JSON.parse(readFileSync(file,'utf8'));
    saved.browsers[0].project = project;
    writeFileSync(file,JSON.stringify(saved));
    auth = open();
    assert.equal(auth.authorized(req),false);
    assert.equal(auth.status(false).devices,0);
    const [prior] = auth.status(true).pairings;
    assert.equal(prior.needsPairing,true);
    assert.equal(prior.project,undefined);
    const old = req.headers.cookie;
    issue(auth);
    assert.equal(auth.status(true).pairings.length,1);
    assert.ok(auth.status(true).pairings[0].id !== prior.id);
    auth.close();
    auth = open();
    assert.equal(auth.authorized(req),true);
    assert.equal(auth.authorized({...req,headers:{cookie:old}}),false);
    auth.close();
  }
  const saved = JSON.parse(readFileSync(file,'utf8'));
  assert.ok(saved.browsers[0].project === pairingStore(root,8000,dir).scope);
  delete saved.browsers[0].project;
  writeFileSync(file,JSON.stringify(saved));
  auth = open();
  auth.revoke(auth.status(true).pairings[0].id);
  assert.equal(existsSync(file),false);
  assert.equal(open().authorized(req),false);
});

test('full capacity never silently displaces a trusted browser', t=>{
  const {open,issue,req} = fixture(t);
  const auth = open();
  issue(auth);
  const first = req.headers.cookie;
  for (let i=1;i<16;i++) {
    delete req.headers.cookie;
    issue(auth,false);
  }
  delete req.headers.cookie;
  assert.throws(()=>issue(auth,false),/Revoke/);
  req.headers.cookie = first;
  assert.ok(auth.authorized(req));
  assert.ok(open().authorized(req));
});
