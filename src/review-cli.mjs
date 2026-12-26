/**
 * CLI entry point for `folio review <subcommand>`.
 */
import {parseArgs} from 'node:util';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {exists, json} from './common.mjs';
import {watchOutputFiles} from './export-files.mjs';
import {ReviewStore} from './review-engine.mjs';
import {startReviewServer} from './review-server.mjs';

const HELP = `folio review serve [--port 8765] [--store DIR] [--open]
folio review register --bundle BUNDLE_DIR [--project ID] [--title TITLE] [--version v1] [--notes TEXT] [--store DIR]
folio review register --project ID [--title TITLE] --root DIR --version v1 --video FILE [--manifest FILE] [--notes TEXT] [--store DIR]
folio review stream --project ID [--version v1] [--store DIR]
folio review list [--store DIR]
folio review inbox [--project ID] [--store DIR]
folio review comment --project ID --json '{...}|@file.json' [--store DIR]
folio review submit --project ID --round round-001 [--note TEXT] [--store DIR]
folio review start --project ID --round round-001 [--agent NAME] [--store DIR]
folio review address --project ID --round round-001 --comment c001 --version v2 --reply TEXT [--files a,b] [--agent NAME] [--store DIR]
folio review decide --project ID --round round-001 --comment c001 --decision approved|reopened [--note TEXT] [--store DIR]
folio review watch [--project ID] [--interval 1.5] [--timeout 0] [--store DIR]

Use --project ID with inbox or watch to read one project's queue.
Omit it to check all registered projects.

See docs/interactive-review.md for the full review-and-revision workflow.`;

export function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const failed = () => console.error(`Could not launch a browser. Open ${url} manually.`);
  try {
    spawn(cmd, args, {detached: true, stdio: 'ignore'}).on('error', failed).unref();
  } catch { failed(); }
}

