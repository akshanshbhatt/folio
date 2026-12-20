import {icon} from './icons.js';

const engines = {remotion:'Remotion', hyperframes:'HyperFrames', blender:'Blender'};
const names = {folio:'Folio', ...engines};
const sources = {
  remotion:{example:'components/Wheel.jsx', extension:/\.[jt]sx?$/, formats:'.jsx, .tsx, .js or .ts'},
  hyperframes:{example:'shots/wheel.html', extension:/\.html?$/i, formats:'.html or .htm'},
  blender:{example:'shots/wheel.blend', extension:/\.(blend|py)$/i, formats:'.blend or .py'},
};
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value : '';

function sourcePath(path, {extension, formats}) {
  const value = path.trim();
  if (/[:\\\x00-\x1f]/.test(value) || value.split('/').some(part => !part || part === '.' || part === '..'))
    throw Error('Use a relative path with no empty parts, backslashes or traversal.');
  if (!extension.test(value)) throw Error('Expected a file ending in ' + formats + '.');
  return value;
}

function connect({dialog, modal, submit, options}, {current, variants}, apply) {
  const selected = Object.hasOwn(engines,current) ? current : 'remotion';
  dialog('Connect renderer', `<form id="rendererForm">
    <label>Renderer<select name="engine">${options(engines,selected)}</select></label>
    <label>Source file<input name="file" required spellcheck="false"></label>
    <div id="remotionFields">
      <label>Composition ID<input name="compositionId" placeholder="Wheel" spellcheck="false"></label>
      <label>Props file (optional)<input name="props" placeholder="shots/props.json" spellcheck="false"></label>
    </div>
    <p class="tip">Files must already exist in the trusted channel or active render bundle. Use paths relative to its project folder. Rendering runs the selected code locally.</p>
    <button class="primary">Use renderer</button>
  </form>`);
  const form = modal.querySelector('#rendererForm');
  const {engine,file,compositionId,props} = form.elements;
  engine.onchange = () => {
    const name = engine.value;
    if (!Object.hasOwn(engines,name)) return;
    const entry = variants[name];
    file.placeholder = sources[name].example;
    file.value = text(entry?.file);
    compositionId.value = text(entry?.compositionId);
    props.value = text(entry?.props);
    compositionId.required = name === 'remotion';
    form.querySelector('#remotionFields').hidden = name !== 'remotion';
  };
  engine.onchange();
  submit(form, data => {
    const name = data.engine;
    if (!Object.hasOwn(engines,name)) throw Error('Choose a supported renderer.');
    const entry = record(variants[name]) ? {...variants[name]} : {};
    entry.file = sourcePath(data.file,sources[name]);
    if (name === 'remotion') {
      entry.compositionId = data.compositionId.trim();
      if (!/^[A-Za-z0-9\u4e00-\u9fff-]+$/.test(entry.compositionId))
        throw Error('Use letters, digits, CJK characters or hyphens in the composition ID.');
      if (data.props.trim()) entry.props = sourcePath(data.props,{extension:/\.json$/i,formats:'.json'});
      else delete entry.props;
    }
    apply({renderer:name, renderers:{...variants,[name]:entry}});
    modal.close();
  });
}

