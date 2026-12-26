import {AsyncLocalStorage} from 'node:async_hooks';

// Scope observations to a single host operation. Never attach telemetry
// to provider requests, render inputs, cache keys or durable job records.
const active = new AsyncLocalStorage();
const kinds = new Set(['codex','antigravity','review','voice-custom','voice-local','voice-review','recording']);
const billable = new Set(['codex','antigravity','voice-custom']);
const outcomes = new Set(['success','failure','unknown','not_sent','cached','cancelled','approval']);
const phases = ['queue','prerequisite','prepare','launch','handshake','validation','save','render'];

export function beginExecution(kind) {
  return active.getStore()?.begin(kind);
}

// An injected adapter may bypass both built-in transports. Never present
// a missing observation as proof that it sent no requests.
export function observeProvider() {
  return active.getStore()?.observeProvider();
}

export function executionTrace(parent, start, issues, now) {
  const executions = [];
  const attempts = {dispatched:0, potentiallyBillable:0, notSent:0, unknown:0};
  let closed = false, pending = 0, providers = 0, last = start;
  const clock = () => {
    try {
      const value = now();
      if (Number.isFinite(last) && Number.isFinite(value) && value >= last) {
        last = value;
        return value;
      }
    } catch { /* Production keeps running even without a clock. */ }
    issues.add('execution-clock');
    last = null;
    return null;
  };
  function begin(kind) {
    if (closed) return;
    if (!kinds.has(kind)) { issues.add('execution-invalid'); return; }
    if (kind === 'codex' || kind === 'antigravity') providers++;
    const began = clock();
    const phaseMs = Object.fromEntries(phases.map(key => [key, null]));
    const row = {id:'execution-'+(executions.length+1), parent, kind, startMs:began === null ? null : began-start,
      durationMs:null, outcome:null, dispatched:false, phaseMs,
      uploadMs:null, firstResponseMs:null, completionMs:null};
    if (executions.length < 256) executions.push(row);
    else issues.add('execution-limit');
    // Continue counting submissions after the detail limit.
    pending++;
    let phase = null, since = began, sent, completed = false;
    function change(next, time) {
      if (phase) phaseMs[phase] = time === null ? null : (phaseMs[phase] ?? 0) + (time-since);
      phase = next;
      since = time;
    }
    function mark(key) {
      if (closed || row.outcome || !row.dispatched || row[key] !== null) return;
      const time = clock();
      if (time !== null) row[key] = time-sent;
    }
    return {
      phase(next) {
        if (closed || row.outcome) return;
        if (next !== null && !phases.includes(next)) { issues.add('execution-invalid'); return; }
        change(next, clock());
      },
      dispatch() {
        if (closed || row.outcome || row.dispatched) return;
        sent = clock();
        change(null, sent);
        row.dispatched = true;
        attempts.dispatched++;
        if (billable.has(kind)) {
          attempts.potentiallyBillable++;
          // Conservative until an explicit completion or refusal arrives.
          attempts.unknown++;
        }
      },
      uploaded() { mark('uploadMs'); },
      firstResponse() { mark('firstResponseMs'); },
      complete() {
        completed = true;
        mark('completionMs');
      },
      finish(outcome) {
        if (closed || row.outcome) return;
        const time = clock();
        change(null, time);
        row.durationMs = time === null ? null : time-began;
        if (!outcomes.has(outcome)) { issues.add('execution-invalid'); outcome = 'unknown'; }
        row.outcome = outcome;
        pending--;
        if (!row.dispatched) return;
        if (outcome === 'not_sent') attempts.notSent++;
        if (billable.has(kind)) {
          if (outcome === 'not_sent') attempts.potentiallyBillable--;
          if (outcome === 'not_sent' || (outcome !== 'unknown' && completed)) attempts.unknown--;
        }
      },
    };
  }
  function observeProvider() {
    const before = providers;
    return () => { if (!closed && providers === before) issues.add('provider-coverage'); };
  }
  return {
    run:task => active.run({begin, observeProvider}, task),
    elapsed() {
      const end = clock();
      return end === null ? null : end-start;
    },
    finish() {
      closed = true;
      if (pending) issues.add('execution-incomplete');
      return {executions, attempts};
    },
  };
}
