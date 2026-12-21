import {icon} from './icons.js';

const field = (id, label) => `<div class="remote-field">
  <label for="${id}">${label}</label>
  ${id === 'remoteUrl'
    ? '<textarea id="remoteUrl" readonly rows="1" spellcheck="false" autocomplete="off"></textarea>'
    : '<input id="remoteCode" readonly spellcheck="false" autocomplete="off">'}
  <button type="button" aria-label="Copy ${label.toLowerCase()}" title="Copy ${label.toLowerCase()}">${icon('copy')}</button>
</div>`;

function copyControl(input, notice) {
  input.onclick = () => input.select();
  input.nextElementSibling.onclick = async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      notice('Copied to clipboard.');
    } catch {
      input.focus();
      input.select();
      notice('Copy the selected text with your keyboard or device menu.');
    }
  };
}

export function mountRemote({button, dialog, modal, change, refresh, remote, clean, notice}) {
  button.hidden = !remote;
  if (!remote) return;
  const header = state => {
    button.classList.toggle('connected',state.enabled);
    // Keep the header state without retaining the one-time code after close.
    const {local, enabled, devices, url} = state;
    remote = {local, enabled, devices, url};
    const label = state.local ? 'Tailscale on' : 'Connected';
    button.setAttribute('aria-description',state.enabled ? label : 'This computer only');
    button.title = state.enabled ? 'Remote access · ' + label : 'Remote access';
    button.innerHTML = icon('devices') + (state.enabled ? '<span>' + label + '</span>' : '');
  };
  header(remote);
  button.onclick = function openRemote() {
    if (!remote.local) {
      dialog('Remote access', `<section id="remotePanel">
        <div id="remoteStatus" class="connected">Connected over Tailscale</div>
        <p>Changes you save here go directly to the host computer. It runs the jobs you queue, even after you disconnect.</p>
        <p class="tip">This session lasts up to 24 hours. You’ll need a new code to pair again.</p>
        <div class="actions"><button id="remoteDisconnect">Disconnect this browser</button></div>
      </section>`);
      const disconnect = modal.querySelector('#remoteDisconnect');
      disconnect.onclick = async () => {
        if (!clean()) return;
        disconnect.disabled = true;
        try {
          const response = await fetch('/api/remote/logout',{method:'POST'});
          if (!response.ok && response.status !== 401) throw Error();
          location.reload();
        } catch {
          disconnect.disabled = false;
          notice('Could not disconnect. Check your Tailscale connection and try again.');
        }
      };
      return;
    }

    dialog('Remote access', `<section id="remotePanel">
      <div id="remoteStatus" role="status"></div>
      <div id="remoteOff">
        <p>Open this project in another browser over Tailscale. Paired browsers can watch cuts, edit the project, send reviews and run jobs on this computer.</p>
        <p class="tip">Keep this computer awake and Studio running. Stopping Studio ends remote access.</p>
        <div class="actions"><button class="primary" id="remoteEnable">Enable Tailscale</button></div>
      </div>
      <div id="remoteOn" hidden>
        <p>Connect your other device to Tailscale, then open this address in its browser.</p>
        ${field('remoteUrl','Studio address')}
        <div id="remotePair">${field('remoteCode','One-time pairing code')}</div>
        <p class="tip" id="remoteExpiry"></p>
        <p class="tip">Pair only browsers you trust with full project access. Turning this off disconnects every paired browser.</p>
        <div class="actions">
          <button id="remoteNewCode">${icon('refresh')}New code</button>
          <button id="remoteDisable">Turn off</button>
        </div>
      </div>
      <p class="remote-error" role="alert" hidden></p>
    </section>`);
    const panel = modal.querySelector('#remotePanel');
    const get = id => panel.querySelector('#' + id);
    const error = panel.querySelector('.remote-error');
    const address = get('remoteUrl'), code = get('remoteCode');
    copyControl(address, notice);
    copyControl(code, notice);

    let busy = false, reading = false, version = 0;
    const visible = () => modal.open && panel.isConnected;
    function update(state) {
      const active = state.enabled;
      const devices = state.devices || 0;
      const status = active ? 'Tailscale on · ' + devices + ' paired browser' + (devices === 1 ? '' : 's') : 'This computer only';
      if (get('remoteStatus').textContent !== status) get('remoteStatus').textContent = status;
      get('remoteStatus').classList.toggle('connected', active);
      get('remoteOff').hidden = active;
      get('remoteOn').hidden = !active;
      if (address.value !== state.url) address.value = state.url || '';
      if (code.value !== state.code) code.value = state.code || '';
      get('remotePair').hidden = !code.value;
      const expiry = new Date(state.expiresAt);
      get('remoteExpiry').textContent = code.value
        ? 'Expires at ' + expiry.toLocaleTimeString([], {hour:'numeric',minute:'2-digit',second:'2-digit'}) + '. A new code replaces this one.'
        : 'Choose New code to pair another browser.';
    }
    async function sync(operation, control) {
      if (busy || !visible() || (!operation && reading)) return;
      const ticket = ++version;
      // A status read can finish after a newer request to change access.
      const controls = panel.querySelectorAll('.actions button');
      if (operation) {
        busy = true;
        error.hidden = true;
        for (const item of controls) item.disabled = true;
      } else reading = true;
      try {
        const state = operation ? await change({action:'remote-access',operation}) : await refresh();
        if (ticket !== version || button.onclick !== openRemote) return;
        // The host may dismiss the dialog while Tailscale is starting.
        if (!visible() && (!operation || modal.querySelector('#remotePanel'))) return;
        header(state);
        if (!visible()) return;
        if (error.dataset.kind === 'read') error.hidden = true;
        update(state);
      } catch (err) {
        if (ticket !== version) return;
        if (!visible()) {
          if (operation) notice(err.message);
          return;
        }
        error.dataset.kind = operation ? 'change' : 'read';
        error.textContent = err.message;
        error.hidden = false;
      } finally {
        if (operation) {
          busy = false;
          for (const item of controls) item.disabled = false;
          const focus = remote.enabled ? code : get('remoteEnable');
          if (visible()) (error.hidden ? focus : control).focus();
        } else reading = false;
      }
    }
    get('remoteEnable').onclick = e => sync('enable',e.currentTarget);
    get('remoteDisable').onclick = e => sync('disable',e.currentTarget);
    get('remoteNewCode').onclick = e => sync('pair',e.currentTarget);
    update(remote);
    sync();
    const timer = setInterval(() => {
      if (visible() && !document.hidden) sync();
    },5000);
    modal.addEventListener('close', () => {
      clearInterval(timer);
      panel.remove();
    }, {once:true});
  };
}
