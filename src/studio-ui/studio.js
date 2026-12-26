import {icon} from './icons.js';
import {mountBoard, renderBoard} from './board.js';
import {mountJobs} from './jobs.js';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const pretty = value => JSON.stringify(value, null, 2);
const url = new URL(location.href);
const video = url.searchParams.get('video');
const target = url.searchParams.get('stage') || 'idea';
const href = (id, stage = 'idea') => '/studio/?' + new URLSearchParams({video:id, stage});
const formats = {unset:'Decide later', hd:'Widescreen · 16:9 · 1080p', uhd:'Widescreen · 16:9 · 4K', short:'YouTube Short · 9:16', custom:'Custom'};
const statuses = {draft:'Draft', requested:'Requested', working:'In progress', failed:'Failed', ready:'Ready'};
const size = v => v.width ? v.width + ' × ' + v.height : 'Size undecided';
const date = s => new Date(s + 'T12:00:00').toLocaleDateString(undefined, {day:'numeric',month:'short',year:'numeric'});
const option = (key, value, selected) => '<option value="' + esc(key) + '"' + (key === selected ? ' selected' : '') + '>' + esc(value) + '</option>';
const options = (data, selected) => Object.entries(data).map(([k,v]) => option(k,v,selected)).join('');
const input = (label, name, value, attrs='') => '<label>' + esc(label) + '<input name="' + name + '" value="' + esc(value) + '" ' + attrs + '></label>';
// HTML consumes the first line break after <textarea>. Keep authored ones.
const area = (label, name, value, rows=3, attrs='') => '<label>' + esc(label) + '<textarea name="' + name + '" rows="' + rows + '" ' + attrs + '>\n' + esc(value) + '</textarea></label>';
const shell = s => "'" + s.replaceAll("'", "'\\''") + "'";
const fields = form => Object.fromEntries(new FormData(form));
const modal = $('modal');
const shortcut = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const composing = e => e.isComposing || e.keyCode === 229;
let home, ctx, token, timer, dirty = false, sketch, disposeJobs, disposeAgents;
let edits = 0, board;
let standouts, live, calendarMonth, updateSession;
let writes = 0, generation = 0;
const savingPerformance = new Set();

function notice(message) {
  const box = $('toast');
  (modal.open ? modal : document.body).append(box);
  box.textContent = message;
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { box.hidden = true; }, 5500);
}
modal.onclose = () => { if (!modal.open) document.body.append($('toast')); };
function dialog(title, body, wide = false) {
  document.body.append($('toast'));
  modal.classList.toggle('wide', wide);
  modal.innerHTML = `<div class="row"><h2 id="modalTitle">${esc(title)}</h2><button type="button" id="close" aria-label="Close">${icon("close")}</button></div>${body}`;
  $('close').onclick = () => modal.close();
  if (!modal.open) modal.showModal();
  modal.querySelector('input:not([type=hidden]),textarea,select')?.focus();
}
// IP-based HTTP origins may lack the Clipboard API. Keep a selectable
// fallback so a remote editor can still take a prompt or command with them.
async function copyText(value, message, field) {
  try {
    await navigator.clipboard.writeText(value);
    notice(message);
  } catch {
    if (!field) {
      dialog('Copy text', '<textarea readonly rows="6" aria-label="Text to copy"></textarea>');
      field = modal.querySelector('textarea');
      field.value = value;
    }
    field.focus();
    field.select();
    notice('Copy the selected text with your keyboard or device menu.');
  }
}
async function run(action, button) {
  if (button?.disabled) return;
  const focused = button === document.activeElement;
  if (button) button.disabled = true;
  try { return await action(); }
  catch (e) { if (e.status !== 401 || !live) notice(e.message); }
  finally {
    if (button) button.disabled = false;
    if (focused && document.activeElement === document.body) {
      const control = button.isConnected ? button : $(button.id);
      control?.focus({preventScroll:true});
    }
  }
}
function submit(form, action) {
  // The stage's submit button lives in the sticky header, outside the form.
  // Use the same submitter, validation and in-flight guard for clicks and keys.
  const button = [...form.elements].find(control => control.type === 'submit');
  button.setAttribute('aria-keyshortcuts', 'Meta+Enter Control+Enter');
  if (form.querySelector('textarea')) {
    button.insertAdjacentHTML('beforeend', `<kbd aria-hidden="true" class="submit-key">${shortcut}Enter</kbd>`);
  }
  form.onkeydown = e => {
    if (e.defaultPrevented || composing(e) || e.altKey || e.shiftKey || e.key !== 'Enter') return;
    const modified = e.metaKey || e.ctrlKey;
    const single = e.target.matches('input:not([type]), input[type=text], input[type=number]');
    if (!single && !(modified && e.target.matches('textarea, input, select, canvas'))) return;
    e.preventDefault();
    if (e.repeat || button.disabled) return;
    if (form.id === 'editor' && !dirty && ctx.items[target]?.current) return notice('No unsaved changes.');
    form.requestSubmit(button);
  };
  form.onsubmit = event => {
    event.preventDefault();
    run(() => action(fields(form)), button);
  };
}
// A project can move out from under a still-open tab when the host
// restarts on the same port. Never adopt another project's write token.
let projectScope, wrongProject = false;
const wrongProjectMessage = 'A different project is open at this address. Keep this draft here and check with the owner.';
function checkProject(response) {
  const scope = response.headers.get('X-Folio-Project');
  if (projectScope === undefined) projectScope = scope;
  if (scope !== projectScope) {
    wrongProject = true;
    live?.disconnected(wrongProjectMessage);
    throw Error(wrongProjectMessage);
  }
}
async function request(params = {}, body, signal, envelope = false) {
  if (body && wrongProject) throw Error(wrongProjectMessage);
  const response = await fetch('/api/studio?' + new URLSearchParams(params), body ? {
    method:'POST', headers:{'Content-Type':'application/json','X-Folio-Token':token}, body:JSON.stringify(body),
  } : {cache:'no-store', signal});
  if (response.status === 401) live?.expired();
  // The status alone is enough to stop queue writes, even if the body
  // was cut off before the host's recovery instructions arrived.
  if (response.status === 507) {
    const details = await response.json().catch(() => null);
    const message = typeof details?.error === 'string' && details.error;
    throw Object.assign(Error(message || 'Check Studio on the host.'), {status:507});
  }
  const result = await response.json();
  if (response.status === 403 && result.code === 'STALE_TOKEN') live?.stale();
  if (!response.ok) throw Object.assign(Error(result.error || 'Could not open project.'), {status:response.status});
  if (body) {
    live?.written(response.headers.get('X-Folio-Revision'));
    return result;
  }
  checkProject(response);
  return envelope ? result : result.data;
}
async function change(op) {
  writes++;
  generation++;
  try { return await request({}, {video, ...op}); }
  finally { writes--; }
}
async function remoteState() {
  const response = await fetch('/api/remote', {cache:'no-store', headers:{'X-Folio-Token':token}});
  if (!response.ok) throw Error('Could not check remote access.');
  return response.json();
}
async function agentState() {
  if (wrongProject) throw Error(wrongProjectMessage);
  const response = await fetch('/api/studio/agents?' + new URLSearchParams({video}), {
    cache:'no-store', headers:{'X-Folio-Token':token}, signal:AbortSignal.timeout(10000),
  });
  if (response.status === 401) live?.expired();
  if (response.status === 403 && (await response.json()).code === 'STALE_TOKEN') live?.stale();
  if (!response.ok) throw Error('Could not check agent progress.');
  checkProject(response);
  return response.json();
}
window.addEventListener('beforeunload', e => {
  if (dirty) { e.preventDefault(); e.returnValue = true; }
});
function clean() {
  if (dirty) { notice('Save your stage changes first.'); return false; }
  return true;
}

