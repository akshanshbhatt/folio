/**
 * Studio and Review Desk use loopback by default. Studio can opt in to a
 * second Tailscale listener with browser pairing, separate CSRF credentials,
 * and HTTP 206 Partial Content byte-range video streaming.
 */
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {createReadStream, statSync} from 'node:fs';
import {basename, extname, join} from 'node:path';
import {URL} from 'node:url';
import {ROOT} from './common.mjs';
import {ReviewError, ReviewStore} from './review-engine.mjs';

const UI_DIR = join(ROOT, 'src', 'review-ui');
const BRAND_DIR = join(ROOT, 'assets', 'brand');
const BRAND_FILES = new Set(['folio-header.svg', 'folio-mark.svg', 'folio-wordmark.svg']);
const FAVICON = join(BRAND_DIR, 'favicon.svg');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.vtt': 'text/vtt; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function setSecurityHeaders(res, contentType, contentLength = null) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
  );
  if (contentLength !== null) res.setHeader('Content-Length', String(contentLength));
}

function sendJson(res, status, data, headOnly = false) {
  const buf = Buffer.from(JSON.stringify(data));
  res.statusCode = status;
  setSecurityHeaders(res, 'application/json; charset=utf-8', buf.length);
  if (headOnly) res.end();
  else res.end(buf);
}

function sendFile(req, res, filePath, allowRanges = false, downloadName = null) {
  const st = statSync(filePath);
  const total = st.size;
  const typ = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
  const rangeHdr = allowRanges ? req.headers.range : null;
  let start = 0;
  let end = total - 1;
  let partial = false;

  if (rangeHdr) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHdr);
    if (!m || (!m[1] && !m[2])) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }
    if (m[1]) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
    } else {
      start = Math.max(0, total - Number(m[2]));
    }
    if (start > end || start >= total) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }
    partial = true;
  }

  res.statusCode = partial ? 206 : 200;
  setSecurityHeaders(res, typ, Math.max(0, end - start + 1));
  if (filePath === FAVICON) {
    // Permit only the favicon's light/dark media query when opened as a document.
    res.setHeader('Content-Security-Policy',
      "default-src 'none'; style-src 'sha256-4d7GSii6DKlp2GZBo4nebXKk4x8vBmYSnWSH7AsXHlU='; frame-ancestors 'none'; base-uri 'none'");
  }
  if (downloadName) {
    const safe = downloadName.replace(/[^A-Za-z0-9._-]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
  }
  if (allowRanges) res.setHeader('Accept-Ranges', 'bytes');
  if (partial) res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  if (req.method === 'HEAD' || total === 0) {
    res.end();
    return;
  }
  const stream = createReadStream(filePath, {start, end});
  // Seeking abandons the previous range, sometimes many times per second.
  res.once('close', () => stream.destroy());
  stream.on('error', () => {
    if (res.headersSent) return res.destroy();
    res.removeHeader('Content-Range');
    sendJson(res, 500, {error: 'Could not read the media file.'});
  });
  stream.pipe(res);
}

async function readJsonBody(req, maxBytes = 4_000_000) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new ReviewError('Request payload too large.', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          rejectBody(new ReviewError('Expected a JSON object.', 400));
        } else {
          resolveBody(parsed);
        }
      } catch {
        rejectBody(new ReviewError('Invalid JSON payload.', 400));
      }
    });
    req.on('error', rejectBody);
  });
}

// No project data or write token reaches the pairing screen. API and media
// clients always get a JSON 401 rather than HTML when a session has expired.
async function authorize(remote, req, res, url) {
  const {auth,peers} = remote;
  const origin = req.headers.origin;
  if (!peers.has(req.socket.remoteAddress) ||
      ((origin || req.method === 'POST') && origin !== url.origin)) {
    throw new ReviewError('This device or origin is not allowed.',403);
  }
  if (req.method === 'POST' && url.pathname === '/api/remote/pair') {
    const body = await readJsonBody(req,512);
    auth.pair(req,res,body.code);
    sendJson(res,200,{paired:true});
    return false;
  }
  // Same-origin subrequests can include a Strict cookie that was withheld
  // from the initial navigation. Serve the pairing assets in either case.
  if (req.method === 'GET' && ['/pair.js','/pair.css'].includes(url.pathname)) {
    sendFile(req,res,join(ROOT,'src','studio-ui',url.pathname.slice(1)));
    return false;
  }
  const session = auth.accept(req,res);
  if (session) return session;
  if (req.method === 'GET' && ['/favicon.svg','/brand/folio-header.svg'].includes(url.pathname)) return true;
  const pages = ['/', '/review', '/studio', '/studio/', '/studio/index.html'];
  if (req.method === 'GET' && pages.includes(url.pathname)) {
    sendFile(req,res,join(ROOT,'src','studio-ui','pair.html'));
  } else sendJson(res,401,{error:'Pair this browser in Studio to continue.'},req.method === 'HEAD');
  return false;
}

