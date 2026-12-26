import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {cpSync, existsSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync} from 'node:fs';
import {hostname, tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ff, json, ROOT, write} from '../src/common.mjs';
import {withLock} from '../src/integrity.mjs';
import {stamp} from '../src/project-file.mjs';
import {changeStudio, initStudio} from '../src/studio.mjs';
import {renderStudio} from '../src/studio-render.mjs';
import {registerStudioCut} from '../src/studio-cuts.mjs';
import {startStudioServer} from '../src/studio-server.mjs';

// Keep the channel and recordings outside the project. Neither the episode
// ID nor its takes can be inferred from a Studio video ID.
async function project(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'folio-studio-jobs-')));
  const {root} = initStudio(join(dir, 'Two films'));
  const servers = new Set();
  t.after(async () => {
    for (const server of servers) await new Promise(done => server.close(done));
    rmSync(dir, {recursive:true, force:true});
  });
  const channel = join(dir, 'Trusted channel'), episode = 'palette', recordings = join(dir, 'Audio');
  write(join(channel, 'brand.json'), json(join(ROOT, 'tests/fixtures/studio.json')));
  write(join(channel, 'components/box.mjs'), 'export default c => c.fillRect(300,210,400,400)');
  write(join(channel, 'episodes', episode + '.json'), {
    id:episode, title:'Study', format:'long', question:'What shape is this?',
    sources:[{id:'box', title:'Drawing', url:'https://example.org/box', locator:'Fixture', support:'Four sides.'}],
    shots:[{id:'square', heading:'Box', direction:'Center the square.', component:'box',
      refs:['box'], voice:'A square.', lead:0, hold:0, motion:0}],
  });
  const take = join(recordings, episode, 'square');
  write(take + '.json', [{start:0, end:1, text:'A square.'}]);
  ff(['-f','lavfi','-i','sine=sample_rate=24000:duration=1',take + '.wav']);
  const script = (video, base, text) => changeStudio(root, {
    action:'save', video, target:'script', base, status:'ready', outputs:{text},
  });
  for (const id of ['first','second']) {
    await changeStudio(root, {action:'add', data:{id, title:id, format:'custom', width:320, height:180}});
    await script(id, 0, 'A square.');
  }
  async function open(options = {channel, episode, recordings}) {
    const {server, url} = await startStudioServer(root, 0, options);
    servers.add(server);
    const api = new URL('/api/studio', url);
    const {token} = await (await fetch(api)).json();
    async function get(query = '') {
      const response = await fetch(api + query);
      const body = await response.json();
      assert.equal(response.status, 200, body.error);
      return body.data;
    }
    const read = (video = 'first', jobs = false) => get('?video=' + video + (jobs ? '&jobs=1' : ''));
    const queue = video => get('?jobs=1&queue=1' + (video ? '&video=' + video : ''));
    async function post(job, status = 200, headers = {}) {
      const response = await fetch(api, {
        method:'POST', headers:{'Content-Type':'application/json', 'X-Folio-Token':token, ...headers},
        body:JSON.stringify({action:'job', video:'first', ...job}),
      });
      const body = await response.json();
      assert.equal(response.status, status, JSON.stringify({job, body}));
      if (status !== 200) assert.match(body.error, /\S/);
      else assert.match(body.id, /\S/);
      return body;
    }
    const control = ({video, id}, control, status, headers) => post({action:'job-control', video, id, control}, status, headers);
    const move = ({video, id}, direction, neighbor, status) =>
      post({action:'job-control', video, id, control:'move', direction, neighbor:neighbor.id}, status);
    const prioritize = ({video, id}, priority, status) =>
      post({action:'job-control', video, id, control:'priority', priority}, status);
    async function waitForJob(job, until) {
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        const data = await read(job.video, true);
        assert.deepEqual(Object.keys(data), ['history']);
        const item = data.history.find(row => row.id === job.id);
        assert.ok(item, 'Submitted job must stay visible while running');
        assert.ok(!('pid' in item || 'host' in item));
        assert.match(item.progress.phase, /\S/);
        assert.match(item.progress.message, /\S/);
        if (['succeeded','failed','cancelled'].includes(item.status)) {
          if (until) assert.equal(item.status, until, item.error);
          assert.ok(Date.parse(item.createdAt) <= Date.parse(item.finishedAt));
          if (item.startedAt || item.status === 'succeeded') {
            assert.ok(Date.parse(item.createdAt) <= Date.parse(item.startedAt));
            assert.ok(Date.parse(item.startedAt) <= Date.parse(item.finishedAt));
          }
          return item;
        }
        if (item.status === until) return item;
        assert.ok(['queued','running','pausing','paused','cancelling'].includes(item.status));
        await wait(50);
      }
      assert.fail('Timed out waiting for ' + job.id);
    }
    async function close() {
      await new Promise(done => server.close(done));
      servers.delete(server);
    }
    return {home:get, read, queue, post, control, move, prioritize, waitForJob, close};
  }
  return {open, root, script, channel};
}