function editProject() {
  if (!clean()) return;
  const p = home.project;
  dialog('Project settings', `<form id="projectForm">
    ${input('Project name','title',p.title,'required')}
    ${area('Audience, creative direction and visual identity','brief',p.brief,4)}
    ${area('Local compute and production constraints','compute',p.compute,2)}
    <div class="pair">${input('Default contributor or model','agent',p.agent)}${input('Preferred audio provider','voice',p.voice)}</div>
    <p class="tip">Preferences travel with the brief. They don’t connect accounts or run programs.</p>
    <div><small>Project folder</small><code>${esc(home.root)}</code></div>
    <button class="primary">Save project</button></form>`);
  submit($('projectForm'), async data => {
    await change({action:'project', data, base:p.revision});
    modal.close(); await load();
  });
}
function editVideo(v = {}, suggestedTitle = '') {
  if (!clean()) return;
  dialog(v.id ? 'Video settings' : 'New video', `<form id="videoForm">
    ${input('Working title','title',v.title || suggestedTitle,'required placeholder="Name your video" maxlength="200"')}
    ${v.id ? '' : input('Folder ID','id','','required maxlength="80" placeholder="the-first-shot" autocomplete="off"')}
    <label>Delivery format<select name="format">${options(formats,v.format || 'unset')}</select></label>
    <div class="pair" id="dimensions">${['width','height'].map(k => input(k === 'width' ? 'Width' : 'Height',k,v[k],'type="number" min="1" max="16384"')).join('')}</div>
    <div class="pair">${input('Production due','finish',v.finish,'type="date"')}${input('Planned release','release',v.release,'type="date"')}</div>
    <div class="pair">${input('Contributor or model','agent',v.agent,'placeholder="Project default"')}${input('Audio provider','voice',v.voice,'placeholder="Project default"')}</div>
    <button class="primary">${v.id ? 'Save settings' : 'Create video'}</button></form>`);
  const form = $('videoForm');
  const dimensions = () => {
    $('dimensions').hidden = form.elements.format.value !== 'custom';
    for (const e of $('dimensions').querySelectorAll('input')) {
      e.disabled = $('dimensions').hidden;
      e.required = !e.disabled;
    }
  };
  form.elements.format.onchange = dimensions;
  dimensions();
  if (!v.id) {
    let manual = false;
    form.elements.id.oninput = () => { manual = true; };
    form.elements.title.oninput = () => {
      if (!manual) form.elements.id.value = form.elements.title.value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,80);
    };
    if (suggestedTitle) form.elements.title.oninput();
  }
  submit(form, async data => {
    if (data.format === 'custom') {
      data.height = Number(data.height);
      data.width = Number(data.width);
    }
    const saved = await change({action:v.id ? 'spec' : 'add', data, base:v.revision});
    if (!v.id) location.assign(href(saved.id));
    else { modal.close(); await load(); }
  });
}


const dateKey = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const duration = seconds => [Math.floor(seconds/60), String(Math.floor(seconds%60)).padStart(2,'0')].join(':');
const mediaScope = () => projectScope ? '&scope=' + encodeURIComponent(projectScope) : '';
const media = (id, cut) => '/review-media/' + id + '?path=' + encodeURIComponent(cut.video_rel) + mediaScope();
const assetUrl = (id, rel, download = false) => '/studio-asset/' + encodeURIComponent(id) + '?path=' + encodeURIComponent(rel) + mediaScope() + (download ? '&download=1' : '');
const newButton = `<button class="primary" id="new" aria-label="＋ New video">${icon('plus')} New video</button>`;
function calendar(month = calendarMonth || new Date()) {
  calendarMonth = month;
  const y = month.getFullYear(), m = month.getMonth(), today = dateKey(new Date());
  const events = home.videos.flatMap(v => ['finish','release'].filter(k => v[k]).map(k =>
    ({v, key:k, day:v[k], label:(k === 'release' ? 'Release' : 'Production due') + (v.format === 'short' ? ' · Short' : '')})))
    .filter(e => e.day.startsWith(dateKey(month).slice(0,7))).sort((a,b) => a.day.localeCompare(b.day));
  const eventLink = e => `<a class="event ${e.key}" href="${href(e.v.id,'release')}" title="${esc(e.label+' · '+e.v.title)}"><span>${e.label}</span> ${esc(e.v.title)}</a>`;
  const slots = Array.from({length:new Date(y,m+1,0).getDate()}, (_,i) => {
    const day = dateKey(new Date(y,m,i+1));
    const entries = events.filter(e => e.day === day);
    return `<div class="day ${entries.length ? 'booked' : ''} ${today === day ? 'today' : ''}"><b>${i+1}</b>${entries.map(eventLink).join('')}</div>`;
  });
  const blanks = (new Date(y,m,1).getDay()+6)%7;
  $('gallery').innerHTML = `<div class="month row">
    <h2>${month.toLocaleDateString(undefined,{month:'long',year:'numeric'})}</h2>
    <div class="actions"><button id="today">Today</button>
      <button id="prev" aria-label="Previous month">${icon('prev')}</button>
      <button id="next" aria-label="Next month">${icon('next')}</button></div></div>
    <div class="calendar">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>'<small>'+d+'</small>').join('')}
      ${'<div class="day spacer"></div>'.repeat(blanks)}${slots.join('')}
      ${'<div class="day spacer"></div>'.repeat((7-(slots.length+blanks)%7)%7)}
    </div>
    <div class="agenda">${events.map(e => `<div><time datetime="${e.day}">${date(e.day)}</time>${eventLink(e)}</div>`).join('')}</div>
    <p class="tip">Set due dates and planned releases in Video settings. Scheduling here doesn’t publish a video.</p>`;
  for (const [id,when] of [['prev',new Date(y,m-1,1)],['next',new Date(y,m+1,1)],['today',today]]) {
    $(id).onclick = () => {
      calendar(id === 'today' ? new Date() : when);
      $(id).focus({preventScroll:true});
    };
  }
}

// A performance edit is independent of the stage editor. Keep the current
// drawing, text, discussion draft and queue controls mounted during the save.
async function savePerformance(v, base, data) {
  if (savingPerformance.has(v.id)) throw Error('A performance change is still saving.');
  savingPerformance.add(v.id);
  try {
    const record = await change({action:'performance', video:v.id, base, data});
    home.performance[v.id] = record;
    if (ctx) ctx.performance = record;
    if ($('standoutCount')) $('standoutCount').textContent = standouts.count();
    const selector = `[data-performance="${v.id}"]`;
    const previous = document.querySelector(selector);
    const toggle = 'standout' in data;
    notice(toggle ? (record.standout ? 'Added to Standouts.' : 'Removed from Standouts.') : 'Performance notes saved.');
    if ($('standouts')?.getAttribute('aria-pressed') === 'true') {
      // The user can switch tabs while a mark is being saved.
      if (!$('grid')) $('standouts').click();
      else library(true);
    } else if (previous) {
      previous.outerHTML = standouts.controls(v);
      bindPerformance(document.querySelector(selector), v);
    }
    if (!previous) return;
    const group = document.querySelector(selector);
    const focus = group?.querySelector('.standout') || $('standouts');
    if (!toggle) return group?.querySelector('.performance-note') || focus;
    if (!modal.open) focus?.focus({preventScroll:true});
  } finally { savingPerformance.delete(v.id); }
}
function bindPerformance(group, v) {
  const toggle = group.querySelector('.standout');
  toggle.onclick = () => run(() => {
    const record = home.performance[v.id];
    return savePerformance(v, record?.revision ?? 0, {standout:!record?.standout});
  }, toggle);
  const note = group.querySelector('.performance-note');
  if (note) note.onclick = () => standouts.edit(v);
}

function tile(v, showNotes) {
  const cut = home.cuts[v.id];
  const title = esc(v.title);
  const view = href(v.id,cut ? 'review' : 'idea');
  const type = v.format === 'unset' ? 'Format undecided' : formats[v.format];
  return `<article class="card">
    <a class="poster" href="${view}" aria-label="${cut ? 'Preview' : 'Open'} ${esc(v.id)}">
      <div class="slate">${icon(cut ? 'review' : 'videos')}<span>${cut ? 'Review cut' : esc(v.id)}</span></div>
      ${cut?.video_rel && !remoteGallery ? `<canvas aria-hidden="true" data-src="${media(v.id,cut)}" hidden></canvas>` : ''}
      ${cut?.video_rel ? `<span class="cut-label">${esc(cut.version)}</span><time>${duration(cut.duration_sec)}</time>` : ''}
    </a>
    <div class="caption">
      <h2><a href="${href(v.id)}">${title}</a></h2>
      <div class="meta">${esc(type)}${v.width ? ' · '+size(v) : ''}</div>
      <div class="dates">${[v.finish ? 'Due '+date(v.finish) : '', v.release ? 'Release '+date(v.release) : ''].filter(Boolean).join(' · ')}</div>
      ${standouts?.controls(v) ?? ''}
    </div>
    <a class="quick" href="${href(v.id,'review')}" aria-label="Review ${esc(v.id)}" title="Final review">${icon('review')}</a>
    ${showNotes ? standouts.details(v) : ''}
  </article>`;
}
// Compose a still for widescreen cuts and a strip of three frames for Shorts.
// Sample only on the host. On Tailscale even a still can require several
// seeks per card and compete with the cut the editor actually opens.
const decoding = new Map();
function preview(canvas) {
  const clip = document.createElement('video');
  clip.muted = true;
  clip.playsInline = true;
  clip.preload = 'metadata';
  const pen = canvas.getContext('2d');
  const release = () => {
    decoding.delete(canvas);
    clip.onseeked = clip.onloadedmetadata = clip.onerror = null;
    clip.removeAttribute('src');
    clip.load();
  };
  decoding.set(canvas,release);
  clip.onerror = release;
  clip.onloadedmetadata = () => {
    if (!canvas.isConnected || !clip.videoHeight || !Number.isFinite(clip.duration)) return release();
    const ratio = clip.videoWidth / clip.videoHeight;
    const stops = ratio < 0.7 ? [0.12,0.5,0.88] : [0.2];
    const height = canvas.height = Math.max(1, Math.round(Math.min(450, 900 / ratio)));
    const width = Math.max(1, Math.round(height * ratio));
    const gap = 6;
    canvas.width = (width + gap) * stops.length - gap;
    let i = 0;
    clip.onseeked = () => {
      if (!canvas.isConnected) return release();
      pen.drawImage(clip,(width + gap)*i,0,width,height);
      if (++i < stops.length) clip.currentTime = clip.duration * stops[i];
      else { canvas.hidden = false; release(); }
    };
    clip.currentTime = clip.duration * stops[0];
  };
  clip.src = canvas.dataset.src;
}
const posters = new IntersectionObserver(entries => {
  for (const {target,isIntersecting} of entries) {
    const canvas = target.querySelector('canvas');
    if (!isIntersecting || !target.isConnected || target.closest('[hidden]')) {
      decoding.get(canvas)?.();
    } else if (canvas.hidden && !decoding.has(canvas)) {
      preview(canvas);
    }
  }
}, {rootMargin:'180px'});
function stopPosters() {
  posters.disconnect();
  for (const release of decoding.values()) release();
}