export async function reviewCli(argv) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h' || sub === 'help') {
    console.log(HELP);
    return;
  }

  const {values: o} = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      port: {type: 'string', default: '8765'},
      store: {type: 'string'},
      open: {type: 'boolean', default: false},
      bundle: {type: 'string'},
      project: {type: 'string'},
      title: {type: 'string'},
      root: {type: 'string'},
      version: {type: 'string'},
      video: {type: 'string'},
      manifest: {type: 'string'},
      notes: {type: 'string', default: ''},
      note: {type: 'string', default: ''},
      json: {type: 'string'},
      round: {type: 'string'},
      comment: {type: 'string'},
      reply: {type: 'string'},
      files: {type: 'string', default: ''},
      agent: {type: 'string', default: 'Agent'},
      decision: {type: 'string'},
      interval: {type: 'string', default: '1.5'},
      timeout: {type: 'string', default: '0'},
      help: {type: 'boolean', short: 'h'},
    },
  });

  if (o.help) { console.log(HELP); return; }
  if ((sub === 'watch' || sub === 'inbox') && o.project !== undefined && !o.project.trim()) {
    throw Error('Supply a non-empty --project ID or omit --project to check all projects.');
  }
  const store = new ReviewStore(o.store || null);

  if (sub === 'serve') {
    const port = Number(o.port || 8765);
    const srv = await startReviewServer({storeDir: store.storeDir, port});
    console.log(`Folio Review Desk: ${srv.url}`);
    console.log(`Store: ${store.storeDir}`);
    if (o.open) openBrowser(srv.url);
    await new Promise(resolveExit => {
      const stop = () => srv.server.close(() => resolveExit());
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return;
  }

  if (sub === 'stream') {
    const {prepareStream} = await import('./review-stream.mjs');
    console.log(JSON.stringify(await prepareStream(store, o.project, o.version), null, 2));
    return;
  }

  if (sub === 'list') {
    console.log(JSON.stringify(store.listProjects(), null, 2));
    return;
  }

  if (sub === 'register') {
    if (o.bundle) {
      const res = await store.registerCut(o);
      console.log(JSON.stringify({ok: true, project_id: res.project_id, version: res.version, duration_sec: res.manifest.render.duration_sec}, null, 2));
      return;
    }
    if (!o.project || !o.root || !o.version || !o.video) {
      throw Error('Supply either --bundle PATH, or --project ID --root DIR --version v1 --video FILE');
    }
    // Resolve relative paths like --video. Keep accepting earlier commands
    // that supplied the path from the caller's working directory.
    const manifestPath = o.manifest && resolve(o.root, o.manifest);
    const source = manifestPath && (exists(manifestPath) ? manifestPath : resolve(o.manifest));
    const files = watchOutputFiles('registration');
    if (source) files.add(source);
    const manifest = source ? json(source) : null;
    const res = await store.registerCut({
      project: o.project,
      title: o.title,
      root: o.root,
      version: o.version,
      video: o.video,
      manifest,
      notes: o.notes || '',
    }, {checkCurrent:files.check});
    console.log(JSON.stringify({ok: true, project_id: res.project_id, version: res.version, duration_sec: res.manifest.render.duration_sec}, null, 2));
    return;
  }

  if (sub === 'comment') {
    if (!o.project || !o.json) throw Error('Supply --project ID --json JSON|@file.json');
    const payload = o.json.startsWith('@') ? json(resolve(o.json.slice(1))) : JSON.parse(o.json);
    const res = await store.upsertComment(o.project, payload);
    console.log(JSON.stringify({ok: true, round_id: res.round.round_id, comment_id: res.comment.comment_id}, null, 2));
    return;
  }

  const update = task => store.withProjectLock(o.project, task);
  if (sub === 'submit') {
    if (!o.project || !o.round) throw Error('Supply --project ID --round round-001');
    console.log(JSON.stringify(await update(() => store.submitRound(o.project, o.round, o.note || '')), null, 2));
    return;
  }

  if (sub === 'start') {
    if (!o.project || !o.round) throw Error('Supply --project ID --round round-001');
    const res = await update(() => store.startRoundWork(o.project, o.round, o.agent || 'Agent'));
    console.log(JSON.stringify({ok: true, round_id: res.round.round_id, status: res.round.status}, null, 2));
    return;
  }

  if (sub === 'address') {
    if (!o.project || !o.round || !o.comment || !o.version || !o.reply) {
      throw Error('Supply --project --round --comment --version --reply');
    }
    const files = o.files ? o.files.split(',').map(s => s.trim()).filter(Boolean) : [];
    const res = await update(() => store.markCommentAddressed(o.project, o.round, o.comment, o.reply, o.version, files, o.agent || 'Agent'));
    console.log(JSON.stringify({ok: true, comment_id: res.comment.comment_id, round_status: res.round.status}, null, 2));
    return;
  }

  if (sub === 'decide') {
    if (!o.project || !o.round || !o.comment || !o.decision) {
      throw Error('Supply --project --round --comment --decision approved|reopened');
    }
    const res = await update(() => store.ownerDecideComment(o.project, o.round, o.comment, o.decision, o.note || ''));
    console.log(JSON.stringify({ok: true, comment_id: res.comment.comment_id, status: res.comment.status, round_status: res.round.status}, null, 2));
    return;
  }

  if (sub === 'inbox') {
    const pending = store.pendingReviews(o.project);
    console.log(JSON.stringify({pending}, null, 2));
    return;
  }

  if (sub === 'watch') {
    const intervalMs = Number(o.interval) * 1000;
    const timeoutMs = Number(o.timeout) * 1000;
    if (!Number.isFinite(intervalMs) || intervalMs <= 0 || intervalMs > 2 ** 31 - 1) throw Error('Use a positive --interval in seconds.');
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw Error('Use a non-negative --timeout in seconds.');
    const deadline = timeoutMs ? Date.now() + timeoutMs : Infinity;
    try {
      for (;;) {
        store.touchWatcherHeartbeat(process.pid, o.project, intervalMs);
        const submission = store.pendingReviews(o.project).find(r => r.status === 'submitted');
        if (submission) {
          console.log(JSON.stringify({event: 'round_submitted', ...submission}, null, 2));
          return;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          console.log(JSON.stringify({event: 'timeout'}));
          return;
        }
        await new Promise(r => setTimeout(r, Math.min(remaining, Math.max(200, intervalMs))));
      }
    } finally {
      store.clearWatcherHeartbeat();
    }
  }

  throw Error(`Unknown folio review subcommand: ${sub}`);
}
