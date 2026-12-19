// Draw timed captions directly on a Canvas 2D picture. Times use the final cut clock.
const defaults = {
  burnIn: true,
  followWords: true,
  soundDescriptions: true,
  fontFamily: 'sans-serif',
  weight: 600,
  fontSize: 0.043,
  leftInset: 0.065,
  rightInset: 0.16,
  bottomInset: 0.175,
  foreground: '#dddddd',
  accent: '#ffffff',
  panel: 'rgba(20,20,20,0.86)'
};

function splitLines(lines, widths, gap, limit) {
  const measure = indexes => indexes.reduce((sum, i) => sum + widths[i], 0) + gap * (indexes.length - 1);
  if (lines.every(row => measure(row) <= limit)) return lines;
  if (lines.length > 1) return null;
  const row = lines[0];
  let result = null, imbalance = Infinity;
  for (let i = 1; i < row.length; i++) {
    const left = row.slice(0, i), right = row.slice(i);
    const a = measure(left), b = measure(right);
    if (a <= limit && b <= limit && Math.abs(a - b) < imbalance) {
      result = [left, right];
      imbalance = Math.abs(a - b);
    }
  }
  return result;
}

function measureCue(ctx, cue, style, width, height) {
  const left = width * style.leftInset;
  const right = width * (1 - style.rightInset);
  const center = (left + right) / 2;
  const bottom = height * (1 - style.bottomInset);
  const base = width * style.fontSize * (cue.kind === 'sound' ? 0.90 : 1);
  let size = base;
  while (size >= base * 0.80) {
    const font = style.weight + ' ' + size + 'px ' + style.fontFamily;
    ctx.font = font;
    const widths = cue.tokens.map(token => ctx.measureText(token).width);
    const gap = ctx.measureText(' ').width;
    const paddingX = size * 0.52, paddingY = size * 0.29;
    const rows = splitLines(cue.lines, widths, gap, right - left - 2 * paddingX);
    if (rows) {
      const step = size * 1.26;
      const rowWidths = rows.map(row => row.reduce((total, i) => total + widths[i], 0) + gap * (row.length - 1));
      const blockWidth = Math.max(...rowWidths) + 2 * paddingX;
      const blockHeight = size + step * (rows.length - 1) + 2 * paddingY;
      const top = bottom - blockHeight;
      const tokens = [];
      for (const [j, row] of rows.entries()) {
        let x = center - rowWidths[j] / 2;
        const baseline = top + paddingY + size * 0.80 + j * step;
        for (const i of row) {
          tokens[i] = { x, baseline, width: widths[i] };
          x += widths[i] + gap;
        }
      }
      return { x: center - blockWidth / 2, y: top, w: blockWidth, h: blockHeight, size, font, tokens };
    }
    size -= base * 0.035;
  }
  throw Error('Split this caption into shorter cues to fit the picture: ' + cue.text);
}

function prepareCue(cue, previousEnd) {
  if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < previousEnd || cue.end <= cue.start)
    throw Error('Caption intervals must be positive, ordered, and disjoint');
  const lines = cue.text.trim().split(/\r?\n/).map(line => line.trim().split(/\s+/));
  if (lines.length > 2 || lines.some(line => !line[0])) throw Error('Supply one or two nonempty caption lines');
  const tokens = lines.flat();
  let count = 0;
  const indexes = lines.map(row => row.map(() => count++));
  if (cue.words) {
    if (cue.words.length !== tokens.length) throw Error('One timing is required for each displayed word: ' + cue.text);
    let last = cue.start;
    for (const word of cue.words) {
      if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < last ||
          word.end < word.start || word.end > cue.end + 1e-6)
        throw Error('Overlapping or out-of-cue word timing: ' + cue.text);
      last = word.end;
    }
  }
  return { ...cue, lines: indexes, tokens };
}

/**
 * Create a vector lower-caption painter. Cues are sorted {start,end,text,words?,kind?}.
 * A word is {start,end} in absolute seconds; a sound description has kind='sound'.
 * The font size is relative to width. Insets are fractions of their respective axes.
 */
export function makeWordCaptionPainter(cues, options = {}) {
  const style = { ...defaults, ...options };
  if (![style.leftInset, style.rightInset, style.bottomInset].every(v => Number.isFinite(v) && v >= 0 && v < 1) ||
      style.leftInset + style.rightInset >= 1 || !(style.fontSize > 0 && style.fontSize < 1))
    throw Error('Invalid caption inset or relative font size');
  const timeline = cues.map((cue, i) => prepareCue(cue, i ? cues[i - 1].end : 0));
  const contexts = new WeakMap();
  return function drawCaption(ctx, time, width, height) {
    if (!style.burnIn || !timeline.length) return null;
    // Binary lookup also permits out-of-order scrubbing and isolated frame renders.
    let low = 0, high = timeline.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (timeline[mid].start <= time) low = mid + 1;
      else high = mid;
    }
    const i = low - 1, cue = timeline[i];
    if (!cue || time >= cue.end || (cue.kind === 'sound' && !style.soundDescriptions)) return null;
    ctx.save();
    try {
      let cache = contexts.get(ctx);
      if (!cache || cache.width !== width || cache.height !== height) {
        cache = { layouts: new Map(), width, height };
        contexts.set(ctx, cache);
      }
      if (!cache.layouts.has(i)) cache.layouts.set(i, measureCue(ctx, cue, style, width, height));
      const box = cache.layouts.get(i);
      ctx.font = box.font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = style.panel;
      ctx.beginPath();
      ctx.roundRect(box.x, box.y, box.w, box.h, box.size * 0.36);
      ctx.fill();
      const active = style.followWords && cue.words ? cue.words.findIndex(w => time >= w.start && time < w.end) : -1;
      for (const [j, token] of cue.tokens.entries()) {
        const { x, baseline, width: wordWidth } = box.tokens[j];
        ctx.fillStyle = j === active ? style.accent : style.foreground;
        ctx.fillText(token, x, baseline);
        if (j === active) {
          // Both colour and a small underline carry the word cue without moving the type.
          ctx.fillRect(x, baseline + box.size * 0.19, wordWidth, Math.max(1, box.size * 0.058));
        }
      }
      return { cueIndex: i, activeWord: active, bounds: [box.x, box.y, box.w, box.h] };
    } finally {
      ctx.restore();
    }
  };
}