const videoSorts = {
  release:'Release date · Earliest', '-release':'Release date · Latest',
  finish:'Due date · Earliest', '-finish':'Due date · Latest', title:'Title · A–Z', '-title':'Title · Z–A',
};
const videoFormats = {'':'All formats',wide:'Widescreen',short:'Shorts',hd:'1080p',uhd:'4K',custom:'Custom',unset:'Undecided'};
const videoFilters = {'':'All videos',upcoming:'Upcoming',past:'Past dates',undated:'Unscheduled',cut:'With a cut',uncut:'No cut yet'};
const collator = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
let workingTitle = '', remoteGallery, browsing;
function gallerySettings() {
  const key = 'folio.videos:' + home.root;
  const data = {sort:'release',format:'',filter:'',layout:'grid',query:''};
  try {
    const saved = JSON.parse(localStorage.getItem(key)) || {};
    for (const [name,choices] of Object.entries({sort:videoSorts,format:videoFormats,filter:videoFilters})) {
      if (typeof saved[name] === 'string' && Object.hasOwn(choices,saved[name])) data[name] = saved[name];
    }
    if (saved.layout === 'list') data.layout = 'list';
    data.query = sessionStorage.getItem(key) || '';
  } catch { /* Storage can be disabled. Keep this page usable. */ }
  function save() {
    const {query,...preferences} = data;
    try { localStorage.setItem(key,JSON.stringify(preferences)); }
    catch { /* Keep the current view in memory. */ }
  }
  function search(query) {
    data.query = query;
    // Keep search text confined to this tab, including trips to the editor.
    try { sessionStorage.setItem(key,query); }
    catch { /* Keep the current view in memory. */ }
  }
  return {data,save,search};
}
function videoOrder(sort) {
  const desc = sort.startsWith('-'), key = desc ? sort.slice(1) : sort;
  return (a,b) => {
    // ISO calendar dates sort lexically. Leave empty dates last in both directions.
    if (!!a[key] !== !!b[key]) return a[key] ? -1 : 1;
    const order = key === 'title' ? collator.compare(a.title,b.title) : (a[key] || '').localeCompare(b[key] || '');
    return (desc ? -order : order) || collator.compare(a.title,b.title) || a.id.localeCompare(b.id);
  };
}
function videoTools() {
  const {query,sort,format,filter} = browsing.data;
  return `<div class="video-tools" role="group" aria-label="Find and sort videos">
    <div class="video-search">${icon('search')}<input type="search" id="videoSearch" aria-label="Filter videos by title or ID"
      placeholder="Search by title or ID" value="${esc(query)}" autocomplete="off"></div>
    <select id="videoFormat" aria-label="Filter videos by format">${options(videoFormats,format)}</select>
    <select id="videoFilter" aria-label="Filter videos by release or cut">${options(videoFilters,filter)}</select>
    <select id="videoSort" aria-label="Sort videos by">${options(videoSorts,sort)}</select>
    <div class="video-results"><span id="videoMatches" role="status"></span>
      <button type="button" id="clearFilters">Clear filters</button></div>
  </div>`;
}
function bindVideoTools(cards, videos) {
  const state = browsing.data;
  // Keep existing nodes (including decoded posters) and the search caret.
  const nodes = new Map(videos.map((v,i) => [v,cards.children[i]]));
  const rows = [...videos];
  function sort() {
    rows.sort(videoOrder(state.sort));
    cards.replaceChildren(...rows.map(v => nodes.get(v)));
  }
  function applyFilters() {
    const {format,filter,query} = state;
    const today = dateKey(new Date());
    const words = query.toLowerCase().trim().split(/\s+/);
    let count = 0;
    for (const v of rows) {
      const matchesFormat = format === 'wide' ? ['hd','uhd'].includes(v.format) : !format || v.format === format;
      const schedule = !v.release ? 'undated' : v.release < today ? 'past' : 'upcoming';
      const cut = home.cuts[v.id] ? 'cut' : 'uncut';
      const text = (v.title + ' ' + v.id).toLowerCase();
      const show = matchesFormat && (!filter || filter === schedule || filter === cut) && words.every(word => text.includes(word));
      if (nodes.get(v).hidden === show) nodes.get(v).hidden = !show;
      if (show) count++;
    }
    $('videoMatches').textContent = count ? count + ' of ' + rows.length + ' videos' : 'No matching videos';
    $('videoMatches').parentElement.hidden = !format && !filter && !query;
  }
  $('videoSort').onchange = e => {
    state.sort = e.target.value;
    sort(); browsing.save();
  };
  $('videoSearch').oninput = () => {
    browsing.search($('videoSearch').value);
    applyFilters();
  };
  function updateFilters() {
    state.format = $('videoFormat').value;
    state.filter = $('videoFilter').value;
    applyFilters(); browsing.save();
  }
  $('videoFormat').onchange = $('videoFilter').onchange = updateFilters;
  $('clearFilters').onclick = () => {
    $('videoSearch').value = $('videoFormat').value = $('videoFilter').value = '';
    browsing.search('');
    updateFilters();
    $('videoSearch').focus();
  };
  sort(); applyFilters();
}
function library(onlyStandouts = false) {
  stopPosters();
  const {videos,header} = onlyStandouts ? standouts.selection() : {videos:home.videos, header:videoTools()};
  $('gallery').innerHTML = header + `<div class="cards">${videos.map(v => tile(v,onlyStandouts)).join('')}</div>`;
  if (onlyStandouts) standouts.bindFilters($('gallery'), () => library(true));
  if (!videos.length) {
    $('tools').querySelector('.switch')?.remove();
    return;
  }
  const cards = $('gallery').querySelector('.cards');
  cards.querySelectorAll('.performance').forEach((group,i) => bindPerformance(group, videos[i]));
  if (!onlyStandouts) bindVideoTools(cards,videos);
  for (const canvas of $('gallery').querySelectorAll('canvas')) posters.observe(canvas.parentElement);
  function setLayout(view) {
    cards.className = 'cards ' + view;
    for (const id of ['list','grid']) $(id).setAttribute('aria-pressed',view===id);
    if (browsing.data.layout !== view) {
      browsing.data.layout = view;
      browsing.save();
    }
  }
  for (const id of ['list','grid']) $(id).onclick = () => setLayout(id);
  setLayout(browsing.data.layout);
}
function emptyLibrary() {
  $('gallery').innerHTML = `<section class="empty">
    <div class="viewfinder" aria-hidden="true">
      <div class="frame"><i></i><i></i><i></i><i></i></div>
      <img src="/studio/camera.webp" width="960" height="806" alt="">
    </div>
    <h2>Start your first video</h2>
    <form id="quickStart"><input aria-label="First video title" id="working" placeholder="Working title" autocomplete="off" maxlength="200">
      ${newButton}</form>
  </section>`;
  submit($('quickStart'), () => editVideo({}, $('working').value));
  $('working').oninput = () => { workingTitle = $('working').value; };
}
function projectPage(remote) {
  remoteGallery = remote?.local === false;
  browsing ??= gallerySettings();
  const {project:p, videos} = home;
  document.title = p.title + ' · Folio Studio';
  $('app').innerHTML = `<div class="project">
    <div class="project-head">
      <h1>${esc(p.title)}</h1>
      <button class="folder" id="folder" title="Copy project folder" aria-label="Copy project folder">
        ${icon('folder')}<span dir="ltr">${esc(home.root.replace(/^\/Users\/[^/]+\//,'~/'))}</span>${icon('copy')}
      </button>
      ${p.brief ? `<p class="brief">${esc(p.brief)}</p>` : ''}
    </div>
    <details id="jobQueue"></details>
    <div class="tabs">
      <button id="videos">${icon('videos')}Videos <span>${videos.length}</span></button>
      ${standouts ? `<button id="standouts">${icon('check')}Standouts <span id="standoutCount">${standouts.count()}</span></button>` : ''}
      <button id="calendar">${icon('calendar')}Calendar</button>
      <div class="actions" id="tools"></div>
    </div>
    <div id="gallery"></div></div>`;
  $('folder').onclick = () => run(async () => {
    await copyText(home.root,'Project folder copied.');
  });
  const tabs = standouts ? ['videos','standouts','calendar'] : ['videos','calendar'];
  function show(tab) {
    stopPosters();
    const schedule = tab === 'calendar';
    for (const id of tabs) $(id).setAttribute('aria-pressed',id===tab);
    history.replaceState(null, '', location.pathname + location.search + (tab === 'videos' ? '' : '#'+tab));
    $('gallery').replaceChildren();
    const hasCards = tab === 'standouts' ? standouts.count() : videos.length;
    $('tools').innerHTML = (hasCards && !schedule ?
      `<div class="switch"><button id="grid" aria-label="Grid view" title="Grid view">${icon('grid')}</button>
        <button id="list" aria-label="List view" title="List view">${icon('list')}</button></div>` : '') +
      (videos.length || tab !== 'videos' ? newButton : '');
    if ($('new')) $('new').onclick = () => editVideo({}, workingTitle);
    if (schedule) calendar();
    else if (tab === 'standouts' || videos.length) library(tab === 'standouts');
    else { emptyLibrary(); $('working').value = workingTitle; }
  }
  for (const tab of tabs) $(tab).onclick = () => show(tab);
  const initial = location.hash.slice(1);
  show(tabs.includes(initial) ? initial : 'videos');
}

