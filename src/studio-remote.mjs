// The host chooses a project and opts in for this server process only. Never
// infer a trusted interface from a 100.x address or a forwarded HTTP header.
import {execFile} from 'node:child_process';
import {createHash, randomBytes, randomInt} from 'node:crypto';
import {isIPv4} from 'node:net';
import {networkInterfaces} from 'node:os';
import {promisify} from 'node:util';
import {pairingStore} from './studio-pairings.mjs';
import {ReviewError} from './review-engine.mjs';

const run = promisify(execFile);
const codeLifetime = 10 * 60_000;
const sessionLifetime = 24 * 60 * 60_000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function tailIP(ip) {
  if (!isIPv4(ip)) return false;
  const [a,b] = ip.split('.').map(Number);
  return a === 100 && b >= 64 && b < 128;
}

export function tailnet(status, interfaces) {
  const host = status?.Self?.TailscaleIPs?.find(tailIP);
  if (status?.BackendState !== 'Running' || !status.Self?.Online || !host ||
      !Object.values(interfaces).flat().some(entry => entry?.address === host && !entry.internal)) {
    throw new ReviewError('Connect Tailscale on this computer first. Studio needs its active IPv4 address.');
  }
  // Only direct Tailscale device addresses, never a routed LAN or exit node's subnets.
  const peers = new Map([[host, {id:status.Self.ID,name:status.Self.HostName}]]);
  for (const peer of Object.values(status.Peer ?? {})) {
    for (const ip of peer.TailscaleIPs ?? []) if (tailIP(ip)) {
      peers.set(ip,{id:peer.ID,name:peer.HostName});
    }
  }
  return {host, peers};
}

async function discover() {
  let status;
  try {
    const {stdout} = await run('tailscale',['status','--json'],{timeout:5000,maxBuffer:8_000_000});
    status = JSON.parse(stdout);
  } catch {
    throw new ReviewError('Cannot read Tailscale status. Check that the Tailscale app is connected and its CLI is on Studio’s PATH.');
  }
  return tailnet(status, networkInterfaces());
}

// The browser keeps the only copy of its random credential. Public revocation
// IDs are independent of both the credential and its stored digest.
const hash = value => createHash('sha256').update(value).digest('hex');
const rememberedSeconds = 365 * 86400;
function describe({id,address,name,createdAt,remembered}) {
  return {id,address,name,createdAt,remembered};
}

function browserName(host, ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return host ? host.slice(0,100)+' · '+browser : browser;
}

