import {icon} from './icons.js';

const providers = {codex:'Codex', antigravity:'Antigravity'};
const statuses = {queued:'Queued', running:'Working', failed:'Needs attention', returned:'Returned', cancelled:'Cancelled'};
const active = job => ['queued','running'].includes(job.status);
const title = value => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_',' ');
const modelName = p => p.model + ' · ' + (p.reasoning === 'default' && p.speed === 'default'
  ? 'Provider defaults' : title(p.reasoning) + ' reasoning · ' + title(p.speed) + ' speed');
const profileName = p => providers[p.agent] + ' · ' + modelName(p);
const note = 'Agents may receive your brief, saved text, discussion, review notes and marked frames. Requests use your signed-in plans and count toward usage limits.';
const capabilities = 'Agents can extend the ending, adjust brightness, contrast, saturation or volume, zoom in and add text. Changes apply to a new cut. Source scenes stay intact.';

function choices(select, entries, value) {
  select.replaceChildren(...entries.map(([key,label]) => new Option(label,key)));
  select.value = value;
}

function configure({dialog, modal, target, labels, submit, change, save}, state) {
  const {profiles, route, enabled, revision} = state;
  dialog('Stage agents', `<form id="agentForm">
    <div class="pair">
      <label>Stage<select id="agentTarget" name="target"></select></label>
      <label>Agent<select name="agent">
        <option value="">Manual</option>
        <option value="codex">Codex</option>
        <option value="antigravity">Antigravity</option>
      </select></label>
    </div>
    <div class="agent-connection" hidden>
      <p class="tip" role="status"></p>
      <button type="button" id="agentRefresh" aria-label="Check connection" title="Check connection">${icon('refresh')}</button>
    </div>
    <div id="agentOptions" hidden>
      <label>Model<select name="model"></select></label>
      <div class="pair">
        <label>Reasoning<select name="reasoning"></select></label>
        <label>Speed<select name="speed" aria-describedby="speedHint"></select></label>
      </div>
      <p id="speedHint" class="tip"></p>
    </div>
    <div class="agent-routing">
      <h3>Reviews for this video</h3>
      <label class="agent-enable"><input type="checkbox" id="agentEnabled" name="enabled" autocomplete="off">Send new reviews automatically on Submit</label>
      <label>Route review notes to<select id="agentRoute" name="route"></select></label>
      <p class="tip" id="agentRouteHint"></p>
      <details><summary>What can change in a cut?</summary><p class="tip">${capabilities}</p></details>
    </div>
    <p class="tip">${note} Automatic handoff also applies to submissions from paired browsers.</p>
    <p role="alert" class="alert" hidden></p>
    <button id="saveAgent" type="submit" class="primary">Save agent settings</button>
  </form>`);
  const form = modal.querySelector('#agentForm');
  const {target:stage,agent,model,reasoning,speed,enabled:automatic,route:destination} = form.elements;
  const profile = () => profiles[stage.value];
  const connection = form.querySelector('.agent-connection');
  const status = connection.querySelector('p');
  const retry = form.querySelector('#agentRefresh');
  const button = form.querySelector('#saveAgent');
  const options = form.querySelector('#agentOptions');
  const speedHint = form.querySelector('#speedHint');
  const hint = form.querySelector('#agentRouteHint');
  const error = form.querySelector('[role=alert]');
  const visible = () => modal.open && form.isConnected;
  let ticket = 0, models = [], loading = false;
  choices(stage, Object.entries(labels).map(([key,label]) =>
    [key, profiles[key] ? label + ' · ' + providers[profiles[key].agent] : label]), target);
  automatic.checked = enabled;

  function update() {
    const assigned = Object.keys(labels).filter(key => key === stage.value ? agent.value : profiles[key]);
    const selected = destination.value || route;
    const destinations = assigned.map(key => [key,labels[key] + ' · ' +
      providers[key === stage.value ? agent.value : profiles[key].agent]]);
    choices(destination, [['auto','By scene and note type'], ...destinations], selected);
    destination.disabled = !assigned.length;
    automatic.disabled = !assigned.length && !automatic.checked;
    const fallback = assigned.includes('review') ? 'Final review' : assigned.includes('assembly') ? 'Assembly' : '';
    hint.textContent = !assigned.length ? 'Assign an agent to use review handoff.'
      : destination.value === 'auto' ? 'Scene and audio notes go to their assigned agents. ' +
        (fallback ? fallback + ' takes other notes.' : 'Assign Final review or Assembly to cover unmatched notes.')
      : 'All notes go to one stage, including notes on sound and individual scenes.';
    const canRoute = fallback || assigned.some(key => key === 'scenes' || key === 'audio' || key.startsWith('scene/'));
    let invalid = '';
    if (models.length && (!model.value || !reasoning.value || !speed.value)) {
      invalid = 'An existing choice is unavailable. Choose supported settings.';
    } else if (automatic.checked && !assigned.length) {
      invalid = 'Turn off automatic handoff before removing the last agent.';
    } else if (!destination.value && assigned.length) {
      invalid = 'Choose a new destination for review notes.';
    } else if (automatic.checked && destination.value === 'auto' && !canRoute) {
      invalid = 'Choose a specific stage for these reviews or assign a Final review agent.';
    }
    error.hidden = !invalid;
    error.textContent = invalid;
    const prior = profile() || {};
    button.disabled = loading || !!invalid || (!!agent.value && !models.length && agent.value !== prior.agent);
    const changed = agent.value !== (prior.agent || '') || (models.length &&
      (model.value !== prior.model || reasoning.value !== prior.reasoning || speed.value !== prior.speed));
    // Only one assignment is written at a time. Keep changes in place until saved or dismissed.
    if (changed && document.activeElement === stage) agent.focus();
    stage.disabled = !!changed;
    speedHint.textContent = speed.value !== 'default' ? 'Faster speeds can consume extra credits or incur charges.'
      : speed.options.length === 1 ? 'This model offers only its default speed.' : '';
    speedHint.classList.toggle('caution', speed.value !== 'default');
    speedHint.hidden = !speedHint.textContent;
  }
  function selectModel(saved) {
    const selected = models.find(m => m.id === model.value);
    for (const [field,values] of [[reasoning,selected?.reasoning],[speed,selected?.speeds]]) {
      const menu = values || [];
      const level = selected?.defaultReasoning;
      choices(field, menu.map(v => [v,field === reasoning && v === 'default' && level && level !== 'default'
        ? 'Default (' + title(level) + ')' : title(v)]), saved?.[field.name] || 'default');
      field.disabled = !selected || (menu.length === 1 && !!field.value);
    }
    update();
  }
  async function discover() {
    const current = ++ticket;
    const id = agent.value;
    if (document.activeElement === retry) agent.focus();
    const saved = profile()?.agent === id ? profile() : null;
    models = [];
    options.hidden = true;
    connection.hidden = !id;
    loading = !!id;
    retry.disabled = loading;
    status.textContent = 'Checking ' + providers[id] + '…';
    status.className = 'tip';
    update();
    if (!id) return;
    try {
      const data = await change({action:'agent-discover', agent:id});
      if (current !== ticket || !visible()) return;
      if (!data.available || !data.models.length) throw Error(data.message || 'No models available.');
      models = data.models;
      choices(model, models.map(m => [m.id,m.label || m.id]), saved?.model || data.defaultModel);
      status.textContent = providers[id] + ' connected';
      status.classList.add('connected');
      options.hidden = false;
    } catch (e) {
      if (current !== ticket || !visible()) return;
      status.textContent = e.message + (saved ? ' Saved selection retained.' : '');
      status.classList.add('unavailable');
    } finally {
      if (current === ticket && visible()) {
        retry.disabled = loading = false;
        if (models.length) selectModel(saved);
        else update();
      }
    }
  }
  stage.onchange = () => { agent.value = profile()?.agent || ''; discover(); };
  retry.onclick = agent.onchange = discover;
  model.onchange = () => selectModel(null);
  for (const field of [reasoning,speed,automatic,destination]) field.onchange = () => update();
  stage.onchange();
  submit(form, async () => {
    const assignment = !agent.value ? null : !models.length ? profile() :
      {agent:agent.value,model:model.value,reasoning:reasoning.value,speed:speed.value};
    await save(form, {action:'agent-save',base:revision,target:stage.value,profile:assignment,
      enabled:automatic.checked,route:destination.value || 'auto'}, 'Saved agent settings.');
  });
}

