// Flatten each cubic once in design space. Arc-length lookup keeps timing
// independent of the distance between authored knots and of output cadence.
import {keys, requireMotion as need, track} from './motion-tracks.mjs';

const midpoint = (a,b) => [(a[0] + b[0]) / 2,(a[1] + b[1]) / 2];
const distance = (a,b) => Math.hypot(a[0] - b[0],a[1] - b[1]);

export function motionGuide(spec, cues, duration) {
  keys(spec,['points','curve','progress','orient'],'follow');
  const {points,curve = 'polyline',orient = false} = spec;
  need(['polyline','cubic'].includes(curve) && typeof orient === 'boolean','Invalid movement guide');
  need(Array.isArray(points) && points.length >= 2 && points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)),'follow.points needs [x,y] pairs');
  if (curve === 'cubic') need(points.length >= 4 && (points.length - 1) % 3 === 0,'Cubic guide needs an initial point then three points per segment');
  const read = track(spec.progress,cues,duration,'follow.progress',{min:0,max:1});
  const spans = [];
  let total = 0;
  function add(a,b,controls,u0,u1) {
    const length = distance(a,b);
    if (length === 0) return;
    spans.push({a,b,start:total,length,controls,u0,u1});
    total += length;
  }
  function flatten(a,b,c,d,controls,u0,u1,depth) {
    const chord = distance(a,d), polygon = distance(a,b) + distance(b,c) + distance(c,d);
    // Check transverse deviation as well as arc-length error for long shallow arcs.
    const offChord = p => chord ? Math.abs((d[0]-a[0])*(a[1]-p[1]) - (a[0]-p[0])*(d[1]-a[1])) / chord : distance(a,p);
    if (depth >= 16 || (polygon - chord <= .02 && Math.max(offChord(b),offChord(c)) <= .1)) {
      add(a,d,controls,u0,u1);
      return;
    }
    const ab = midpoint(a,b), bc = midpoint(b,c), cd = midpoint(c,d);
    const abc = midpoint(ab,bc), bcd = midpoint(bc,cd), center = midpoint(abc,bcd), mid = (u0 + u1) / 2;
    flatten(a,ab,abc,center,controls,u0,mid,depth + 1);
    flatten(center,bcd,cd,d,controls,mid,u1,depth + 1);
  }
  if (curve === 'polyline') {
    for (let i = 1; i < points.length; i++) add(points[i-1],points[i],null,0,1);
  } else {
    for (let i = 0; i < points.length - 1; i += 3) {
      const controls = points.slice(i,i+4);
      flatten(...controls,controls,0,1,0);
    }
  }
  need(total > 0,'Movement guide has no length');
  return time => {
    const at = read(time) * total;
    let lo = 0, hi = spans.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2), span = spans[mid];
      if (span.start + span.length < at) lo = mid + 1;
      else hi = mid;
    }
    const {a,b,start,length,controls,u0,u1} = spans[lo], f = (at - start) / length;
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const x = a[0] + dx * f, y = a[1] + dy * f;
    if (orient && controls) {
      const u = u0 + f * (u1 - u0), v = 1 - u;
      const [p,q,r,s] = controls;
      const tangent = i => v*v*(q[i]-p[i]) + 2*v*u*(r[i]-q[i]) + u*u*(s[i]-r[i]);
      const tx = tangent(0), ty = tangent(1);
      if (tx || ty) {dx = tx; dy = ty;}
    }
    return {x,y,angle:orient ? Math.atan2(dy,dx) : 0};
  };
}