export function pairing(port, now = Date.now, {store, identity} = {}) {
  const cookie = 'folio_session_' + port + (store ? '_' + store.scope.slice(0,16) : '');
  const sessions = new Map((store?.read() ?? []).map(entry => [entry.hash,entry]));
  const active = new Map();
  const refreshed = new Map();
  let code, expires, attempts, remember = false;
  function renew(keep = false) {
    code = Array.from({length:12}, () => alphabet[randomInt(alphabet.length)]).join('');
    expires = now() + codeLifetime;
    attempts = 0;
    remember = keep === true;
  }
  function drop(entry) {
    sessions.delete(entry.hash);
    refreshed.delete(entry.id);
    for (const res of active.get(entry.id) ?? []) res.destroy();
    active.delete(entry.id);
  }
  function replace(previous, next) {
    // Do not report successful pairing or revocation before it is durable.
    if (previous?.remembered || next?.remembered) {
      const saved = [...sessions.values()].filter(s => s.remembered && s !== previous);
      if (next?.remembered) saved.push(next);
      store.write(saved);
    }
    if (previous) drop(previous);
    if (next) sessions.set(next.hash,next);
  }
  function expire() {
    if (now() >= expires) code = null;
    for (const entry of sessions.values()) if (!entry.remembered && now() >= entry.until) drop(entry);
  }
  function set(res, value, seconds) {
    res.setHeader('Set-Cookie', cookie+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds);
  }
  function lookup(req, res) {
    expire();
    const value = req.headers.cookie?.split(/;\s*/).find(part => part.startsWith(cookie+'='))?.slice(cookie.length+1);
    if (!value) return;
    const entry = sessions.get(hash(value));
    if (!entry || entry.address !== req.socket.remoteAddress) return;
    const device = identity?.(entry.address);
    if (entry.remembered && (device?.hostId !== entry.hostId || device?.peerId !== entry.peerId)) return;
    // Browsers cap cookie lifetimes. Renew a remembered cookie on use, at
    // most once a day, without extending temporary sessions or writing files.
    if (res && entry.remembered && (refreshed.get(entry.id) ?? 0) <= now()) {
      set(res,value,rememberedSeconds);
      refreshed.set(entry.id,now()+sessionLifetime);
    }
    return entry;
  }
  renew();
  return {
    renew,
    status(showCode) {
      expire();
      if (!showCode) return {devices:sessions.size};
      const pairings = [...sessions.values()].map(describe);
      const details = code ? {code:code.match(/.{4}/g).join('-'), expiresAt:new Date(expires).toISOString()} : {};
      return {devices:sessions.size,pairings,remember:!!code && remember,...details};
    },
    pair(req,res,value) {
      expire();
      if (!code) throw new ReviewError('Request a new code from Remote access on the host.',401);
      if (typeof value !== 'string' || value.toUpperCase().replace(/[\s-]/g,'') !== code) {
        if (++attempts >= 8) {
          code = null;
          throw new ReviewError('Too many attempts. Request a new code on the host.',429);
        }
        throw new ReviewError('That code did not match. Check the code on the host.',401);
      }
      const previous = lookup(req);
      if (!previous && sessions.size >= 16) throw new ReviewError('Revoke an old browser on the host before pairing another.',409);
      const address = req.socket.remoteAddress;
      const {hostId,peerId,name} = identity?.(address) ?? {};
      if (remember && (!store || !hostId || !peerId)) {
        throw new ReviewError('Cannot identify this Tailscale device. Reconnect or request a 24-hour code.',403);
      }
      const secret = randomBytes(32).toString('base64url');
      const entry = {hash:hash(secret),id:randomBytes(16).toString('hex'),address,
        name:browserName(name,req.headers['user-agent']),createdAt:new Date(now()).toISOString(),remembered:remember,
        ...(remember ? {hostId,peerId} : {until:now()+sessionLifetime})};
      replace(previous,entry);
      code = null;
      set(res,secret,remember ? rememberedSeconds : sessionLifetime/1000);
    },
    // Track in-flight responses so a revoke also interrupts long media reads.
    accept(req,res) {
      const entry = lookup(req,res);
      if (!entry) return;
      const responses = active.get(entry.id) ?? new Set();
      active.set(entry.id,responses);
      responses.add(res);
      res.once('close',() => responses.delete(res));
      return {remembered:entry.remembered};
    },
    authorized:req => Boolean(lookup(req)),
    logout(req,res) {
      const entry = lookup(req);
      if (entry) replace(entry);
      set(res,'',0);
    },
    revoke(id) {
      const entry = [...sessions.values()].find(s => s.id === id);
      if (!entry) throw new ReviewError('This browser is no longer paired.',404);
      replace(entry);
    },
    close() {
      for (const entry of sessions.values()) drop(entry);
      code = null;
    },
  };
}

export function remoteAccess(port, createServer, root, pairingDir) {
  const store = pairingStore(root,port,pairingDir);
  let state, busy = false, stopped = false;
  function identity(address) {
    const node = state?.peers.get(address);
    return {hostId:state?.peers.get(state.host)?.id,peerId:node?.id,name:node?.name};
  }
  function info(showCode = false) {
    return state ? {local:true,enabled:true,url:'http://'+state.host+':'+port+'/studio/',...state.auth.status(showCode)}
      : {local:true,enabled:false,...(showCode ? {pairings:store.read().map(describe)} : {})};
  }
  function off() {
    if (!state) return;
    const {auth,server,check} = state;
    state = null;
    clearInterval(check);
    auth.close();
    server.close();
    server.closeAllConnections();
  }
  async function enable() {
    const {host,peers} = await discover();
    if (stopped) throw new ReviewError('Studio has stopped.');
    const auth = pairing(port, Date.now, {store,identity});
    const next = {host,peers,auth};
    const server = createServer(next);
    try {
      await new Promise((resolve,reject) => {
        server.once('error',reject);
        server.listen(port,host,resolve);
      });
    } catch {
      throw new ReviewError('Could not listen on the Tailscale address. Check the connection or try another Studio port.');
    }
    state = next;
    next.server = server;
    if (stopped) return off();
    // Retire stale listeners on logout, disconnection or address change.
    next.check = setInterval(async () => {
      const current = await discover().catch(() => null);
      if (state !== next) return;
      if (current?.host !== host || current.peers.get(host)?.id !== peers.get(host)?.id) off();
      else next.peers = current.peers;
    },30_000);
    next.check.unref();
  }
  return {
    info,
    async change(operation, {remember, id} = {}) {
      if (stopped || busy) throw new ReviewError('Remote access is changing. Try again.',409);
      busy = true;
      try {
        if (operation === 'disable') off();
        else if (operation === 'enable') {
          if (!state) await enable();
        } else if (operation === 'pair' && state) state.auth.renew(remember);
        else if (operation === 'revoke') (state?.auth ?? pairing(port, Date.now, {store,identity})).revoke(id);
        else throw new ReviewError('Enable Tailscale before requesting a pairing code.');
        return info(true);
      } finally { busy = false; }
    },
    close() { stopped = true; off(); },
  };
}
