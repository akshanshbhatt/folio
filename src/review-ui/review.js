/* Folio Interactive Review Desk */
import {intervalLookup} from './intervals.js';
import {browserTime, frameAtTime, lastFrame} from './frames.js';
import {containsPoint, paintMark, translateMark} from './marks.js';

const mediaUrl = (id, file, scope) => '/review-media/' + encodeURIComponent(id) + '?path=' +
  encodeURIComponent(file) + (scope ? '&scope=' + encodeURIComponent(scope) : '');

// A stream is another encoding of the same cut. Its version never becomes the
// target of an edit, a range, a bookmark or a local draft.
export function cutPlayback(video, {browserTime, quality, notice, fallback, url = mediaUrl}) {
  let original, stream, usingStream = false;
  function findStream(id, data) {
    const preview = data.project.versions.find(v => v.stream_for === data.version);
    return preview && {...preview, url: url(id, preview.video_rel)};
  }
  let pending = null, wantsPlay = false, generation = 0;
  const now = () => pending ?? video.currentTime;
  function seek(t) {
    if (video.readyState < 1 || video.error || pending != null) pending = t;
    else video.currentTime = browserTime(t);
  }
  function pause() {
    generation++;
    wantsPlay = false;
    video.pause();
  }
  async function play() {
    const attempt = ++generation;
    wantsPlay = true;
    try {
      // Keep play() in the user's gesture, including on Retry and before
      // metadata. Waiting for canplay first can deadlock a deferred load.
      await video.play();
    } catch (err) {
      if (generation !== attempt || video.error) return;
      wantsPlay = false;
      notice('Press Play to resume this cut.', 'Play');
    }
  }
  function load(preview, time, resume) {
    generation++;
    pending = time;
    wantsPlay = false;
    usingStream = !!(preview && stream);
    quality(stream, usingStream);
    const url = usingStream ? stream.url : original;
    if (video.getAttribute('src') === url) video.load();
    else video.src = url;
    notice();
    if (resume) play();
  }
  video.addEventListener('loadedmetadata', () => {
    const t = pending;
    pending = null;
    if (t > 0) video.currentTime = Math.min(video.duration, browserTime(t));
  });
  video.addEventListener('ended', () => { wantsPlay = false; });
  video.addEventListener('error', () => {
    if (!video.error || !original) return;
    if (usingStream) {
      fallback();
      load(false, now(), wantsPlay);
      return;
    }
    const message = video.error.code === 3 ? 'This browser could not decode the cut.'
      : video.error.code === 4 ? 'Check access to the cut and browser codec support.'
      : 'The connection to the cut was interrupted.';
    notice(message, 'Retry playback');
  });
  return {
    now, seek, play, pause,
    open(id, data, time, remote) {
      original = url(id, data.manifest.video_rel);
      stream = findStream(id, data);
      load(remote, time, false);
    },
    // A copy may finish encoding while this cut is open. Offer it without
    // disrupting a review or switching back after an automatic fallback.
    refresh(id, data) {
      if (!stream) {
        stream = findStream(id, data);
        if (stream) quality(stream, false);
      }
    },
    select: preview => load(preview, now(), wantsPlay),
    retry: () => load(usingStream, now(), true),
  };
}

if (typeof document !== 'undefined') mountDesk();