const render = (base, profile = 'master') => ({base, kind:'render', profile, trusted:true});
const ids = rows => rows.map(row => row.id);
const drop = (job, order, before) => ({
  action:'job-control', video:job.video, id:job.id, control:'reorder',
  fromPriority:job.priority, order:ids(order), before:before?.id ?? null,
});

// Stop just before the first frame so control requests never have to win a
// race against a one-second movie on a fast machine. Only the child waits.
function holdFirstFrame(channel) {
  const hold = join(dirname(channel), 'hold');
  write(hold, 'wait');
  write(join(channel, 'components/box.mjs'), `
    import {existsSync, writeFileSync} from 'node:fs';
    import {setTimeout as wait} from 'node:timers/promises';
    const hold = ${JSON.stringify(hold)};
    writeFileSync(hold + '.entered', '');
    const deadline = Date.now() + 30000;
    while (existsSync(hold)) {
      if (Date.now() > deadline) throw Error('Test did not release the first frame');
      await wait(20);
    }
    export default c => c.fillRect(300,210,400,400);
  `);
  return {
    async entered() {
      for (let i = 0; i < 1000 && !existsSync(hold+'.entered'); i++) await wait(20);
      assert.ok(existsSync(hold+'.entered'), 'The renderer never loaded the local component');
    },
    release() { rmSync(hold, {force:true}); },
  };
}

test('a component exiting early leaves a failed attempt and releases the project for retry', async t => {
  const {open, channel, root} = await project(t);
  const {read, post, waitForJob} = await open();
  const module = join(channel,'components/box.mjs');
  // This fixture runs only inside the local renderer subprocess.
  write(module,'export default () => process.exit(17)');
  const request = render((await read()).jobs.base);
  const failed = await waitForJob(await post(request));
  assert.equal(failed.status,'failed');
  assert.match(failed.error,/stopped unexpectedly/);
  assert.equal((await read()).review,null);
  assert.equal(json(join(root,'.folio/studio-jobs/first.json'))[0].status,'failed');
  write(module,'export default c => c.fillRect(300,210,400,400)');
  const fixed = await waitForJob(await post({...request,retry:failed.id}));
  assert.equal(fixed.status,'succeeded',fixed.error);
  assert.equal(fixed.version,'v1');
});

test('a linked job directory cannot redirect a job outside the project', {skip:process.platform==='win32'}, async t => {
  const {open, root, channel} = await project(t);
  const {read, post} = await open();
  const {jobs} = await read();
  symlinkSync(channel,join(root,'.folio/studio-jobs'),'dir');
  await post(render(jobs.base),400);
  assert.equal(existsSync(join(channel,'.queue.json')),false);
  assert.equal(existsSync(join(channel,'.active.json')),false);
  assert.equal(existsSync(join(channel,'first.json')),false);
});

test('Studio jobs require a local token, a server-selected source, explicit trust and current inputs', async t => {
  const {open, script} = await project(t);
  const empty = await open({});
  const {jobs} = await empty.read();
  assert.equal(jobs.source, null);
  assert.equal(jobs.directory, null);
  await empty.post(render(jobs.base), 400);
  await empty.close();

  const {read, post} = await open();
  const {base, source, version} = (await read()).jobs;
  assert.match(base, /\S/);
  assert.match(source, /\S/);
  assert.equal(version, 'v1');
  const request = render(base, 'review');
  await post(request, 403, {'X-Folio-Token':''});
  await post(request, 403, {origin:'https://example.org'});
  for (const override of [
    {trusted:undefined}, {trusted:false}, {trusted:'true'}, {profile:'fast'}, {kind:'worker'}, {base:undefined},
    {channel:'other'}, {episode:'other'}, {recordings:'elsewhere'}, {'voice-worker':'adapter.json'},
    {command:['echo']}, {source:'other'}, {'source-version':'v1'}, {version:'v9'}, {suffix:'extra'},
    {video:'../second'}, {retry:'../second'}, {priority:'urgent'}, {priority:0}, {priority:['high']}, {priority:null},
  ]) await post({...request, ...override}, 400);
  await script('first', 1, 'Changed.');
  await post(request, 409);
  assert.deepEqual(await read('first', true), {history:[]});
  assert.equal((await read()).review, null);
});

