// This cursor tracks the mounted page. Background job reads and revision
// comparisons may see a newer project without actually displaying its edits.
export function watchProject({app, modal, refresh, checkProject, session}) {
  const banner = document.createElement('aside');
  banner.id = 'liveChanges';
  banner.hidden = true;
  banner.setAttribute('role','status');
  const message = document.createElement('span');
  const button = document.createElement('button');
  button.type = 'button';
  banner.append(message,button);
  app.before(banner);
  function show(text, action, url = location.href) {
    if (modal.open && !modal.contains(banner)) modal.append(banner);
    else if (!modal.open && banner.parentElement !== app.parentElement) app.before(banner);
    if (message.textContent !== text) message.textContent = text;
    button.hidden = !action;
    if (action && button.textContent !== action) button.textContent = action;
    // Keep the editor and its original base versions intact in this tab.
    button.onclick = () => window.open(url, '_blank', 'noopener');
    banner.hidden = false;
  }
  modal.addEventListener('close', () => {
    if (!modal.open && modal.contains(banner)) app.before(banner);
  });

  let displayed, polling = false, timer, failures = 0, access = 0;
  function schedule(delay) {
    clearTimeout(timer);
    if (!document.hidden && !polling) timer = setTimeout(check, delay);
  }
  function disconnected(text, action, url) {
    // A delayed revision read cannot clear a newer refusal.
    access++;
    session(null);
    show(text, action, url);
  }
  function expired() {
    disconnected('Remote access ended. Pair in a new tab to keep this draft.', 'Pair again', '/studio/');
  }
  function stale() {
    disconnected('Reconnecting to Studio. Check your draft before trying again.');
    schedule(0);
  }
  async function check() {
    if (document.hidden || polling) return;
    const before = displayed;
    const ticket = access;
    polling = true;
    try {
      const response = await fetch('/api/studio/revision', {cache:'no-store', signal:AbortSignal.timeout(10000)});
      if (ticket !== access) return;
      if (response.status === 401) return expired();
      if (!response.ok) throw Error('Could not check for changes.');
      const next = await response.json();
      if (ticket !== access || displayed !== before || document.hidden) return;
      checkProject(response);
      session(next);
      const {revision} = next;
      failures = 0;
      if (displayed === revision) banner.hidden = true;
      else if (!await refresh() && displayed === before && ticket === access) {
        show('The project changed. Your work is still here.', 'Open latest');
      }
    } catch (error) {
      if (ticket !== access) return;
      if (error.status === 401) return expired();
      if (++failures > 1) show('Connection interrupted. Checking for updates again soon.');
    } finally {
      polling = false;
      schedule(Math.min(2000 * 2 ** failures, 15000));
    }
  }
  document.addEventListener('visibilitychange', () => schedule(0));
  return {
    expired, stale, disconnected,
    snapshot(revision) {
      displayed = revision;
      failures = 0;
      banner.hidden = true;
      schedule(2000);
    },
    written(revision) {
      // Only advance by our own write. If someone else wrote first, the gap
      // must still trigger a refresh even if our edit also succeeded.
      const [instance, index] = displayed.split(':');
      if (revision === instance + ':' + (Number(index) + 1)) displayed = revision;
    },
  };
}
