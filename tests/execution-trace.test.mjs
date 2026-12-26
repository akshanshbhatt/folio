import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {json} from '../src/common.mjs';
import {changeStudio, initStudio, studioContext} from '../src/studio.mjs';
import {startStudioServer} from '../src/studio-server.mjs';
import {agentBook} from '../src/studio-agent-book.mjs';
import * as traces from '../src/studio-trace.mjs';
import {beginExecution} from '../src/execution-trace.mjs';

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'folio-execution-')));
  t.after(() => rmSync(base, {recursive:true, force:true}));
  const root = join(base, 'project'), dir = join(base, 'logs');
  mkdirSync(root);
  mkdirSync(dir);
  const files = () => readdirSync(dir).map(name => join(dir, name));
  return {root, dir, files, records:() => files().map(json)};
}

test('07-E · an offline render with no provider work reports zero attempts', async t => {
  const f = fixture(t);
  const result = await traces.traceProduction({...f, operation:'render'}, ({onMetrics,onProgress}) => {
    onProgress({phase:'checking-cache'});
    onMetrics({bytes:12, frames:1});
  });
  assert.equal(result.trace.status, 'complete');
  const [report] = f.records();
  assert.deepEqual(report.executions, []);
  assert.deepEqual(report.attempts, {dispatched:0, potentiallyBillable:0, notSent:0, unknown:0});
});

test('07-E · local queue and overlapping response clocks stay separate across retries', async t => {
  const f = fixture(t);
  let time = 0;
  const trace = traces.createAgentTrace(f, {now:() => time});
  assert.equal(beginExecution('codex'), undefined);
  const job = 'private-job-id';
  trace.queued(job);
  time += 11;
  await trace.run(job, async () => {
    const turn = beginExecution('codex');
    turn.phase('launch');
    time += 2;
    turn.phase('handshake');
    time += 3;
    turn.dispatch();
    time += 5;
    turn.uploaded();
    time += 7;
    turn.firstResponse();
    time += 13;
    turn.firstResponse();
    turn.complete();
    turn.phase('validation');
    time += 17;
    turn.phase('save');
    time += 19;
    turn.finish('success');
    return 'success';
  });
  trace.queued(job, 1);
  time += 23;
  await trace.run(job, () => {
    const turn = beginExecution('codex');
    turn.dispatch();
    turn.finish('cancelled');
    return 'cancelled';
  }, 1);
  const records = f.records().sort((a,b) => a.queueDelayMs - b.queueDelayMs);
  const [first, retry] = records;
  assert.notEqual(first.id, retry.id);
  assert.equal(first.operation, 'agent');
  assert.deepEqual([first.status,first.queueDelayMs,first.durationMs,first.retry], ['complete',11,66,false]);
  const [row] = first.executions;
  assert.equal(row.parent, first.id);
  assert.equal(row.durationMs, 66);
  assert.deepEqual([row.phaseMs.launch,row.phaseMs.handshake,row.phaseMs.validation,row.phaseMs.save], [2,3,17,19]);
  assert.deepEqual([row.uploadMs,row.firstResponseMs,row.completionMs], [5,12,25]);
  assert.deepEqual([retry.retry,retry.queueDelayMs,retry.outcome], [true,23,'cancelled']);
  assert.deepEqual(retry.attempts, {dispatched:1, potentiallyBillable:1, notSent:0, unknown:1});
  assert.equal(retry.executions[0].firstResponseMs, null);
  assert.equal(retry.executions[0].completionMs, null);
  assert.ok(f.files().every(file => (statSync(file).mode & 0o077) === 0));
  assert.ok(!JSON.stringify(records).includes(job));
});

test('07-E · losing the trace folder cannot repeat a handoff or hide its failure', async t => {
  const f = fixture(t);
  const warnings = [];
  const trace = traces.createAgentTrace(f, {warn:message => warnings.push(message)});
  renameSync(f.dir, f.dir + '-original');
  mkdirSync(f.dir);
  const failure = Error('private provider error');
  const run = t.mock.fn(() => { throw failure; });
  await assert.rejects(trace.run('private-job', run), error => error === failure);
  assert.equal(run.mock.callCount(), 1);
  assert.deepEqual(f.files(), []);
  assert.deepEqual(readdirSync(f.dir + '-original'), []);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /private|[/]/);
});

test('07-E · a clock regression invalidates elapsed time without changing provider outcomes', async t => {
  const f = fixture(t);
  let ms = 5;
  const trace = traces.createAgentTrace(f, {now:() => ms});
  trace.queued('job');
  await trace.run('job', () => {
    const turn = beginExecution('codex');
    turn.dispatch();
    ms = 15;
    turn.firstResponse();
    ms = 7;
    turn.complete();
    turn.finish('success');
    return 'success';
  });
  const [r] = f.records();
  assert.equal(r.status, 'incomplete');
  assert.ok(r.issues.includes('execution-clock'));
  assert.equal(r.durationMs, null);
  assert.equal(r.executions[0].completionMs, null);
  assert.equal(r.attempts.unknown, 0);
  assert.equal(r.attempts.potentiallyBillable, 1);
});

