import {icon} from './icons.js';
import {queueDrag} from './queue-drag.js';

const live = job => ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(job?.status);
const stopped = job => job?.status === 'cancelled' || job?.status === 'failed';
const waiting = job => !job?.startedAt && ['queued','paused'].includes(job?.status);
const priorityOf = job => job?.priority || 'normal';
const levels = {high:'High', normal:'Normal', low:'Low'};
const priorities = Object.entries(levels).map(([level,name]) =>
  `<option value="${level}"${level === 'normal' ? ' selected' : ''}>${name}</option>`).join('');
const labels = {queued:'Queued', running:'Running', pausing:'Pausing', paused:'Paused', cancelling:'Cancelling',
  cancelled:'Cancelled', succeeded:'Completed', failed:'Failed', unknown:'Outcome unknown'};
const title = job => (job.kind === 'deliver' ? 'Delivery' + (job.suffix ? ' · ' + job.suffix : '')
  : job.profile === 'master' ? 'Master render' : 'Review render') + ' ' + job.version;
const stateLabel = job => job.finalizing && live(job) ? 'Finalizing' : labels[job.status];
const jobHref = (href,job) => href(job.video,job.kind === 'render' ? 'assembly' : 'release') +
  '&' + new URLSearchParams({job:job.id});

function elapsed(job) {
  const start = Date.parse(job.startedAt || job.createdAt);
  const end = job.finishedAt || job.pausedAt;
  const ms = (end ? Date.parse(end) : Date.now()) - start - (job.pausedMs || 0);
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function progress(job, esc, compact = false) {
  const {phase, message, completed, total, unit} = job.progress || {};
  const count = Number.isFinite(completed) && total > 0 && Number.isFinite(total);
  const step = String(phase || '').replaceAll('-', ' ').replace(/^./, c => c.toUpperCase());
  const caption = job.status === 'paused' ? (job.startedAt ? 'Holding the queue until resumed' : 'Skipped until resumed')
    : job.status === 'queued' ? 'Waiting for a free slot' : message || step;
  const bar = count || (job.status !== 'paused' && (job.startedAt || !compact));
  const paused = !compact && job.status === 'paused' && message;
  return `<p>${esc(caption)}${count ? ' · ' + completed + ' / ' + total + ' ' + esc(unit) : ''}</p>
    ${paused ? '<p>Last step · '+esc(message)+'</p>' : ''}
    ${bar ? `<progress ${compact ? '' : 'id="jobProgress"'} data-phase="${esc(phase)}" aria-label="Job progress" ${count ? `max="${total}" value="${completed}"` : ''}></progress>` : ''}`;
}

// Jobs retain their row and keyboard focus across progress and position changes.
function mountQueue({queuePanel:panel, home, href, esc, notice}, model, send) {
  const names = new Map(home.videos.map(v => [v.id, v.title]));
  panel.innerHTML = `<summary>${icon('history')} Project queue · <span></span></summary>
    <p class="queue-empty">No jobs waiting or running.</p>
    <div class="queue-guide">
      <p id="queueOrder">Use Priority and the move buttons. Drag onto a waiting job to match its priority or onto a group to join the end.</p>
      <div class="queue-bands" role="group" aria-label="Waiting jobs by priority">
        ${Object.entries(levels).map(([level,name]) =>
          `<div data-level="${level}" title="Drop at the end of ${name} priority">${name} <span></span></div>`).join('')}
      </div>
    </div>
    <p id="queueError" class="alert" role="alert" hidden></p>
    <span id="queueUpdate" role="status"></span><ol></ol>`;
  const list = panel.querySelector('ol');
  const problem = panel.querySelector('#queueError');
  const rows = new Map();
  const guide = panel.querySelector('.queue-guide');
  const bands = guide.querySelector('.queue-bands');
  const drag = queueDrag(list, bands, levels, send, notice);
  let focus;
  function makeRow(job) {
    const row = document.createElement('li');
    row.dataset.jobId = job.id;
    row.dataset.video = job.video;
    const name = names.get(job.video) || job.title;
    row.innerHTML = `<div class="queue-place">
        <span class="queue-grip" aria-hidden="true">${icon('grip')}</span>
        <span class="queue-slot"></span>
      </div>
      <div class="queue-info"><a href="${esc(jobHref(href,job))}">${esc(name || job.video)}</a>
        ${name && name !== job.video ? '<span> · ' + esc(job.video) + '</span>' : ''}
        <div>${esc(title(job))}</div></div>
      <div class="queue-state"><b></b><div></div></div>
      <div class="queue-order">
        <select aria-label="Priority" aria-describedby="queueOrder">${priorities}</select>
        <button type="button" aria-label="Move up" title="Move up" data-direction="up">${icon('prev')}</button>
        <button type="button" aria-label="Move down" title="Move down" data-direction="down">${icon('next')}</button>
      </div>
      <div class="actions"><button type="button" class="toggle"></button><button type="button" data-control="cancel">Cancel</button></div>`;
    const toggle = row.querySelector('.toggle'), priority = row.querySelector('select');
    const base = {action:'job-control', video:job.video, id:job.id};
    priority.onchange = () => {
      const fromPriority = row.dataset.priority;
      if (priority.disabled || priority.value === fromPriority) return;
      send({...base, control:'priority', fromPriority, priority:priority.value});
    };
    row.onclick = event => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      const {direction, neighbor, control} = button.dataset;
      if (direction && neighbor) send({...base, control:'move', direction, neighbor, fromPriority:row.dataset.priority});
      else if (control) send({...base, control});
    };
    return {row, toggle, priority, grip:row.querySelector('.queue-grip'), arrows:row.querySelectorAll('[data-direction]'),
      slot:row.querySelector('.queue-slot'), label:row.querySelector('b'),
      details:row.querySelector('.queue-state div'), cancel:row.querySelector('[data-control=cancel]')};
  }
  function draw() {
    const {queue, pending, error, offline} = model;
    const locked = pending || offline || !!model.storageError;
    if (list.contains(document.activeElement)) focus = document.activeElement;
    const ids = new Set(queue.map(job => job.id));
    if ((!rows.size && queue.length) || error || offline) panel.open = true;
    panel.querySelector('summary span').textContent = String(queue.length);
    panel.querySelector('.queue-empty').hidden = queue.length > 0 || offline;
    const groups = {high:[],normal:[],low:[]};
    for (const job of queue) if (waiting(job)) groups[priorityOf(job)].push(job.id);
    guide.hidden = !queue.some(waiting);
    for (const band of bands.children) {
      const count = String(groups[band.dataset.level].length);
      if (band.firstElementChild.textContent !== count) band.firstElementChild.textContent = count;
    }
    problem.hidden = !(error || offline);
    problem.textContent = error || (offline ? 'Unable to check the queue. Reconnecting…' : '');
    if (model.storageError) problem.dataset.unconfirmed = 'true';
    for (const [id, item] of rows) {
      if (ids.has(id)) continue;
      item.row.remove();
      rows.delete(id);
    }
    queue.forEach((job, i) => {
      if (!rows.has(job.id)) rows.set(job.id, makeRow(job));
      const item = rows.get(job.id);
      const {row, toggle, cancel, priority, arrows, grip} = item;
      if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null);
      row.dataset.status = job.status;
      const level = priorityOf(job);
      row.dataset.priority = level;
      if (!pending && priority.value !== level) priority.value = level;
      priority.disabled = locked || job.finalizing || !waiting(job);
      arrows.forEach(button => {
        const neighbor = queue[i + (button.dataset.direction === 'up' ? -1 : 1)];
        const movable = waiting(job) && waiting(neighbor) && priorityOf(neighbor) === level;
        button.disabled = priority.disabled || !movable;
        button.dataset.neighbor = movable ? neighbor.id : '';
      });
      grip.hidden = !waiting(job);
      grip.toggleAttribute('data-enabled', !priority.disabled);
      grip.title = 'Drag to reorder or change priority';
      item.slot.textContent = job.startedAt ? 'Active' : '#' + (i + 1);
      item.label.textContent = stateLabel(job) + (job.startedAt ? ' · ' + elapsed(job) : '');
      const html = progress(job, esc, true);
      if (item.html !== html) {
        item.html = html;
        item.details.innerHTML = html;
      }
      const resume = job.status === 'paused';
      toggle.dataset.control = resume ? 'resume' : 'pause';
      toggle.textContent = resume ? 'Resume' : 'Pause';
      toggle.disabled = cancel.disabled = locked || job.finalizing || !['queued','running','paused'].includes(job.status);
    });
    drag.reconcile(groups, locked);
    // Disabling or reparenting a focused control can send focus to the page.
    // Keep the user on the same job unless they have moved elsewhere.
    if (!pending && focus) {
      if (panel.open && document.activeElement === document.body) {
        const row = focus.closest('li');
        const fallback = row?.isConnected && row.querySelector('select:enabled,button.toggle:enabled');
        const control = focus.isConnected && !focus.disabled ? focus : fallback || panel.querySelector('summary');
        control.focus({preventScroll:true});
      }
      focus = null;
    }
  }
  return {draw, dispose:drag.dispose};
}