test('a failed render survives a restart and can only be retried for its video and profile', async t => {
  const {open, script} = await project(t);
  await script('first', 1, 'Different words.');
  const initial = await open();
  const job = await initial.post(render((await initial.read()).jobs.base, 'review'));
  const failed = await initial.waitForJob(job);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /transcript/i);
  assert.equal(failed.result, undefined);
  assert.equal((await initial.read()).review, null);
  await initial.close();

  const {read, post, waitForJob} = await open();
  const {jobs} = await read();
  assert.deepEqual(jobs.history, [failed]);
  assert.equal(jobs.version, 'v1');
  const retry = {...render(jobs.base, 'review'), retry:failed.id};
  await post({...retry, profile:'master'}, 400);
  await post({...retry, video:'second', base:(await read('second')).jobs.base}, 400);
  assert.deepEqual(await read('second', true), {history:[]});
  await script('first', 2, 'A square.');
  await post(retry, 409);
  const corrected = await waitForJob(await post({...retry, base:(await read()).jobs.base}));
  assert.equal(corrected.status, 'succeeded', corrected.error);
  assert.equal(corrected.retryOf, failed.id);
  assert.equal(corrected.result.inputs.script, 3);
  assert.equal(corrected.result.version, 'v1');
  assert.deepEqual((await read()).jobs.history, [corrected, failed]);
  const current = (await read()).jobs;
  await post({...retry, base:current.base}, 409);
  await post({kind:'deliver', base:current.base, suffix:''}, 400);
});

test('Studio reserves versions and runs a project queue in order across a pause and server restart', async t => {
  const {open, root, channel} = await project(t);
  const gate = holdFirstFrame(channel);
  const primary = await open(), other = await open();
  const first = render((await primary.read()).jobs.base, 'review');
  const second = {...render((await other.read('second')).jobs.base), video:'second'};
  const job = await primary.post(first);
  assert.equal(job.video, 'first');
  assert.equal(job.kind, 'render');
  assert.equal(job.profile, 'review');
  assert.equal(job.version, 'v1');
  assert.ok(['queued','running'].includes(job.status));
  await gate.entered();
  const next = await other.post(second);
  const last = await primary.post(render((await primary.read()).jobs.base));
  assert.deepEqual([next.status, next.version, last.status, last.version], ['queued','v1','queued','v2']);
  const firstJobs = (await other.read()).jobs;
  const ids = [job.id, next.id, last.id];
  assert.deepEqual(firstJobs.queue.map(row => row.id), ids);
  assert.equal(firstJobs.version, 'v3');
  assert.deepEqual((await primary.home()).queue.map(row => row.id), ids);
  assert.deepEqual((await other.queue()).queue.map(row => row.id), ids);
  const scoped = await primary.queue('first');
  assert.equal(scoped.version, 'v3');
  assert.deepEqual(scoped.queue.map(row => row.id), ids);
  assert.deepEqual(scoped.history.map(row => row.id), [last.id, job.id]);
  await other.post(render(firstJobs.base, 'review'), 409);
  await primary.post(render(firstJobs.base), 409);
  await other.post({...second,base:(await other.read('second')).jobs.base}, 409);
  assert.equal((await other.control(job, 'pause')).status, 'pausing');
  // The worker must survive a full server restart while the movie is rendering.
  await Promise.all([primary.close(), other.close()]);
  const {read, post, control, queue, waitForJob, close} = await open();
  gate.release();
  const paused = await waitForJob(job, 'paused');
  assert.ok(paused.startedAt);
  assert.deepEqual((await queue()).queue.map(row => row.status), ['paused','queued','queued']);
  await control(job, 'pause', 409);
  // Keep registration in progress long enough to test the final save boundary.
  await withLock(join(root, 'videos', 'first', '.studio-cut.lock'), async () => {
    assert.equal((await control(job, 'resume')).status, 'running');
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const active = (await queue()).queue[0];
      assert.equal(active?.id, job.id);
      if (active.finalizing) {
        await control(job, 'pause', 409);
        await control(job, 'cancel', 409);
        return;
      }
      await wait(40);
    }
    assert.fail('Expected the final registration step to protect the new cut');
  });
  const proxy = await waitForJob(job, 'succeeded');
  const middle = await waitForJob(next, 'succeeded');
  const master = await waitForJob(last, 'succeeded');
  assert.ok(Date.parse(proxy.finishedAt) <= Date.parse(middle.startedAt));
  assert.ok(Date.parse(middle.finishedAt) <= Date.parse(master.startedAt));
  assert.deepEqual((await queue()).queue, []);
  await control(master, 'cancel', 409);
  assert.deepEqual([master.result.width, master.result.height, master.result.fps], [320,180,60]);
  assert.equal(json(join(master.result.bundle,'timeline.json')).shots[0].id, 'square');
  const {jobs, review} = await read();
  assert.deepEqual(review.versions.map(cut => cut.version), ['v1','v2']);
  assert.equal(review.active, 'v2');
  assert.equal(jobs.version, 'v3');
  assert.equal(dirname(jobs.directory), dirname(root));
  await post(first, 409);
  await post({...render(jobs.base), retry:master.id}, 400);
  const delivery = {kind:'deliver', base:jobs.base, suffix:''};
  for (const override of [
    {dir:'elsewhere'}, {directory:root}, {file:'film.mp4'}, {version:'v1'}, {profile:'review'},
    {suffix:'../other'}, {suffix:'a/b'}, {suffix:'a\\b'}, {suffix:'x'.repeat(49)}, {suffix:42},
  ]) await post({...delivery, ...override}, 400);
  assert.equal(existsSync(jobs.directory), false);
  const original = await post(delivery);
  const copy = await post({...delivery, suffix:'QA-2'});
  const delivered = await waitForJob(original, 'succeeded');
  assert.equal(delivered.result.directory, jobs.directory);
  assert.deepEqual(stamp(join(jobs.directory,'film.mp4')), stamp(master.result.file));
  assert.equal(json(join(jobs.directory,'delivery.json')).version, 'v2');
  const duplicate = await waitForJob(copy, 'succeeded');
  assert.equal(duplicate.result.directory, jobs.directory + '-QA-2');
  assert.ok(Date.parse(delivered.finishedAt) <= Date.parse(duplicate.startedAt));
  await close();
  const restarted = await open();
  assert.deepEqual(await restarted.read('first', true), {history:[duplicate, delivered, master, proxy]});
  assert.deepEqual((await restarted.read('second')).jobs.history, [middle]);
});