export function createReviewServer({storeDir = null, studio = null, remote = null} = {}) {
  const store = new ReviewStore(storeDir,remote ? studio.owns : null);
  const localToken = randomBytes(24).toString('base64url');

  const server = createServer(async (req, res) => {
    let checkAccess;
    try {
      const host = req.headers.host || '';
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 8765;
      const suffix = port === 80 ? '' : ':' + port;
      const allowed = remote
        ? host === remote.host + suffix && req.socket.localAddress === remote.host
        : host === '127.0.0.1' + suffix || host === 'localhost' + suffix;
      if (!allowed) {
        return sendJson(res, 403, {error: remote ? 'Use the Studio Tailscale address.' : 'Loopback host required.'});
      }
      if (studio && (req.headers.forwarded || req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'])) {
        throw new ReviewError('Connect directly to Studio.',403);
      }
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.origin !== 'http://' + host) throw new ReviewError('Invalid request origin.',403);
      const session = remote && await authorize(remote,req,res,url);
      if (remote && !session) return;
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const isHead = req.method === 'HEAD';
      const token = remote ? session.token : localToken;
      if (remote && session.token && remote.auth.scope && req.method === 'GET' && parts[0] === 'api') {
        res.setHeader('X-Folio-Project',remote.auth.scope);
      }
      if (remote && session.token) checkAccess = () => {
        if (!remote.peers.has(req.socket.remoteAddress) || !remote.auth.authorized(req)) {
          throw new ReviewError('Pair this browser again.',401);
        }
      };
      const written = result => {
        // Submission may already have committed before a handoff yields.
        // Keep that revision visible without disclosing its contents.
        const revision = studio?.changed();
        checkAccess?.();
        if (studio) res.setHeader('X-Folio-Revision', revision);
        sendJson(res,200,result);
      };
      const staleToken = () => sendJson(res,403,{code:'STALE_TOKEN',error:'Reconnect to Studio before editing.'},isHead);

      if (req.method === 'POST') {
        const origin = req.headers.origin || '';
        if (remote && (!token || req.headers['x-folio-token'] !== token)) return staleToken();
        if ((origin && origin !== `http://${host}`) || req.headers['x-folio-token'] !== token) {
          return sendJson(res, 403, {error: 'Reload the local review desk before editing.'});
        }
        if (remote && url.pathname === '/api/remote/logout') {
          remote.auth.logout(req,res);
          return sendJson(res,200,{paired:false});
        }
        const body = await readJsonBody(req);
        checkAccess?.();
        if (studio && url.pathname === '/api/studio') {
          if (typeof body.action === 'string' && body.action.startsWith('agent-')) {
            if (remote) throw new ReviewError('Manage agent connections on the Studio host.',403);
            const data = await studio.agents.change(body);
            return body.action === 'agent-discover' ? sendJson(res,200,data) : written(data);
          }
          if (body.action === 'remote-access') {
            if (remote) {
              throw new ReviewError('Manage access from local Studio.',403);
            }
            return sendJson(res,200,await studio.access.change(body.operation,body));
          }
          return written(await studio.change(body, checkAccess));
        }
        if (parts.length === 4 && parts[0] === 'api' && parts[1] === 'review') {
          const [, , pid, op] = parts;
          if (remote && !['comment','delete-comment','submit','decide'].includes(op)) {
            throw new ReviewError('Agent actions are local only.',403);
          }
          if (op === 'comment') return written(await store.upsertComment(pid, body, checkAccess));
          const {round_id: rid, comment_id: cid, expected_updated_at: expected} = body;
          const updates = {
            'delete-comment': () => store.deleteDraftComment(pid, rid, cid, expected),
            submit: () => store.submitRound(pid, rid, body.summary_note, expected),
            decide: () => store.ownerDecideComment(pid, rid, cid, body.decision, body.note),
            start: () => store.startRoundWork(pid, rid, body.agent),
            address: () => store.markCommentAddressed(pid, rid, cid, body.reply, body.version, body.files_changed, body.agent),
          };
          if (Object.hasOwn(updates, op)) {
            const result = await store.withProjectLock(pid, updates[op], checkAccess);
            if (studio?.agents && op === 'submit') {
              // Submit has already committed. A failed dispatch must not make
              // the browser resubmit or lose the saved notes.
              try { await studio.agents.submit(pid,rid); }
              catch { result.handoffError = 'Notes saved. Check the handoff in Studio before retrying.'; }
            }
            return written(result);
          }
        }
        return sendJson(res, 404, {error: 'Unknown endpoint.'});
      }

      if (req.method === 'GET' || isHead) {
        if (url.pathname === '/favicon.svg' || url.pathname === '/favicon.ico') {
          return sendFile(req, res, FAVICON);
        }
        if (parts.length === 2 && parts[0] === 'brand' && BRAND_FILES.has(parts[1])) {
          return sendFile(req, res, join(BRAND_DIR, parts[1]));
        }
        if (studio && url.pathname === '/api/studio') {
          const access = remote ? {local:false,enabled:true,...(session.remembered ? {remembered:true} : {})} : studio.access.info();
          return sendJson(res, 200, {token,remote:access,revision:studio.revision(),data:studio.read(url.searchParams,!remote)}, isHead);
        }
        if (studio && url.pathname === '/api/studio/agents') {
          if (remote && (!token || req.headers['x-folio-token'] !== token)) return staleToken();
          if (req.headers['x-folio-token'] !== token) throw new ReviewError('Reload Studio.',403);
          return sendJson(res,200,studio.agents.view(url.searchParams.get('video'),!remote),isHead);
        }
        if (studio && url.pathname === '/api/studio/revision') {
          return sendJson(res,200,{revision:studio.revision(),
            ...(remote ? {token,remembered:!!session.remembered} : {})},isHead);
        }
        if (studio && url.pathname === '/api/remote') {
          if (remote || req.headers['x-folio-token'] !== token) {
            throw new ReviewError('Manage access from local Studio.',403);
          }
          return sendJson(res,200,studio.access.info(true),isHead);
        }
        if (studio && parts[0] === 'studio' && parts.length <= 2) {
          const name = parts[1] || 'index.html';
          if (name === 'DMSans.ttf') return sendFile(req, res, join(ROOT, 'assets', 'fonts', name));
          if (['index.html','studio.js','studio.css','agents.js','remote.js','live.js','scene-renderers.js','standouts.js','jobs.js','queue-drag.js','board.js','board.css','icons.js','camera.webp'].includes(name)) {
            return sendFile(req, res, join(ROOT, 'src', 'studio-ui', name));
          }
        }
        if (parts.length === 0 || (parts.length === 1 && parts[0] === 'review')) {
          return sendFile(req, res, join(UI_DIR, 'index.html'));
        }
        if (parts.length === 1 && ['review.css', 'review.js', 'marks.js', 'frames.js', 'intervals.js'].includes(parts[0])) {
          return sendFile(req, res, join(UI_DIR, parts[0]));
        }
        if (parts.length === 3 && parts[0] === 'api' && parts[1] === 'review' && parts[2] === 'projects') {
          return sendJson(res, 200, {projects: store.listProjects(), token, watcher: store.watcherStatus()}, isHead);
        }
        if (parts.length === 3 && parts[0] === 'api' && parts[1] === 'review') {
          const ver = url.searchParams.get('version') || null;
          const data = store.getState(parts[2],ver);
          if (studio?.agents) {
            const {enabled,jobs} = studio.agents.view(parts[2],!remote);
            data.handoff = {enabled,jobs:jobs.filter(j=>j.round).map(({round,status,step,message})=>({round,status,step,message}))};
          }
          return sendJson(res, 200, {...data, token, ...(studio ? {studio:true} : {})}, isHead);
        }
        // A player can request the next range or retry an old URL after a
        // different project takes this port, before the next revision poll.
        if (remote && ['review-media','studio-asset'].includes(parts[0])) {
          const scopes = url.searchParams.getAll('scope');
          if (!remote.auth.scope || scopes.length !== 1 || scopes[0] !== remote.auth.scope) {
            return sendJson(res,409,{error:'Check the project with the owner before loading this media.'},isHead);
          }
        }
        if (studio && parts.length === 2 && parts[0] === 'studio-asset') {
          const rel = url.searchParams.get('path') || '';
          const filePath = studio.asset(parts[1], rel);
          const downloadName = url.searchParams.get('download') === '1' ? basename(filePath) : null;
          return sendFile(req, res, filePath, true, downloadName);
        }
        if (parts.length === 2 && parts[0] === 'review-media') {
          const rel = url.searchParams.get('path') || '';
          const filePath = store.resolveMediaPath(parts[1], rel);
          return sendFile(req, res, filePath, true);
        }
      }
      return sendJson(res, 404, {error: 'Not found.'}, isHead);
    } catch (err) {
      if (res.destroyed || res.headersSent) return res.destroy();
      // A pending edit can fail after revocation. Its conflict details
      // belong only to a browser that still has access.
      try { checkAccess?.(); } catch (denied) { err = denied; }
      const code = err instanceof ReviewError ? err.statusCode : err instanceof URIError ? 400 : 500;
      sendJson(res,code,{error:remote && code >= 500 ? 'Check Studio on the host.' : err.message || 'Internal error.'});
    }
  });

  return {server, store, token:localToken};
}

export async function startReviewServer({storeDir = null, port = 8765, host = '127.0.0.1', studio = null} = {}) {
  const ctx = createReviewServer({storeDir, studio});
  await new Promise((resolveListen, rejectListen) => {
    ctx.server.once('error', rejectListen);
    ctx.server.listen(port, host, resolveListen);
  });
  const addr = ctx.server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {...ctx, port: actualPort, url: `http://${host}:${actualPort}/`};
}