function mountVideo(panel, {ctx, target, esc, href, clean, notice, refresh}, model, send) {
  const {jobs, review, video} = ctx;
  const kind = target === 'assembly' ? 'render' : target === 'release' ? 'deliver' : null;
  const render = kind === 'render';
  const available = render ? jobs?.source : jobs?.directory && review?.build?.profile === 'master' && !review.build.stale;
  const stage = name => href(video.id, name);
  const get = id => panel.querySelector('#' + id);
  const shortcut = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘Enter' : 'Ctrl+Enter';
  const ids = new URL(location.href).searchParams.getAll('job');
  // An empty or repeated parameter is an invalid selection, never permission
  // to show a different attempt. Read the current URL on every remount.
  let watching = ids.length ? (ids.length === 1 ? ids[0] : '') : null;
  let stale = false;
  function follow(id) {
    watching = id;
    const url = new URL(location.href);
    if (id === null) url.searchParams.delete('job');
    else url.searchParams.set('job',id);
    history.replaceState(history.state,'',url);
  }
  function selected() {
    if (watching === null || !/^[A-Za-z0-9_-]{1,128}$/.test(watching)) return;
    const matches = model.history.filter(entry => entry.id === watching);
    if (matches.length === 1 && Object.hasOwn(labels,matches[0].status) && matches[0].video === video.id &&
        (!kind || matches[0].kind === kind)) return matches[0];
  }
  const active = model.history.find(entry => live(entry) && (!kind || entry.kind === kind));
  if (watching === null && active) watching = active.id;

  // Keep controls separate from the part updated by the progress poll.
  function settings() {
    if (!kind) return '';
    if (render) return `<div class="row">
      <h3>Render <span id="jobVersion">${esc(jobs?.version)}</span></h3>
      <label class="profile">Render profile<select id="renderProfile">
        <option value="review">Review</option><option value="master">Master</option></select></label>
      </div>
      ${available ? `<p>Source · ${esc(jobs.source)}</p>
        <label class="trust"><input id="trustRender" type="checkbox" autocomplete="off">I trust this source to run local code.</label>`
      : `<p>Register a local Folio bundle in <a href="${stage('review')}">Final review</a> or start Studio with --channel. Supply matching takes in <a href="${stage('audio')}">Audio</a> or with --recordings.</p>`}`;
    return `<h3>Local delivery</h3>${available ? `<p>Verify the master and copy a local package to a new folder.</p>
      <p id="deliveryCutHint" class="alert" hidden>A render is in the queue. If the active cut changes first, delivery will stop.</p>
      <code id="deliveryDirectory"></code>
      <label>Delivery suffix <input id="deliverySuffix" aria-describedby="deliveryHint" maxlength="48" placeholder="Optional"></label>
      <p id="deliveryHint" role="status" class="alert" hidden>This folder was used for a previous delivery. Choose a different suffix for another copy.</p>`
      : `<p>Render a current master in <a href="${stage('assembly')}">Assembly</a> before creating a delivery package.</p>`}`;
  }
  panel.innerHTML = `${settings()}
    ${kind && available ? `<div class="job-submit">
      <label for="jobPriority">Job priority<select id="jobPriority">${priorities}</select></label>
      <button type="button" id="startJob" aria-keyshortcuts="Meta+Enter Control+Enter">Start</button></div>
      <p id="jobShortcut"><kbd>${shortcut}</kbd> from job settings to ${render ? 'render.' : 'deliver. Enter also works in Delivery suffix.'}</p>` : ''}
    <p id="jobDuplicate" hidden></p>
    <p id="jobIssue" class="alert" role="alert" hidden></p>
    <p id="jobNetwork" role="status" hidden>Reconnecting… Showing the last confirmed progress.</p>
    <button type="button" id="jobRefresh" hidden>Refresh job settings</button>
    <div id="jobStatus" tabindex="-1" hidden></div>
    <div class="row" id="jobSelection" hidden>
      <a id="jobLink"></a>
      <button type="button" id="jobLatest">Show latest</button>
    </div>
    <details id="jobHistory" hidden><summary>Recent jobs</summary><div></div></details>`;
  const profile = get('renderProfile'), suffix = get('deliverySuffix'), trust = get('trustRender');
  const priority = get('jobPriority');
  const start = get('startJob'), status = get('jobStatus'), recent = get('jobHistory');
  const issue = get('jobIssue'), network = get('jobNetwork'), reload = get('jobRefresh');
  const latest = get('jobLatest');
  const link = get('jobLink');
  const newest = () => model.history.find(entry => entry.kind === kind && (render || entry.version === review?.active));
  function showSettings(job) {
    if (profile) profile.value = job?.profile === 'master' ? 'master' : 'review';
    if (suffix) suffix.value = job?.status === 'succeeded' ? '' : job?.suffix || '';
    if (priority) priority.value = stopped(job) ? priorityOf(job) : 'normal';
    if (trust) trust.checked = false;
  }
  showSettings(selected() || newest());

  latest.onclick = () => {
    const job = newest();
    if (job !== selected()) showSettings(job);
    follow(null);
    draw();
    status.focus({preventScroll:true});
  };

  function previous() {
    return model.history.find(entry => entry.kind === kind &&
      (render ? entry.profile === profile.value : entry.version === review?.active));
  }
  function retry() {
    const job = previous();
    return stopped(job) ? job : null;
  }
  function controls(watched) {
    const {pending, offline, queue} = model;
    const historical = watching !== null && (!watched || (kind && watched !== previous()));
    panel.hidden = !kind && watching === null && !stale;
    get('jobSelection').hidden = watching === null;
    latest.disabled = pending || offline;
    link.hidden = !watched;
    if (watched && link.dataset.id !== watched.id) {
      link.dataset.id = watched.id;
      link.textContent = 'Job ' + watched.id.slice(0,8);
      link.title = watched.id;
      link.href = jobHref(href,watched);
    }
    reload.hidden = !stale;
    network.hidden = !offline;
    if (profile && model.version && model.version !== jobs.version) {
      jobs.version = model.version;
      get('jobVersion').textContent = model.version;
      panel.dispatchEvent(new Event('versionchange'));
    }
    if (!start) return;
    priority.disabled = pending || historical;
    const delivery = (video,version,suffix) => (video+'-'+version+(suffix ? '-'+suffix : '')).toLowerCase();
    const sameDelivery = job => job.kind === 'deliver' &&
      delivery(job.video,job.version,job.suffix) === delivery(video.id,review.active,suffix.value);
    const duplicate = render ? queue.some(job => job.video === video.id && job.kind === kind && job.profile === profile.value)
      : queue.some(sameDelivery);
    const uncertain = !render && model.history.some(job => job.status === 'unknown' && sameDelivery(job));
    if (suffix) {
      suffix.disabled = pending || historical;
      const path = jobs.directory + (suffix.value ? '-' + suffix.value : '');
      if (get('deliveryDirectory').textContent !== path) get('deliveryDirectory').textContent = path;
      get('deliveryHint').hidden = !model.history.some(job => job.kind === 'deliver' &&
        job.result?.directory?.toLowerCase() === path.toLowerCase());
      get('deliveryCutHint').hidden = !queue.some(job => job.video === video.id && job.kind === 'render');
      suffix.setCustomValidity(/^[a-zA-Z0-9-]*$/.test(suffix.value) ? '' : 'Use only letters, numbers and hyphens.');
    }
    if (trust) {
      profile.disabled = pending;
      trust.disabled = pending || duplicate || historical;
      if (duplicate || historical) trust.checked = false;
    }
    start.disabled = pending || duplicate || uncertain || historical || stale || offline || (render && !trust.checked);
    const action = !historical && !duplicate && !uncertain && retry() ? 'Retry ' : queue.length ? 'Queue ' : 'Start ';
    start.textContent = action + (render ? 'render' : 'delivery');
    const hint = get('jobDuplicate');
    hint.hidden = !duplicate && !historical && !uncertain;
    hint.textContent = historical ? 'Select Show latest before starting another job.'
      : uncertain ? 'Check the original delivery folder. Choose a fresh suffix for a separate copy.'
      : render ? 'This profile already has a job in the queue.' : 'This delivery folder is already queued. Choose a different suffix.';
  }
  for (const control of [profile, trust, suffix]) control?.addEventListener('input', () => {
    if (control === profile) {
      follow(null);
      if (trust) trust.checked = false;
    }
    draw();
  });

  function result(job) {
    if (!Object.hasOwn(labels,job.status)) return '<p role="alert">Check the saved job record.</p>';
    if (live(job)) return progress(job, esc);
    if (job.status === 'unknown') {
      return '<p id="jobError" class="alert" role="alert">'+esc(job.error || 'Inspect the final save before starting a separate job.')+'</p>';
    }
    if (stopped(job)) {
      const destination = job.kind === 'render' ? 'assembly' : 'release';
      const error = job.status === 'cancelled'
        ? '<p role="status">Cancelled. You can retry with the latest saved inputs.</p>'
        : `${job.progress?.message ? '<p>'+esc(job.progress.message)+'</p>' : ''}
          <p id="jobError" class="alert" role="alert">${esc(job.error || 'The job stopped unexpectedly.')}</p>`;
      return error + (destination === target ? ''
        : `<p>Open <a href="${stage(destination)}">${destination === 'assembly' ? 'Assembly' : 'Release'}</a> to retry.</p>`);
    }
    const {directory, files, warnings, seconds, captions} = job.result || {};
    // A small delivery can finish between polls. Leave the verified file
    // count visible along with the output location.
    let summary = '';
    if (job.kind === 'render' && Number.isFinite(seconds)) {
      summary = seconds.toFixed(1)+' s · '+captions+(captions === 1 ? ' caption cue' : ' caption cues');
    } else if (files) summary = Object.keys(files).length+' files verified';
    const link = '/?project=' + encodeURIComponent(video.id) + '&version=' + encodeURIComponent(job.version);
    return `${summary ? '<p>'+esc(summary)+'</p>' : ''}
      ${job.kind === 'render' ? `<a href="${link}">Review ${esc(job.version)} ${icon('upRight')}</a>`
      : `<code>${esc(directory)}</code><button type="button" id="copyDelivery">${icon('copy')}Copy delivery path</button>`}
      ${Array.isArray(warnings) && warnings.length ? `<details><summary>${warnings.length} warning${warnings.length === 1 ? '' : 's'}</summary>
        <ul>${warnings.map(w => '<li>' + esc(w) + '</li>').join('')}</ul></details>` : ''}`;
  }
  let lastUpdate, lastHistory;
  function draw() {
    const watched = selected();
    controls(watched);
    const job = watching === null ? previous() : watched;
    status.hidden = (!job && watching === null) || model.submitting;
    if (!job) {
      lastUpdate = null;
      delete status.dataset.jobId;
      status.dataset.status = 'unavailable';
      status.textContent = 'This job is unavailable for this video. Check Project queue and Recent jobs before starting work.';
    } else {
      const time = elapsed(job);
      const update = JSON.stringify([job.id, job.status, job.progress, job.finalizing, time, watching]);
      if (lastUpdate !== update) {
        lastUpdate = update;
        status.dataset.jobId = job.id;
        status.dataset.status = job.status;
        status.innerHTML = `<div class="row"><b>${esc(title(job))} · ${stateLabel(job)}</b><span>${time} ${!job.startedAt && live(job) ? 'waiting' : 'elapsed'}</span></div>${result(job)}`;
        const copy = get('copyDelivery');
        if (copy) copy.onclick = async () => {
          try { await navigator.clipboard.writeText(job.result.directory); notice('Delivery path copied.'); }
          catch { notice('Select and copy the directory above.'); }
        };
      }
    }
    const older = kind ? model.history.filter(entry => entry !== job && !live(entry)).slice(0,4) : [];
    recent.hidden = !older.length;
    const rows = older.map(entry => `<p><a href="${esc(jobHref(href,entry))}">${esc(title(entry))} · ${stateLabel(entry)}</a> · ${elapsed(entry)}
      <br>${esc(new Date(entry.createdAt).toLocaleString())}</p>`).join('');
    if (rows !== lastHistory) {
      recent.querySelector('div').innerHTML = rows;
      lastHistory = rows;
    }
  }

  async function refreshSettings(automatic = false) {
    if (automatic && issue.dataset.unconfirmed) return;
    reload.disabled = true;
    stale = true;
    controls(selected());
    try {
      if (await refresh()) return;
      issue.textContent = 'Save your draft or finish the open edit before refreshing job settings.';
    } catch (error) { issue.textContent = error.message; }
    if (model.storageError) issue.textContent = model.storageError + ' ' + issue.textContent;
    reload.disabled = false;
    issue.hidden = false;
  }
  reload.onclick = () => refreshSettings();
  if (start) for (const field of [profile, trust, suffix, priority].filter(Boolean)) {
    field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), 'jobShortcut'].filter(Boolean).join(' '));
    field.onkeydown = event => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.altKey || event.shiftKey || (field !== suffix && !event.metaKey && !event.ctrlKey)) return;
      event.preventDefault();
      if (event.repeat) return;
      if (trust && !trust.disabled && !trust.checked) {
        trust.focus();
        notice('Confirm you trust this source before rendering.');
        return;
      }
      start.click();
    };
  }
  if (start) start.onclick = async () => {
    if (start.disabled || !clean() || (suffix && !suffix.reportValidity())) return;
    const op = {action:'job', kind, base:jobs.base, priority:priority.value};
    if (render) Object.assign(op, {trusted:trust.checked, profile:profile.value});
    else op.suffix = suffix.value;
    const attempt = retry();
    if (attempt) op.retry = attempt.id;
    issue.hidden = true;
    // The submit locks these controls during the round trip. Return to the
    // same field, or the next available setting, unless the user moved on.
    const focus = document.activeElement;
    await send(op);
    if (panel.isConnected && panel.contains(focus) && document.activeElement === document.body) {
      (focus.disabled ? profile || suffix : focus).focus();
    }
  };
  return {
    draw, refreshSettings,
    watch(job, submitted = false) {
      if (!job || job.video !== video.id || (kind && job.kind !== kind)) return;
      if (!submitted && (watching !== null || stale)) return;
      // Only a confirmed admission can establish a bookmark automatically.
      // A newer row may have been submitted from a different tab.
      if (submitted) follow(job.id);
      else watching = job.id;
      if (trust && live(job) && job.profile === profile.value) trust.checked = false;
    },
    error(error) {
      issue.textContent = error.status ? error.message : 'Could not confirm the start. Check Project queue and Recent jobs before trying again.';
      if (!error.status || model.storageError) issue.dataset.unconfirmed = 'true';
      issue.hidden = false;
      stale = !!issue.dataset.unconfirmed || error.status === 409;
    },
  };
}