export function mountSceneRenderers(section, tools) {
  const {ctx, sceneId, options, href, media, modal, dialog, clean} = tools;
  const {video, review} = ctx;
  const template = ctx.sceneRenderers?.[sceneId];
  const canCompare = review?.versions.length > 1;
  section.innerHTML = `<div class="row">
    <label>Scene renderer<select id="sceneRenderer" aria-describedby="sceneSource"></select></label>
    <div class="actions">
      <button type="button" id="connectRenderer">${icon('plus')}Connect renderer</button>
      <button type="button" id="compareRenders" ${canCompare ? '' : 'disabled'}>${icon('scenes')}Compare renders</button>
      <a class="button" id="sceneAssembly" href="${href(video.id,'assembly')}">Assembly ${icon('right')}</a>
    </div></div>
    <p id="sceneSource"></p>
    <p>Save this revision, then render in Assembly. ${canCompare ? 'Compare cuts by scene ID.' : 'Register two cuts to compare this scene.'}</p>`;
  const picker = section.querySelector('#sceneRenderer');
  const add = section.querySelector('#connectRenderer');
  const source = section.querySelector('#sceneSource');
  const field = section.closest('form').elements.config;

  // One source of truth for the picker, portable JSON, keyboard saves and drafts.
  function draft() {
    let config;
    try { config = JSON.parse(field.value.trim() || '{}'); } catch { return; }
    if (!record(config) || (config.shot !== undefined && !record(config.shot))) return;
    const shot = config.shot ?? {};
    const variants = shot.renderers === undefined ? template?.renderers ?? {} : shot.renderers;
    const current = shot.renderer === undefined ? template?.renderer ?? 'folio' : shot.renderer;
    if (record(variants) && typeof current === 'string') return {config,shot,variants,current};
  }
  function apply(patch) {
    const data = draft();
    if (!data || !field.isConnected) throw Error('Check the scene configuration and try again.');
    data.config.shot = {...data.shot,...patch};
    field.value = JSON.stringify(data.config,null,2);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function sync() {
    const data = draft();
    add.disabled = !data;
    if (!data) {
      picker.disabled = true;
      source.textContent = 'Check the scene configuration below to choose a renderer.';
      return;
    }
    const {shot,variants,current} = data;
    const choices = Object.fromEntries(Object.entries(names).filter(([key]) =>
      key === 'folio' ? template?.native !== false || Boolean(shot.component) : record(variants[key])));
    const available = Object.hasOwn(choices,current);
    picker.innerHTML = options(available ? choices : {...choices,[current]:current + ' · unavailable'},current);
    picker.disabled = picker.options.length < 2;
    const variant = variants[current];
    source.textContent = !available ? 'Choose a declared renderer or connect a source.'
      : current === 'folio' ? 'Uses the scene’s Folio component.'
      : [text(variant.file),text(variant.compositionId)].filter(Boolean).join(' · ') || 'Check the source file.';
  }
  picker.onchange = () => apply({renderer:picker.value});
  add.onclick = () => connect(tools,draft(),apply);
  // A refresh after a save can restore a later draft directly on the form.
  field.form.addEventListener('input', event => {
    if (event.target === field || event.target === field.form) sync();
  });
  sync();
  section.querySelector('#sceneAssembly').onclick = e => { if (!clean()) e.preventDefault(); };
  const compare = section.querySelector('#compareRenders');
  const show = (count, frame) => {
    if (canCompare && clean()) compareScene({sceneId, video:video.id, review, options, media, dialog, modal, count, frame});
  };
  compare.onclick = () => show();
  // A comparison link is read-only and opens once, never on a later save.
  if (tools.compare) show(tools.compare, tools.frame);
}

function pictureSize({player}) {
  const {videoWidth:w, videoHeight:h} = player;
  const gcd = (a,b) => b ? gcd(b,a % b) : a;
  const d = gcd(w,h);
  return (w / d) + ':' + (h / d) + ' · ' + w + ' × ' + h;
}

function compareScene({sceneId, video, review, options, media, dialog, modal, count, frame}) {
  const versions = review.versions.map(v => v.version).reverse();
  const cuts = Object.fromEntries(versions.map(v => [v, v + (v === review.active ? ' · Active' : '')]));
  const limit = Math.min(versions.length,4);
  const initial = [2,3,4].includes(count) ? Math.min(count,limit) : (limit === 4 ? 4 : 2);
  const panel = (version, i) => {
    const side = 'ABCD'[i];
    return `<div class="render-side">
      <div class="row">
        <label><span>Cut ${side}</span><select id="cut${side}">${options(cuts,version)}</select></label>
        <b id="renderer${side}"></b>
        <div class="render-info" id="timing${side}"></div>
      </div>
      <video muted playsinline preload="auto" id="render${side}" aria-label="Scene in cut ${side}"></video>
    </div>`;
  };
  dialog('Compare renders · ' + sceneId, `<section class="render-compare">
    <div class="render-grid"></div>
    <div class="transport">
      <button id="playScene" disabled>Play</button>
      <button id="frameBack" aria-label="Previous frame" disabled>${icon('prev')}</button>
      <input type="range" id="sceneFrame" aria-label="Scene frame" min="0" max="0" value="0" disabled>
      <button id="frameNext" aria-label="Next frame" disabled>${icon('next')}</button>
      <span id="sceneTime"></span>
    </div>
    <p role="status" id="sceneStatus"></p>
  </section>`, true);
  const get = id => modal.querySelector('#'+id);
  const play = get('playScene'), slider = get('sceneFrame'), time = get('sceneTime'), status = get('sceneStatus');
  const back = get('frameBack'), next = get('frameNext');
  const grid = modal.querySelector('.render-grid');
  const dimensions = document.createElement('span');
  dimensions.id = 'cutSize';
  get('modalTitle').after(dimensions);
  const layout = document.createElement('select');
  layout.id = 'compareCount';
  layout.setAttribute('aria-label', 'Number of cuts');
  for (let n = 2; n <= limit; n++) layout.add(new Option(n + ' cuts', n, false, n === initial));
  if (limit > 2) get('close').before(layout);

  let request, tick, fps, last, playing = false, panes = [];
  function resize(n, frame) {
    const at = fps ? slider.valueAsNumber / fps : 0;
    const current = panes.map(p => p.cut.value);
    if (panes.length) reset();
    // Open the most recent cuts plus the active one. Resizing preserves visible picks.
    const recent = versions.filter(v => v !== review.active).slice(0,n-1).reverse();
    const selected = [...new Set([...current,...recent,review.active,...versions])].slice(0,n);
    grid.dataset.count = n;
    grid.innerHTML = selected.map(panel).join('');
    panes = selected.map((_,i) => {
      const id = 'ABCD'[i];
      const cut = get('cut'+id);
      cut.onchange = () => {
        const swap = panes.findIndex((p,j) => i !== j && p.cut.value === cut.value);
        if (swap >= 0) {
          panes[swap].cut.value = selected[i];
          selected[swap] = selected[i];
        }
        selected[i] = cut.value;
        load(!slider.disabled && fps ? slider.valueAsNumber / fps : 0);
      };
      return {cut, player:get('render'+id), label:get('renderer'+id), timing:get('timing'+id)};
    });
    load(at,frame);
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(tick);
    for (const {player} of panes) player.pause();
    play.textContent = 'Play';
  }
  function reset() {
    request?.abort();
    pause();
    for (const control of [slider, play, back, next]) control.disabled = true;
    time.textContent = dimensions.textContent = '';
    for (const {player, label, timing} of panes) {
      player.hidden = true;
      player.removeAttribute('src');
      player.load();
      label.textContent = timing.textContent = '';
    }
  }
  modal.addEventListener('close', reset, {once:true});

  // The shared slider uses the faster frame clock. Each cut may start this
  // scene at a different time. Never seek into the following shot.
  function position(frame) {
    const elapsed = frame / fps;
    slider.value = frame;
    back.disabled = frame === 0;
    next.disabled = frame === last;
    time.textContent = elapsed.toFixed(3) + ' s';
    slider.setAttribute('aria-valuetext', 'Frame ' + frame + ' · ' + time.textContent);
    for (const {player, start, end, rate, frames, timing} of panes) {
      const i = Math.min(frames - 1, Math.floor(elapsed * rate + 1e-7));
      const at = Math.min(end - .00005, start + i / rate + .0001);
      if (i === frames - 1) player.pause();
      // Correct playback against elapsed time. Comparing a running clock to
      // a rounded source frame can keep seeking a slower cut back to itself.
      const drift = player.paused ? Math.abs(player.currentTime - at) > .00001
        : Math.abs(player.currentTime - start - elapsed) > 1.5 / rate;
      if (drift) player.currentTime = at;
      timing.textContent = Number(rate.toFixed(3)) + ' fps · ' + i + ' / ' + (frames - 1);
    }
  }
  function seek(frame) {
    pause();
    position(frame);
  }
  slider.oninput = () => seek(slider.valueAsNumber);
  back.onclick = () => seek(slider.valueAsNumber - 1);
  next.onclick = () => seek(slider.valueAsNumber + 1);
  play.onclick = () => {
    if (playing) return seek(slider.valueAsNumber);
    if (slider.valueAsNumber === last) position(0);
    const signal = request.signal;
    const lead = panes.find(p => p.last === last);
    playing = true;
    play.textContent = 'Pause';
    const advance = () => {
      const frame = Math.min(last, Math.max(0, Math.floor((lead.player.currentTime - lead.start) * fps)));
      if (frame >= last || lead.player.ended) return seek(last);
      position(frame);
      tick = requestAnimationFrame(advance);
    };
    for (const {player, start, frames, rate} of panes) {
      if (player.currentTime - start >= (frames - 1) / rate) continue;
      player.play().catch(error => {
        if (signal.aborted || !playing || error.name === 'AbortError') return;
        pause();
        status.textContent = 'Playback failed. Use the frame slider to compare the cuts.';
      });
    }
    advance();
  };

  async function open(pane, signal) {
    const {cut, player, label} = pane;
    const version = cut.value;
    const response = await fetch('/api/review/' + encodeURIComponent(video) + '?version=' + encodeURIComponent(version),
      {signal,cache:'no-store'});
    const {manifest} = await response.json();
    if (signal.aborted) return;
    if (!response.ok) throw Error('Could not read ' + version + '.');
    const scene = manifest.scenes.find(s => s.scene_id === sceneId);
    if (!scene) throw Error('No scene named ' + sceneId + ' in ' + version + '. Choose another cut.');
    const rate = manifest.render.fps;
    pane.rate = rate;
    pane.start = scene.t0;
    pane.end = scene.t1;
    // Review manifests round both boundaries to four decimal places.
    pane.frames = Math.max(1, Math.ceil((scene.t1 - scene.t0 - .0001) * rate));
    label.textContent = Object.hasOwn(names,scene.renderer) ? names[scene.renderer] :
      String(scene.renderer).replace(/^folio-/, 'Folio · ');
    await new Promise((resolve,reject) => {
      signal.addEventListener('abort', resolve, {once:true});
      player.addEventListener('loadedmetadata', () => {
        player.currentTime = Math.min(scene.t1 - .00005, scene.t0 + .0001);
      }, {signal,once:true});
      player.addEventListener('seeked', resolve, {signal,once:true});
      player.addEventListener('error', () => reject(Error('Could not load the video for ' + version + '.')), {signal,once:true});
      player.src = media(video, manifest);
    });
  }
  async function load(at, frame) {
    reset();
    request = new AbortController();
    const {signal} = request;
    status.textContent = 'Loading cuts…';
    try {
      await Promise.all(panes.map(p => open(p,signal)));
      if (signal.aborted) return;
      fps = Math.max(...panes.map(p => p.rate));
      const sizes = new Set(panes.map(pictureSize));
      dimensions.textContent = sizes.size === 1 ? [...sizes][0] : 'Mixed sizes';
      const ratio = Math.min(...panes.map(({player}) => player.videoWidth / player.videoHeight));
      grid.classList.toggle('portrait', panes.every(({player}) => player.videoWidth < player.videoHeight));
      for (const pane of panes) {
        pane.last = Math.ceil((pane.frames - 1) * fps / pane.rate - 1e-7);
        pane.player.style.aspectRatio = String(ratio);
        pane.player.hidden = false;
      }
      last = Math.max(...panes.map(p => p.last));
      slider.max = last;
      slider.disabled = false;
      play.disabled = last === 0;
      const start = Number.isSafeInteger(frame) && frame >= 0 ? frame : Math.round(at * fps);
      position(Math.min(start,last));
      status.textContent = 'Cuts start together at this scene. Step with ← and → on the slider. Shorter cuts hold their last frame.';
    } catch (error) {
      if (signal.aborted) return;
      reset();
      status.textContent = error.message;
    }
  }
  layout.onchange = () => resize(Number(layout.value));
  resize(initial,frame);
  panes[0].cut.focus();
}
