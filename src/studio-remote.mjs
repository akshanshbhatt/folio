// The host chooses a project and opts in for this server process only. Never
// infer a trusted interface from a 100.x address or a forwarded HTTP header.
import {execFile} from 'node:child_process';
import {randomBytes, randomInt} from 'node:crypto';
import {isIPv4} from 'node:net';
import {networkInterfaces} from 'node:os';
import {promisify} from 'node:util';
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
  const peers = new Set([host]);
  for (const peer of Object.values(status.Peer ?? {})) {
    for (const ip of peer.TailscaleIPs ?? []) if (tailIP(ip)) peers.add(ip);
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

// The one-time code is never a URL parameter or a cookie. The browser gets
// a separate opaque session, confined to the address that paired it.
export function pairing(port, now = Date.now) {
  const cookie = 'folio_session_' + port;
  const sessions = new Map();
  let code, expires, attempts;
  function renew() {
    code = Array.from({length:12}, () => alphabet[randomInt(alphabet.length)]).join('');
    expires = now() + codeLifetime;
    attempts = 0;
  }
  function expire() {
    if (now() >= expires) code = null;
    for (const [id,session] of sessions) if (now() >= session.until) sessions.delete(id);
  }
  function lookup(req) {
    expire();
    const id = req.headers.cookie?.split(/;\s*/).find(part => part.startsWith(cookie+'='))?.slice(cookie.length+1);
    return sessions.get(id)?.address === req.socket.remoteAddress ? id : null;
  }
  function set(res, id, seconds) {
    res.setHeader('Set-Cookie', cookie+'='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds);
  }
  renew();
  return {
    renew,
    status(showCode) {
      expire();
      const active = showCode && code ? {code:code.match(/.{4}/g).join('-'), expiresAt:new Date(expires).toISOString()} : {};
      return {devices:sessions.size,...active};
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
      code = null;
      sessions.delete(lookup(req));
      if (sessions.size >= 16) sessions.delete(sessions.keys().next().value);
      const id = randomBytes(32).toString('base64url');
      sessions.set(id,{address:req.socket.remoteAddress,until:now()+sessionLifetime});
      set(res,id,sessionLifetime/1000);
    },
    authorized:req => Boolean(lookup(req)),
    logout(req,res) {
      sessions.delete(lookup(req));
      set(res,'',0);
    },
    revoke() {
      sessions.clear();
      code = null;
    },
  };
}

export function remoteAccess(port, createServer) {
  let state, busy = false, stopped = false;
  function info(showCode = false) {
    return state ? {local:true,enabled:true,url:'http://'+state.host+':'+port+'/studio/',...state.auth.status(showCode)}
      : {local:true,enabled:false};
  }
  function off() {
    if (!state) return;
    const {auth,server,check} = state;
    state = null;
    clearInterval(check);
    auth.revoke();
    server.close();
    server.closeAllConnections();
  }
  async function enable() {
    const {host,peers} = await discover();
    if (stopped) throw new ReviewError('Studio has stopped.');
    const auth = pairing(port);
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
      if (current?.host !== host) off();
      else next.peers = current.peers;
    },30_000);
    next.check.unref();
  }
  return {
    info,
    async change(operation) {
      if (stopped || busy) throw new ReviewError('Remote access is changing. Try again.',409);
      busy = true;
      try {
        if (operation === 'disable') off();
        else if (operation === 'enable') {
          if (!state) await enable();
        } else if (operation === 'pair' && state) state.auth.renew();
        else throw new ReviewError('Enable Tailscale before requesting a pairing code.');
        return info(true);
      } finally { busy = false; }
    },
    close() { stopped = true; off(); },
  };
}