// One read loop serves both views. Never repeat a write on a lost response.
export function mountJobs(panel, api) {
  const {ctx, home, poll, change} = api;
  const model = {
    queue:ctx?.jobs.queue ?? home.queue ?? [], history:ctx?.jobs.history ?? [], version:ctx?.jobs.version,
    pending:false, submitting:false, offline:false, error:'',
  };
  let timer, generation = 0, failures = 0, disposed = false;
  const queue = mountQueue(api, model, send);
  const video = panel && mountVideo(panel, api, model, send);
  function draw() {
    queue.draw();
    video?.draw();
  }
  function schedule() {
    clearTimeout(timer);
    if (disposed || model.pending) return;
    const delay = failures ? Math.min(1000 * (2 ** failures), 10000) : model.queue.length ? 500 : 4000;
    timer = setTimeout(check, delay);
  }
  async function check() {
    const current = generation;
    try {
      const next = await poll();
      if (disposed || current !== generation) return;
      // An uncertain save reserves the destination and changes the input
      // digest for both renders and deliveries. Refresh before a fresh start.
      const settingsChanged = next.history?.some(job =>
        (job.status === 'unknown' || (job.kind === 'render' && job.status === 'succeeded')) &&
        !model.history.some(old => old.id === job.id && old.status === job.status));
      if (next.history?.[0]?.id !== model.history[0]?.id) video?.watch(next.history?.[0]);
      if (next.history) model.history = next.history;
      model.queue = next.queue;
      model.version = next.version;
      failures = 0;
      model.offline = false;
      draw();
      if (settingsChanged) await video?.refreshSettings(true);
    } catch {
      if (disposed || current !== generation) return;
      failures++;
      model.offline = true;
      draw();
    }
    schedule();
  }
  async function send(op) {
    if (model.pending || model.offline || model.storageError || disposed) return;
    const ordering = ['priority','move','reorder'].includes(op.control);
    generation++;
    clearTimeout(timer);
    model.pending = true;
    model.submitting = op.action === 'job';
    model.error = '';
    draw();
    try {
      const job = await change(op);
      if (disposed) return;
      // The server orders waiting jobs. Do not try to infer moves from
      // one changed record or apply them to a stale local snapshot.
      if (model.submitting) {
        model.history.unshift(job);
        video?.watch(job,true);
      } else if (!ordering) {
        video?.watch(job);
      }
    } catch (error) {
      // A successful poll cannot confirm a failed queue write. Keep the
      // last safe error and refuse further writes until an explicit refresh.
      if (error.status === 507) model.storageError = error.message;
      if (model.submitting || model.storageError) video?.error(error);
      if (!model.submitting) model.error = error.message;
    } finally {
      // Keep controls locked through this read, including after a conflict.
      if (!disposed) await check();
      model.pending = model.submitting = false;
      if (!disposed) {
        draw();
        if (!model.error && !model.offline && ordering) {
          const index = model.queue.findIndex(job => job.id === op.id);
          if (index >= 0) {
            const job = model.queue[index];
            api.queuePanel.querySelector('#queueUpdate').textContent =
              `${title(job)}, ${priorityOf(job)} priority, position ${index + 1} of ${model.queue.length}.`;
          }
        }
        schedule();
      }
    }
  }
  draw();
  schedule();
  return () => { disposed = true; clearTimeout(timer); queue.dispose(); };
}