test('controls respect the job owner, skip paused work and reject stale queued inputs', async t => {
  const {open, channel, script} = await project(t);
  const gate = holdFirstFrame(channel);
  const {read, post, queue, control, waitForJob} = await open();
  const active = await post(render((await read()).jobs.base));
  await gate.entered();
  const other = async profile => post({...render((await read('second')).jobs.base, profile), video:'second'});
  const waiting = await other('review');
  await control(active, 'cancel', 403, {'X-Folio-Token':''});
  await control(active, 'cancel', 403, {origin:'https://example.org'});
  await control({...active, video:'second'}, 'cancel', 404);
  await control({...active, id:randomUUID()}, 'cancel', 404);
  await control(active, 'delete', 400);
  await post({action:'job-control', id:active.id, control:'pause', pid:1234}, 400);
  await control(waiting, 'resume', 409);
  assert.equal((await control(waiting, 'pause')).status, 'paused');
  assert.equal((await control(waiting, 'resume')).status, 'queued');
  assert.equal((await control(waiting, 'pause')).status, 'paused');
  const dropped = await other('master');
  const removed = await control(dropped, 'cancel');
  assert.equal(removed.status, 'cancelled');
  assert.ok(!removed.startedAt);
  await control(dropped, 'resume', 409);
  assert.deepEqual((await queue()).queue.map(row => row.id), [active.id, waiting.id]);
  assert.equal((await control(active, 'cancel')).status, 'cancelling');
  gate.release();
  const cancelled = await waitForJob(active, 'cancelled');
  assert.ok(cancelled.startedAt);
  assert.equal((await read()).review, null);
  const retry = await post({...render((await read()).jobs.base), retry:active.id});
  const complete = await waitForJob(retry, 'succeeded');
  assert.equal(complete.retryOf, active.id);
  assert.equal((await queue()).queue[0].status, 'paused');
  // A new revision with identical words still supersedes the queued inputs.
  await script('second', 1, 'A square.');
  await control(waiting, 'resume');
  const stale = await waitForJob(waiting, 'failed');
  assert.match(stale.error, /changed|stale|out of date/i);
  assert.equal((await read('second')).review, null);
  assert.deepEqual((await queue()).queue, []);
});

test('a delivery overtaken by a new master never copies the wrong cut or retargets a retry', async t => {
  const {open, channel} = await project(t);
  const {read, post, control, queue, prioritize, waitForJob} = await open();
  const first = await post(render((await read()).jobs.base));
  await waitForJob(first, 'succeeded');
  const before = (await read()).jobs;
  const gate = holdFirstFrame(channel);
  const active = await post({...render((await read('second')).jobs.base), video:'second'});
  await gate.entered();
  const delivery = await post({kind:'deliver',base:before.base});
  const newer = await post(render(before.base));
  assert.equal(delivery.version, 'v1');
  assert.equal(newer.version, 'v2');
  await prioritize(delivery, 'low');
  assert.deepEqual((await queue()).queue.map(j => j.id), [active.id, newer.id, delivery.id]);
  await control(active, 'cancel');
  gate.release();
  await waitForJob(active, 'cancelled');
  await waitForJob(newer, 'succeeded');
  const stopped = await waitForJob(delivery, 'failed');
  assert.match(stopped.error, /cut changed|master|stale/i);
  const after = (await read()).jobs;
  assert.notEqual(before.directory, after.directory);
  assert.equal(existsSync(before.directory), false);
  assert.equal(existsSync(after.directory), false);
  await post({kind:'deliver', base:after.base, retry:delivery.id}, 409);
});