function draft({dialog,modal,submit,save,target,labels,esc,clean}, state) {
  if (!clean()) return;
  const profile = state.profiles[target];
  dialog('Request a draft', `<form id="agentDraftForm">
    <div><h3>${esc(labels[target])}</h3><p>${esc(profileName(profile))}</p></div>
    <label>Instructions<textarea required maxlength="8000" name="instruction" rows="4" placeholder="What should change?"></textarea></label>
    <p class="tip">The agent receives your instructions, the brief, discussion and saved text. This uses your plan and creates a new text revision. It won’t render or publish anything.</p>
    <p role="alert" class="alert" hidden></p>
    <button class="primary" type="submit" id="sendDraft">Request draft</button>
  </form>`);
  const form = modal.querySelector('#agentDraftForm');
  submit(form, data => save(form, {action:'agent-draft',base:state.revision,target,instruction:data.instruction}, 'Draft requested.'));
}

function confirmAction({dialog,modal,submit,save,esc,labels,clean}, state, action, job) {
  if (action !== 'agent-cancel' && !clean()) return;
  const {round,id,target} = job;
  const cancel = action === 'agent-cancel';
  const label = cancel ? 'Cancel job' : action === 'agent-send' ? 'Send to agent' : 'Retry job';
  const automatic = round && state.route === 'auto';
  const selected = Object.entries(state.profiles).filter(([key]) => automatic
    ? ['review','assembly','scenes','audio'].includes(key) || key.startsWith('scene/')
    : key === (round ? state.route : target));
  if (!cancel && !selected.length) return dialog('Choose a stage agent', '<p>Open Stage agents and assign a destination for this request.</p>');
  dialog(label, `<form id="agentActionForm">
    <h3>${esc(round || labels[target])}</h3>
    ${cancel ? '<p>Stopping this job won’t refund any usage already consumed.</p>'
      : `${automatic ? '<p class="tip">Only the stages matching your review will receive notes.</p>' : ''}
      <div>${selected.map(([key,p]) => `<p><b>${esc(labels[key])}</b><br>${esc(profileName(p))}</p>`).join('')}</div>
      ${round ? '<p class="tip">' + capabilities + '</p>' : ''}
      <p class="tip">${note}${action === 'agent-retry' ? ' Check for a returned result before retrying.' : ''}</p>`}
    <p role="alert" class="alert" hidden></p>
    <button type="submit" class="primary" id="confirmAgentAction">${label}</button>
  </form>`);
  const form = modal.querySelector('#agentActionForm');
  submit(form, () => save(form, {action,base:state.revision,...(id ? {id} : {round})},
    cancel ? 'Cancellation requested.' : 'Handoff requested.'));
}

