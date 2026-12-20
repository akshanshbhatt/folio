const palette = [
  ['Ink', '#233433'], ['Petal', '#d45235'], ['Teal', '#137f77'],
  ['Ochre', '#bd8216'], ['Violet', '#7656b3'],
];
const maxStrokes = 400;
const maxPoints = 20000;

function drawStroke(ctx, {color, points}, start = 0) {
  if (!points.length) return;
  const {width, height} = ctx.canvas;
  const weight = Math.max(1, Math.max(width, height) * 0.0045);
  const [x, y] = points[start];
  ctx.beginPath();
  if (points.length === 1) {
    ctx.fillStyle = color;
    ctx.arc(x * width, y * height, weight / 2, 0, 2 * Math.PI);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.moveTo(x * width, y * height);
  for (let i = start + 1; i < points.length; i++) {
    ctx.lineTo(points[i][0] * width, points[i][1] * height);
  }
  ctx.stroke();
}

// The caller sets the preview canvas size and aspect ratio.
export function renderBoard(canvas, board) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const stroke of board?.strokes || []) drawStroke(ctx, stroke);
}

export function mountBoard(container, initial, onChange, {width = 16, height = 9} = {}) {
  const board = document.createElement('section');
  board.className = 'storyboard';
  board.innerHTML = `
    <div class="storyboard-bar">
      <div class="storyboard-palette" role="group" aria-label="Pen color">
        <strong>Sketch</strong>
        ${palette.map(([name, color], i) => `
          <button type="button" title="${name}" aria-label="${name}" aria-pressed="${i === 0}" data-color="${color}">
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10" fill="${color}"/>
              <path d="m7.5 12 3 3 6-6" stroke="white" stroke-width="2" fill="none"/>
            </svg>
          </button>`).join('')}
      </div>
      <div class="storyboard-actions" role="group" aria-label="Sketch controls">
        <button type="button" aria-label="Undo" title="Undo (⌘ / Ctrl + Z)" data-action="undo">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2"/></svg>
          <span>Undo</span>
        </button>
        <button type="button" aria-label="Redo" title="Redo (⌘ / Ctrl + Shift + Z)" data-action="redo">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2"/></svg>
          <span>Redo</span>
        </button>
        <button type="button" aria-label="Clear" title="Clear sketch" data-action="clear">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>
          <span>Clear</span>
        </button>
      </div>
    </div>
    <div class="storyboard-frame">
      <div class="storyboard-surface">
        <canvas class="storyboard-paper" tabindex="0" role="application" aria-label="Storyboard" aria-describedby="sketchKeys"></canvas>
        <span class="sketch-cursor" aria-hidden="true"></span>
      </div>
      <div class="storyboard-empty" aria-hidden="true">
        <svg viewBox="0 0 48 34">
          <path d="M2 26c-2-7 18-11 18-6 0 3-12 5-11 9 1 5 14-1 20 0"/>
          <path d="m26 22 2-7L41 2l5 5-13 13-7 2Zm12-17 5 5m-15 5 5 5"/>
        </svg>
        Sketch a shot
      </div>
    </div>
    <div class="sketch-help">
      <span id="sketchKeys">Arrows move · Shift moves faster · Space or Enter starts or ends a stroke · Esc cancels</span>
      <span role="status"></span>
    </div>
    <div class="storyboard-limit" role="status"></div>`;
  container.replaceChildren(board);
  const canvas = board.querySelector('canvas');
  const cursor = board.querySelector('.sketch-cursor');
  const position = board.querySelector('.sketch-help [role=status]');
  const empty = board.querySelector('.storyboard-empty');
  const limit = board.querySelector('.storyboard-limit');
  const controls = Object.fromEntries([...board.querySelectorAll('[data-action]')].map(b => [b.dataset.action, b]));
  const colors = board.querySelectorAll('[data-color]');
  let color = palette[0][1];
  for (const pen of colors) pen.onclick = () => {
    color = pen.dataset.color;
    for (const button of colors) button.setAttribute('aria-pressed', button === pen);
  };

  // Revisions share completed strokes. Clear is one undoable action.
  const history = [initial?.strokes || []];
  let index = 0, pointCount = 0, active = null;
  const full = () => history[index].length >= maxStrokes || pointCount >= maxPoints;
  function refresh() {
    const strokes = history[index];
    pointCount = strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
    controls.undo.disabled = index === 0;
    controls.redo.disabled = index === history.length - 1;
    controls.clear.disabled = !strokes.length;
    empty.hidden = Boolean(strokes.length || active);
    limit.textContent = full() ? 'Sketch limit reached. Undo or clear to keep drawing.' : '';
    canvas.setAttribute('aria-disabled', full());
    renderBoard(canvas, {strokes});
    if (active) drawStroke(canvas.getContext('2d'), active.stroke);
  }
  function restore(next) {
    if (active || !history[next]) return;
    index = next;
    refresh();
    onChange({strokes: history[index]});
  }
  function commit(strokes) {
    history.length = index + 1;
    history.push(strokes);
    restore(index + 1);
  }
  controls.undo.onclick = () => restore(index - 1);
  controls.redo.onclick = () => restore(index + 1);
  controls.clear.onclick = () => { if (!active) commit([]); };

  // Keep the keyboard cursor outside the canvas so it never appears in a sketch.
  const arrows = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]};
  let x = 50, y = 50;
  function showCursor() {
    cursor.style.left = x + '%';
    cursor.style.top = y + '%';
    const drawing = active?.id === 'keyboard';
    cursor.classList.toggle('drawing', drawing);
    position.textContent = (drawing ? 'Drawing' : 'Pen up') + ' · ' + x + '%, ' + y + '%';
  }
  function begin(id) {
    active = {id, stroke:{color, points:[]}};
    active.finished = new Promise(resolve => { active.done = resolve; });
    empty.hidden = true;
  }
  function finish(cancel = false) {
    const {stroke, done} = active;
    active = null;
    if (cancel) refresh();
    else commit([...history[index], stroke]);
    showCursor();
    done();
  }
  canvas.onfocus = showCursor;
  canvas.onblur = () => { if (active?.id === 'keyboard') finish(); };
  board.onkeydown = ev => {
    if (ev.defaultPrevented || ev.altKey || ev.isComposing || ev.keyCode === 229) return;
    if (ev.metaKey || ev.ctrlKey) {
      const key = ev.key.toLowerCase();
      // Finish the stroke before Studio reads the stage for a shortcut save.
      if (active && !ev.shiftKey && !ev.repeat && (key === 's' || key === 'enter')) finish();
      if (key !== 'z' && key !== 'y') return;
      ev.preventDefault();
      if (active?.id === 'keyboard') finish();
      restore(index + (key === 'y' || ev.shiftKey ? 1 : -1));
      return;
    }
    if (ev.target !== canvas || (active && active.id !== 'keyboard')) return;
    if (ev.key === 'Escape' && active) {
      ev.preventDefault();
      finish(true);
      return;
    }
    const delta = arrows[ev.key];
    if (!delta && (ev.shiftKey || ![' ', 'Enter'].includes(ev.key))) return;
    ev.preventDefault();
    if (delta) {
      const step = ev.shiftKey ? 10 : 1;
      const nextX = Math.min(100, Math.max(0, x + step * delta[0]));
      const nextY = Math.min(100, Math.max(0, y + step * delta[1]));
      if (x === nextX && y === nextY) return;
      x = nextX;
      y = nextY;
    } else {
      if (ev.repeat || full()) return;
      if (active) return finish();
      begin('keyboard');
    }
    if (active) {
      const {points} = active.stroke;
      points.push([x / 100, y / 100]);
      if (pointCount + points.length >= maxPoints) return finish();
      drawStroke(canvas.getContext('2d'), active.stroke, Math.max(0, points.length - 2));
    }
    showCursor();
  };

  function extend(ev) {
    if (active?.id !== ev.pointerId) return;
    const {left, top, width, height} = canvas.getBoundingClientRect();
    const unit = n => +Math.min(1, Math.max(0, n)).toFixed(4);
    const {points} = active.stroke;
    const start = points.length;
    const batch = ev.getCoalescedEvents?.();
    for (const sample of batch?.length ? batch : [ev]) {
      if (points.length + pointCount >= maxPoints) break;
      const x = unit((sample.clientX - left) / width);
      const y = unit((sample.clientY - top) / height);
      const last = points.at(-1);
      if (last && Math.hypot((last[0] - x) * width, (last[1] - y) * height) < 1.5) continue;
      points.push([x, y]);
    }
    if (points.length > start) drawStroke(canvas.getContext('2d'), active.stroke, Math.max(0, start - 1));
  }
  canvas.onpointerdown = ev => {
    if (!ev.isPrimary || ev.button !== 0) return;
    if (active?.id === 'keyboard') finish();
    if (active || full()) return;
    canvas.focus({preventScroll: true});
    canvas.setPointerCapture(ev.pointerId);
    begin(ev.pointerId);
    extend(ev);
  };
  canvas.onpointermove = extend;
  canvas.onpointerup = ev => {
    if (active?.id !== ev.pointerId) return;
    extend(ev);
    finish();
  };
  canvas.onpointercancel = canvas.onlostpointercapture = ev => {
    if (active?.id !== ev.pointerId) return;
    finish(true);
  };

  function resize() {
    const side = Math.round(Math.max(560, board.clientWidth) * Math.min(window.devicePixelRatio || 1, 3));
    const scale = side / Math.max(width, height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    refresh();
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(board);
  return {
    get pending() { return active?.finished; },
    dispose() {
      observer.disconnect();
      board.remove();
    },
  };
}
