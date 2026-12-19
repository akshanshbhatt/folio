// Pointer capture keeps a drag on the grip even over links and buttons.
// Keep the original waiting order for each possible destination. The server
// checks the two affected groups together before changing priority or position.
export function queueDrag(list, bands, levels, send, notice) {
  let drag, groups;

  function clearMark() {
    if (drag.target) delete drag.target.dataset.drop;
    if (drag.band) delete drag.band.dataset.receiving;
    drag.target = drag.band = null;
  }

  function cancel() {
    if (!drag) return;
    clearMark();
    const {controller, frame, pointer, row, preview} = drag;
    drag = null;
    controller.abort();
    cancelAnimationFrame(frame);
    if (list.hasPointerCapture(pointer)) list.releasePointerCapture(pointer);
    preview?.remove();
    row.classList.remove('queue-source');
    list.classList.remove('dragging');
    bands.classList.remove('dragging');
  }

  function changed(level) {
    const current = groups[level], original = drag.groups[level];
    return current.length !== original.length || current.some((id,i) => id !== original[i]);
  }

  function stale() {
    cancel();
    notice('Queue changed during the drag. Check the order and try again.');
  }

  function reconcile(current, disabled) {
    groups = current;
    if (!drag) return;
    if (disabled) return cancel();
    if (changed(drag.fromPriority) || (drag.band && changed(drag.band.dataset.level))) return stale();
    if (drag.preview) mark();
  }

  function destination() {
    const {x, y, row, fromPriority, index} = drag;
    const target = document.elementFromPoint(x,y)?.closest('li,[data-level]');
    if (!target || (target.parentElement !== list && target.parentElement !== bands)) return;
    const level = target.dataset.level || target.dataset.priority;
    if (changed(level)) return stale();
    const order = drag.groups[level];
    let slot = order.length, side = 'end';
    if (target.parentElement === list) {
      const i = order.indexOf(target.dataset.jobId);
      if (i < 0 || target === row) return;
      const rect = target.getBoundingClientRect();
      const distance = y - (rect.top + rect.height / 2);
      const after = Math.abs(distance) < 1 ? target.offsetTop > row.offsetTop : distance > 0;
      slot = after ? i + 1 : i;
      side = after ? 'after' : 'before';
    }
    if (level === fromPriority && (slot === index || slot === index + 1)) return;
    return {target, side, level, before:order[slot] ?? null};
  }

  function mark() {
    clearMark();
    const place = destination();
    if (!drag) return; // A newly hovered group changed during the gesture.
    const {fromPriority, preview, caption} = drag;
    preview.classList.toggle('blocked', !place);
    if (!place) {
      caption.textContent = 'Release to cancel';
      return;
    }
    const {target, side, level, before} = place;
    drag.target = target;
    target.dataset.drop = side;
    drag.band = bands.querySelector(`[data-level="${level}"]`);
    drag.band.dataset.receiving = '';
    caption.textContent = level === fromPriority ? levels[level] + ' priority'
      : levels[fromPriority] + ' → ' + levels[level];
    return level === fromPriority ? {before} : {before, toPriority:level, targetOrder:drag.groups[level]};
  }

  // Holding near either edge reaches offscreen rows on touch devices too.
  function scroll() {
    const {x,y} = drag;
    drag.frame = 0;
    const rect = list.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < 0 || y > innerHeight) return;
    const edge = Math.min(64,innerHeight / 6);
    const amount = Math.max(0,y - innerHeight + edge) - Math.max(0,edge - y);
    if (!amount || (amount > 0 ? rect.bottom <= innerHeight : bands.getBoundingClientRect().top >= 8)) return;
    const previous = scrollY;
    window.scrollBy(0, Math.sign(amount) * Math.ceil(Math.abs(amount) / 4));
    if (scrollY !== previous) drag.frame = requestAnimationFrame(scroll);
  }

  function move(event) {
    if (event.pointerId !== drag.pointer) return;
    const {clientX:x, clientY:y} = event;
    if (!drag.preview) {
      if (Math.hypot(x - drag.x, y - drag.y) < 5) return;
      const preview = drag.preview = document.createElement('div');
      preview.className = 'queue-preview';
      preview.setAttribute('aria-hidden','true');
      const info = drag.row.querySelector('.queue-info');
      const name = document.createElement('strong');
      name.textContent = info.querySelector('a').textContent;
      drag.caption = document.createElement('span');
      preview.append(name, info.querySelector('div').textContent, drag.caption);
      document.body.append(preview);
      list.classList.add('dragging');
      bands.classList.add('dragging');
      drag.row.classList.add('queue-source');
    }
    drag.x = x;
    drag.y = y;
    mark();
    if (!drag) return;
    const {preview} = drag;
    const left = Math.min(x + 14, innerWidth - preview.offsetWidth - 10);
    const top = y > preview.offsetHeight + 48 ? y - preview.offsetHeight - 40 : y + 40;
    preview.style.transform = `translate(${Math.max(10,left)}px,${top}px)`;
    if (!drag.frame) drag.frame = requestAnimationFrame(scroll);
  }

  function drop(event) {
    if (event.pointerId !== drag.pointer) return;
    const {row, order, fromPriority, preview} = drag;
    drag.x = event.clientX;
    drag.y = event.clientY;
    const place = preview && mark();
    cancel();
    if (place) send({action:'job-control', control:'reorder', id:row.dataset.jobId,
      video:row.dataset.video, fromPriority, order, ...place});
  }

  list.onpointerdown = event => {
    const grip = event.target.closest('.queue-grip[data-enabled]');
    if (!grip || drag || !event.isPrimary || event.button !== 0) return;
    const row = grip.closest('li');
    const fromPriority = row.dataset.priority;
    const order = groups[fromPriority];
    const index = order.indexOf(row.dataset.jobId);
    if (index < 0) return;
    event.preventDefault();
    list.setPointerCapture(event.pointerId);
    const controller = new AbortController();
    const {signal} = controller;
    drag = {row, groups, order, index, fromPriority, controller, pointer:event.pointerId, x:event.clientX, y:event.clientY};
    list.addEventListener('pointermove', move, {signal});
    list.addEventListener('pointerup', drop, {signal});
    for (const type of ['pointercancel','lostpointercapture']) {
      list.addEventListener(type, e => { if (e.pointerId === drag.pointer) cancel(); }, {signal});
    }
    window.addEventListener('blur', cancel, {signal});
    window.addEventListener('pagehide', cancel, {signal});
    window.addEventListener('resize', cancel, {signal});
    // With a trackpad the list can move under a stationary pointer.
    window.addEventListener('scroll', () => { if (drag.preview) mark(); }, {signal,passive:true});
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }, {signal,capture:true});
  };
  return {reconcile, dispose() { cancel(); list.onpointerdown = null; }};
}