test('two servers reorder renders and deliveries by priority and preserve the chosen order across restart', async t => {
  const {open, channel} = await project(t);
  const a = await open(), b = await open();
  const master = await a.post(render((await a.read()).jobs.base));
  await a.waitForJob(master, 'succeeded');
  const delivery = {kind:'deliver', base:(await a.read()).jobs.base};
  const second = {...render((await b.read('second')).jobs.base), video:'second', priority:'low'};
  const gate = holdFirstFrame(channel);
  const active = await b.post({...second, profile:'review'});
  await gate.entered();
  const film = await a.post(second);
  const regular = await a.post({...delivery, suffix:'local'});
  const copy = await b.post({...delivery, suffix:'copy', priority:'low'});
  const rush = await a.post({...delivery, suffix:'rush', priority:'high'});
  const express = await b.post({...delivery, suffix:'express', priority:'high'});
  const order = async (server, ...jobs) => {
    const {queue} = await server.queue();
    assert.deepEqual(queue.map(j => j.id), jobs.map(j => j.id));
    assert.deepEqual(queue.map(j => j.priority), jobs.map(j => j.priority));
  };
  assert.equal(regular.priority, 'normal');
  assert.equal(active.priority, 'low');
  assert.equal(film.version, 'v2');
  await order(a, active, rush, express, regular, film, copy);
  await a.post({...second, priority:'high'}, 409);
  await b.post({...delivery, suffix:'RUSH', priority:'low'}, 409);

  const op = {action:'job-control', video:rush.video, id:rush.id};
  for (const invalid of [
    {control:'priority'}, {control:'priority',priority:'urgent'}, {control:'priority',priority:1},
    {control:'priority',priority:'normal',fromPriority:'urgent'},
    {control:'move',direction:'up'}, {control:'move',direction:'first',neighbor:express.id},
    {control:'move',direction:'down',neighbor:express.id,fromPriority:0},
    {control:'move',direction:'down',neighbor:express.id,priority:'high'}, {control:'pause',priority:'normal'},
  ]) await b.post({...op, ...invalid}, 400);
  await a.prioritize(active, 'high', 409);
  await b.move(active, 'down', rush, 409);
  await a.move(express, 'down', regular, 409); // Adjacent, but different priorities.
  await b.move(film, 'up', regular, 409);
  await order(b, active, rush, express, regular, film, copy);

  // A promotion joins the back of the new group. Even a paused waiting
  // job keeps its place and can be manually moved by the other server.
  const change = {...op, id:copy.id, fromPriority:'low'};
  const promoted = await a.post({...change, control:'priority', priority:'high'});
  assert.equal(promoted.priority, 'high');
  await b.post({...change, control:'priority', priority:'normal'}, 409);
  await b.post({...change, control:'move', direction:'up', neighbor:express.id}, 409);
  await order(b, active, rush, express, promoted, regular, film);
  await b.control(express, 'pause');
  const held = await a.move(express, 'up', rush);
  assert.equal(held.status, 'paused');
  assert.ok(!held.startedAt);
  // The old neighbor is now above rush. A stale click must not swap rush
  // with its new neighbor, even though both have the same priority.
  await b.move(rush, 'down', express, 409);
  await order(a, active, held, rush, promoted, regular, film);
  await b.post({...op, control:'move', direction:'down', neighbor:promoted.id, fromPriority:'high'});
  const normalFilm = await b.prioritize(film, 'normal');
  await order(a, active, held, promoted, rush, regular, normalFilm);
  await a.move(normalFilm, 'up', regular);
  await a.control(active, 'pause');
  gate.release();
  await b.waitForJob(active, 'paused');
  await b.prioritize(active, 'high', 409);
  await a.move(active, 'down', held, 409);
  await Promise.all([a.close(), b.close()]);

  const c = await open();
  await order(c, active, held, promoted, rush, normalFilm, regular);
  await c.control(active, 'resume');
  let prior = await c.waitForJob(active, 'succeeded');
  for (const job of [promoted, rush, normalFilm, regular]) {
    const done = await c.waitForJob(job, 'succeeded');
    assert.equal(done.priority, job.priority);
    assert.equal(done.version, job.version);
    assert.ok(Date.parse(done.startedAt) >= Date.parse(prior.finishedAt));
    prior = done;
  }
  await order(c, held);
  await c.prioritize(regular, 'low', 409);
  await c.move(regular, 'up', held, 409);
  await c.control(held, 'resume');
  const last = await c.waitForJob(held, 'succeeded');
  assert.ok(Date.parse(last.startedAt) >= Date.parse(prior.finishedAt));
  await order(c);
});