test('07-E · a broken queue clock cannot prevent a claimed job from running', async t => {
  const f = fixture(t);
  const trace = traces.createAgentTrace(f, {now:() => 1n});
  const task = t.mock.fn(() => 'success');
  assert.equal(await trace.run('recovered', task), 'success');
  assert.equal(task.mock.callCount(), 1);
  const [report] = f.records();
  assert.equal(report.queueDelayMs, null);
  assert.equal(report.durationMs, null);
  assert.equal(report.status, 'incomplete');
});

test('07-E · unknown queue time and incomplete work stay explicit and bounded', async t => {
  const f = fixture(t);
  const trace = traces.createAgentTrace(f);
  trace.queued('job');
  trace.forget('job');
  await trace.run('job', async () => {
    beginExecution('private command');
    beginExecution('codex').phase('private text');
    for (let i = 0; i < 300; i++) {
      const run = beginExecution('voice-custom');
      run.dispatch();
      run.finish('not_sent');
    }
    return 'success';
  });
  const [r] = f.records();
  assert.equal(r.status, 'incomplete');
  assert.equal(r.queueDelayMs, null);
  assert.ok(r.issues.includes('queue-unknown'));
  assert.ok(r.issues.includes('execution-limit'));
  assert.equal(r.executions.length, 256);
  assert.deepEqual(r.attempts, {dispatched:300, potentiallyBillable:0, notSent:300, unknown:0});
  assert.doesNotMatch(JSON.stringify(r), /private|[/]/);
});

for (const enabled of [false, true]) {
  test('07-E · only the Studio host controls agent timing, enabled=' + enabled, async t => {
    const f = fixture(t);
    const {root} = initStudio(f.root);
    const video = 'private-video', target = 'release';
    await changeStudio(root, {action:'add', data:{id:video, title:'Private title'}});
    const dir = join(root, '..', 'host'), other = join(root, '..', 'other');
    mkdirSync(other);
    const profile = {agent:'codex', model:'private-model', reasoning:'medium', speed:'default'};
    const book = agentBook(root, dir);
    const state = () => book.view(video, true);
    const run = t.mock.fn(async () => {
      const turn = beginExecution('codex');
      turn?.dispatch();
      turn?.uploaded();
      turn?.firstResponse();
      turn?.complete();
      turn?.finish('success');
      return {text:'Private replacement', summary:'Private change'};
    });
    const discover = async agent => ({agent, available:true, defaultModel:profile.model, models:[
      {id:profile.model, label:'Test', reasoning:['medium'], defaultReasoning:'medium', speeds:['default']},
    ]});
    const {server, url, token} = await startStudioServer(root, 0, {
      agents:{dir, discover, run}, ...(enabled && {'trace-dir':f.dir}),
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const post = async op => {
      const response = await fetch(new URL('/api/studio', url), {method:'POST',
        headers:{'X-Folio-Token':token, 'Content-Type':'application/json'},
        body:JSON.stringify({video, base:state().revision, ...op})});
      assert.equal(response.status, 200);
      assert.ok(!(await response.text()).includes(f.dir));
    };
    await post({action:'agent-discover', agent:'codex'});
    await post({action:'agent-save', profile, target, enabled:false, route:'auto'});
    assert.deepEqual(f.files(), []);
    await post({action:'agent-draft', target, instruction:'Private prompt', 'trace-dir':other});
    for (let i=0; i<500 && state().jobs[0].status !== 'returned'; i++) await wait(10);
    const [job] = state().jobs;
    assert.equal(job.status, 'returned');
    assert.equal(run.mock.callCount(), 1);
    assert.equal(studioContext(root,video).items[target].current.outputs.text, 'Private replacement');
    assert.deepEqual(readdirSync(other), []);
    assert.equal(f.files().length, enabled ? 1 : 0);
    if (enabled) {
      const [record] = f.records();
      assert.equal(record.outcome,'success');
      assert.equal(record.status,'complete');
      assert.ok(Number.isFinite(record.queueDelayMs));
      assert.equal(record.attempts.potentiallyBillable,1);
      assert.ok(record.executions.some(e => e.kind==='review' && Number.isFinite(e.phaseMs.save)));
      const serialized = JSON.stringify(record);
      assert.doesNotMatch(serialized, /private|[/]/i);
      for (const value of [job.id,token,root]) assert.ok(!serialized.includes(value));
      assert.ok(!JSON.stringify(state()).includes(record.id));
    }
  });
}
