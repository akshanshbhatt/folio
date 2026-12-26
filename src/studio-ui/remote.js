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

function browserRow(browser, revoke) {
  const row = document.createElement('li');
  row.className = 'remote-browser';
  const details = document.createElement('div');
  const name = document.createElement('bdi');
  name.textContent = browser.name;
  const duration = document.createElement('span');
  duration.textContent = browser.needsPairing ? 'Pair again' : browser.remembered ? 'Until revoked' : '24 hours';
  const info = document.createElement('div');
  const date = new Date(browser.createdAt).toLocaleString([], {dateStyle:'medium',timeStyle:'medium'});
  info.textContent = browser.address + ' · Paired ' + date;
  details.append(name,duration,info);
  const button = document.createElement('button');
  button.textContent = 'Revoke';
  button.setAttribute('aria-label','Revoke ' + browser.name + ' paired ' + date);
  button.onclick = () => revoke(browser.id,button);
  row.append(details,button);
  return row;
}

export function mountRemote({button, dialog, modal, change, refresh, remote, token, canDisconnect, expired, notice}) {
  button.hidden = !remote;
  if (!remote) return;
  const header = state => {
    button.classList.toggle('connected',state.enabled);
    // Keep the header state without retaining the one-time code after close.
    const {local, enabled, devices, url, remembered} = state;
    remote = {local, enabled, devices, url, remembered};
    button.disabled = !local && !enabled;
    const label = state.local ? 'Tailscale on' : 'Connected';
    button.setAttribute('aria-description',enabled ? label : local ? 'This computer only' : 'Disconnected');
    button.title = state.enabled ? 'Remote access · ' + label : 'Remote access';
    button.innerHTML = icon('devices') + (state.enabled ? '<span>' + label + '</span>' : '');
  };
  header(remote);
  button.onclick = function openRemote() {
    if (!remote.local) {
      dialog('Remote access', `<section id="remotePanel">
        <div id="remoteStatus" class="connected">Connected over Tailscale</div>
        <p>Changes you save here go directly to the host computer. It runs the jobs you queue, even after you disconnect.</p>
        <p class="tip">${remote.remembered
          ? 'This browser stays paired until revoked. Forgetting it or clearing site data means you’ll need a new code.'
          : 'This session lasts up to 24 hours. You’ll need a new code to pair again.'}</p>
        <div class="actions"><button id="remoteDisconnect">${remote.remembered ? 'Forget this browser' : 'Disconnect this browser'}</button></div>
      </section>`);
      const disconnect = modal.querySelector('#remoteDisconnect');
      const grant = token;
      disconnect.onclick = async () => {
        if (!canDisconnect()) return;
        disconnect.disabled = true;
        try {
          const response = await fetch('/api/remote/logout',{method:'POST', headers:{'X-Folio-Token':grant}});
          if (response.status === 401) return expired();
          if (response.status === 403 && (await response.json()).code === 'STALE_TOKEN') {
            if (modal.contains(disconnect)) modal.close();
            notice('Your connection changed. Check Remote access before disconnecting again.');
            return;
          }
          if (!response.ok) throw Error();
          // The request can finish after the user returns to the editor.
          if (!modal.open || !modal.contains(disconnect) || !canDisconnect()) return expired();
          location.reload();
        } catch {
          disconnect.disabled = false;
          notice('Could not disconnect. Check your Tailscale connection and try again.');
        }
      };
      return;
    }

    dialog('Remote access', `<section id="remotePanel">
      <div id="remoteStatus" role="status" tabindex="-1"></div>
      <div id="remoteOff">
        <p>Open this project in another browser over Tailscale. Paired browsers can watch cuts, edit the project, send reviews and run jobs on this computer.</p>
        <p class="tip" id="remoteOffTip"></p>
        <div class="actions"><button class="primary" id="remoteEnable">Enable Tailscale</button></div>
      </div>
      <div id="remoteOn" hidden>
        <p>Connect the other device to Tailscale and open this address.</p>
        ${field('remoteUrl','Studio address')}
        <div id="remotePair">${field('remoteCode','One-time pairing code')}</div>
        <p class="tip" id="remoteExpiry"></p>
        <div id="remoteDuration" hidden>
          <label><input id="remoteRemember" type="checkbox" aria-describedby="remoteDurationTip">Keep paired until revoked</label>
          <p class="tip" id="remoteDurationTip">The default is 24 hours. Changing this issues a new code.</p>
        </div>
        <p class="tip" id="remoteOnTip"></p>
        <div class="actions">
          <button id="remoteNewCode">${icon('refresh')}New code</button>
          <button id="remoteDisable">Turn off</button>
        </div>
      </div>
      <section id="remoteBrowsers" hidden>
        <h3>Paired browsers</h3>
        <ul></ul>
      </section>
      <p class="remote-error" role="alert" hidden></p>
    </section>`);
    const panel = modal.querySelector('#remotePanel');
    const get = id => panel.querySelector('#' + id);
    const error = panel.querySelector('.remote-error');
    const address = get('remoteUrl'), code = get('remoteCode');
    const remember = get('remoteRemember'), browsers = get('remoteBrowsers');
    copyControl(address, notice);
    copyControl(code, notice);

    let busy = false, reading = false, version = 0, previousRows;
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
      get('remoteDuration').hidden = !state.pairings;
      remember.checked = remember.defaultChecked = Boolean(code.value && state.remember);
      const expiry = new Date(state.expiresAt);
      get('remoteExpiry').textContent = code.value
        ? 'Code expires at ' + expiry.toLocaleTimeString() + '. A new code replaces this one.'
        : 'Choose New code to pair another browser.';
      const pairings = state.pairings || [];
      const persistent = pairings.some(item => item.remembered);
      get('remoteOffTip').textContent = persistent
        ? 'Enabling Tailscale restores access for the remembered browsers below.'
        : 'Keep this computer awake and Studio running. Stopping Studio ends remote access.';
      get('remoteOnTip').textContent = 'Pair only browsers you trust with full project access. ' + (persistent
        ? 'Turning this off pauses access for remembered browsers.'
        : 'Turning this off disconnects every paired browser.');
      // Keep focus on the same button during routine status checks.
      const rows = JSON.stringify(pairings);
      if (rows !== previousRows) {
        previousRows = rows;
        browsers.hidden = !pairings.length;
        const revoke = (id,control) => sync('revoke',control,{id});
        browsers.querySelector('ul').replaceChildren(...pairings.map(item => browserRow(item,revoke)));
      }
    }
    async function sync(operation, control, options) {
      if (busy || !visible() || (!operation && reading)) return;
      const ticket = ++version;
      // A status read can finish after a newer request to change access.
      const controls = panel.querySelectorAll('.actions button, .remote-browser button, #remoteRemember, #remotePair button');
      if (operation) {
        busy = true;
        error.hidden = true;
        for (const item of controls) item.disabled = true;
        if (operation === 'pair') {
          code.value = '';
          get('remoteExpiry').textContent = 'Creating a new code…';
        }
      } else reading = true;
      try {
        const state = operation ? await change({action:'remote-access',operation,...options}) : await refresh();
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
        if (operation === 'pair') {
          remember.checked = remember.defaultChecked;
          get('remotePair').hidden = true;
          get('remoteExpiry').textContent = '';
        }
      } finally {
        if (operation) {
          busy = false;
          for (const item of controls) item.disabled = false;
          const focus = operation === 'revoke' ? get('remoteStatus')
            : control === remember ? remember : remote.enabled ? code : get('remoteEnable');
          if (visible()) (error.hidden ? focus : control).focus();
        } else reading = false;
      }
    }
    get('remoteEnable').onclick = e => sync('enable',e.currentTarget);
    get('remoteDisable').onclick = e => sync('disable',e.currentTarget);
    const issueCode = e => sync('pair',e.currentTarget,{remember:remember.checked});
    get('remoteNewCode').onclick = issueCode;
    remember.onchange = issueCode;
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
  // Pairing in another tab can change how long this browser is trusted.
  // Update only the header, preserving any edits in the active workspace.
  return session => {
    if (remote.local) return;
    const enabled = !!session, remembered = !!session?.remembered;
    if (remote.enabled === enabled && !!remote.remembered === remembered && token === session?.token) return;
    if (modal.open && modal.querySelector('#remoteDisconnect')) modal.close();
    token = session?.token;
    header({...remote, enabled, remembered});
  };
}