test('a drop atomically moves one waiting job within the priority order seen at drag start', async t => {
  const {open, channel, root} = await project(t);
  const a = await open(), b = await open();
  const master = await a.post(render((await a.read()).jobs.base));
  await a.waitForJob(master, 'succeeded');
  const delivery = {kind:'deliver',base:(await a.read()).jobs.base};
  const gate = holdFirstFrame(channel);
  const second = {...render((await b.read('second')).jobs.base),video:'second'};
  const active = await b.post({...second,profile:'review'});
  await gate.entered();
  const high = await a.post({...delivery,suffix:'high',priority:'high'});
  const first = await a.post({...delivery,suffix:'one'});
  const next = await b.post({...delivery,suffix:'two'});
  const held = await b.control(await a.post({...delivery,suffix:'hold'}), 'pause');
  const film = await b.post(second);
  const last = await a.post({...delivery,suffix:'last'});
  const group = [first, next, held, film, last];
  const request = drop(film, group, first);
  const low = await b.post({...delivery,suffix:'low',priority:'low'});
  async function assertOrder(...waiting) {
    assert.deepEqual(ids((await a.queue()).queue), ids([active, high, ...waiting, low]));
  }
  await assertOrder(...group);
  const file = join(root, '.folio/studio-jobs/.queue.json');
  const original = stamp(file);
  await a.post(request, 403, {'X-Folio-Token':''});
  for (const invalid of [
    {fromPriority:undefined}, {fromPriority:'urgent'}, {before:undefined}, {before:123}, {before:''},
    {order:undefined}, {order:'jobs'}, {order:[]}, {order:[film.id,null]}, {order:[film.id,film.id]},
    {direction:'up'}, {neighbor:first.id}, {priority:'high'}, {position:0},
  ]) await b.post({...request, ...invalid}, 400);
  for (const before of [active.id, master.id, high.id, low.id, film.id, randomUUID()]) {
    await b.post({...request, before}, 409);
  }
  await b.post({...request, fromPriority:'high'}, 409);
  await b.post(drop(active, group, first), 409);
  await b.post(drop(master, group, first), 409);
  await b.post(drop(film, [first, next, film, last], first), 409); // Omitted the paused row.
  await b.post(drop(film, [active, ...group], first), 409);
  assert.deepEqual(stamp(file), original, 'A rejected drop must not rewrite the queue');

  // An unrelated low-priority arrival leaves the normal group valid.
  const moved = await a.post(request);
  assert.equal(moved.id, film.id);
  assert.equal(moved.version, film.version);
  assert.ok(!('pid' in moved || 'host' in moved || 'predecessor' in moved));
  await assertOrder(film, first, next, held, last);
  // A second tab still sees all the same IDs, but in the old order.
  await b.post(drop(first, group, last), 409);
  await assertOrder(film, first, next, held, last);
  await b.post(drop(first, [film, first, next, held, last], last));
  await assertOrder(film, next, held, first, last);
  const paused = await a.post(drop(held, [film, next, held, first, last], film));
  assert.equal(paused.status, 'paused');
  await assertOrder(held, film, next, first, last);
  const toEnd = drop(film, [held, film, next, first, last], null);
  const extra = await a.post({...delivery,suffix:'extra'});
  await b.post(toEnd, 409);
  await assertOrder(held, film, next, first, last, extra);
  await a.control(extra, 'cancel');
  await b.post(toEnd);
  await assertOrder(held, next, first, last, film);

  for (const job of [high, low]) await a.control(job, 'cancel');
  await a.control(held, 'resume');
  await a.control(active, 'cancel');
  gate.release();
  let prior = await a.waitForJob(active, 'cancelled');
  for (const job of [held, next, first, last, film]) {
    const done = await b.waitForJob(job, 'succeeded');
    assert.ok(Date.parse(done.startedAt) >= Date.parse(prior.finishedAt));
    prior = done;
  }
  assert.deepEqual((await a.queue()).queue, []);
});