function focusEditor() {
  if (video) return $('editor').elements.text.focus();
  const destination = document.querySelector('#working, #gallery .card:not([hidden]) h2 a, #browseVideos, #today');
  (destination || $('videoSearch') || $('videos')).focus();
}
// Keep the switcher limited to navigation and opening actions. Saves and
// other changes still need a separate, explicit confirmation.
function finder() {
  if (document.activeElement === document.body) $('find').focus({preventScroll:true});
  const actions = [
    ['Project settings','settings',editProject],
    ['Project queue','list',() => {
      $('jobQueue').open = true;
      $('jobQueue').querySelector('summary').focus();
    }],
    ['Keyboard shortcuts','keyboard',keyboardHelp],
  ];
  if (video) actions.push(
    ['Edit stage text','script',focusEditor],
    ['Add comment','discussion',() => {
      if (document.body.classList.contains('focusing')) $('focus').click();
      $('comment').elements.text.focus();
    }],
    ['Video settings','settings',() => editVideo(ctx.video)],
    ...(ctx.agents ? [['Stage agents','agents',() => $('agents').click()]] : []),
    ['Add scene','scenes',newScene],
    ['Toggle focus mode','focus',() => { $('focus').click(); focusEditor(); }],
  );
  else actions.push(['New video','plus',() => editVideo({}, workingTitle)]);
  const entries = [
    {label:home.project.title, note:'All videos', icon:'folder', href:'/studio/'},
    ...(standouts ? [{label:'Standouts', note:'Performance', icon:'check', href:'/studio/#standouts'}] : []),
    {label:'Calendar', note:'Project', icon:'calendar', href:'/studio/#calendar'},
    ...(video ? home.stages.map(s => ({label:s.label, note:'Stage', icon:s.id, href:href(video,s.id)})) : []),
    ...home.videos.map(v => ({label:v.title, note:v.id, icon:'videos', href:href(v.id)})),
    ...actions.map(([label,icon],index) => ({label,icon,index,note:'Action'})),
  ];
  dialog('Search Studio', `<input type="search" id="query" aria-label="Search" autocomplete="off" placeholder="Search videos, stages and actions">
    <div id="results"></div>`);
  const query = $('query');
  const links = () => [...$('results').children].filter(item => item.matches('a, button'));
  function filter() {
    const search = query.value.toLowerCase().trim();
    const results = entries.filter(row => (row.label+' '+row.note).toLowerCase().includes(search));
    $('results').innerHTML = results.map(row => {
      const content = `${icon(row.icon)}<b>${esc(row.label)}</b><span>${esc(row.note)}</span>`;
      return row.href ? `<a href="${row.href}">${content}</a>` : `<button data-action="${row.index}">${content}</button>`;
    }).join('') || '<p>No matches in this project.</p>';
  }
  query.oninput = filter;
  $('results').onclick = e => {
    const action = e.target.closest('button');
    if (action) {
      modal.close();
      return actions[Number(action.dataset.action)][2]();
    }
    const link = e.target.closest('a');
    if (!link || video) return;
    if (link.pathname === '/studio/' && !link.search) {
      e.preventDefault(); modal.close();
      $(link.hash.slice(1) || 'videos').click();
    }
  };
  const arrows = e => {
    if (composing(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = {ArrowDown:1, ArrowUp:-1}[e.key];
    if (!step) return;
    e.preventDefault();
    const choices = [query,...links()];
    choices[(choices.indexOf(document.activeElement)+step+choices.length)%choices.length].focus();
  };
  query.onkeydown = e => {
    if (e.key !== 'Enter') return arrows(e);
    if (composing(e) || e.altKey) return;
    e.preventDefault();
    if (!e.repeat) links()[0]?.click();
  };
  $('results').onkeydown = arrows;
  filter();
  query.focus();
}

function status(row) {
  if (!row?.current) return 'Not started';
  return row.stale ? 'Inputs changed' : statuses[row.current.status];
}
function direction() {
  const scene = target.startsWith('scene/');
  const current = ctx.items[target]?.current;
  const config = {...current?.outputs.config};
  const custom = scene ? {identity:'Visual identity and on-screen details', recipe:'Recreation steps, camera, light and render settings'}
    : target === 'thumbnail' ? {file:'Thumbnail artwork path (under assets/)'}
    : target === 'release' ? {title:'Release title', description:'Description', tags:'Tags', pinned_comment:'Pinned comment', assets:'Artwork and footage rights', music:'Music rights', voices:'Voice permissions'}
    : target === 'audio' ? {provider:'Provider or recording', sync:'Timing, caption and sync checks'} : {};
  let markup = '';
  for (const [k,label] of Object.entries(custom)) {
    if (typeof config[k] !== 'string' && config[k] != null) continue;
    const value = config[k] ?? (k === 'provider' ? (ctx.video.voice || home.project.voice) : '');
    markup += ['title','tags','provider','file'].includes(k) ? input(label,'cfg-'+k,value) : area(label,'cfg-'+k,value,k === 'description' ? 5 : 2);
    delete config[k];
  }
  const configName = scene ? 'Elements and scene configuration' : 'Configuration and file references';
  return markup + `<details${scene ? ' open' : ''}><summary>${configName}</summary>
    ${area('Portable JSON object','config',Object.keys(config).length ? pretty(config) : '',5)}</details>`;
}
function nextCut() {
  if (ctx.jobs?.version) return ctx.jobs.version;
  const numbers = (ctx.review?.versions || []).map(v => parseInt(v.version.slice(1),10));
  return 'v' + (Math.max(0, ...numbers.filter(n => Number.isSafeInteger(n + 1))) + 1);
}
function buildStatus() {
  const build = ctx.review?.build;
  if (!build) return '';
  const profile = build.profile === 'master' ? 'Master' : 'Review cut';
  const freshness = build.stale ? 'Saved inputs changed. Render again.' : 'Saved inputs match.';
  return `<p class="tip${build.stale ? ' alert' : ''}"><b>${profile} ${esc(ctx.review.active)}</b> · ${esc(size(build))} · ${esc(build.fps)} fps · ${freshness}</p>`;
}
function renderSource() {
  const {channel, episode, recordings} = ctx.jobs?.inputs || {};
  const bundled = !channel && ctx.review?.bundled;
  const missing = !channel && !bundled;
  const needTakes = missing && !recordings && !ctx.items.audio.current?.outputs.config?.recordings;
  const flags = bundled ? '--source-version ' + shell(ctx.review.active)
    : '--channel ' + shell(channel || '/path/to/channel') + (episode ? ' --episode ' + shell(episode) : '');
  return {
    flags:flags + (recordings || needTakes ? ' --recordings ' + shell(recordings || '/path/to/takes') : ''),
    guide:needTakes ? 'Replace both paths with your channel folder and recordings aligned to the script.'
      : missing ? 'Replace the channel path.' : 'If the script changed, supply matching takes with --recordings.',
  };
}
function localCommands() {
  const rd = ctx.review;
  const render = target === 'assembly';
  const intro = render
    ? `Save first. Rendering runs local code, so use only trusted Folio sources. ${renderSource().guide}`
    : 'Save first. The CLI checks the master and copies the package to a new folder beside the project. Read the warnings in delivery.json and check picture, sound, captions and rights before publishing.';
  if (!render && (rd?.build?.profile !== 'master' || rd.build.stale)) return '';
  return `<details class="studio-cli">
    <summary>${render ? 'Render a cut' : 'Local delivery and QA'} · CLI</summary>
    <p>${intro} Run from the Folio checkout in a terminal.</p>
    <code id="studioCommand"></code>
    <div class="row"><button type="button" id="copyCommand">${icon('copy')}Copy ${render ? 'render' : 'delivery'} command</button></div>
  </details>`;
}
function showCommand() {
  const rd = ctx.review;
  const project = shell(home.root) + ' ' + shell(video);
  const profile = $('renderProfile');
  const code = $('studioCommand');
  if (profile) {
    const source = renderSource().flags;
    const update = () => {
      const selected = profile.value === 'master' ? 'master' : 'review';
      code.textContent = `node src/cli.mjs studio render ${project} --version ${nextCut()} --profile ${selected} ${source}`;
    };
    profile.addEventListener('change', update);
    $('studioJobs').addEventListener('versionchange', update);
    update();
  } else {
    const update = () => {
      const folder = $('deliveryDirectory')?.textContent || home.root + '-' + video + '-' + rd.active;
      code.textContent = `node src/cli.mjs studio deliver ${project} --version ${shell(rd.active)} --dir ${shell(folder)}`;
    };
    $('deliverySuffix')?.addEventListener('input', update);
    update();
  }
  $('copyCommand').onclick = () => run(async () => {
    await copyText(code.textContent,'Command copied.');
  }, $('copyCommand'));
}
function thumbnailPanel() {
  const cfg = ctx.items.thumbnail?.current?.outputs.config ?? {};
  const file = cfg.file || cfg.primary_cover || '';
  if (!file || typeof file !== 'string') return '';
  const dims = Array.isArray(cfg.dimensions) && cfg.dimensions.length === 2
    ? `<p class="tip">${esc(cfg.dimensions[0])} × ${esc(cfg.dimensions[1])}</p>` : '';
  return `<section class="upload-pack thumb-preview" aria-label="Thumbnail artwork">
    <div class="upload-media">
      <a class="thumb-frame" href="${assetUrl(video, file)}" target="_blank" rel="noopener">
        <img src="${assetUrl(video, file)}" alt="Thumbnail preview">
      </a>
      <div class="upload-media-meta">
        <h3>Thumbnail artwork</h3>
        <code>${esc(file)}</code>
        ${dims}
        <div class="actions">
          <a class="button" href="${assetUrl(video, file, true)}">${icon('download')}Download thumbnail</a>
          <a class="button" href="${assetUrl(video, file)}" target="_blank" rel="noopener">Open full size ${icon('upRight')}</a>
        </div>
      </div>
    </div>
  </section>`;
}
function releasePanel(copyValues) {
  const cfg = ctx.items.release?.current?.outputs.config ?? {};
  const thumbCfg = ctx.items.thumbnail?.current?.outputs.config ?? {};
  const thumbFile = [thumbCfg.file, thumbCfg.primary_cover, cfg.cover_file].find(f => typeof f === 'string' && f);
  const activeCut = ctx.review?.versions?.find(c => c.version === ctx.review.active);
  // Native renders can live outside cuts/. Use the registered media route for them.
  const videoLink = typeof cfg.master_file === 'string' && cfg.master_file
    ? {label:'Master video', rel:cfg.master_file}
    : activeCut && {label:ctx.review.build?.profile === 'master' ? 'Master video' : 'Active cut',
      rel:activeCut.video_rel, href:media(video, activeCut)};
  const files = [
    videoLink,
    thumbFile && {label:'Thumbnail / cover', rel:thumbFile},
    cfg.captions_srt && {label:'Captions (.srt)', rel:cfg.captions_srt},
    cfg.captions_vtt && {label:'Captions (.vtt)', rel:cfg.captions_vtt},
    cfg.release_json && {label:'Metadata (.json)', rel:cfg.release_json},
  ].filter(f => typeof f?.rel === 'string' && f.rel);
  const titleText = cfg.title || cfg.primary_title || '';
  const descText = cfg.description || '';
  const tagsText = Array.isArray(cfg.tags) ? cfg.tags.join(', ') : (cfg.tags || '');
  const pinnedText = cfg.pinned_comment || '';
  const abTitles = Array.isArray(cfg.ab_titles) ? cfg.ab_titles.filter(Boolean) : [];
  if (!thumbFile && !files.length && !titleText && !descText && !tagsText && !pinnedText && !abTitles.length) return '';
  const copyBtn = (label, value) => {
    const id = copyValues.push(value) - 1;
    return `<button type="button" class="copy-btn" data-copy-id="${id}" data-copy-label="${esc(label)}">${icon('copy')}Copy</button>`;
  };
  const field = (label, value, multiline = false) => !value ? '' : `<div class="upload-field">
    <div class="row"><small>${esc(label)}</small>${copyBtn(label, value)}</div>
    <div class="upload-value${multiline ? ' multiline' : ''}">${esc(value)}</div></div>`;
  const abMarkup = abTitles.length ? `<div class="upload-field"><small>A/B title ideas</small>
    <div class="upload-variants">${abTitles.map((t, i) => `<div class="upload-variant">
      <span>${esc(t)}</span>${copyBtn('Title variant ' + (i + 1), t)}</div>`).join('')}</div></div>` : '';
  return `<section class="upload-pack" aria-label="Upload package">
    <div class="row"><h3>Upload package</h3>${cfg.ready_to_upload ? '<span class="pill ready-pill">Ready to upload</span>' : ''}</div>
    ${thumbFile || files.length ? `<div class="upload-media">
      ${thumbFile ? `<a class="thumb-frame" href="${assetUrl(video, thumbFile)}" target="_blank" rel="noopener">
        <img src="${assetUrl(video, thumbFile)}" alt="Thumbnail preview"></a>` : ''}
      <div class="upload-media-meta">
        <small>Download files</small>
        <div class="upload-files">${files.map(f => `<a class="button upload-file" download="${esc(f.rel.split('/').pop())}" href="${f.href || assetUrl(video, f.rel, true)}">
          ${icon('download')}<span><b>${esc(f.label)}</b><small>${esc(f.rel.split('/').pop())}</small></span></a>`).join('')}
        </div>
      </div>
    </div>` : ''}
    ${field('Title', titleText)}
    ${abMarkup}
    ${field('Description', descText, true)}
    ${field('Tags', tagsText)}
    ${field('Pinned comment', pinnedText)}
  </section>`;
}
// A playback rendition is part of the original edit. Keep it out of
// comparisons, release downloads and the list of editorial versions.
function groupPlayback(review, remote) {
  const playback = remote && review.versions.find(v => v.stream_for === review.active);
  review.versions = review.versions.filter(v => !v.stream_for);
  if (playback) review.playback = playback;
}

function reviewPanel() {
  const rd = ctx.review;
  const cut = rd?.versions.find(c => c.version === rd.active);
  const desk = v => '/?project=' + encodeURIComponent(video) + '&version=' + encodeURIComponent(v);
  return `<section class="cut">
    ${rd ? `${cut?.video_rel ? `<video controls playsinline preload="metadata" crossorigin="use-credentials" aria-label="Active cut" src="${media(video,rd.playback || cut)}"></video>` : ''}
      <div class="row"><h3>Cut ${esc(rd.active)}</h3><a class="button" href="${desk(rd.active)}">Open Review Desk ${icon('upRight')}</a></div>
      ${buildStatus()}
      <p><span id="reviewListener">${rd.watcher.active ? 'Listener active' : 'Agent offline'}</span> · ${rd.versions.map(v => `<a href="${desk(v.version)}">${esc(v.version)}</a>`).join(' / ')}</p>
      <p id="reviewWaiting" ${rd.watcher.active ? 'hidden' : ''}>Submitted notes stay in the review inbox until an editor or worker picks them up.</p>
      ${rd.rounds.slice().reverse().map(r => `<div class="checklist"><strong><a href="${desk(r.version)}&round=${esc(r.id)}">${esc(r.id)}</a> · ${esc(r.status.replace('_',' '))}</strong>
        ${ctx.agents?.local && r.status === 'submitted' ? `<button type="button" data-agent-send="${esc(r.id)}" hidden>Send to agent</button>` : ''}
        ${r.worker?.status === 'failed' && !ctx.agents?.jobs.some(job => job.round === r.id) ? `<p class="alert">Worker stopped during ${esc(r.worker.step)}. Check the terminal and any new cut before using --resume ${esc(r.id)}.</p>` : ''}
        ${r.notes.map(n => `<div class="request"><span>${['approved','addressed'].includes(n.status) ? '✓' : '○'}</span>
          <div><a href="${desk(n.addressedIn || r.version)}&round=${esc(r.id)}">${esc(n.text)}</a> · ${esc(n.status)}
          ${n.replies.length ? '<p>'+esc(n.replies.at(-1).text)+'</p>' : ''}</div></div>`).join('')}</div>`).join('')}` : '<h2>Bring in the first cut</h2>'}
    <details ${!rd || ctx.candidates.length ? 'open' : ''}><summary>Register a cut</summary>
    <p>Place an MP4 in this video’s cuts folder and refresh. Use the CLI for a Folio bundle with scene timings and sources.</p>
    <code>${esc(ctx.directory)}/cuts/</code>
    ${ctx.candidates.length ? `<form id="cutForm" class="pair"><label>New cut<select name="name">${ctx.candidates.map(file=>option(file,file)).join('')}</select></label>
      ${input('Version','version',nextCut(),'required')}<button>Register cut</button></form>` : ''}
    </details>
    <button id="refresh">${icon('refresh')}Refresh cuts and requests</button></section>`;
}

function newScene() {
  if (!clean()) return;
  dialog('Add a scene', `<form id="sceneForm">
    ${input('Scene ID','scene','','placeholder="opening-shot" required')}
    ${area('What should happen on screen?','text','',4,'required')}
    <button class="primary">Add scene</button></form>`);
  submit($('sceneForm'), async ({scene,text}) => {
    const key = 'scene/' + scene;
    await change({action:'save',target:key,base:0,outputs:{text}});
    location.assign(href(video,key));
  });
}
function discussion() {
  const comments = ctx.items[target]?.comments || [];
  $('discussion').innerHTML = comments.map(c => `<div class="message">
    <b>${esc(c.author)}</b> · ${c.version ? 'v'+c.version : 'Before v1'}
    <p>${esc(c.text)}</p></div>`).join('') || '<p>Share a suggestion or ask a question about this stage.</p>';
}
function showAssignment() {
  if (!clean()) return;
  const {assignment:a} = ctx;
  const command = `node src/cli.mjs studio context ${shell(home.root)} ${shell(video)} --target ${shell(target)} --agent ${shell(a.agent)}`;
  const prompt = `From the Folio checkout, run the following command to read the project, the video, the current stages, review references and discussion. Work on ${target} for “${ctx.video.title}” only. Use base ${a.base}. Follow the assignment in the returned JSON.\n\n${command}`;
  dialog('Hand off this stage', `<p>Share this with ${esc(a.agent)} in a session that has access to these files. This does not start a model.</p>
    <form id="promptForm">${area('Prompt','prompt',prompt,7)}
    <button class="primary" id="copy">Copy prompt</button></form>
    <details><summary>Inspect context JSON</summary><pre>${esc(pretty(ctx))}</pre></details>`);
  submit($('promptForm'), async () => {
    const box = modal.querySelector('textarea');
    box.select();
    await copyText(box.value,'Prompt copied.',box);
  });
}
function comparison(entry, canvasId) {
  const out = entry.outputs;
  return `<div class="comparison"><h3>v${entry.version} · ${esc(entry.agent)}</h3>
    <p>${esc(statuses[entry.status])} · ${esc(new Date(entry.created).toLocaleString())}</p>
    <p>${esc(entry.summary)}</p>
    ${out.board ? `<canvas class="storyboard-paper" id="${canvasId}"></canvas>` : ''}
    <pre>${esc(out.text)}</pre>${out.config ? '<pre>'+esc(pretty(out.config))+'</pre>' : ''}</div>`;
}
async function compare() {
  if (!clean()) return;
  const current = ctx.items[target].current;
  const n = current.version;
  dialog('Compare revisions', `<label>Earlier version<select id="earlier">${Array.from({length:n-1},(_,i) =>
    option(n-1-i,'v'+(n-1-i))).join('')}</select></label><div id="diff"></div>
    <p>Restoring creates a new draft for this item. Previous versions and other work are preserved.</p>
    <button id="restore" class="primary" disabled>Restore as new version</button>`, true);
  async function select() {
    const version = Number($('earlier').value);
    $('restore').disabled = true;
    const old = await request({video,target,version});
    if (!$('earlier') || Number($('earlier').value) !== version) return;
    $('diff').innerHTML = comparison(old,'old') + comparison(current,'current');
    for (const [name,entry] of [['old',old],['current',current]]) {
      const canvas = $(name);
      if (!canvas) continue;
      canvas.width = 640;
      canvas.height = Math.min(1800,Math.round(640 * (ctx.video.height || 9) / (ctx.video.width || 16)));
      renderBoard(canvas, entry.outputs.board);
    }
    $('restore').disabled = false;
    $('restore').onclick = () => run(async () => {
      await change({action:'save', target, base:n, restore:version});
      modal.close(); await load(); notice('Restored v' + version + ' as a new draft.');
    }, $('restore'));
  }
  $('earlier').onchange = () => run(select);
  await select();
}

function videoPage(sceneTools, compareCount) {
  const {video:v, items, assignment:a} = ctx;
  const row = items[target], cur = row?.current, out = cur?.outputs;
  const scenes = Object.keys(items).filter(k => k.startsWith('scene/'));
  const scene = target.startsWith('scene/');
  const active = scene ? 'scenes' : target;
  const index = home.stages.findIndex(s => s.id === active);
  const label = scene ? target.slice(6) : home.stages[index].label;
  const previous = cur?.version || 0;
  const next = home.stages[index+1];
  const steps = home.stages.map(s => {
    const r = items[s.id];
    const state = r.stale ? 'stale' : r.current?.status || '';
    return `<a class="step ${state}" href="${href(video,s.id)}" title="${status(r)}" ${s.id === active ? 'aria-current="step"' : ''}>
        ${icon(s.id)}${s.label}<i aria-label="${status(r)}">${state==='ready' ? icon('check') : state==='failed' ? '!' : ''}</i>
      </a>`;
  }).join('');
  const copyValues = [];
  document.title = v.title + ' · ' + label + ' · Folio Studio';
  $('app').innerHTML = `<div class="production">
    <aside class="rail">
      <a class="all-videos" href="/studio/">${icon('back')}All videos</a>
      <small>Production</small><nav aria-label="Production stages" class="steps">${steps}</nav>
    </aside>
    <section class="workspace">
      <div class="row title">
        <div><h1>${esc(v.title)}</h1>
          <div class="format">${v.format === 'unset' ? 'Format undecided' : esc(formats[v.format]) + ' · ' + size(v)}${v.finish ? ' · Due '+date(v.finish) : ''}</div>
          ${standouts?.controls(v) ?? ''}
        </div>
        <div class="actions">
          ${ctx.agents ? `<button id="agents" title="Stage agents" aria-label="Stage agents" aria-haspopup="dialog">${icon('agents')}<span>Stage agents</span></button>` : ''}
          <button id="spec" title="Video settings" aria-label="Video settings">${icon('settings')}<span>Video settings</span></button>
          <button id="focus"></button>
        </div>
      </div>
      <details id="jobQueue"></details>
      <div class="split"><div class="editor">
        <div class="row stage-bar">
          <div class="actions"><h2>${esc(label)}</h2>${cur ? '<span class="pill">v'+previous+'</span>' : ''}</div>
          <div class="actions">
            ${previous > 1 ? '<button id="compare" title="Compare revisions">'+icon('history')+' Compare</button>' : ''}
            <button id="save" class="primary" form="editor" title="Save revision (${shortcut}S)">${icon('save')}Save revision</button>
          </div>
        </div>
        <p class="guide">${esc(a.guide)}</p>
        ${row?.stale ? '<p class="alert">Inputs changed. Check this revision against the latest upstream work.</p>' : ''}
        ${active === 'scenes' ? `<nav class="scene-tabs"><a ${scene ? '' : 'aria-current="page"'} href="${href(video,'scenes')}">Shot order</a>
          ${scenes.map(key => `<a ${target===key ? 'aria-current="page"' : ''} href="${href(video,key)}">${esc(key.slice(6))}${items[key].stale ? ' · Revisit' : ''}</a>`).join('')}
          <button id="newScene" aria-label="＋ Scene">${icon('plus')} Scene</button></nav>` : ''}
        ${target === 'assembly' || target === 'release' ? buildStatus() : ''}
        ${target === 'thumbnail' ? thumbnailPanel() : ''}
        ${target === 'release' ? releasePanel(copyValues) : ''}
        <section id="studioJobs" aria-label="Local jobs" hidden></section>
        ${target === 'review' ? reviewPanel() : ''}
        ${target === 'release' ? '<p class="alert">'+ (v.release ? 'Planned release · '+date(v.release) : 'Set a release date in Video settings') +'. Scheduling does not publish the video.</p>' : ''}
        ${target === 'assembly' || target === 'release' ? localCommands() : ''}
        <form id="editor">
          <div id="board" ${target !== 'visuals' ? 'hidden' : ''}></div>
          ${sceneTools ? '<section id="sceneRenderers" aria-label="Scene rendering"></section>' : ''}
          ${area(target === 'script' ? 'Script text' : 'Direction and notes','text',out?.text,target === 'script' ? 13 : target === 'visuals' ? 3 : 7)}
          ${direction()}
          <div class="revision">
            <div class="row"><h3>Revision</h3><span id="saved" role="status">${cur ? 'Saved ' + esc(date(cur.created.slice(0,10))) : 'New stage'}</span></div>
            ${cur?.summary ? '<p class="summary">'+esc(cur.summary)+'</p>' : ''}
            <div class="pair">${input('Contributor or model','agent',a.agent,'required')}
              <label>Status<select name="status">${options(statuses,cur?.status || 'draft')}</select></label></div>
            ${input('Revision summary','summary','','placeholder="What changed in this version?"')}
          </div>
        </form>
      </div>
      <div class="side">
        <section><h3>${icon('person')}Handoff</h3>
          ${ctx.agents ? '<div id="agentSummary"></div><div id="agentJobs" aria-live="polite"></div>' : ''}
          <p>${ctx.agents ? 'Manual handoff to' : 'Assigned to'} <b>${esc(a.agent)}</b></p>
          <button class="all" id="handoff" aria-label="Prepare handoff ↗">Prepare handoff ${icon('upRight')}</button>
          <details><summary>Inputs and constraints</summary>
            <p>${esc(home.project.brief || 'No project brief yet.')}</p>
            <p>${esc(home.project.compute || 'No compute limits specified.')}</p>
            ${Object.entries(a.inputs).map(([key,num]) => `<p><a href="${href(video,key)}">${esc(key)} · ${num ? 'v'+num : 'unstarted'}</a></p>`).join('')}
            <code>${esc(ctx.directory)}</code></details>
        </section>
        <section><h3>${icon('discussion')}Discussion</h3><div id="discussion"></div>
          <form id="comment">${input('Name','author','Human','required')}${area('Comment','text','',3,'required')}
          <button>Add comment</button></form>
        </section>
        ${next ? `<a class="next-stage" href="${href(video,next.id)}">Next · ${next.label} ${icon('right')}</a>` : ''}
      </div></div>
    </section></div>`;
  const selected = document.querySelector('.step[aria-current]');
  const stepsNav = selected.parentElement;
  stepsNav.scrollLeft = selected.offsetLeft - (stepsNav.clientWidth - selected.clientWidth)/2;
  const showFocus = () => {
    const active = document.body.classList.contains('focusing');
    const toggle = $('focus');
    toggle.title = active ? 'Exit focus mode (Esc)' : 'Focus mode';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-pressed', active);
    toggle.innerHTML = icon(active ? 'shrink' : 'focus');
  };
  showFocus();
  $('focus').onclick = () => {
    document.body.classList.toggle('focusing');
    showFocus();
  };
  $('spec').onclick = () => editVideo(v);
  if (standouts) bindPerformance(document.querySelector('.title .performance'), v);
  $('handoff').onclick = showAssignment;
  if ($('newScene')) $('newScene').onclick = newScene;
  if ($('compare')) $('compare').onclick = () => run(compare);
  const preview = document.querySelector('.cut video');
  if (preview && ctx.review.playback) {
    const original = ctx.review.versions.find(v => v.version === ctx.review.active);
    preview.addEventListener('error', () => {
      if (!preview.isConnected) return;
      const time = preview.currentTime;
      preview.src = media(video,original);
      if (time) preview.currentTime = time;
      notice('The smaller stream could not load. Switched to the original cut.');
    }, {once:true});
  }
  if ($('refresh')) $('refresh').onclick = () => { if (clean()) run(load); };
  for (const btn of document.querySelectorAll('[data-copy-id]')) {
    btn.onclick = () => run(async () => {
      const val = copyValues[Number(btn.dataset.copyId)] ?? '';
      await copyText(val,'Copied ' + (btn.dataset.copyLabel || 'text') + '.');
    }, btn);
  }
  const cutForm = $('cutForm');
  if (cutForm) {
    cutForm.oninput = () => { cutForm.dataset.edited = 'true'; };
    submit(cutForm, async data => {
      if (!clean()) return;
      const snapshot = ctx;
      await change({action:'cut', ...data});
      const current = fields(cutForm);
      if (current.name === data.name && current.version === data.version) delete cutForm.dataset.edited;
      // Restoring draft text on a newer base would let the next save replace
      // an unseen revision. Defer the refresh if work started during either request.
      if (!await load(snapshot)) {
        live?.snapshot('');
        return notice('Registered ' + data.version + '. Refresh cuts and requests when ready.');
      }
      if (document.activeElement === document.body) document.querySelector('.cut .button')?.focus();
      notice('Registered ' + data.version + '.');
    });
  }
  const markDirty = () => {
    edits++;
    dirty = true;
    $('saved').textContent = 'Unsaved changes';
    $('save').classList.add('unsaved');
  };
  if (!dirty) board = out?.board;
  if (target === 'visuals') sketch = mountBoard($('board'), board, next => { board = next; markDirty(); }, v.width ? v : undefined);
  $('editor').oninput = markDirty;
  if (sceneTools) sceneTools.mountSceneRenderers($('sceneRenderers'), {
    ctx, sceneId:label, options, href, media, modal, dialog, submit, clean, compare:compareCount, frame:Number(url.searchParams.get('frame')),
  });
  submit($('editor'), async data => {
    let config;
    try {
      config = data.config.trim() ? JSON.parse(data.config) : {};
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Use a JSON object.');
    } catch (error) {
      const field = $('editor').elements.config;
      field.closest('details').open = true;
      field.focus();
      throw Error('Check the configuration. ' + error.message);
    }
    for (const [k,val] of Object.entries(data)) if (k.startsWith('cfg-') && val.trim()) config[k.slice(4)] = val;
    const outputs = {text:data.text, board, config:Object.keys(config).length ? config : undefined};
    const submitted = edits;
    await change({action:'save', target, base:previous, inputs:a.inputs, agent:data.agent, summary:data.summary, status:data.status, outputs});
    if (submitted === edits) dirty = false;
    await load(); notice('Saved ' + label + ' · v' + (previous+1));
  });
  discussion();
  submit($('comment'), async data => {
    const saved = await change({action:'comment',target,base:previous,...data});
    (items[target] ??= {comments:[]}).comments.push(saved);
    const field = $('comment').elements.text;
    if (field.value === data.text) field.value = '';
    discussion();
    notice('Comment added.');
  });
}
function keyboardHelp() {
  if (document.activeElement === document.body) $('shortcuts').focus({preventScroll:true});
  const rows = [
    [shortcut+'Enter', 'Confirm the current form or post a comment'],
    ['Enter', 'Confirm a single-line field or start a new line in a text area'],
    [shortcut+'S', 'Save a stage revision or the open settings'],
    [shortcut+'K', 'Find a video, stage or action'],
    ['↑ ↓', 'Choose a search result, then press Enter to open it'],
    ['← →', 'Move between project tabs or stages'],
    ['Tab / Shift+Tab', 'Move to the next or previous control'],
    ['Esc', 'Close a dialog or leave focus mode'],
    ['?', 'Show shortcuts outside text fields'],
  ];
  dialog('Keyboard shortcuts', `<dl class="key-list">${rows.map(([keys, action]) =>
    `<dt><kbd>${keys}</kbd></dt><dd>${action}</dd>`).join('')}</dl>
    <h3>Storyboard</h3><p>On the canvas, use the arrows to move. Hold Shift for larger steps. Space or Enter starts and finishes a stroke. Esc cancels it.</p>
    <h3>Local jobs</h3><p>${shortcut}Enter starts or retries a job from its settings. Enter in Delivery suffix starts delivery. Select the trust checkbox with Space before rendering.</p>`);
}

// Move focus only. Navigation and edits still require explicit activation.
function moveFocus(e) {
  const group = e.target.closest('.steps, .scene-tabs, .tabs, .tag-options');
  if (!group || !e.target.matches('button, a')) return;
  const items = [...group.querySelectorAll(':scope > a, :scope > button:enabled')];
  const index = items.indexOf(e.target);
  if (index < 0) return;
  const next = {ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:items.length-1};
  if (group.matches('.steps')) Object.assign(next,{ArrowUp:index-1,ArrowDown:index+1});
  if (!Object.hasOwn(next,e.key)) return;
  e.preventDefault();
  items[(next[e.key]+items.length)%items.length].focus();
}
window.addEventListener('keydown', e => {
  if (!home || e.defaultPrevented || composing(e) || e.altKey || !(e.target instanceof Element)) return;
  if (!e.metaKey && !e.ctrlKey) {
    if (!e.shiftKey) moveFocus(e);
    if (modal.open || e.repeat) return;
    if (e.key === '?' && !e.target.matches('input, textarea, select, [contenteditable]')) {
      e.preventDefault();
      keyboardHelp();
    }
    if (e.key === 'Escape' && document.body.classList.contains('focusing')) $('focus')?.click();
    return;
  }
  if (e.shiftKey) return;
  const key = e.key.toLowerCase();
  if (key === 'k' && !modal.open) {
    e.preventDefault();
    if (!e.repeat) finder();
  }
  if (key === 's') {
    e.preventDefault();
    if (e.repeat) return;
    if (modal.open) {
      const form = modal.querySelector('#projectForm, #videoForm, #sceneForm, #performanceForm, #rendererForm, #agentForm');
      if (form) form.querySelector('button.primary:enabled')?.click();
    } else if (dirty) $('save')?.click();
  }
});
function unfinishedForm() {
  const comment = $('comment')?.elements;
  return $('working')?.value || comment?.text.value || (comment && comment.author.value !== 'Human') ||
    $('cutForm')?.dataset.edited;
}
function canDisconnect() {
  if (!clean()) return false;
  if (!unfinishedForm() && !$('deliverySuffix')?.value && !writes && !sketch?.pending && !savingPerformance.size) return true;
  notice('Keep this tab open. Finish or copy your unfinished work before disconnecting.');
  return false;
}
// Completing a background render must never replace work typed during a read.
function canRefresh(snapshot) {
  if (snapshot !== (ctx ?? home) || dirty || modal.open || writes || savingPerformance.size ||
      sketch?.pending || unfinishedForm() || document.querySelector('.queue-source')) return false;
  if (!video) return true;
  const player = document.querySelector('.cut video');
  return (!player || player.paused) && !$('save').disabled;
}
// A save refreshes stage versions and job inputs. Capture other drafts at the
// last possible moment, including anything typed while the request was pending.
function rememberWork() {
  const field = document.activeElement;
  const {id, name, form, selectionStart, selectionEnd, selectionDirection, scrollTop} = field;
  const drafts = new Map();
  for (const key of ['comment', 'cutForm', 'editor']) {
    const form = $(key);
    if (!form || (key === 'editor' && !dirty) || (key === 'cutForm' && !form.dataset.edited)) continue;
    drafts.set(key, fields(form));
  }
  const suffix = $('deliverySuffix')?.value;
  const configOpen = document.querySelector('#editor details')?.open;
  const queueOpen = $('jobQueue')?.open;
  return () => {
    for (const [key,data] of drafts) {
      const form = $(key);
      if (!form) continue;
      if (key === 'cutForm') {
        if (![...form.elements.name.options].some(o => o.value === data.name)) continue;
        form.dataset.edited = 'true';
      }
      for (const [name,value] of Object.entries(data)) {
        if (form.elements[name]) form.elements[name].value = value;
      }
      if (key === 'editor') form.dispatchEvent(new Event('input'));
    }
    if (suffix && $('deliverySuffix')) {
      $('deliverySuffix').value = suffix;
      $('deliverySuffix').dispatchEvent(new Event('input'));
    }
    if (configOpen) document.querySelector('#editor details').open = true;
    if (queueOpen) $('jobQueue').open = true;
    if (field.isConnected || modal.open) return;
    const next = id ? $(id) : form && name ? $(form.id)?.elements[name]
      : field.matches('canvas') ? document.querySelector('#board canvas') : null;
    if (!next) return;
    next.focus({preventScroll:true});
    if (selectionStart != null) {
      next.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      next.scrollTop = scrollTop;
    }
  };
}
async function load(ifCurrent, compareCount, background = false) {
  // Check again after the fetch. A save or local interaction may have begun
  // while the read was travelling over a slower connection.
  const serial = generation;
  const safe = () => !ifCurrent || (serial === generation && canRefresh(ifCurrent) &&
    (!background || (!document.hidden && !$('jobIssue')?.dataset.unconfirmed && !$('queueError')?.dataset.unconfirmed &&
      !$('trustRender')?.checked && !$('standoutFormat')?.value &&
      !document.querySelector('.patterns [data-tag]:not([data-tag=""])[aria-pressed=true]'))));
  if (!safe()) return false;
  const signal = background ? AbortSignal.timeout(10000) : undefined;
  const [projectState, videoState] = await Promise.all([
    request({},null,signal,true), video ? request({video,target},null,signal,true) : null,
  ]);
  const project = projectState.data, current = videoState?.data ?? null;
  // An already-running server can serve updated UI files before restart.
  // Load the controls only when the API supports them.
  const tools = project.performance && await import('./standouts.js');
  const agentTools = current?.agents && await import('./agents.js');
  const sceneTools = current?.sceneRenderers && target.startsWith('scene/') && await import('./scene-renderers.js');
  const remoteTools = projectState.remote && await import('./remote.js');
  const liveTools = projectState.revision && !live && await import('./live.js');
  if (!safe()) return false;
  // The canvas commits only on pen-up. A slow save can finish mid-stroke.
  while (sketch?.pending) await sketch.pending;
  const restore = rememberWork();
  const x = window.scrollX, y = window.scrollY;
  const player = document.querySelector('.cut video');
  disposeJobs?.();
  disposeAgents?.();
  // Only a mounted project snapshot and revision poll renew credentials.
  // A delayed job read must not roll back the active browser's token.
  token = projectState.token;
  home = project; ctx = current;
  if (ctx?.review) groupPlayback(ctx.review, projectState.remote?.local === false);
  standouts = tools?.createStandouts({home, esc, href, formats, dialog, modal, submit, save:savePerformance});
  sketch?.dispose(); sketch = null;
  $('app').removeAttribute('aria-busy');
  $('skip').hidden = false;
  $('skip').textContent = video ? 'Skip to stage editor' : 'Skip to project content';
  $('skip').onclick = focusEditor;
  $('shortcuts').innerHTML = icon('keyboard');
  $('shortcuts').onclick = keyboardHelp;
  $('find').setAttribute('aria-keyshortcuts', 'Meta+K Control+K');
  $('settings').innerHTML = icon('settings')+'<span>Project settings</span>';
  $('settings').onclick = editProject;
  $('find').innerHTML = icon('search')+'<span>Search</span><kbd>'+shortcut+'K</kbd>';
  $('find').onclick = finder;
  $('crumbs').hidden = !video;
  $('crumbs').innerHTML = '<a href="/studio/">'+esc(home.project.title)+'</a>' + (video ? icon('next')+'<span>'+esc(ctx.video.title)+'</span>' : '');
  if (video) videoPage(sceneTools, compareCount);
  else projectPage(projectState.remote);
  disposeAgents = agentTools?.mountAgents({ctx, home, target, dialog, modal, submit, change, esc, href, notice,
    clean, poll:agentState, refresh:() => load(current, null, true)});
  const params = {jobs:'1', queue:'1'};
  if (video) params.video = video;
  disposeJobs = mountJobs($('studioJobs'), {ctx, home, queuePanel:$('jobQueue'), target, esc, href, clean, notice,
    poll:() => request(params, null, AbortSignal.timeout(10000)), change, refresh:() => load(current)});
  if ($('studioCommand')) showCommand();
  restore();
  if (background) {
    const next = document.querySelector('.cut video');
    if (player?.currentTime && next?.src === player.src) next.currentTime = player.currentTime;
    window.scrollTo(x,y);
  }
  updateSession = remoteTools?.mountRemote({button:$('remoteAccess'), dialog, modal, change, refresh:remoteState,
    remote:projectState.remote, token, notice, canDisconnect, expired:() => live?.expired()});
  if (liveTools) live = liveTools.watchProject({
    app:$('app'), modal, refresh:() => load(ctx ?? home,null,true), checkProject,
    session(next) {
      if (next) wrongProject = false;
      if (next?.token) token = next.token;
      updateSession?.(next);
    },
  });
  // Concurrent reads can straddle a write. Leave a mismatched pair pending
  // so that the next check fetches a consistent view.
  live?.snapshot(videoState && videoState.revision !== projectState.revision ? '' : projectState.revision);
  return true;
}
load(null, Number(url.searchParams.get('compare'))).catch(error => {
  $('app').innerHTML = '<section class="blank"><h2>Could not open this workspace</h2><p>'+esc(error.message)+'</p><a href="/studio/">Back to project</a></section>';
});
