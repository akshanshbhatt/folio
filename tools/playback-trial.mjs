import assert from 'node:assert/strict';

export function trialScope(mode) {
  assert.ok(['sample','sustained','full'].includes(mode));
  return mode==='sustained'
    ? {rates:[60],includeProxy:false,passes:['cold']}
    : {rates:[30,60],includeProxy:true,passes:['cold','warm']};
}

export function playbackPlan(fps,mode) {
  assert.ok(trialScope(mode).rates.includes(fps));
  // Alternate forward and backward jumps. Spread the longer trial across
  // the timeline and across offsets within a four-second keyframe interval.
  const targets = mode==='sample'
    ? [7.8,301.25,598.9,1.1,299.8,596.4].map(t=>Math.round(t*fps))
    : Array.from({length:100},(_,i)=>1+((i*37)%100)*6*fps+((i*73)%(5*fps)));
  const windows = mode==='sample'
    ? [4,300,596].map(t=>({frame:t*fps,seconds:0.8}))
    : [{frame:0,seconds:600}];
  return {mode,fps,targets,windows,checkpointSeconds:mode==='sample'?null:60};
}

const finite = n => Number.isFinite(n) && n>=0;
const rounded = n => +n.toFixed(3);

// A missing or unresponsive DevTools session only invalidates CPU and heap
// evidence. Keep that deadline independent from the media clock.
export async function rendererSampler(session,timeoutMs=2000) {
  async function command(name) {
    let timer;
    try {
      return await Promise.race([session.send(name),new Promise(resolve=>{
        timer=setTimeout(()=>resolve(null),timeoutMs);
      })]);
    } catch { return null; }
    finally { clearTimeout(timer); }
  }
  if (!session || !await command('Performance.enable')) return async()=>null;
  return async()=>{
    const {metrics}=await command('Performance.getMetrics') ?? {};
    if (!Array.isArray(metrics)) return null;
    const get=name=>metrics.find(m=>m?.name===name)?.value;
    const cpu=get('ThreadTime'), heap=get('JSHeapUsedSize');
    return finite(cpu) && finite(heap) ? {cpu,heap} : null;
  };
}

export function rendererSummary(windows,expected) {
  let cpu=0, heap=0;
  for (const readings of windows) {
    if (readings.length!==expected) return null;
    for (const [i,row] of readings.entries()) {
      if (!finite(row?.heap) || !finite(row?.cpu) || (i && row.cpu<readings[i-1].cpu)) return null;
      heap=Math.max(heap,row.heap);
    }
    cpu+=readings.at(-1).cpu-readings[0].cpu;
  }
  return {threadCpuMs:rounded(cpu*1000),maxSampledJsHeapBytes:heap};
}

function checkReading(row,expected,fps) {
  assert.ok(finite(row.seconds) && row.seconds>=expected-1/fps && row.seconds<=expected+1);
  assert.ok(Number.isSafeInteger(row.total) && row.total>0 && Math.abs(row.total-row.seconds*fps)<=4);
  assert.ok(Number.isSafeInteger(row.dropped) && row.dropped>=0 && row.dropped<=row.total);
  assert.ok(finite(row.wallMs) && row.wallMs>0 && Math.abs(row.wallMs-row.seconds*1000)<=1000);
}

function playbackCounts(total,dropped,seconds,wallMs) {
  return {total,dropped,droppedPercent:rounded(100*dropped/total),seconds:rounded(seconds),wallMs:rounded(wallMs)};
}

// Cumulative snapshots share one clock and one counter baseline. Subtract
// adjacent readings only after verifying coverage through the last frame.
function perMinute(row,seconds,fps,step) {
  assert.equal(row.ended,true);
  // Only the seek offset and a final 48 kHz AAC packet can move EOF.
  // Never extend the video denominator to cover encoder padding.
  assert.ok(row.seconds>=seconds-0.0005 && row.seconds<=seconds+1024/48000);
  assert.ok(Math.abs(row.total-seconds*fps)<=4);
  assert.equal(row.checkpoints.length,seconds/step-1);
  let previous={seconds:0,wallMs:0,total:0,dropped:0};
  return [...row.checkpoints,row].map((reading,i)=>{
    checkReading(reading,(i+1)*step,fps);
    const total=reading.total-previous.total, dropped=reading.dropped-previous.dropped;
    assert.ok(total>0 && dropped>=0 && dropped<=total);
    const counts=playbackCounts(total,dropped,reading.seconds-previous.seconds,reading.wallMs-previous.wallMs);
    previous=reading;
    return {minute:i+1,...counts};
  });
}

// Recheck completeness outside the page. Missing samples must never
// silently shrink the denominator or make a faster trial look valid.
export function summarize({mode,targets,windows,fps,checkpointSeconds},seeks,plays) {
  assert.equal(seeks.length,targets.length);
  assert.equal(plays.length,windows.length);
  const times = Array.from(seeks,({frame,ms,errorMs},i)=>{
    assert.ok(frame===targets[i] && finite(ms) && finite(errorMs) && errorMs<=0.5);
    return ms;
  });
  const sorted = times.toSorted((a,b)=>a-b);
  const n = sorted.length;
  const median = (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)])/2;
  const p95 = sorted[Math.ceil(n*0.95)-1];
  let total=0, dropped=0, seconds=0, wallMs=0;
  for (const [i,row] of plays.entries()) {
    checkReading(row,windows[i].seconds,fps);
    total += row.total;
    dropped += row.dropped;
    seconds += row.seconds;
    wallMs += row.wallMs;
  }
  const seek={count:n,medianMs:rounded(median),p95Ms:rounded(p95),samplesMs:times.map(rounded),
    maxErrorMs:rounded(Math.max(...seeks.map(row=>row.errorMs))),withinBudget:mode==='sample'?null:p95<100};
  const playback=playbackCounts(total,dropped,seconds,wallMs);
  playback.withinBudget=mode==='sample'?null:dropped*100<total;
  if (checkpointSeconds) playback.minutes=perMinute(plays[0],windows[0].seconds,fps,checkpointSeconds);
  return {seek,playback,withinBudget:seek.withinBudget && playback.withinBudget};
}