test('a drop changes priority and position together only when both waiting groups still match', async t => {
  const {open, channel, root} = await project(t);
  const a = await open(), b = await open();
  const master = await a.post(render((await a.read()).jobs.base));
  await a.waitForJob(master, 'succeeded');
  const delivery = {kind:'deliver',base:(await a.read()).jobs.base};
  const gate = holdFirstFrame(channel);
  const second = {...render((await b.read('second')).jobs.base),video:'second'};
  const active = await b.post({...second,profile:'review',priority:'high'});
  await gate.entered();
  const lead = await a.post({...delivery,suffix:'lead',priority:'high'});
  const held = await b.control(await a.post({...delivery,suffix:'held',priority:'high'}), 'pause');
  const regular = await b.post({...delivery,suffix:'regular'});
  const film = await a.post(second);
  const across = (job, source, toPriority, target, before) =>
    ({...drop(job,source,before), toPriority, targetOrder:ids(target)});
  const promote = across(film,[regular,film],'high',[lead,held],held);
  const file = join(root,'.folio/studio-jobs/.queue.json');
  const original = stamp(file);
  for (const invalid of [
    {toPriority:undefined}, {toPriority:'normal'}, {toPriority:'urgent'}, {toPriority:null},
    {targetOrder:undefined}, {targetOrder:null}, {targetOrder:'jobs'}, {targetOrder:[false]},
    {targetOrder:[lead.id,lead.id]}, {priority:'high'}, {direction:'up'},
  ]) await b.post({...promote, ...invalid}, 400);
  for (const conflict of [
    {before:active.id}, {before:regular.id}, {before:film.id}, {before:randomUUID()},
    {targetOrder:[lead.id]}, {targetOrder:[active.id,lead.id,held.id]}, {order:[film.id]},
  ]) await b.post({...promote, ...conflict}, 409);
  await b.post(across(active,[lead,held],'low',[]), 409);
  await b.post(across(master,[regular,film],'low',[]), 409);
  assert.deepEqual(stamp(file), original);

  // A swap in either group invalidates the drop even if its anchor survives.
  for (const [job, previous] of [[held,lead],[film,regular]]) {
    await b.move(job, 'up', previous);
    const changed = stamp(file);
    await a.post(promote, 409);
    assert.deepEqual(stamp(file), changed);
    await b.move(job, 'down', previous);
  }
  const highFilm = await a.post(promote);
  assert.equal(highFilm.priority, 'high');
  assert.equal(highFilm.version, film.version);
  assert.deepEqual(ids((await b.queue()).queue), ids([active,lead,film,held,regular]));

  // The first arrival in a previously empty group also makes a drop stale.
  const demote = across(held,[lead,highFilm,held],'low',[]);
  const extra = await b.post({...delivery,suffix:'extra',priority:'low'});
  await a.post(demote, 409);
  await b.control(extra, 'cancel');
  await a.post({...demote,before:lead.id}, 409);
  const lowHeld = await a.post(demote);
  assert.equal(lowHeld.status, 'paused');
  assert.equal(lowHeld.priority, 'low');
  const lowLead = await b.post(across(lead,[lead,highFilm],'low',[lowHeld],lowHeld));
  assert.deepEqual(ids((await a.queue()).queue), ids([active,film,regular,lead,held]));
  const normalHeld = await b.post(across(lowHeld,[lowLead,lowHeld],'normal',[regular]));
  assert.equal(normalHeld.status, 'paused');
  await Promise.all([a.close(),b.close()]);

  const c = await open();
  const {queue} = await c.queue();
  assert.deepEqual(ids(queue), ids([active,film,regular,held,lead]));
  assert.deepEqual(queue.map(row => row.priority), ['high','high','normal','normal','low']);
  assert.equal(queue[3].status, 'paused');
  await c.control(held, 'resume');
  await c.control(active, 'cancel');
  gate.release();
  let prior = await c.waitForJob(active, 'cancelled');
  for (const job of [highFilm,regular,normalHeld,lowLead]) {
    const done = await c.waitForJob(job, 'succeeded');
    assert.equal(done.priority, job.priority);
    assert.equal(done.version, job.version);
    assert.ok(Date.parse(done.startedAt) >= Date.parse(prior.finishedAt));
    prior = done;
  }
  assert.deepEqual((await c.queue()).queue, []);
});

test('moving the later review above a master preserves both reserved cuts across dispatchers', async t => {
  const {open, channel} = await project(t);
  const a = await open(), b = await open();
  const gate = holdFirstFrame(channel);
  const blocker = await a.post({...render((await a.read('second')).jobs.base), video:'second'});
  await gate.entered();
  const {base} = (await a.read()).jobs;
  const master = await a.post(render(base));
  const review = await b.post(render(base, 'review'));
  await a.move(review, 'up', master);
  const before = await b.queue('first');
  assert.deepEqual(before.queue.map(row => row.id), [blocker.id, review.id, master.id]);
  assert.deepEqual(before.history.map(row => row.id), [review.id, master.id]);
  assert.equal(before.version, 'v3');
  assert.ok(before.queue.every(row => !('predecessor' in row)));
  await a.control(blocker, 'cancel');
  gate.release();
  await a.waitForJob(blocker, 'cancelled');
  const proxy = await a.waitForJob(review, 'succeeded');
  const final = await b.waitForJob(master, 'succeeded');
  assert.ok(Date.parse(final.startedAt) >= Date.parse(proxy.finishedAt));
  assert.deepEqual([proxy.version, final.version], ['v2', 'v1']);
  const ctx = await a.read();
  assert.equal(ctx.review.active, 'v1');
  assert.equal(ctx.review.build.profile, 'master');
  assert.equal(ctx.jobs.version, 'v3');
  for (const job of [proxy, final]) {
    const cut = json(join(ctx.directory, 'review/versions', job.version, 'manifest.json'));
    assert.equal(cut.studio.revision, job.result.revision);
    assert.equal(cut.video_sha256, stamp(job.result.file).sha256);
  }
});

test('a priority render cannot hide an intervening external cut from an older waiting render', async t => {
  const {open, channel, root} = await project(t);
  const a = await open();
  const gate = holdFirstFrame(channel);
  const blocker = await a.post({...render((await a.read('second')).jobs.base), video:'second'});
  await gate.entered();
  const {jobs,video} = await a.read();
  const older = await a.post({...render(jobs.base), priority:'low'});
  const file = join(dirname(channel),'external.mp4');
  ff(['-f','lavfi','-i','color=size=320x180:duration=1',file]);
  await registerStudioCut(root, video, {file, version:'v4'});
  const rush = await a.post({...render((await a.read()).jobs.base, 'review'), priority:'high'});
  await a.control(blocker, 'cancel');
  gate.release();
  await a.waitForJob(blocker, 'cancelled');
  await a.waitForJob(rush, 'succeeded');
  const stale = await a.waitForJob(older, 'failed');
  assert.match(stale.error, /changed while this job was queued/);
  const ctx = await a.read();
  assert.equal(ctx.review.active, 'v5');
  assert.deepEqual(ctx.review.versions.map(c => c.version), ['v4','v5']);
});