function mountDesk() {
  const $ = id => document.getElementById(id);
  const el = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
  const video = el.video;
  const state = {
    data: null, token: '', projectId: null, version: null, activeRoundId: null,
    selectedCommentId: null, filter: 'all', zoom: 1, playRangeEnd: null,
    tool: 'select', color: '#EC6749', drawing: null, draggingTimeline: null,
    markIndex: null, markHistory: [], frameDrafts: new Map(),
    busy: false, localError: false,
  };
  const blankDraft = () => ({
    scope: 'frame', audioKind: 'narration', shapes: [], t: null, end: null, edit: null,
  });
  let draft = blankDraft();
  const emptyRender = {fps:30, duration_sec:0};
  const render = () => state.data?.manifest.render ?? emptyRender;
  const currentFps = () => render().fps;
  const currentDuration = () => render().duration_sec;
  const frameAt = t => frameAtTime(render(), t);
  const frameTime = t => frameAt(t) / currentFps();
  let projectScope, wrongProject = false;
  const media = (id, file) => mediaUrl(id, file, projectScope);
  const player = cutPlayback(video, {
    url: media,
    browserTime: t => browserTime(render(), t),
    quality(stream, selected) {
      el.quality.classList.toggle('hidden', !stream);
      if (stream) {
        el.streamOption.textContent = 'Stream ' + Math.min(stream.width, stream.height) + 'p';
        el.quality.value = selected ? 'stream' : 'original';
      }
    },
    notice: playbackNotice,
    fallback: () => toast('Stream unavailable. Switching to the original cut.'),
  });
  const now = player.now;
  const activeRound = () => state.data?.rounds.find(r => r.round_id === state.activeRoundId);
  function canUpdateDraft() {
    const rd = activeRound();
    return draft.edit && rd?.status === 'draft' && rd.round_id === draft.edit.round_id
      && rd.version === state.version && rd.comments.some(c => c.comment_id === draft.edit.comment_id
        && c.updated_at === draft.edit.expected_updated_at);
  }
  const hasDraft = () => Boolean(draft.edit || draft.shapes.length || el.commentInput.value.trim());
  const hasRange = () => draft.t != null && draft.end != null;
  const draftTime = () => draft.t ?? (draft.scope === 'frame' ? frameTime(now()) : now());
  const fmtTc = s => {
    const cs = Math.round(Math.max(0, s) * 100);
    return `${Math.floor(cs / 6000)}:${((cs % 6000) / 100).toFixed(2).padStart(5, '0')}`;
  };
  const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, m => (
    {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[m]
  ));

  let toastTimer;
  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 3500);
  }

  const wrongProjectMessage = 'A different project is open at this address. Keep this draft here and check with the owner.';
  function recovery(error) {
    const pair = error.status === 401;
    if (!pair && !wrongProject && error.code !== 'STALE_TOKEN') return;
    el.reviewRecovery.querySelector('span').textContent = pair ?
      'Remote access ended. Pair in a new tab to keep your notes.' : wrongProject ? wrongProjectMessage :
      'Reconnecting to Studio. Check your notes before trying again.';
    el.reviewRecovery.querySelector('a').hidden = !pair;
    el.reviewRecovery.hidden = false;
  }
  function connected(data) {
    state.token = data.token;
    wrongProject = false;
    el.reviewRecovery.hidden = true;
  }
  async function request(url, body, signal) {
    if (body && wrongProject) throw Error(wrongProjectMessage);
    const options = body ? {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Folio-Token': state.token},
      body: JSON.stringify(body),
    } : {cache: 'no-store', signal};
    const r = await fetch(url, options);
    const j = await r.json();
    if (!body && (r.ok || r.headers.has('X-Folio-Project'))) {
      const scope = r.headers.get('X-Folio-Project');
      if (projectScope === undefined) projectScope = scope;
      if (scope !== projectScope) {
        wrongProject = true;
        throw Error(wrongProjectMessage);
      }
    }
    if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), {status:r.status, code:j.code});
    return j;
  }

  // Route all user-initiated writes and navigation through one pending action.
  // A slow frame export must not clear text entered for another cut.
  let revision = 0;
  async function perform(action) {
    if (state.busy) return;
    state.busy = true;
    revision++;
    el.selectors.inert = el.composer.inert = el.commentsList.inert = true;
    el.submitRoundBtn.disabled = el.refreshBtn.disabled = true;
    try {
      await action();
    } catch (err) {
      recovery(err);
      if (!state.data) showMessage('Could not load the desk', err.message);
      else {
        el.projectSelect.value = state.projectId;
        if (err.status !== 401) toast(err.message);
      }
    } finally {
      el.selectors.inert = el.composer.inert = el.commentsList.inert = false;
      el.refreshBtn.disabled = false;
      state.busy = false;
      updateComposerUI();
    }
  }

  function localDraftKey(scope = projectScope) {
    return `folio-review-draft::${state.projectId}::${state.version}` + (scope ? '::' + scope : '');
  }

  function saveDraft() {
    if (!state.data) return;
    if (draft.scope !== 'frame') state.markHistory = [];
    try {
      if (hasDraft() || hasRange() || state.frameDrafts.size) {
        localStorage.setItem(localDraftKey(), JSON.stringify({
          ...draft, text: el.commentInput.value, root: state.data.project_root_abs,
          frameDrafts: [...state.frameDrafts],
        }));
      } else localStorage.removeItem(localDraftKey());
      state.localError = false;
    } catch {
      state.localError = true;
    }
    updateComposerUI();
  }

  let olderDraft;
  function restoreDraft() {
    draft = blankDraft();
    olderDraft = null;
    state.frameDrafts.clear();
    state.markHistory = [];
    el.commentInput.value = '';
    state.localError = false;
    try {
      const d = JSON.parse(localStorage.getItem(localDraftKey()));
      if (!d && projectScope) {
        // A matching path alone cannot prove the identity of a directory.
        const old = localStorage.getItem(localDraftKey(null));
        if (old && JSON.parse(old)?.root === state.data.project_root_abs) olderDraft = old;
      }
      if (!d || (d.root && d.root !== state.data.project_root_abs)) return;
      state.frameDrafts = new Map(d.frameDrafts || []);
      draft = {
        scope: d.scope, audioKind: d.audioKind || 'narration', shapes: d.shapes || [],
        t: d.rangeIn ?? d.t, end: d.rangeOut ?? d.end ?? null, edit: d.edit || null,
      };
      el.commentInput.value = d.text || '';
      if (draft.edit) {
        const round = state.data.rounds.find(r => r.round_id === draft.edit.round_id);
        if (round) state.activeRoundId = round.round_id;
      }
    } catch {
      state.localError = true;
    }
  }

  function canRecover() {
    return olderDraft && !hasDraft() && !hasRange() && !state.frameDrafts.size;
  }
  el.recoverOlder.onclick = () => {
    if (!canRecover()) return;
    pause();
    el.olderTarget.textContent = state.data.project.title + ' · ' + state.version;
    el.olderDraft.returnValue = 'cancel';
    el.olderDraft.showModal();
  };
  el.olderDraft.onclose = () => {
    if (el.olderDraft.returnValue !== 'move') return;
    perform(async () => {
      // Recheck the host and both storage entries after the user decides.
      await request(stateUrl(state.projectId, state.version), null, AbortSignal.timeout(15000));
      const legacy = localDraftKey(null), key = localDraftKey(), source = olderDraft;
      if (!canRecover() || localStorage.getItem(legacy) !== source || localStorage.getItem(key) !== null) {
        throw Error('The draft changed. Check your other tabs before moving it.');
      }
      // An old comment id must never target an edit in another project.
      const copy = JSON.stringify({...JSON.parse(source), edit:null});
      localStorage.setItem(key, copy);
      if (localStorage.getItem(key) !== copy) throw Error('Could not verify the copy. Your older draft is still separate.');
      restoreDraft();
      if (state.localError) throw Error('Could not open the copy. Your older draft is still separate.');
      seekTo(draft.t ?? now());
      if (localStorage.getItem(legacy) === source) localStorage.removeItem(legacy);
    });
  };

  function resetDraft() {
    draft = blankDraft();
    state.markHistory = [];
    el.commentInput.value = '';
    selectTool('select');
    switchFrameDraft(now());
    saveDraft();
    renderRangeHighlight();
    drawOverlay();
  }

  // Keep unsubmitted marks with their original frame, including when the
  // reviewer steps away before entering any text. Edits stay on one note.
  function switchFrameDraft(time) {
    if (draft.scope !== 'frame' || draft.edit) return;
    const frame = frameAt(time);
    // Clearing the last mark also clears draft.t. A later Undo must never
    // resurrect that mark on a different picture.
    if (state.markHistory.length && state.markHistory.at(-1).frame !== frame) state.markHistory = [];
    if (draft.t != null && frameAt(draft.t) === frame && hasDraft()) return;
    const pending = state.frameDrafts.get(frame);
    if (!pending && !hasDraft()) return;
    if (hasDraft() && draft.t != null) {
      state.frameDrafts.set(frameAt(draft.t), {draft, text: el.commentInput.value});
    }
    state.frameDrafts.delete(frame);
    draft = pending?.draft || blankDraft();
    el.commentInput.value = pending?.text || '';
    state.markIndex = null;
    state.markHistory = [];
    saveDraft();
  }

  function renderPendingFrames() {
    el.pendingFrames.classList.toggle('hidden', !state.frameDrafts.size);
    el.pendingFrames.replaceChildren();
    if (!state.frameDrafts.size) return;
    el.pendingFrames.append('Unfinished');
    for (const [frame, {draft: saved}] of state.frameDrafts) {
      const button = document.createElement('button');
      button.className = 'btn tiny';
      button.textContent = 'f' + frame;
      button.title = 'Return to the note at ' + fmtTc(saved.t);
      button.onclick = ev => {
        if (draft.edit || (draft.scope !== 'frame' && (hasDraft() || hasRange()))) {
          toast('Finish or discard this note first.');
          return;
        }
        draft.scope = 'frame';
        seekTo(saved.t);
        if (ev.detail === 0) el.commentInput.focus();
      };
      el.pendingFrames.appendChild(button);
    }
  }

  const sceneIndex = intervalLookup(0.00005);
  function sceneAtTime(t) {
    const scenes = state.data?.manifest.scenes || [];
    return scenes[sceneIndex(scenes,t)]
      || (t >= currentDuration() ? scenes.at(-1) : null);
  }

  function effectiveCommentTime(c) {
    if (c.scope === 'global') return {t: null};
    if (c.version === state.version) return c;
    const rm = c.remapped_times?.[state.version];
    return rm ? {...rm, remapped: rm} : {t: null};
  }

  function showMessage(title, detail, example = false) {
    el.emptyTitle.textContent = title;
    el.emptyDetail.textContent = detail;
    el.registerExample.classList.toggle('hidden', !example);
    el.emptyState.classList.remove('hidden');
  }

  function updateWatcherBadge(w) {
    const live = Boolean(w?.active);
    el.watcherBadge.className = `watcher-badge ${live ? 'live' : 'offline'}`;
    el.watcherBadge.querySelector('span').textContent = live ? 'Agent listening' : 'Agent offline';
    if (state.data?.studio) {
      if (w && state.data.handoff?.enabled) {
        const busy = state.data.handoff.jobs.some(j=>['queued','running'].includes(j.status));
        el.watcherBadge.className = 'watcher-badge live';
        el.watcherBadge.querySelector('span').textContent = busy ? 'Agent working' : 'Auto handoff on';
        el.watcherBadge.title = 'Submit sends notes and marked images to the agents assigned in Studio. Plan usage may apply.';
        return;
      }
      el.watcherBadge.querySelector('span').textContent = live ? 'Listener active' : 'No listener';
      el.watcherBadge.title = 'A listener may be a one-shot inbox watcher or a running revision worker.';
    }
  }

  const stateUrl = (id, version) => `/api/review/${encodeURIComponent(id)}` +
    (version ? `?version=${encodeURIComponent(version)}` : '');

  async function refresh() {
    const {projects} = await request('/api/review/projects');
    el.projectSelect.replaceChildren(...projects.map(p => new Option(p.title, p.project_id)));
    if (!projects.length) {
      document.body.classList.add('empty');
      player.pause();
      video.removeAttribute('src');
      video.load();
      state.data = state.projectId = state.version = null;
      resetTranscript();
      showMessage('Register a cut to start reviewing', 'Run this command from your project, then select Refresh.', true);
      return;
    }
    const query = new URLSearchParams(location.search);
    const project = projects.find(p => p.project_id === (state.projectId || query.get('project')));
    const version = project && (state.version || query.get('version'));
    await loadProject((project || projects[0]).project_id, version, state.activeRoundId || query.get('round'));
  }

  async function loadProject(projectId, version, roundId, commentId) {
    let data = await request(stateUrl(projectId, version));
    const source = data.project.versions.find(v => v.version === data.version)?.stream_for;
    if (source) data = await request(stateUrl(projectId, source));
    const changed = projectId !== state.projectId || data.version !== state.version;
    const previousRound = state.activeRoundId;
    state.projectId = projectId;
    setReviewData(data, changed);
    connected(data);
    state.version = data.version;
    el.projectSelect.value = projectId;
    document.body.classList.remove('empty');
    const rounds = data.rounds;
    state.activeRoundId = (rounds.find(r => r.round_id === roundId)
      || rounds.findLast(r => r.version === data.version)
      || rounds.at(-1))?.round_id ?? null;

    if (changed) {
      player.pause();
      state.selectedCommentId = state.playRangeEnd = state.draggingTimeline = null;
      selectTool('select');
      state.filter = 'all';
      restoreDraft();
      el.timelineScroll.scrollLeft = 0;
    }
    if (changed || video.error || !video.getAttribute('src')) {
      const start = changed ? draft.t ?? 0 : now();
      switchFrameDraft(start);
      el.emptyState.classList.add('hidden');
      player.open(projectId, data, start, !['localhost', '127.0.0.1'].includes(location.hostname));
      renderTimeline();
    }
    if (previousRound !== state.activeRoundId) state.selectedCommentId = null;
    if (commentId) {
      const c = activeRound()?.comments.find(c => c.comment_id === commentId);
      if (c) {
        state.selectedCommentId = c.comment_id;
        const {t} = effectiveCommentTime(c);
        if (t != null) seekTo(t);
      }
    }
    renderReview();
    updateTimeHUD();
    if (commentId) revealSelection();
  }

  function renderReview() {
    const data = state.data;
    if (!data) return;
    const {projectId, version, activeRoundId} = state;
    player.refresh(projectId, data);
    if (data.studio) {
      el.studioLink.href = '/studio/?video=' + encodeURIComponent(projectId) + '&stage=review';
      el.studioLink.classList.remove('hidden');
      el.projectSelect.setAttribute('aria-label', 'Select video');
      el.projectSelect.previousElementSibling.textContent = 'Video';
    }
    const params = new URLSearchParams({project: projectId, version});
    if (activeRoundId) params.set('round', activeRoundId);
    history.replaceState(null, '', '?' + params);
    updateWatcherBadge(data.watcher);
    el.versionPills.replaceChildren();
    for (const v of data.project.versions) {
      if (v.stream_for) continue;
      const b = document.createElement('button');
      b.className = `v-pill ${v.version === version ? 'active' : ''}`;
      b.textContent = v.version;
      b.setAttribute('aria-pressed', v.version === version);
      b.title = `${v.width}×${v.height} · ${+v.fps.toFixed(3)} fps · ${fmtTc(v.duration_sec)} ${v.notes || ''}`;
      b.onclick = () => perform(() => loadProject(projectId, v.version, activeRoundId, state.selectedCommentId));
      el.versionPills.appendChild(b);
    }
    // Scroll just the version strip. scrollIntoView also jumps the whole page
    // to the header after every save on a phone.
    const pill = el.versionPills.querySelector('.active');
    if (pill) {
      const strip = el.versionPills.getBoundingClientRect();
      const rect = pill.getBoundingClientRect();
      if (rect.left < strip.left || rect.right > strip.right) {
        el.versionPills.scrollLeft += rect.left - strip.left - 4;
      }
    }
    const active = activeRound();
    const status = active?.status || 'draft';
    el.roundSelect.replaceChildren(...data.rounds.map(r =>
      new Option(`${r.round_id} · ${r.version} · ${r.comments.length}`, r.round_id)));
    if (!active) el.roundSelect.add(new Option('New draft', ''));
    el.roundSelect.value = activeRoundId || '';
    el.roundStatusPill.className = `status-pill ${status}`;
    el.roundStatusPill.textContent = status.replace('_', ' ');
    renderHandoffBanner();
    renderComments();
    renderTimelineMarkers();
    renderRangeHighlight();
    drawOverlay();
    updateComposerUI();
  }

  function renderHandoffBanner() {
    const rd = activeRound();
    if (!rd || !['submitted', 'in_progress'].includes(rd.status)) {
      el.handoffBanner.classList.add('hidden');
      return;
    }
    const prompt = `Apply the submitted review package at "${state.data.project_root_abs}/review/rounds/${rd.round_id}/REVIEW.md" to the referenced project.`;
    const job = state.data.handoff?.jobs.find(j=>j.round===rd.round_id);
    if (job && job.status !== 'returned') {
      const working = ['running','queued'].includes(job.status);
      el.handoffBanner.className = 'handoff-banner';
      const link = '/studio/?' + new URLSearchParams({video:state.projectId,stage:'review'});
      el.handoffBanner.innerHTML = `<div class="handoff-row"><strong>${working ? escapeHtml(job.step) :
        job.status==='cancelled' ? 'Handoff cancelled' : 'Handoff stopped'}</strong>
        <a class="btn tiny" href="${link}">View in Studio</a></div>
        ${job.message ? '<p>'+escapeHtml(job.message)+'</p>' : ''}`;
      return;
    }
    const label = rd.status === 'in_progress' ? 'Revision in progress'
      : state.data.watcher?.active ? 'Submitted to inbox' : 'Waiting for agent';
    el.handoffBanner.className = 'handoff-banner';
    el.handoffBanner.innerHTML = `
      <div class="handoff-row"><strong>${label}</strong>
        <button class="btn tiny" id="copyResumeBtn">Copy resume prompt</button>
      </div>
      <details><summary>Review package</summary><code>${escapeHtml(prompt)}</code></details>`;
    $('copyResumeBtn').onclick = async () => {
      try {
        await navigator.clipboard.writeText(prompt);
        toast('Copied resume prompt');
      } catch {
        el.handoffBanner.querySelector('details').open = true;
        toast('Select the prompt to copy it manually.');
      }
    };
  }

  function syncOverlaySize() {
    const vid = el.video;
    const wrap = el.videoWrap;
    if (!vid.videoWidth || !vid.videoHeight) return;
    const wrapRect = wrap.getBoundingClientRect();
    const vidRatio = vid.videoWidth / vid.videoHeight;
    const boxRatio = wrapRect.width / wrapRect.height;
    let dw, dh, ox, oy;
    if (vidRatio > boxRatio) {
      dw = wrapRect.width; dh = dw / vidRatio; ox = 0; oy = (wrapRect.height - dh) / 2;
    } else {
      dh = wrapRect.height; dw = dh * vidRatio; oy = 0; ox = (wrapRect.width - dw) / 2;
    }
    el.overlay.style.left = `${ox}px`;
    el.overlay.style.top = `${oy}px`;
    el.overlay.style.width = `${dw}px`;
    el.overlay.style.height = `${dh}px`;
    const dpr = window.devicePixelRatio || 1;
    el.overlay.width = Math.max(1, Math.round(dw * dpr));
    el.overlay.height = Math.max(1, Math.round(dh * dpr));
    drawOverlay();
  }

  function normPt(ev) {
    const r = el.overlay.getBoundingClientRect();
    return [
      Number(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)).toFixed(4)),
      Number(Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)).toFixed(4)),
    ];
  }

  const ctx = el.overlay.getContext('2d');
  // Paint and hit-test exactly the same marks, only on the paused picture.
  function* visibleMarks() {
    if (!video.paused || video.seeking || video.readyState < 2) return;
    const frame = frameAt(now());
    const rd = activeRound();
    for (const c of rd?.comments || []) {
      if (c.scope !== 'frame' || !c.shapes?.length) continue;
      if (draft.edit?.round_id === rd.round_id && c.comment_id === draft.edit.comment_id) continue;
      const {t} = effectiveCommentTime(c);
      if (t == null || frameAt(t) !== frame) continue;
      for (const [index, shape] of c.shapes.entries()) yield {shape, index, comment: c};
    }
    if (draft.scope === 'frame' && draft.t != null && frameAt(draft.t) === frame) {
      for (const [index, shape] of draft.shapes.entries()) yield {shape, index};
    }
  }

  function drawOverlay() {
    ctx.clearRect(0, 0, el.overlay.width, el.overlay.height);
    const drag = state.drawing;
    const marks = [...visibleMarks()];
    const focused = marks.some(m => m.comment?.comment_id === state.selectedCommentId);
    for (const {shape, index, comment} of marks) {
      if (drag?.hit?.shape === shape) continue;
      const dim = comment && focused && comment.comment_id !== state.selectedCommentId;
      const badge = comment ? comment.comment_id.replace(/^c0*/, '') : '•';
      paintMark(ctx, shape, badge, dim ? 0.32 : 1, !comment && state.markIndex === index);
    }
    if (drag && drag.frame === frameAt(now()) && video.paused && !video.seeking) {
      paintMark(ctx, drag.preview, drag.hit?.comment?.comment_id.replace(/^c0*/, '') || '•', 0.92, !!drag.hit);
    }
  }

  function selectTool(tool) {
    state.tool = tool;
    state.drawing = null;
    state.markIndex = null;
    for (const b of document.querySelectorAll('.tool')) {
      b.classList.toggle('active', b.dataset.tool === tool);
      b.setAttribute('aria-pressed', b.dataset.tool === tool);
    }
    el.overlay.classList.remove('movable', 'linked');
    el.overlay.classList.toggle('drawing', tool !== 'select');
  }

  function chooseTool(tool) {
    if (!state.data || state.busy) return;
    pause();
    if (tool !== 'select' && draft.scope !== 'frame' && !changeScope('frame')) return;
    if (tool !== 'select' && draft.edit && frameAt(draft.t) !== frameAt(now())) {
      toast('Return to the frame being edited or finish that edit first.');
      return;
    }
    selectTool(tool);
    updateComposerUI();
    drawOverlay();
  }

  function updateMarks(shapes, selected = null) {
    state.markHistory.push({shapes: draft.shapes, frame: frameAt(draft.t)});
    if (state.markHistory.length > 40) state.markHistory.shift();
    draft.shapes = shapes;
    state.markIndex = selected;
    if (!hasDraft()) draft.t = null;
    saveDraft();
    drawOverlay();
  }

  function finishShape(shape) {
    if (draft.scope !== 'frame' && !changeScope('frame')) return;
    switchFrameDraft(now());
    if (draft.t != null && frameAt(draft.t) !== frameAt(now()) && hasDraft()) {
      toast('Finish the note on frame ' + frameAt(draft.t) + ' before adding another mark.');
      drawOverlay();
      return;
    }
    draft.t = frameTime(now());
    const select = state.tool === 'select' || shape.type === 'lasso';
    if (select) selectTool('select');
    updateMarks([...draft.shapes, shape], select ? draft.shapes.length : null);
  }

  function pickMark(x, y) {
    return [...visibleMarks()].findLast(mark => containsPoint(ctx, mark.shape, x, y));
  }

  function canMove(hit) {
    if (!hit.comment) return true;
    return hit.comment.status === 'draft' && hit.comment.version === state.version && !hasDraft() && !hasRange();
  }

  el.overlay.addEventListener('pointerdown', ev => {
    if (!ev.isPrimary || ev.button !== 0 || state.busy || video.seeking || video.readyState < 2) return;
    ev.preventDefault();
    el.overlay.focus({preventScroll: true});
    const wasPlaying = !video.paused;
    pause();
    const [x, y] = normPt(ev);
    const selecting = state.tool === 'select';
    const hit = selecting && !wasPlaying ? pickMark(x, y) : null;
    const hadSelection = state.markIndex != null;
    state.markIndex = hit && !hit.comment ? hit.index : null;
    const type = selecting ? 'rect' : state.tool;
    const color = state.color;
    if (type === 'pin') return finishShape({type, x, y, color});
    el.overlay.setPointerCapture(ev.pointerId);
    const preview = hit ? hit.shape
      : type === 'freehand' || type === 'lasso' ? {type, points: [[x, y]], color}
      : type === 'rect' ? {type, x, y, w: 0, h: 0, color}
      : {type, x1: x, y1: y, x2: x, y2: y, color};
    state.drawing = {preview, hit, x, y, frame: frameAt(now()), wasPlaying, hadSelection};
    drawOverlay();
  });

  function moveShape(ev) {
    if (!ev.isPrimary || !video.paused) return;
    const [x, y] = normPt(ev);
    const drag = state.drawing;
    if (!drag) {
      if (state.tool !== 'select') return;
      const hit = pickMark(x, y);
      el.overlay.classList.toggle('movable', !!hit && canMove(hit));
      el.overlay.classList.toggle('linked', !!hit && !canMove(hit));
      return;
    }
    const {preview: sh, x: x0, y: y0, hit} = drag;
    const dx = x - x0, dy = y - y0;
    if (Math.hypot(dx * el.overlay.clientWidth, dy * el.overlay.clientHeight) > 3) drag.moved = true;
    if (hit) {
      if (drag.moved && canMove(hit)) drag.preview = translateMark(hit.shape, dx, dy);
    } else if (sh.points) {
      const last = sh.points.at(-1);
      if (Math.hypot(x - last[0], y - last[1]) > 0.001) sh.points.push([x, y]);
    } else if (sh.type === 'rect') {
      sh.x = Math.min(x, x0); sh.y = Math.min(y, y0);
      sh.w = +Math.abs(dx).toFixed(4); sh.h = +Math.abs(dy).toFixed(4);
    } else {
      sh.x2 = x; sh.y2 = y;
    }
    drawOverlay();
  }

  function finishPick({hit, moved, preview}) {
    if (hit.comment) {
      if (!moved || !canMove(hit)) {
        focusComment(hit.comment, true);
        if (moved) toast(hit.comment.status === 'draft' ? 'Open Edit on the original draft to move this mark.' : 'Submitted marks are locked.');
        return;
      }
      startEditComment(hit.comment, false);
    }
    if (moved) updateMarks(draft.shapes.with(hit.index, preview), hit.index);
    else {
      state.markIndex = hit.index;
      updateComposerUI();
      drawOverlay();
    }
  }

  el.overlay.addEventListener('pointermove', moveShape);
  el.overlay.addEventListener('lostpointercapture', () => {
    if (state.drawing) {
      state.drawing = null;
      updateComposerUI();
      drawOverlay();
    }
  });
  el.overlay.addEventListener('pointerup', ev => {
    if (!state.drawing || !ev.isPrimary) return;
    moveShape(ev);
    const drag = state.drawing;
    state.drawing = null;
    if (drag.frame !== frameAt(now())) return drawOverlay();
    if (drag.hit) return finishPick(drag);
    if (state.tool === 'select' && !drag.moved) {
      updateComposerUI();
      drawOverlay();
      if (!drag.wasPlaying && !drag.hadSelection && !hasDraft()) play();
      return;
    }
    const sh = drag.preview;
    if (sh.type === 'lasso') {
      const [[a, b], second] = sh.points;
      if (!second || !sh.points.some(([x, y]) => Math.abs((x - a) * (second[1] - b) - (y - b) * (second[0] - a)) > 1e-8)) {
        drawOverlay();
        toast('Trace around an area. Release to close the selection.');
        return;
      }
    }
    if ((sh.type === 'freehand' && sh.points.length < 2) ||
        (sh.type === 'rect' && (!sh.w || !sh.h)) ||
        (sh.type === 'arrow' && !drag.moved)) {
      drawOverlay();
      toast('Drag across the picture to draw, or choose Pin to mark a point.');
      return;
    }
    finishShape(sh);
  });

  // Cache geometry on resize/zoom. Reading the lane after changing timecode
  // text every frame would force the entire workspace to lay out again.
  let laneWidth = 0, laneOffset = 0;
  function renderTimeline() {
    const dur = currentDuration();
    if (!dur) return;
    laneOffset = el.videoLane.offsetLeft;
    const base = el.timelineScroll.clientWidth - laneOffset;
    if (base <= 0) return;
    const width = Math.round(base * state.zoom);
    laneWidth = width;
    el.timelineInner.style.width = `${width + laneOffset}px`;
    el.ruler.replaceChildren();
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
      .find(n => n / dur * width >= 62) || 7200;
    for (let t = 0; t / dur * width < width - 42; t += step) {
      const tick = document.createElement('div');
      tick.className = 'ruler-tick';
      tick.style.left = `${t / dur * 100}%`;
      tick.textContent = fmtTc(t).replace(/\.00$/, '');
      el.ruler.appendChild(tick);
    }

    el.scenesLayer.replaceChildren();
    state.data.manifest.scenes.forEach((sc, idx) => {
      const div = document.createElement('div');
      div.className = `scene-block c${idx % 4}`;
      div.style.left = `${sc.t0 / dur * 100}%`;
      div.style.width = `${(sc.t1 - sc.t0) / dur * 100}%`;
      div.innerHTML = `<span>${escapeHtml(sc.label)}</span><small>${escapeHtml(sc.renderer)}</small>`;
      el.scenesLayer.appendChild(div);
      for (const trans of [sc.transition_in, sc.transition_out]) {
        if (!trans || !(trans.t1 > trans.t0)) continue;
        const tr = document.createElement('div');
        tr.className = 'transition-hatch';
        tr.style.left = `${trans.t0 / dur * 100}%`;
        tr.style.width = `${(trans.t1 - trans.t0) / dur * 100}%`;
        el.scenesLayer.appendChild(tr);
      }
    });

    drawWaveform(width, el.audioLane.clientHeight);
    renderRangeHighlight();
    renderTimelineMarkers();
    updatePlayhead();
  }

  function drawWaveform(w, h) {
    const c = el.waveCanvas, dpr = Math.min(window.devicePixelRatio || 1, 16000 / w);
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr); ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(77, 161, 169, 0.22)';
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    const peaks = state.data?.waveform?.peaks || [];
    if (!peaks.length) return;
    const barW = w / peaks.length;
    ctx.fillStyle = 'rgba(77, 161, 169, 0.68)';
    peaks.forEach((pk, i) => {
      const amp = Math.max(2, pk * (h * 0.84));
      ctx.fillRect(i * barW, (h - amp) / 2, Math.max(1, barW - 0.6), amp);
    });
  }

  function renderRangeHighlight() {
    const dur = currentDuration();
    el.clearRangeBtn.classList.toggle('hidden', !hasRange());
    for (const layer of [el.videoRangeLayer, el.audioRangeLayer]) {
      layer.replaceChildren();
      if (!dur || !hasRange()) continue;
      const d = document.createElement('div');
      d.className = 'range-sel';
      d.style.left = `${draft.t / dur * 100}%`;
      d.style.width = `${(draft.end - draft.t) / dur * 100}%`;
      layer.appendChild(d);
    }
  }

  function renderTimelineMarkers() {
    const focusedMarker = document.activeElement?.dataset.marker;
    el.videoMarkersLayer.replaceChildren();
    el.audioMarkersLayer.replaceChildren();
    const dur = currentDuration();
    const groups = new Map();
    for (const c of activeRound()?.comments || []) {
      const {t, t_end} = effectiveCommentTime(c);
      if (t == null) continue;
      const audio = c.scope === 'audio';
      const layer = audio ? el.audioMarkersLayer : el.videoMarkersLayer;
      const key = `${audio}-${frameAt(t)}`;
      if (!groups.has(key)) groups.set(key, {layer, t, comments: []});
      groups.get(key).comments.push(c);
      if (t_end > t) {
        const span = document.createElement('div');
        span.className = `tl-span ${c.scope}`;
        span.style.left = `${t / dur * 100}%`;
        span.style.width = `${(t_end - t) / dur * 100}%`;
        span.title = c.text;
        span.onclick = () => focusComment(c);
        layer.appendChild(span);
      }
    }
    for (const [key, {layer, t, comments}] of groups) {
      const i = comments.findIndex(c => c.comment_id === state.selectedCommentId);
      const current = comments[Math.max(i, 0)];
      const m = document.createElement('button');
      const status = ['addressed', 'approved'].includes(current.status) ? 'addressed' : current.scope;
      m.className = `tl-marker ${status} ${i >= 0 ? 'active' : ''}`;
      m.dataset.marker = key;
      m.style.left = `clamp(12px, ${t / dur * 100}%, 100% - 12px)`;
      m.textContent = comments.length > 1 ? `${comments.length}×` : current.comment_id.replace(/^c0*/, '');
      m.title = comments.map(c => `${c.comment_id} · ${c.text}`).join('\n');
      m.setAttribute('aria-label', `Jump to note at ${fmtTc(t)} · ${comments[(i + 1) % comments.length].text}`);
      m.onclick = () => focusComment(comments[(i + 1) % comments.length]);
      layer.appendChild(m);
      if (key === focusedMarker) m.focus({preventScroll: true});
    }
  }

  const playheadX = () => laneWidth * Math.min(1, now() / currentDuration());
  function updatePlayhead(reveal = false) {
    if (!currentDuration()) return;
    const x = playheadX();
    const left = laneOffset + x;
    el.playhead.style.transform = `translateX(${x}px)`;
    if (!reveal || state.draggingTimeline || state.zoom === 1) return;
    const scroll = el.timelineScroll;
    if (x < scroll.scrollLeft || left > scroll.scrollLeft + scroll.clientWidth - 2) {
      scroll.scrollLeft = Math.max(0, left - scroll.clientWidth / 2);
    }
  }

  function laneTime(ev) {
    const r = el.videoLane.getBoundingClientRect();
    return +(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * currentDuration()).toFixed(4);
  }

  function bindLane(lane, scope) {
    lane.addEventListener('pointerdown', ev => {
      if (!state.data || state.busy || !ev.isPrimary || ev.button !== 0) return;
      if (ev.target.closest('.tl-marker, .tl-span') && !ev.shiftKey) return;
      if (ev.shiftKey && !canSetScope(scope)) return;
      pause();
      selectTool('select');
      lane.setPointerCapture(ev.pointerId);
      const start = laneTime(ev);
      state.draggingTimeline = {start, range: ev.shiftKey, previous: {...draft}, last: start, sent: ev.timeStamp};
      if (ev.shiftKey) {
        draft.scope = scope;
        draft.t = draft.end = start;
        renderRangeHighlight();
        updateComposerUI();
      } else seekTo(start);
    });
    function drag(ev) {
      const d = state.draggingTimeline;
      if (!d || !ev.isPrimary) return;
      const t = laneTime(ev);
      if (d.range) {
        draft.t = Math.min(t, d.start);
        draft.end = Math.max(t, d.start);
        renderRangeHighlight();
        updateComposerUI();
      } else if (t !== d.last) {
        // Each seek can cancel a remote range request. Preview at most ten
        // times a second and always commit the exact release position.
        if (ev.type === 'pointermove' && (video.seeking || ev.timeStamp - d.sent < 100)) return;
        d.last = t;
        d.sent = ev.timeStamp;
        seekTo(t);
      }
    }
    lane.addEventListener('pointermove', drag);
    function finish(ev) {
      const d = state.draggingTimeline;
      if (!d || !ev.isPrimary) return;
      if (ev.type !== 'pointercancel') drag(ev);
      state.draggingTimeline = null;
      if (!d.range) return;
      if (ev.type === 'pointercancel' || draft.end === draft.t) draft = d.previous;
      else {
        seekTo(draft.t);
        el.commentInput.focus({preventScroll: true});
      }
      renderRangeHighlight();
      saveDraft();
    }
    lane.addEventListener('pointerup', finish);
    lane.addEventListener('pointercancel', finish);
  }
  bindLane(el.videoLane, 'range');
  bindLane(el.ruler, 'range');
  bindLane(el.audioLane, 'audio');

  const cueIndex = intervalLookup();
  let activeCue = null;
  function setReviewData(data, cutChanged = false) {
    const before = state.data?.manifest.transcript;
    const after = data.manifest.transcript;
    state.data = data;
    // Polls return fresh arrays. Retain focus on unchanged rows, but never
    // leave an old jump or Note handler pointing at a replaced cue.
    if (cutChanged || (el.transcriptList.hasChildNodes() &&
        (before?.length !== after.length || after.some((cue,i) =>
          cue.t0 !== before[i].t0 || cue.t1 !== before[i].t1 || cue.text !== before[i].text)))) {
      resetTranscript();
      if (!cutChanged) highlightActiveTranscript(now());
    }
  }

  function resetTranscript() {
    activeCue = null;
    el.transcriptList.replaceChildren();
    if (!el.transcriptDrawer.classList.contains('hidden')) renderTranscript();
  }

  function renderTranscript() {
    if (!state.data || el.transcriptList.hasChildNodes()) return;
    const items = state.data.manifest.transcript;
    if (!items.length) {
      el.transcriptList.textContent = 'No transcript for this cut. Mark a sound range to add an audio note.';
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'tr-line';
      row.innerHTML = `<button class="tr-jump"><span class="tc">${fmtTc(item.t0)}–${fmtTc(item.t1)}</span>
        <span class="tx">${escapeHtml(item.text)}</span></button><button class="btn tiny ghost">Note</button>`;
      row.firstElementChild.onclick = () => seekTo(item.t0);
      row.lastElementChild.onclick = () => {
        if (state.busy || !canSetScope('audio')) return;
        selectTool('select');
        Object.assign(draft, {scope: 'audio', audioKind: 'narration', t: item.t0, end: item.t1});
        seekTo(item.t0);
        renderRangeHighlight();
        saveDraft();
        el.commentInput.focus();
      };
      el.transcriptList.appendChild(row);
    }
  }

  function highlightActiveTranscript(t) {
    if (!state.data || el.transcriptDrawer.classList.contains('hidden')) return;
    const i = cueIndex(state.data.manifest.transcript,t);
    const row = el.transcriptList.children[i];
    if (activeCue === row) return;
    activeCue?.classList.remove('now');
    activeCue = row;
    if (row) {
      row.classList.add('now');
      if (!el.transcriptList.matches(':hover')) revealRow(el.transcriptList, row);
    }
  }

  function canSetScope(scope) {
    if (draft.shapes.length && scope !== 'frame') {
      toast('Save the frame note or clear its marks first.');
      return false;
    }
    return true;
  }

  function changeScope(scope) {
    if (!state.data || state.busy || !canSetScope(scope)) return false;
    if (scope === 'frame' && draft.scope !== 'frame' && state.frameDrafts.has(frameAt(now())) && hasDraft()) {
      toast('Finish this note before returning to the unfinished frame note.');
      return false;
    }
    pause();
    selectTool('select');
    if (scope === 'global') draft.t = draft.end = null;
    else if (scope === 'frame') {
      if (!draft.shapes.length) draft.t = hasDraft() ? frameTime(now()) : null;
      else seekTo(draft.t);
      draft.end = null;
    } else if (!hasRange()) {
      draft.t = frameTime(now());
      draft.end = scope === 'range' ? Math.min(currentDuration(), draft.t + 2) : null;
    }
    draft.scope = scope;
    switchFrameDraft(now());
    renderRangeHighlight();
    drawOverlay();
    saveDraft();
    return true;
  }

  function updateComposerUI() {
    if (!state.data) return;
    el.recoverOlder.classList.toggle('hidden', !canRecover());
    renderPendingFrames();
    const t = draftTime();
    const sc = sceneAtTime(t);
    const global = draft.scope === 'global';
    for (const b of document.querySelectorAll('[data-scope]')) b.setAttribute('aria-pressed', b.dataset.scope === draft.scope);
    el.audioKindRow.classList.toggle('hidden', draft.scope !== 'audio');
    for (const b of document.querySelectorAll('.ak-btn')) {
      b.classList.toggle('active', b.dataset.kind === draft.audioKind);
      b.setAttribute('aria-pressed', b.dataset.kind === draft.audioKind);
    }
    el.composerTarget.disabled = global;
    el.composerTarget.textContent = global ? 'Whole cut'
      : hasRange() ? `${fmtTc(t)} → ${fmtTc(draft.end)}`
      : draft.scope === 'frame' ? `${fmtTc(t)} · f${frameAt(t)}` : fmtTc(t);
    el.composerScene.textContent = global ? 'All scenes' : sc?.label || '';
    const picked = state.markIndex != null;
    const away = !video.paused || (draft.t != null && frameAt(draft.t) !== frameAt(now()));
    const frameHint = away && draft.shapes.length ? `Click the timestamp to return to the marks on frame ${frameAt(draft.t)}.`
      : state.tool === 'lasso' ? 'Trace around a region. Release to close the selection.'
      : picked ? 'Drag or use Shift + arrows to move. Delete removes the mark. Enter writes a note.'
      : draft.shapes.length ? `${draft.shapes.length} ${draft.shapes.length === 1 ? 'mark' : 'marks'} on frame ${frameAt(draft.t)} only. Press Enter to write a note.`
      : state.tool === 'pin' ? 'Click to drop a pin or press Shift + P for a centered pin.'
      : state.tool === 'select' ? 'Drag a box or use Freeform to outline a region. Click a mark to select it.'
      : 'Drag on the picture to mark this frame.';
    el.shapeSummary.textContent = ({
      frame: frameHint,
      range: 'Use Set In and Set Out to adjust the five-frame preview.',
      audio: 'Choose a track. Shift + drag on Sound to select an interval.',
      global: 'Use for pacing, style or feedback across the whole cut.',
    })[draft.scope];
    const rd = activeRound();
    const editable = canUpdateDraft();
    const fresh = rd && (rd.status !== 'draft' || rd.version !== state.version);
    el.draftHint.textContent = state.localError ? 'Browser storage unavailable'
      : draft.edit ? (editable ? `Editing ${draft.edit.comment_id}` : 'Original changed. Save as a new note.')
      : fresh ? `Adds to the ${state.version} draft`
      : hasDraft() ? 'Draft saved locally · ⌘ / Ctrl + Enter to save note' : 'N to write · ⌘ / Ctrl + Enter to save';
    el.cancelEditBtn.classList.toggle('hidden', !hasDraft() && !hasRange() && draft.t == null && !global);
    el.cancelEditBtn.textContent = draft.edit ? 'Cancel' : 'Discard';
    el.saveCommentBtn.textContent = editable ? 'Update note' : 'Add note';
    el.saveCommentBtn.disabled = state.busy || !el.commentInput.value.trim();
    el.clearShapeBtn.textContent = picked ? 'Remove' : 'Clear';
    el.clearShapeBtn.title = picked ? 'Remove selected mark (Delete)' : 'Clear all marks in this note';
    el.clearShapeBtn.disabled = away || !draft.shapes.length;
    el.undoShapeBtn.disabled = away || (!state.markHistory.length && !draft.shapes.length);
    const ready = rd && !fresh && rd.comments.length > 0;
    el.submitRoundBtn.disabled = state.busy || !ready || hasDraft() || state.frameDrafts.size > 0;
    el.submitRoundBtn.title = hasDraft() || state.frameDrafts.size ? 'Save or discard unfinished notes first'
      : fresh ? 'Select a draft round on its original version to submit it' : 'Send this round for revision';
    el.submitRoundBtn.textContent = ready ? `Submit review (${rd.comments.length})` : 'Submit review';
  }

  function renderComments() {
    const rd = activeRound();
    const comments = rd?.comments || [];
    el.notesCount.textContent = `Notes (${comments.length})`;
    el.notesRound.textContent = rd ? `${rd.round_id} · ${rd.version}` : state.version;
    for (const b of document.querySelectorAll('.flt')) {
      b.classList.toggle('active', b.dataset.filter === state.filter);
      b.setAttribute('aria-pressed', b.dataset.filter === state.filter);
    }
    el.commentsList.replaceChildren();
    const list = comments.filter(c => state.filter === 'all'
      || state.filter === c.scope || (state.filter === 'open' && c.status !== 'approved'));
    if (!list.length) {
      const message = document.createElement('div');
      message.className = 'empty-notes';
      message.textContent = comments.length ? 'No notes match this filter.' : 'Saved notes will appear here. Select one to revisit it in the cut.';
      el.commentsList.appendChild(message);
      return;
    }
    for (const c of list) {
      const card = document.createElement('article');
      card.className = `comment-card ${c.comment_id === state.selectedCommentId ? 'selected' : ''}`;
      card.dataset.id = c.comment_id;
      card.tabIndex = 0;
      const eff = effectiveCommentTime(c);
      const tcText = c.scope === 'global' ? 'Global' : eff.t == null ? 'On ' + escapeHtml(c.version)
        : eff.t_end != null ? `${fmtTc(eff.t)} → ${fmtTc(eff.t_end)}` : fmtTc(eff.t);
      const sceneText = (c.scene_ids || []).join(', ') || (c.scope === 'global' ? 'Whole video' : '');
      const remapHtml = eff.remapped
        ? `<div class="cc-remap">Remapped in ${escapeHtml(state.version)}: ${fmtTc(c.t)} → ${fmtTc(eff.t)} (${eff.remapped.delta_sec >= 0 ? '+' : ''}${escapeHtml(eff.remapped.delta_sec)}s · ${eff.remapped.method === 'clamped_fallback' ? 'approximate' : escapeHtml(eff.remapped.scene_id)})</div>`
        : '';

      const thumbs = [];
      const rdRelBase = `review/rounds/${rd.round_id}`;
      if (c.annotated_frame_rel) {
        thumbs.push(`<img loading="lazy" src="${media(state.projectId, rdRelBase + '/' + c.annotated_frame_rel)}" alt="Annotated frame">`);
      }
      if (c.motion_strip_rel) {
        thumbs.push(`<img loading="lazy" src="${media(state.projectId, rdRelBase + '/' + c.motion_strip_rel)}" alt="Motion filmstrip">`);
      }
      const repliesHtml = (c.replies || []).map((rep) => `
        <div class="cc-reply ${rep.role === 'owner' ? 'owner' : ''}">
          <strong>${escapeHtml(rep.author)}${rep.version ? ` · ${escapeHtml(rep.version)}` : ''}</strong>
          <div>${escapeHtml(rep.text)}</div>
          ${rep.files_changed?.length ? `<div class="cc-files">Files: ${rep.files_changed.map(escapeHtml).join(', ')}</div>` : ''}
        </div>
      `).join('');

      let actionsHtml = '';
      if (rd.status === 'draft' && rd.version !== state.version) {
        actionsHtml = `<div class="cc-actions"><button class="btn tiny" data-act="checkver" data-ver="${escapeHtml(rd.version)}">Edit on ${escapeHtml(rd.version)}</button></div>`;
      } else if (rd.status === 'draft') {
        actionsHtml = '<div class="cc-actions"><button class="btn tiny ghost" data-act="edit">Edit</button><button class="btn tiny ghost" data-act="del">Delete</button></div>';
      } else {
        const checkBtn = c.addressed_in_version && c.addressed_in_version !== state.version
          ? `<button class="btn tiny" data-act="checkver" data-ver="${escapeHtml(c.addressed_in_version)}">Check in ${escapeHtml(c.addressed_in_version)}</button>` : '';
        const decBtns = c.status === 'addressed' && !checkBtn
          ? '<button class="btn tiny approve" data-act="approve">✓ Approve</button><button class="btn tiny reopen" data-act="reopen">Reopen</button>'
          : c.status === 'approved' ? '<button class="btn tiny ghost" data-act="reopen">Reopen</button>' : '';
        if (checkBtn || decBtns) actionsHtml = `<div class="cc-actions">${checkBtn}${decBtns}</div>`;
      }

      card.innerHTML = `
        <div class="cc-top">
          <span class="cc-id">#${escapeHtml(c.comment_id.replace(/^c0*/, ''))}</span>
          <span class="scope-badge ${escapeHtml(c.scope)}">${escapeHtml(c.scope.toUpperCase())}${c.audio_kind ? ' · ' + escapeHtml(c.audio_kind.toUpperCase()) : ''}</span>
          <span class="cc-tc">${tcText}</span>
          <span class="cc-status ${escapeHtml(c.status)}">${escapeHtml(c.status.replace('_', ' '))}</span>
        </div>
        <div class="cc-meta">
          <span>${escapeHtml(sceneText)}</span>
          ${c.spans_transition ? '<span class="cc-warn">Across cuts</span>' : ''}
          ${c.shapes?.length ? `<span>${c.shapes.length} ${c.shapes.length === 1 ? 'mark' : 'marks'}</span>` : ''}
        </div>
        ${remapHtml}
        <div class="cc-text">${escapeHtml(c.text)}</div>
        ${thumbs.length ? `<div class="cc-thumbs">${thumbs.join('')}</div>` : ''}
        ${repliesHtml}
        ${actionsHtml}
      `;

      card.onkeydown = ev => {
        if (ev.target !== card || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          if (!ev.repeat) focusComment(c);
        }
      };
      card.onclick = ev => {
        const button = ev.target.closest('[data-act]');
        if (!button) return focusComment(c);
        const {act, ver} = button.dataset;
        if (act === 'edit') return startEditComment(c);
        if (act === 'checkver') return perform(() => loadProject(state.projectId, ver, rd.round_id, c.comment_id));
        const target = {round_id: rd.round_id, comment_id: c.comment_id};
        if (act === 'del') {
          if (!window.confirm(`Delete note ${c.comment_id} and its previews?`)) return;
          perform(async () => {
            const result = await post('delete-comment', {...target, expected_updated_at: c.updated_at});
            if (draft.edit?.comment_id === c.comment_id && draft.edit.round_id === rd.round_id) resetDraft();
            applyRound(result.round);
            toast('Note deleted');
          });
        } else {
          const note = act === 'reopen' ? window.prompt('What still needs work? (optional)') : '';
          if (note === null) return;
          perform(async () => {
            const decision = act === 'approve' ? 'approved' : 'reopened';
            const result = await post('decide', {...target, decision, note});
            applyRound(result.round, c.comment_id);
            toast(`Note ${decision}`);
          });
        }
      };
      el.commentsList.appendChild(card);
    }
  }

  function revealSelection() {
    const card = el.commentsList.querySelector('.selected');
    if (card) revealRow(el.commentsList, card);
  }

  function revealRow(list, row) {
    const y = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (y < 0 || y + row.offsetHeight > list.clientHeight) list.scrollTop += y;
  }

  function focusComment(c, onPicture = false) {
    if (state.busy) return;
    state.selectedCommentId = c.comment_id;
    const {t, t_end} = effectiveCommentTime(c);
    if (t != null) {
      if (!onPicture) seekTo(t);
      if (t_end > t) play(t_end);
    } else if (c.scope !== 'global') {
      return perform(() => loadProject(state.projectId, c.version, state.activeRoundId, c.comment_id));
    }
    if (state.filter !== 'all' && state.filter !== c.scope && !(state.filter === 'open' && c.status !== 'approved')) {
      state.filter = 'all';
      renderComments();
    }
    for (const card of el.commentsList.querySelectorAll('article')) {
      card.classList.toggle('selected', card.dataset.id === c.comment_id);
    }
    revealSelection();
    renderTimelineMarkers();
    updateComposerUI();
    drawOverlay();
  }

  function startEditComment(c, focus = true) {
    if (hasDraft() && !window.confirm('Discard the unfinished note and edit this one?')) return;
    const edit = {round_id: state.activeRoundId, comment_id: c.comment_id, expected_updated_at: c.updated_at};
    draft = {
      edit, scope: c.scope, audioKind: c.audio_kind || 'narration',
      shapes: structuredClone(c.shapes || []), t: c.t, end: c.t_end ?? null,
    };
    el.commentInput.value = c.text;
    state.markHistory = [];
    state.selectedCommentId = c.comment_id;
    selectTool('select');
    if (focus && c.t != null) seekTo(c.t);
    saveDraft();
    renderReview();
    if (focus) el.commentInput.focus();
  }

  const post = (op, payload) => request(`${stateUrl(state.projectId)}/${op}`, payload);

  function applyRound(round, selectedId = null) {
    const rounds = state.data.rounds;
    const index = rounds.findIndex(r => r.round_id === round.round_id);
    if (index < 0) rounds.push(round);
    else rounds[index] = round;
    state.activeRoundId = round.round_id;
    state.selectedCommentId = selectedId;
    renderReview();
    revealSelection();
  }

  async function saveComment(keyboard = false) {
    const text = el.commentInput.value.trim();
    if (!text || state.busy) return;
    const payload = {version: state.version, scope: draft.scope, text};
    if (canUpdateDraft()) Object.assign(payload, draft.edit);
    if (draft.scope !== 'global') payload.t = draftTime();
    if (draft.scope === 'frame') payload.shapes = draft.shapes;
    if (draft.scope === 'audio') payload.audio_kind = draft.audioKind;
    if (hasRange()) payload.t_end = draft.end;
    let saved = false;
    await perform(async () => {
      el.saveCommentBtn.textContent = 'Saving…';
      const {round, comment} = await post('comment', payload);
      resetDraft();
      state.filter = 'all';
      applyRound(round, comment.comment_id);
      saved = true;
      toast(`Saved ${comment.comment_id} in ${round.round_id}`);
    });
    // perform() makes the composer inert while the server exports the frame.
    // Restore keyboard focus unless the reviewer moved to another control.
    if (keyboard && document.activeElement === document.body) {
      (saved ? el.overlay : el.commentInput).focus();
    }
  }

  el.submitRoundBtn.onclick = () => {
    const rd = activeRound();
    if (!rd || rd.status !== 'draft' || hasDraft() || state.frameDrafts.size || rd.version !== state.version) return;
    perform(async () => {
      const result = await post('submit', {round_id: rd.round_id, expected_updated_at: rd.updated_at});
      applyRound(result.round);
      toast(result.handoffError || `Submitted ${rd.round_id} for revision`);
    });
  };

  function pause() {
    state.playRangeEnd = null;
    player.pause();
  }

  function seekTo(t) {
    pause();
    selectTool('select');
    const time = Math.max(0, Math.min(currentDuration(), t));
    switchFrameDraft(time);
    player.seek(time);
    updateTimeHUD();
    updatePlayhead(true);
    drawOverlay();
    updateComposerUI();
  }

  function play(end = null) {
    selectTool('select');
    updateComposerUI();
    ctx.clearRect(0, 0, el.overlay.width, el.overlay.height);
    state.playRangeEnd = end;
    if (video.error) player.retry();
    else player.play();
  }

  function updateTimeHUD() {
    if (!state.data) return;
    const t = now();
    el.timecode.textContent = `${fmtTc(t)} / ${fmtTc(currentDuration())}`;
    el.frameChip.textContent = `f${frameAt(t)}`;
    const sc = sceneAtTime(t);
    const scene = sc ? `${sc.label} · ${sc.renderer}` : '—';
    if (el.sceneChip.textContent !== scene) el.sceneChip.textContent = scene;
    highlightActiveTranscript(t);
    if (draft.t == null && draft.scope !== 'global') {
      el.composerTarget.textContent = draft.scope === 'frame' ? `${fmtTc(frameTime(t))} · f${frameAt(t)}` : fmtTc(t);
      const label = sc?.label || '';
      if (el.composerScene.textContent !== label) el.composerScene.textContent = label;
    }
  }

  let animation, lastPainted;
  function tick() {
    if (video.paused || video.error) return;
    if (state.playRangeEnd != null && now() >= state.playRangeEnd) {
      seekTo(state.playRangeEnd);
      return;
    }
    const frame = frameAt(now());
    if (frame !== lastPainted) {
      lastPainted = frame;
      updatePlayhead(true);
      updateTimeHUD();
    }
    animation = requestAnimationFrame(tick);
  }

  video.addEventListener('loadedmetadata', () => {
    syncOverlaySize();
    updatePlayhead(true);
    updateTimeHUD();
  });
  let bufferTimer;
  function playbackNotice(message, action) {
    clearTimeout(bufferTimer);
    el.overlay.classList.toggle('awaiting-frame', !!video.error || video.readyState < 2 || video.seeking);
    el.playbackNotice.classList.toggle('hidden', !message);
    el.playbackMessage.textContent = message || '';
    el.retryPlayback.textContent = action || '';
    el.retryPlayback.onclick = action === 'Play' ? () => play() : player.retry;
  }
  function checkBuffer() {
    if (!state.data || video.error) return;
    playbackNotice();
    if (!video.seeking && video.readyState >= (video.paused ? 2 : 3)) return;
    bufferTimer = setTimeout(() => {
      if (video.error || !state.data) return;
      if (video.paused && !video.seeking) playbackNotice('Waiting for video…', 'Play');
      else playbackNotice(video.seeking ? 'Loading frame…' : 'Buffering…', 'Retry playback');
    }, 900);
  }
  for (const event of ['loadstart', 'play', 'playing', 'pause', 'waiting', 'stalled', 'loadeddata', 'canplay', 'seeking', 'seeked']) {
    video.addEventListener(event, checkBuffer);
  }
  el.quality.onchange = () => player.select(el.quality.value === 'stream');
  for (const event of ['waiting', 'pause', 'emptied', 'error']) {
    video.addEventListener(event, () => cancelAnimationFrame(animation));
  }
  video.addEventListener('playing', () => {
    cancelAnimationFrame(animation);
    lastPainted = null;
    tick();
  });
  video.addEventListener('loadeddata', drawOverlay);
  video.addEventListener('seeking', drawOverlay);
  video.addEventListener('seeked', () => {
    updateTimeHUD(); updatePlayhead(); drawOverlay();
  });
  for (const event of ['play', 'pause']) video.addEventListener(event, () => {
    if (video.paused && !state.busy && state.data && !state.drawing) switchFrameDraft(now());
    el.playBtn.textContent = video.paused ? '▶' : '❚❚';
    el.playBtn.setAttribute('aria-label', video.paused ? 'Play' : 'Pause');
    drawOverlay();
    updateComposerUI();
    updatePlayhead();
    updateTimeHUD();
  });

  function stepFrame(delta) {
    const next = Math.max(0, Math.min(lastFrame(render()), frameAt(now()) + delta));
    seekTo(next / currentFps());
  }
  video.onclick = el.playBtn.onclick = () => video.paused ? play() : pause();
  el.prevFrameBtn.onclick = () => stepFrame(-1);
  el.nextFrameBtn.onclick = () => stepFrame(1);
  el.composerTarget.onclick = () => seekTo(draftTime());

  for (const b of document.querySelectorAll('.tool')) b.onclick = () => chooseTool(b.dataset.tool);
  for (const b of document.querySelectorAll('.swatch')) {
    b.onclick = () => {
      state.color = b.dataset.color;
      for (const s of document.querySelectorAll('.swatch')) {
        s.classList.toggle('active', s === b);
        s.setAttribute('aria-pressed', s === b);
      }
    };
  }
  for (const b of document.querySelectorAll('.ak-btn')) b.onclick = () => {
    draft.audioKind = b.dataset.kind;
    saveDraft();
  };
  for (const b of document.querySelectorAll('.flt')) b.onclick = () => {
    state.filter = b.dataset.filter;
    renderComments();
  };
  for (const b of document.querySelectorAll('[data-scope]')) b.onclick = () => {
    if (changeScope(b.dataset.scope)) el.commentInput.focus();
  };
  function undoMark() {
    if (state.busy || state.drawing || draft.scope !== 'frame') return;
    const previous = state.markHistory.pop();
    if (!previous && !draft.shapes.length) return;
    draft.shapes = previous?.shapes || draft.shapes.slice(0, -1);
    state.markIndex = null;
    if (draft.shapes.length && draft.t == null) draft.t = previous.frame / currentFps();
    if (!hasDraft()) draft.t = null;
    drawOverlay();
    saveDraft();
  }
  el.undoShapeBtn.onclick = undoMark;
  el.clearShapeBtn.onclick = () => {
    if (state.busy || state.drawing) return;
    updateMarks(state.markIndex == null ? [] : draft.shapes.filter((_, i) => i !== state.markIndex));
  };

  function markRange(start) {
    if (state.busy || !canSetScope('range')) return;
    selectTool('select');
    const t = !start && video.ended ? currentDuration() : frameTime(now());
    if (draft.scope !== 'audio') draft.scope = 'range';
    if (start) {
      draft.t = t;
      if (draft.end == null || draft.end <= t) draft.end = Math.min(currentDuration(), t + 2);
    } else {
      draft.end = t || Math.min(currentDuration(), 1 / currentFps());
      if (draft.t == null || draft.t >= draft.end) draft.t = Math.max(0, draft.end - 2);
    }
    renderRangeHighlight();
    saveDraft();
  }
  el.setInBtn.onclick = () => markRange(true);
  el.setOutBtn.onclick = () => markRange(false);
  el.clearRangeBtn.onclick = () => {
    if (state.busy) return;
    draft.t = draft.end = null;
    if (draft.scope === 'range') draft.scope = 'frame';
    if (hasDraft()) draft.t = frameTime(now());
    renderRangeHighlight();
    saveDraft();
  };

  el.zoomSlider.oninput = () => {
    const x = laneOffset + playheadX() - el.timelineScroll.scrollLeft;
    state.zoom = Number(el.zoomSlider.value);
    el.zoomLabel.textContent = `${state.zoom}×`;
    renderTimeline();
    el.timelineScroll.scrollLeft = laneOffset + playheadX() - Math.max(0, Math.min(el.timelineScroll.clientWidth, x));
    updatePlayhead(true);
  };
  el.toggleTranscriptBtn.onclick = () => {
    const hidden = el.transcriptDrawer.classList.toggle('hidden');
    el.toggleTranscriptBtn.setAttribute('aria-expanded', !hidden);
    if (!hidden) renderTranscript();
    syncOverlaySize();
    activeCue?.classList.remove('now');
    activeCue = null;
    highlightActiveTranscript(now());
  };

  el.shortcutsBtn.onclick = () => {
    pause();
    el.shortcuts.showModal();
  };
  el.saveCommentBtn.onclick = ev => saveComment(ev.detail === 0);
  el.cancelEditBtn.onclick = resetDraft;
  el.commentInput.addEventListener('input', () => {
    if (draft.scope !== 'global' && draft.t == null) {
      pause();
      draft.t = draftTime();
    }
    if (!hasDraft() && !hasRange()) draft.t = null;
    saveDraft();
  });
  el.commentInput.addEventListener('keydown', ev => {
    if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229 || ev.altKey) return;
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
      ev.preventDefault();
      if (!ev.repeat) saveComment(true);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      el.overlay.focus();
    }
  });

  el.refreshBtn.onclick = () => perform(refresh);
  el.projectSelect.onchange = () => perform(() => loadProject(el.projectSelect.value));
  el.roundSelect.onchange = () => {
    if (draft.edit && !window.confirm('Cancel this edit and switch rounds?')) {
      el.roundSelect.value = state.activeRoundId;
      return;
    }
    if (draft.edit) resetDraft();
    state.activeRoundId = el.roundSelect.value;
    state.selectedCommentId = null;
    state.filter = 'all';
    renderReview();
  };

  new ResizeObserver(syncOverlaySize).observe(el.videoWrap);
  new ResizeObserver(renderTimeline).observe(el.timelineScroll);
  const nudges = {ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01]};
  window.addEventListener('keydown', ev => {
    if (!state.data || state.busy || el.shortcuts.open || el.olderDraft.open || ev.defaultPrevented ||
        ev.metaKey || ev.ctrlKey || ev.altKey || ev.isComposing || ev.keyCode === 229) return;
    const target = ev.target instanceof Element ? ev.target : document.body;
    if (target.matches('textarea, input, select') || target.isContentEditable) return;
    if (ev.key === ' ' && target.closest('button, summary, a')) return;
    if (ev.shiftKey && target === el.overlay && state.markIndex != null && Object.hasOwn(nudges, ev.key)) {
      ev.preventDefault();
      if (state.drawing || video.seeking || el.clearShapeBtn.disabled) return;
      const i = state.markIndex;
      const moved = translateMark(draft.shapes[i], ...nudges[ev.key]);
      updateMarks(draft.shapes.with(i, moved), i);
    }
    else if (ev.key === 'ArrowLeft') { ev.preventDefault(); stepFrame(-1); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); stepFrame(1); }
    else if (ev.key === ' ') {
      ev.preventDefault();
      if (!ev.repeat) el.playBtn.click();
    }
    else if (ev.repeat) return;
    else if (ev.key === '?') { ev.preventDefault(); el.shortcutsBtn.click(); }
    else if (ev.shiftKey && ev.key.toLowerCase() === 'p') {
      ev.preventDefault();
      if (state.drawing || video.seeking || video.readyState < 2) return;
      if (draft.scope !== 'frame' && (hasDraft() || hasRange())) return toast('Finish this note before marking a frame.');
      chooseTool('select');
      el.overlay.focus();
      finishShape({type:'pin', x:0.5, y:0.5, color:state.color});
    }
    else if (ev.key.toLowerCase() === 'n' || (ev.key === 'Enter' && [el.overlay, document.body].includes(target))) {
      ev.preventDefault();
      pause();
      switchFrameDraft(now());
      el.commentInput.focus();
    }
    else if (['Delete', 'Backspace'].includes(ev.key) && state.markIndex != null) {
      ev.preventDefault();
      el.clearShapeBtn.click();
    }
    else if (ev.key === 'Escape') chooseTool('select');
    else {
      const key = ev.key.toLowerCase();
      const tool = {v: 'select', l: 'lasso', p: 'pin', d: 'freehand', r: 'rect', a: 'arrow'}[key];
      if (tool) chooseTool(tool);
      if (key === 'i' || key === 'o') markRange(key === 'i');
    }
  });

  let polling = false;
  async function poll() {
    if (document.hidden || !state.data || state.busy || polling) return;
    polling = true;
    const start = revision;
    try {
      const fresh = await request(stateUrl(state.projectId, state.version), null, AbortSignal.timeout(15000));
      if (start !== revision) return;
      const changed = JSON.stringify(fresh.rounds) !== JSON.stringify(state.data.rounds)
        || fresh.project.versions.length !== state.data.project.versions.length;
      const newVersion = fresh.project.active_version !== state.data.project.active_version;
      const watcherChanged = fresh.watcher?.active !== state.data.watcher?.active ||
        JSON.stringify(fresh.handoff) !== JSON.stringify(state.data.handoff);
      setReviewData(fresh);
      connected(fresh);
      if (!state.activeRoundId) state.activeRoundId = fresh.rounds.at(-1)?.round_id;
      if (changed) renderReview();
      else {
        updateWatcherBadge(fresh.watcher);
        if (watcherChanged) renderHandoffBanner();
      }
      if (newVersion) toast(`New version available · ${fresh.project.active_version}`);
    } catch (error) {
      if (start === revision) {
        updateWatcherBadge(null);
        el.watcherBadge.querySelector('span').textContent = 'Reconnecting…';
        recovery(error);
      }
    } finally {
      polling = false;
    }
  }
  setInterval(poll, 5000);
  document.addEventListener('visibilitychange', poll);
  perform(refresh);
}
