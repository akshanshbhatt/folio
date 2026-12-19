// Shape coordinates are fractions of the picture. Hit testing shares the
// paths used for painting, including the closing edge of a freeform region.
function geometry(sh, w, h) {
  const path = new Path2D();
  const scale = window.devicePixelRatio || 1;
  const radius = Math.max(11 * scale, w * 0.013);
  let head;
  if (sh.type === 'pin') {
    path.arc(sh.x * w, sh.y * h, radius, 0, Math.PI * 2);
  } else if (sh.type === 'rect') {
    path.rect(sh.x * w, sh.y * h, sh.w * w, sh.h * h);
  } else if (sh.type === 'arrow') {
    const x = sh.x2 * w, y = sh.y2 * h;
    path.moveTo(sh.x1 * w, sh.y1 * h);
    path.lineTo(x, y);
    const angle = Math.atan2(y - sh.y1 * h, x - sh.x1 * w);
    const length = Math.max(14 * scale, w * 0.017);
    head = new Path2D();
    head.moveTo(x, y);
    for (const a of [angle - 0.45, angle + 0.45]) {
      head.lineTo(x - length * Math.cos(a), y - length * Math.sin(a));
    }
    head.closePath();
  } else if (sh.points?.length) {
    const [[x, y]] = sh.points;
    path.moveTo(x * w, y * h);
    for (const [u, v] of sh.points) path.lineTo(u * w, v * h);
    if (sh.type === 'lasso') path.closePath();
  }
  return {path, head, scale, radius, filled: ['lasso', 'rect', 'pin'].includes(sh.type)};
}

export function containsPoint(ctx, sh, x, y) {
  const {width, height} = ctx.canvas;
  const {path, head, filled, scale} = geometry(sh, width, height);
  const px = x * width, py = y * height;
  if (filled && ctx.isPointInPath(path, px, py, 'evenodd')) return true;
  if (head && ctx.isPointInPath(head, px, py)) return true;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(width * 0.0036, 12 * scale);
  const hit = ctx.isPointInStroke(path, px, py);
  ctx.restore();
  return hit;
}

function bounds(sh) {
  const points = sh.points || (sh.type === 'arrow'
    ? [[sh.x1, sh.y1], [sh.x2, sh.y2]]
    : [[sh.x, sh.y], [sh.x + (sh.w || 0), sh.y + (sh.h || 0)]]);
  let left = 1, right = 0, top = 1, bottom = 0;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return {left, right, top, bottom};
}

export function translateMark(sh, dx, dy) {
  const {left, right, top, bottom} = bounds(sh);
  // Clamp the translation as a whole. Clamping vertices separately distorts
  // a lasso when the user drags it against the edge of the picture.
  dx = Math.max(-left, Math.min(1 - right, dx));
  dy = Math.max(-top, Math.min(1 - bottom, dy));
  const x = n => +(n + dx).toFixed(4);
  const y = n => +(n + dy).toFixed(4);
  if (sh.points) return {...sh, points: sh.points.map(([u, v]) => [x(u), y(v)])};
  if (sh.type === 'arrow') return {...sh, x1: x(sh.x1), y1: y(sh.y1), x2: x(sh.x2), y2: y(sh.y2)};
  return {...sh, x: x(sh.x), y: y(sh.y)};
}

export function paintMark(ctx, sh, badge, alpha, selected) {
  const {width: w, height: h} = ctx.canvas;
  const {path, head, filled, scale, radius} = geometry(sh, w, h);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineWidth = Math.max(2.5 * scale, w * 0.0036);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = sh.color || '#EC6749';
  if (sh.type === 'pin') {
    ctx.fill(path);
    ctx.lineWidth = 2.5 * scale;
    ctx.strokeStyle = ctx.fillStyle = '#fff';
    ctx.stroke(path);
    ctx.font = '700 ' + Math.round(radius * 1.1) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, sh.x * w, sh.y * h + 0.5);
  } else {
    if (filled) {
      ctx.globalAlpha = alpha * 0.16;
      ctx.fill(path, 'evenodd');
      ctx.globalAlpha = alpha;
    }
    ctx.stroke(path);
    if (head) ctx.fill(head);
  }

  // Selection feedback is local to the player. It never enters an export.
  if (selected) {
    const {left, top, right, bottom} = bounds(sh);
    const pad = 4 * scale + (sh.type === 'pin' ? radius : 0);
    const rect = [left * w - pad, top * h - pad, (right - left) * w + 2 * pad, (bottom - top) * h + 2 * pad];
    ctx.lineWidth = 1.5 * scale;
    ctx.strokeStyle = '#10232a';
    ctx.strokeRect(...rect);
    ctx.strokeStyle = '#80faff';
    ctx.setLineDash([5 * scale, 4 * scale]);
    ctx.strokeRect(...rect);
  }
  ctx.restore();
}