test('older waiting jobs default to normal priority without rewriting the project on read', async t => {
  const {root, open} = await project(t);
  const file = join(root,'.folio/studio-jobs/.queue.json');
  const legacy = ['first','second'].map(video => ({
    id:randomUUID(),video,kind:'render',profile:'review',version:'v1',status:'paused',
    host:hostname(),pid:process.pid,createdAt:new Date().toISOString(),
  }));
  write(file,legacy);
  const a = await open(), b = await open();
  const {queue} = await a.queue();
  assert.deepEqual(queue.map(j => j.priority), ['normal','normal']);
  assert.deepEqual(json(file),legacy);
  const [first, second] = queue;
  await a.prioritize(first,'normal');
  await b.move(second,'up',first);
  await a.move(second,'up',first,409);
  assert.deepEqual((await b.queue()).queue.map(j => j.id), [second.id,first.id]);
  await a.prioritize(first,'high');
  assert.deepEqual((await b.queue()).queue.map(j => [j.id,j.status,j.priority]),
    [[first.id,'paused','high'],[second.id,'paused','normal']]);
  await b.control(first,'cancel');
  await a.control(second,'cancel');
  assert.deepEqual(json(file),[]);
});

test('10-E · a full project queue refuses admission without changing waiting jobs', async t => {
  const {open,root} = await project(t);
  const {read,post} = await open();
  const file = join(root,'.folio/studio-jobs/.queue.json');
  const jobs = Array.from({length:128},(_,index) => ({
    id:randomUUID(),video:'second',kind:'deliver',suffix:String(index),version:'v1',status:'paused',
    host:hostname(),pid:process.pid,createdAt:new Date().toISOString(),priority:'normal',
  }));
  write(file,jobs);
  const before = stamp(file);
  const result = await post({...render((await read()).jobs.base),priority:'high'},409);
  assert.match(result.error,/queue is full/i);
  assert.deepEqual(stamp(file),before);
  assert.deepEqual((await read()).jobs.queue.map(row=>row.id),ids(jobs));
});

test('10-E · a waiting job cannot transfer to a copy of the project at the same path', async t => {
  const {open,channel,root} = await project(t);
  const a = await open();
  const gate = holdFirstFrame(channel);
  const first = await a.post(render((await a.read()).jobs.base));
  await gate.entered();
  const second = await a.post({...render((await a.read('second')).jobs.base),video:'second'});
  await a.control(second,'pause');
  await a.control(first,'cancel');
  gate.release();
  await a.waitForJob(first,'cancelled');
  renameSync(root,root+'-original');
  cpSync(root+'-original',root,{recursive:true});
  await a.control(second,'resume',409);
  await a.waitForJob(second,'failed');
  for (const path of [root,root+'-original']) {
    assert.equal(existsSync(join(path,'videos/second/renders')),false);
    assert.equal(json(join(path,'.folio/studio-jobs/.queue.json'))[0].status,'paused');
  }
});

test('10-F · a lost response cannot turn a stale start into another render',async t => {
  const {root,open} = await project(t);
  const a = await open();
  const request = render((await a.read()).jobs.base);
  write(join(root,'.folio/studio-jobs/first.json'),[{
    id:'missing',video:'first',kind:'render',profile:'master',version:'v1',status:'unknown',
  }]);
  await a.post(request,409);
  const {jobs} = await a.read();
  assert.equal(jobs.version,'v2');
  const next = await a.post(render(jobs.base));
  await a.waitForJob(next,'succeeded');
  assert.deepEqual((await a.read()).review.versions.map(cut => cut.version),['v2']);
});

test('10-F · another version or video cannot reuse an unresolved delivery folder',async t => {
  const {root,open,channel} = await project(t);
  const a = await open();
  await renderStudio(root,'first',{version:'v1-client',profile:'master',channel,
    episode:'palette',recordings:join(dirname(channel),'Audio')});
  const original = {video:'first',id:'copy',kind:'deliver',status:'unknown',version:'v1',suffix:'CLIENT'};
  write(join(root,'.folio/studio-jobs/first.json'),[original]);
  const {jobs} = await a.read();
  await a.post({base:jobs.base,kind:'deliver'},409);
  const other = {video:'first-v1-client',id:'other',kind:'deliver',status:'unknown',version:'v2',suffix:''};
  write(join(root,'.folio/studio-jobs/first-v1-client.json'),[other]);
  await a.post({base:jobs.base,kind:'deliver',suffix:'v2'},409);
  assert.deepEqual((await a.queue()).queue,[]);
  assert.equal(existsSync(jobs.directory),false);
  assert.equal(existsSync(jobs.directory+'-v2'),false);
});