export function mountAgents(tools) {
  const {ctx,home,target,esc,href,modal,dialog,change,notice,poll,refresh} = tools;
  const sceneIds = Object.keys(ctx.items).filter(id => id.startsWith('scene/'));
  const labels = Object.fromEntries(home.stages.map(s => [s.id,s.label]));
  for (const id of sceneIds) labels[id] = 'Scene · ' + id.slice(6);
  const button = document.getElementById('agents');
  const summary = document.getElementById('agentSummary');
  const jobs = document.getElementById('agentJobs');
  let state = ctx.agents, previous, history, timer, serial = 0, failures = 0;

  async function save(form,op,message) {
    const error = form.querySelector('[role=alert]');
    error.hidden = true;
    const fields = [...form.querySelectorAll('input:enabled, textarea:enabled, select:enabled, button:enabled')];
    for (const control of fields) control.disabled = true;
    const current = () => modal.open && form.isConnected;
    try {
      const updated = await change(op);
      if (current()) modal.close();
      notice(message);
      if (!button.isConnected) return;
      serial++;
      show(updated);
    } catch (e) {
      if (!current()) return notice(e.message);
      error.hidden = false;
      error.textContent = e.message;
      for (const control of fields) control.disabled = false;
    }
  }
  const actions = {...tools,save,labels};
  button.onclick = () => {
    if (state.local) return configure(actions,state);
    dialog('Stage agents', `<p>Manage agents on the host computer.</p>
      <p>${state.enabled ? 'Automatic review handoff is on.' : 'Automatic review handoff is off.'}</p>
      ${Object.entries(state.profiles).map(([key,p]) =>
        `<h3>${esc(labels[key])}</h3><p>${esc(profileName(p))}</p>`).join('')}`);
  };
  const send = document.querySelectorAll('[data-agent-send]');
  for (const control of send) {
    control.onclick = () => confirmAction(actions,state,'agent-send',{round:control.dataset.agentSend});
  }
  function jobRow(job) {
    const name = job.round || labels[job.target];
    const result = job.status === 'returned' && job.version;
    const link = job.round ? '/?' + new URLSearchParams({project:ctx.video.id,version:job.version,round:job.round}) : href(ctx.video.id,job.target);
    const details = job.assignments?.map(g => labels[g.target] + ' · ' + profileName(g.profile));
    const control = active(job) ? 'cancel' : ['failed','cancelled'].includes(job.status) ? 'retry' : null;
    return `<div class="agent-job" data-status="${esc(job.status)}">
      <strong>${esc(statuses[job.status])} · ${esc(name)}${result ? ' · ' + esc(result) : ''}</strong>
      ${job.message || job.step ? '<p>' + esc(job.message || job.step) + '</p>' : ''}
      ${details?.length ? '<details><summary>Assignments</summary>' + details.map(s => '<p>'+esc(s)+'</p>').join('') + '</details>' : ''}
      ${result ? `<a href="${esc(link)}">Open ${job.round ? esc(result) : 'stage'} ${icon('upRight')}</a>` : ''}
      ${state.local && control ? `<button type="button" data-agent-${control}="${esc(job.id)}">${title(control)}</button>` : ''}
    </div>`;
  }
  jobs.onclick = e => {
    const control = e.target.closest('button');
    if (!control) return;
    const job = state.jobs.find(j => j.id === (control.dataset.agentCancel || control.dataset.agentRetry));
    if (job) confirmAction(actions,state,active(job) ? 'agent-cancel' : 'agent-retry',job);
  };
  function show(updated) {
    state = updated;
    const profile = state.profiles[target];
    const route = state.route === 'auto' ? 'By scene and note type' : labels[state.route];
    const header = JSON.stringify([state.enabled,state.route,state.profiles]);
    if (previous !== header) {
      previous = header;
      button.classList.toggle('configured',!!profile);
      summary.innerHTML = `<button class="agent-profile" type="button" aria-haspopup="dialog">
          <span>${icon('agents')}${profile ? providers[profile.agent] : state.local ? 'Assign an agent' : 'View assignments'}${icon('next')}</span>
          ${profile ? `<span>${esc(modelName(profile))}</span>` : ''}
        </button>
        ${profile && state.local ? '<button type="button" id="draftAgent" class="all">Request a draft</button>' : ''}
        <p class="agent-mode${state.enabled ? ' active' : ''}">${state.enabled ? 'Auto handoff on · ' + esc(route) : 'Manual review'}</p>`;
      summary.querySelector('.agent-profile').onclick = button.onclick;
      const request = summary.querySelector('#draftAgent');
      if (request) request.onclick = () => draft(actions,state);
    }
    const listener = document.getElementById('reviewListener');
    if (listener) {
      const watching = ctx.review.watcher.active;
      const working = state.jobs.find(j => j.round && active(j));
      listener.textContent = working ? working.round + ' · ' + (working.step || statuses[working.status])
        : state.enabled ? 'Auto handoff on · ' + route : watching ? 'Listener active' : 'Manual review';
      document.getElementById('reviewWaiting').hidden = watching || state.enabled || !!working;
    }
    for (const control of send) {
      control.hidden = !Object.keys(state.profiles).length || state.jobs.some(j => j.round === control.dataset.agentSend && active(j));
    }
    const recent = state.jobs.filter(j => j.round || j.target === target || active(j));
    const rows = recent.map(jobRow);
    const content = rows.slice(0,3).join('') + (rows.length > 3
      ? `<details class="agent-history"><summary>Older requests (${rows.length-3})</summary>${rows.slice(3).join('')}</details>` : '');
    if (history !== content) {
      history = content;
      const expanded = jobs.querySelector('.agent-history')?.open;
      jobs.innerHTML = content;
      if (expanded) jobs.querySelector('.agent-history')?.setAttribute('open','');
    }
    clearTimeout(timer);
    if (state.enabled || state.jobs.some(active)) timer = setTimeout(check, 2400);
  }
  async function check() {
    if (!button.isConnected) return;
    if (document.hidden) { timer = setTimeout(check, 2400); return; }
    const ticket = serial;
    try {
      const updated = await poll();
      if (!button.isConnected || ticket !== serial) return;
      failures = 0;
      const finished = updated.jobs.some(job => job.status === 'returned' &&
        !state.jobs.some(before => before.id === job.id && before.status === 'returned'));
      show(updated);
      if (finished) await refresh();
    } catch {
      if (button.isConnected && ticket === serial) {
        if (++failures === 2) notice('Could not check agent progress. Reconnecting…');
        timer = setTimeout(check,5000);
      }
    }
  }
  show(state);
  return () => { serial++; clearTimeout(timer); };
}
