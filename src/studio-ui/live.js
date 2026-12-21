// This cursor tracks the mounted page. Background job reads and revision
// comparisons may see a newer project without actually displaying its edits.
export function watchProject({app, modal, refresh}) {
  const banner = document.createElement('aside');
  banner.id = 'liveChanges';
  banner.hidden = true;
  banner.setAttribute('role','status');
  const message = document.createElement('span');
  const button = document.createElement('button');
  button.type = 'button';
  // Keep this tab's drafts and original base versions intact, including
  // when the user needs to renew a pairing in another tab.
  button.onclick = () => window.open(location.href, '_blank', 'noopener');
  banner.append(message,button);
  app.before(banner);
  function show(text, action) {
    if (modal.open && !modal.contains(banner)) modal.append(banner);
    else if (!modal.open && banner.parentElement !== app.parentElement) app.before(banner);
    if (message.textContent !== text) message.textContent = text;
    button.hidden = !action;
    if (action && button.textContent !== action) button.textContent = action;
    banner.hidden = false;
  }
  modal.addEventListener('close', () => {
    if (!modal.open && modal.contains(banner)) app.before(banner);
  });

  let displayed, polling = false, timer, failures = 0;
  function schedule(delay) {
    clearTimeout(timer);
    if (!document.hidden && !polling) timer = setTimeout(check, delay);
  }
  function expired() {
    show('Remote access expired. Pair in another tab to keep this page open.', 'Pair again');
  }
  async function check() {
    if (document.hidden || polling) return;
    const before = displayed;
    polling = true;
    try {
      const response = await fetch('/api/studio/revision', {cache:'no-store', signal:AbortSignal.timeout(10000)});
      if (response.status === 401) return expired();
      if (!response.ok) throw Error('Could not check for changes.');
      const {revision} = await response.json();
      failures = 0;
      if (displayed !== before || document.hidden) return;
      if (displayed === revision) banner.hidden = true;
      else if (!await refresh() && displayed === before) {
        show('The project changed. Your work is still here.', 'Open latest');
      }
    } catch (error) {
      if (error.status === 401) return expired();
      if (++failures > 1) show('Connection interrupted. Checking for updates again soon.');
    } finally {
      polling = false;
      schedule(Math.min(2000 * 2 ** failures, 15000));
    }
  }
  document.addEventListener('visibilitychange', () => schedule(0));
  return {
    expired,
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
