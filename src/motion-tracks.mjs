// Compile authored time once. Every sample depends on absolute seconds alone.
import {progress, clamp} from './motion.mjs';
import {resolveActions} from './cues.mjs';

export function requireMotion(test, message) {
  if (!test) throw new Error(message);
}

export function finite(value, field) {
  requireMotion(Number.isFinite(value), field + ' must be a finite number');
  return value;
}

export function object(value, field) {
  requireMotion(value && typeof value === 'object' && !Array.isArray(value), field + ' must be an object');
  return value;
}

export function keys(value, allowed, field) {
  object(value, field);
  for (const key of Object.keys(value)) requireMotion(allowed.includes(key), field + ': unknown property ' + key);
}

export function compileCues(scene, timing) {
  const cues = new Map();
  const actions = [];
  for (const [name, cue] of Object.entries(object(scene.cues ?? {}, 'cues'))) {
    requireMotion(name.length > 0, 'A cue needs a name');
    if (typeof cue === 'number') {
      cues.set(name, finite(cue, name));
      continue;
    }
    keys(cue, ['quote', 'mark', 'offset', 'edge', 'occurrence'], name);
    requireMotion((typeof cue.quote === 'string') !== (typeof cue.mark === 'string'), name + ' needs one quote or mark');
    requireMotion(['start', 'end'].includes(cue.edge ?? 'start'), name + ': choose start or end');
    requireMotion(cue.occurrence === undefined || (cue.quote && Number.isInteger(cue.occurrence) && cue.occurrence > 0), name + ': invalid occurrence');
    if (cue.offset !== undefined) finite(cue.offset, name + '.offset');
    requireMotion(timing && (!cue.quote || typeof scene.narration === 'string'), name + ': measured timing and quote narration required');
    actions.push({id:name, at:cue, duration:0});
  }
  if (actions.length) {
    const shot = {id:'motion', voice:scene.narration ?? '', actions};
    // Motion accepts an endpoint key exactly at duration, for a following cut or loop.
    const resolved = resolveActions(shot, timing, {lead:0, fps:120, frames:Math.ceil(scene.duration * 120) + 1});
    for (const action of resolved) cues.set(action.id, action.start);
  }
  for (const [id, value] of cues) requireMotion(Number.isFinite(value) && value >= 0 && value <= scene.duration, 'Cue outside scene: ' + id);
  return cues;
}

export function timeValue(at, cues, field) {
  if (typeof at === 'number') return finite(at, field);
  keys(at, ['cue', 'offset'], field);
  requireMotion(cues.has(at.cue), field + ': unknown cue ' + at.cue);
  return cues.get(at.cue) + finite(at.offset ?? 0, field + '.offset');
}

function spring(fraction, seconds, frequency, damping) {
  const t = fraction * seconds * 2 * Math.PI * frequency;
  let residual;
  if (Math.abs(damping - 1) < .00001) residual = Math.exp(-t) * (1 + t);
  else if (damping < 1) {
    const w = Math.sqrt(1 - damping * damping);
    residual = Math.exp(-damping * t) * (Math.cos(w * t) + damping / w * Math.sin(w * t));
  } else {
    const w = Math.sqrt(damping * damping - 1);
    const a = -1 / (damping + w), b = -damping - w;
    residual = (a * Math.exp(b * t) - b * Math.exp(a * t)) / (a - b);
  }
  // A finite directed interval must land exactly, with zero speed and acceleration.
  const tail = progress(clamp((fraction - .8) / .2), 'smoother');
  return 1 - residual * (1 - tail);
}

function easing(spec, field) {
  if (typeof spec === 'string') {
    requireMotion(['linear', 'smooth', 'smoother', 'out-cubic', 'hold'].includes(spec), field + ': unsupported ease ' + spec);
    return spec === 'hold' ? () => 0 : t => progress(t, spec);
  }
  if (Array.isArray(spec)) {
    requireMotion(spec.length === 4 && spec.every(Number.isFinite) && [spec[0], spec[2]].every(x => x >= 0 && x <= 1), field + ': invalid cubic Bezier');
    return t => progress(t, spec);
  }
  keys(spec, ['type', 'frequency', 'damping'], field);
  requireMotion(spec.type === 'spring', field + ': expected spring');
  const frequency = finite(spec.frequency ?? 2.5, field), damping = finite(spec.damping ?? .7, field);
  requireMotion(frequency > 0 && damping >= 0, field + ': spring needs positive frequency and nonnegative damping ratio');
  return (t, seconds) => spring(t, seconds, frequency, damping);
}

export function track(spec, cues, duration, field, {log = false, min = -Infinity, max = Infinity} = {}) {
  function value(raw) {
    const n = finite(raw, field);
    requireMotion(n >= min && n <= max && (!log || n > 0), field + ': value outside allowable range');
    return n;
  }
  if (!Array.isArray(spec)) {
    const n = value(spec);
    return () => n;
  }
  requireMotion(spec.length > 0, field + ': empty keyframes');
  const points = spec.map(k => {
    keys(k, ['at', 'value', 'ease'], field);
    const t = timeValue(k.at, cues, field);
    requireMotion(t >= 0 && t <= duration, field + ': keyframe outside duration');
    return {t, n:value(k.value), curve:easing(k.ease ?? 'smoother', field)};
  });
  for (let i = 1; i < points.length; i++) requireMotion(points[i].t > points[i - 1].t, field + ': keys must increase strictly after resolving cues');
  return t => {
    if (t <= points[0].t) return points[0].n;
    if (t >= points.at(-1).t) return points.at(-1).n;
    let low = 0, high = points.length - 1;
    while (high - low > 1) {
      const mid = (low + high) >>> 1;
      if (points[mid].t <= t) low = mid;
      else high = mid;
    }
    const a = points[low], b = points[high], span = b.t - a.t;
    const p = b.curve((t - a.t) / span, span);
    const result = log ? Math.exp(Math.log(a.n) + p * (Math.log(b.n) - Math.log(a.n))) : a.n + (b.n - a.n) * p;
    return Math.max(min, Math.min(max, result));
  };
}
