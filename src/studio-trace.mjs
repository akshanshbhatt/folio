import {randomUUID} from 'node:crypto';
import {closeSync, fstatSync, linkSync, lstatSync, openSync, realpathSync, unlinkSync, writeFileSync} from 'node:fs';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {performance} from 'node:perf_hooks';

const phases = new Set(['preparing','checking-cache','shots','drawing','assembling','encoding',
  'verifying','packaging','registering','copying','finalizing']);
const units = new Set(['frames','shots','files']);
const capabilities = ['frameCallback','playbackQuality','h264','aac'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const same = (a,b) => a && b && a.dev===b.dev && a.ino===b.ino && a.birthtimeNs===b.birthtimeNs;
const inspect = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});

function outside(folder,path) {
  const rel = relative(realpathSync.native(folder),path);
  return rel==='..' || rel.startsWith('..'+sep) || isAbsolute(rel);
}

// Pin an existing local directory before production. A path that appears
// during a delivery could be the new handoff itself. Never create or adopt it.
function destination({dir,root,delivery}) {
  if (!dir?.trim()) return;
  const requested = resolve(dir);
  const original = inspect(requested);
  if (!original?.isDirectory()) return;
  const folder = realpathSync.native(requested);
  // Match exportVerifiedFiles, including a missing component before '..'.
  const handoff = delivery && resolve(delivery);
  if (!outside(root,folder) || (handoff && inspect(handoff) && !outside(handoff,folder))) return;
  return data => {
    const current = () => same(original,inspect(requested)) && realpathSync.native(requested)===folder;
    if (!current()) return false;
    const temp = join(folder,'.folio-'+randomUUID()+'.tmp');
    const file = join(folder,'folio-'+data.id+'.json');
    const fd = openSync(temp,'wx',0o600);
    let owned;
    try {
      try {
        owned = fstatSync(fd,{bigint:true});
        writeFileSync(fd,JSON.stringify(data,null,2)+'\n');
      } finally { closeSync(fd); }
      if (!current() || !same(owned,inspect(temp))) return false;
      linkSync(temp,file); // Never replace a previous observation.
    } finally {
      try { if (same(owned,inspect(temp))) unlinkSync(temp); }
      catch { /* A private scratch file can outlive a failed cleanup. */ }
    }
    return current() && same(owned,inspect(file));
  };
}

async function localBrowser() {
  const {probeBrowser} = await import('./studio-trace-browser.mjs');
  return probeBrowser();
}

// One direct CLI invocation, one monotonic clock. Never serialize options,
// progress messages, provider responses, errors or the production result.
export async function traceProduction(spec, run, probe = localBrowser) {
  const {operation} = spec;
  const id = randomUUID(), spans = [], issues = new Set();
  let save, current, checked = false, assembled = false, bytes = null, frames = null;
  try { save = destination(spec); } catch { /* Report an unavailable sink below. */ }
  const start = performance.now();
  function endPhase(now) {
    if (current) current.durationMs = now - start - current.startMs;
    current = undefined;
  }
  function onProgress({phase,unit,completed,total}) {
    if (phase==='checking-cache') checked = true;
    if (phase==='assembling') assembled = true;
    if (phase!==current?.phase) {
      const now = performance.now();
      endPhase(now);
      if (!phases.has(phase)) return issues.add('unknown-phase');
      if (spans.length>=256) return issues.add('span-limit');
      current = {id:spans.length+1,parent:id,phase,startMs:now-start};
      spans.push(current);
    }
    if (current && units.has(unit) && count(completed) && count(total) && completed<=total)
      Object.assign(current,{unit,completed,total});
  }
  function onMetrics(film) {
    if (count(film.bytes) && count(film.frames)) ({bytes,frames} = film);
  }
  const response = {};
  try { response.result = await run({onProgress,onMetrics}); }
  catch (error) { response.error = error; }
  const end = performance.now();
  endPhase(end);
  const success = !('error' in response);
  if (success && (bytes===null || frames===null)) issues.add('missing-metrics');
  // The first lookup can miss even if a concurrent writer wins publication later.
  const cache = operation==='deliver' ? 'not-applicable' :
    !success || !checked ? 'unknown' : assembled ? 'miss' : 'hit';
  if (success && cache==='unknown') issues.add('missing-cache-check');

  let browser = 'not-requested', flags = null;
  if (spec.browser) {
    browser = 'unavailable';
    try {
      const observed = await probe();
      if (observed && capabilities.every(key=>typeof observed[key]==='boolean')) {
        flags = Object.fromEntries(capabilities.map(key=>[key,observed[key]]));
        browser = Object.values(flags).every(Boolean) ? 'capabilities-only' : 'partial';
      }
    } catch { /* Browser coverage is optional. */ }
    if (browser!=='capabilities-only') issues.add('browser-coverage');
  }
  const summary = () => ({id,browser,status:issues.size?'incomplete':'complete',issues:[...issues]});
  let saved = false;
  try {
    saved = save?.({schema:1,...summary(),capabilities:flags,operation,parent:null,
      outcome:success?'success':'failure',durationMs:end-start,queueDelayMs:0,concurrency:1,
      bytes,frames,cache,spans}) === true;
  } catch { /* Preserve the result even on a partial write or full disk. */ }
  if (!saved) issues.add('trace-storage');
  return {...response,trace:{...summary(),saved}};
}
