import assert from 'node:assert/strict';

export function playbackPlan(fps,mode) {
  assert.ok([30,60].includes(fps) && ['sample','full'].includes(mode));
  // Alternate forward and backward jumps. Spread the longer trial across
  // the timeline and across offsets within a four-second keyframe interval.
  const targets = mode==='sample'
    ? [7.8,301.25,598.9,1.1,299.8,596.4].map(t=>Math.round(t*fps))
    : Array.from({length:100},(_,i)=>1+((i*37)%100)*6*fps+((i*73)%(5*fps)));
  const windows = mode==='sample'
    ? [4,300,596].map(t=>({frame:t*fps,seconds:0.8}))
    : [{frame:0,seconds:600}];
  return {mode,fps,targets,windows};
}

const finite = n => Number.isFinite(n) && n>=0;
const rounded = n => +n.toFixed(3);

// Recheck completeness outside the page. Missing samples must never
// silently shrink the denominator or make a faster trial look valid.
export function summarize({mode,targets,windows,fps},seeks,plays) {
  assert.equal(seeks.length,targets.length);
  assert.equal(plays.length,windows.length);
  const times = seeks.map(({frame,ms,errorMs},i)=>{
    assert.ok(frame===targets[i] && finite(ms) && finite(errorMs) && errorMs<=0.5);
    return ms;
  });
  const sorted = times.toSorted((a,b)=>a-b);
  const n = sorted.length;
  const median = (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)])/2;
  const p95 = sorted[Math.ceil(n*0.95)-1];
  let total=0, dropped=0, seconds=0, wallMs=0;
  for (const [i,row] of plays.entries()) {
    const expected = windows[i].seconds;
    assert.ok(finite(row.seconds) && row.seconds>=expected-1/fps && row.seconds<=expected+1);
    assert.ok(Number.isSafeInteger(row.total) && row.total>0 && Math.abs(row.total-row.seconds*fps)<=4);
    assert.ok(Number.isSafeInteger(row.dropped) && row.dropped>=0 && row.dropped<=row.total);
    assert.ok(finite(row.wallMs) && row.wallMs>0 && Math.abs(row.wallMs-row.seconds*1000)<=1000);
    total += row.total;
    dropped += row.dropped;
    seconds += row.seconds;
    wallMs += row.wallMs;
  }
  return {
    seek:{count:n,medianMs:rounded(median),p95Ms:rounded(p95),samplesMs:times.map(rounded),
      maxErrorMs:rounded(Math.max(...seeks.map(row=>row.errorMs)))},
    playback:{total,dropped,droppedPercent:rounded(100*dropped/total),seconds:rounded(seconds),wallMs:rounded(wallMs)},
    withinBudget:mode==='full' ? p95<100 && dropped*100<total : null,
  };
}
