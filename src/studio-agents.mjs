import {randomUUID} from 'node:crypto';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {safeId} from './common.mjs';
import {ReviewConflict, ReviewError} from './review-engine.mjs';
import {studioContext} from './studio.mjs';
import {agentBook} from './studio-agent-book.mjs';
import {discoverProvider, ProviderError, runProvider} from './studio-providers.mjs';
import {assignments, draftKey, draftStage, reviseCut} from './studio-agent-tasks.mjs';
import {renderRevision} from './studio-revision.mjs';
import {beginExecution, observeProvider} from './execution-trace.mjs';

const need = (ok,message) => { if (!ok) throw new ReviewError(message); };
const pending = job => job.status === 'queued' || job.status === 'running';
const now = () => new Date().toISOString();
const agents = ['codex','antigravity'];
const checkBase = (state,base) => {
  if (state.revision !== base) throw new ReviewConflict('Agent settings changed. Reload and check the new assignments.');
};
function validProfile(profile, connection) {
  need(profile && Object.keys(profile).length === 4 &&
    ['agent','model','reasoning','speed'].every(k=>typeof profile[k]==='string' && profile[k].length <= 128),
    'Check the agent settings.');
  const model = connection?.models.find(m=>m.id===profile.model);
  need(connection?.available && model && model.reasoning.includes(profile.reasoning) && model.speeds.includes(profile.speed),
    'Connect to the agent and choose available settings before saving.');
}
function messageFor(error) {
  const cause = error.cause ?? error;
  if (cause instanceof ProviderError || cause instanceof ReviewError) return cause.message;
  if (/^A review worker is already/.test(cause.message)) return 'Another worker is already handling this video.';
  if (/^The cut or review changed|^The active cut changed|^Expected round-/.test(cause.message)) {
    return 'The cut or notes changed. Check Review Desk before retrying.';
  }
  if (/^The agent could not safely|^Overlapping edits|^Unsupported edit type|^Edit interval|^Edit value/.test(cause.message)) return cause.message;
  return 'The handoff stopped. Check the saved stage, review media and agent settings before retrying.';
}
function live(pid) {
  try { process.kill(pid,0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
function routeReview(job,ctx,state) {
  if (job.prepared && ctx.review?.active===job.prepared.version) return;
  const round = ctx.review?.rounds.find(r=>r.id===job.round);
  need(round && (round.status==='submitted' || (round.status==='in_progress' && job.claimed)),
    'Select a submitted round that has not been handled.');
  need(ctx.review.active===job.cut,'The active cut changed. Check the latest version before another pass.');
  // Never send a historical, unremapped frame as if it were for a new cut.
  need(round.version===job.cut || round.notes.every(n=>!['submitted','in_progress'].includes(n.status) || n.replies.length),
    'This review belongs to an older cut. Check the active version before submitting new notes.');
  const notes = round.notes.filter(n=>['submitted','in_progress','reopened'].includes(n.status));
  need(notes.length,'No outstanding notes.');
  job.assignments = assignments(state.profiles,state.route,notes);
  job.target = job.assignments.map(a=>a.target).join(', ');
}

export function agentService(root,changed,{dir,discover=discoverProvider,run=runProvider,render=renderRevision,trace}={}) {
  const book = agentBook(root,dir);
  const connections = new Map(), controllers = new Map(), waiting = new Set();
  let pumping = false, closed = false;
  const view = (video,local=true) => {
    try { return book.view(video,local); }
    catch (error) {
      if (!(error instanceof ReviewError) || error.statusCode!==500) throw error;
      return {local:false,revision:0,enabled:false,route:'auto',profiles:{},jobs:[],unavailable:true};
    }
  };
  const discoverAgent = async agent => {
    need(agents.includes(agent),'Choose Codex or Antigravity.');
    const result = await discover(agent);
    connections.set(agent,result);
    return result;
  };
  async function save(op) {
    const {video,base,profile,target,enabled,route} = op;
    const ctx = studioContext(root,video,target);
    need(typeof enabled==='boolean' && Object.hasOwn(ctx.items,target),'Choose a stage and automation setting.');
    const stopping = [];
    await book.update(video,state=>{
      checkBase(state,base);
      if (profile===null) delete state.profiles[target];
      else {
        if (!isDeepStrictEqual(profile,state.profiles[target])) validProfile(profile,connections.get(profile?.agent));
        state.profiles[target] = profile;
      }
      need(!enabled || Object.keys(state.profiles).length,'Assign an agent before enabling automatic review.');
      if (enabled && route==='auto') need(Object.keys(state.profiles).some(t=>t.startsWith('scene/') ||
        ['scenes','audio','review','assembly'].includes(t)), 'Choose a specific stage to handle reviews.');
      need(route==='auto' || Object.hasOwn(state.profiles,route),'Choose a stage with a saved agent.');
      state.route = route;
      state.enabled = enabled;
      state.revision++;
      for (const job of state.jobs.filter(pending)) {
        if ((job.automatic && !enabled) || job.assignments.some(g=>!isDeepStrictEqual(state.profiles[g.target],g.profile))) {
          stopping.push([job.id,cancel(job)]);
        }
      }
    });
    for (const [id,controller] of stopping) {
      if (controller) controller.abort();
      else trace?.forget(id);
    }
  }
  function cancel(job) {
    need(!job.step.startsWith('Registering ') && job.step!=='Saving draft','The result is already being saved.');
    if (job.status==='running') need(controllers.has(job.id),'Manage this running job from the Studio server that started it.');
    Object.assign(job,{status:'cancelled',message:'Stopped by the host.',updated:now()});
    return controllers.get(job.id);
  }
  async function enqueue(op,automatic=false) {
    const {video} = op;
    if (automatic && !book.read(video).enabled) return;
    const draft = op.action==='agent-draft';
    const ctx = studioContext(root,video,draft ? op.target : null);
    const queued = await book.update(video,state=>{
      if (automatic && !state.enabled) return;
      if (!automatic) checkBase(state,op.base);
      const time = now();
      const job = {id:randomUUID(),status:'queued',step:'Waiting',message:'',version:null,created:time,updated:time,
        target:draft ? op.target : 'review',round:draft ? null : op.round,cut:ctx.review?.active,
        automatic,assignments:[],results:{}};
      if (draft) {
        need(Object.hasOwn(ctx.items,op.target) && state.profiles[op.target],'Save an agent for this stage first.');
        need(typeof op.instruction==='string' && op.instruction.trim() && op.instruction.length<=8000,
          'Add a stage instruction of up to 8000 characters.');
        job.input = draftKey(ctx);
        job.instruction = op.instruction.trim();
        job.assignments = [{target:op.target,profile:state.profiles[op.target]}];
      } else {
        need(/^round-\d+$/.test(op.round),'Choose a review round.');
        try { routeReview(job,ctx,state); }
        catch (error) {
          if (!automatic) throw error;
          Object.assign(job,{status:'failed',message:messageFor(error),step:'Choosing an agent'});
        }
      }
      need(!state.jobs.some(j=>pending(j) && (draft ? !j.round && j.target===op.target : j.round===op.round)),
        'This handoff is already queued.');
      state.jobs.unshift(job);
      if (job.status==='queued') return job.id;
    });
    if (queued) trace?.queued(queued);
    wake(video);
  }
  async function control(op) {
    const {video} = op;
    let retry;
    const stopping = await book.update(video,state=>{
      checkBase(state,op.base);
      const job = state.jobs.find(j=>j.id===op.id);
      need(job,'Unknown handoff.');
      if (op.action==='agent-cancel') {
        need(pending(job),'This job already finished.');
        return cancel(job);
      }
      need(['failed','cancelled'].includes(job.status),'Only failed or stopped handoffs can be retried.');
      need(!controllers.has(job.id),'Wait for the previous attempt to stop.');
      need(!state.jobs.some(j=>pending(j) && (job.round ? j.round===job.round : !j.round && j.target===job.target)),
        'This handoff is already queued.');
      if (job.round) routeReview(job,studioContext(root,video),state);
      else {
        need(state.profiles[job.target],'Save an agent before retrying.');
        job.assignments = [{target:job.target,profile:state.profiles[job.target]}];
      }
      // Other Studio processes can still remember the old wait. Distinguish
      // retries even if both queues were saved in the same millisecond.
      retry = (job.retries ?? 0) + 1;
      Object.assign(job,{automatic:false,status:'queued',step:'Waiting',message:'',updated:now(),retries:retry});
    });
    if (stopping) stopping.abort();
    else if (op.action==='agent-cancel') trace?.forget(op.id);
    else trace?.queued(op.id,retry);
    wake(video);
  }
  async function change(op) {
    if (op.action==='agent-discover') return discoverAgent(op.agent);
    if (op.action==='agent-save') await save(op);
    else if (op.action==='agent-send' || op.action==='agent-draft') await enqueue(op);
    else if (op.action==='agent-retry' || op.action==='agent-cancel') await control(op);
    else throw new ReviewError('Unknown agent action.');
    return view(op.video);
  }
  // Run at most one handoff per Studio service. A durable claim prevents
  // other Studio windows/servers from dispatching the same job twice.
  async function execute(video,job) {
    const controller = new AbortController();
    const {signal} = controller;
    controllers.set(job.id,controller);
    const update = patch => book.update(video,state=>{
      const saved = state.jobs.find(j=>j.id===job.id);
      need(saved?.status==='running' && saved.pid===process.pid,'The job was stopped.');
      Object.assign(saved,patch,{updated:now()});
    });
    const progress = (step,patch) => update({step,...patch});
    const timing = beginExecution('review');
    let outcome = 'failure';
    const ask = async (profile,prompt,schema,images) => {
      await progress('Waiting for '+(profile.agent==='codex' ? 'Codex' : 'Antigravity'));
      signal.throwIfAborted();
      timing?.phase(null);
      const check = observeProvider();
      try { return await run({profile,prompt,schema,images,signal}); }
      finally { check?.(); }
    };
    try {
      timing?.phase('prepare');
      const request = {root,video,job,ask,progress,signal,render,timing};
      const version = await (job.round ? reviseCut(request) : draftStage(request));
      await update({status:'returned',step:job.round ? 'Awaiting review' : 'Draft saved',version,results:{},instruction:null,prepared:null});
      outcome = 'success';
    } catch (e) {
      timing?.phase(null);
      if (signal.aborted) outcome = 'cancelled';
      if (!signal.aborted || closed) {
        await update({status:'failed',message:signal.aborted ?
          'Studio stopped. Check the last result before retrying.' : messageFor(e)});
      }
    } finally {
      timing?.finish(outcome);
      controllers.delete(job.id);
      changed();
    }
    return outcome;
  }
  async function pump() {
    pumping = true;
    try {
      while (waiting.size && !closed) {
        const video = waiting.values().next().value;
        waiting.delete(video);
        try {
          const job = await book.update(video,state=>{
            if (closed || state.jobs.some(j=>j.status==='running')) return;
            const next = state.jobs.findLast(j=>j.status==='queued');
            if (!next) return;
            Object.assign(next,{status:'running',pid:process.pid,step:'Preparing',updated:now()});
            return next;
          });
          if (!job) continue;
          if (trace) await trace.run(job.id,()=>execute(video,job),job.retries);
          else await execute(video,job);
          if (book.read(video).jobs.some(j=>j.status==='queued')) waiting.add(video);
        } catch { console.error('Studio could not update the private agent job record. Check host permissions.'); }
      }
    } finally { pumping = false; }
  }
  function wake(video) {
    waiting.add(video);
    if (!pumping && !closed) void pump();
  }
  // Recover queued work only. Never replay an interrupted provider turn.
  async function recover() {
    for (const entry of readdirSync(join(root,'videos'),{withFileTypes:true})) {
      if (!entry.isDirectory() || !safeId(entry.name)) continue;
      const video = entry.name;
      try {
        const {jobs} = book.read(video);
        if (jobs.some(j=>j.status==='running' && !live(j.pid))) {
          await book.update(video,state=>{
            for (const job of state.jobs) if (job.status==='running' && !live(job.pid)) {
              Object.assign(job,{status:'failed',message:'Interrupted. Check the previous attempt before retrying.',updated:now()});
            }
          });
        }
        if (jobs.some(j=>j.status==='queued')) wake(video);
      } catch { /* An unavailable connection must never start a provider. */ }
    }
  }
  return {view,change,recover,submit:(video,round)=>enqueue({video,round},true),
    close() { closed=true; for (const c of controllers.values()) c.abort(); }};
}
