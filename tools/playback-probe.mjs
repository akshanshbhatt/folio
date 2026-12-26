// Playwright sends these functions to Review Desk. Each must run without
// module bindings. Only fixed messages and numeric measurements leave the page.
export async function seekFrame({frame,fps,width,height,path}, env=globalThis) {
  const {document,performance,setTimeout,clearTimeout}=env;
  const video=document.querySelector('video'), source=video?.currentSrc;
  const settled=()=>!document.hidden && video.currentSrc===source && !video.error &&
    video.paused && !video.seeking && video.readyState>=2 &&
    video.videoWidth===width && video.videoHeight===height;
  const events=new AbortController();
  let timer, callback, start, errorMs, reason='Seek interrupted';
  try {
    if (!source || new URL(source).searchParams.get('path')!==path || !settled()) throw Error();
    if (!video.requestVideoFrameCallback || !video.cancelVideoFrameCallback) throw Error();
    const end=await new Promise((resolve,reject)=>{
      const stop=()=>reject();
      const options={signal:events.signal};
      for (const event of ['error','emptied','loadstart','play']) video.addEventListener(event,stop,options);
      document.addEventListener('visibilitychange',stop,options);
      timer=setTimeout(()=>{reason='Seek timeout';stop();},10000);
      let sought=false;
      const finish=()=>{ if (sought && errorMs!==undefined) resolve(performance.now()); };
      video.addEventListener('seeked',()=>{sought=true;finish();},options);
      function presented(_,metadata) {
        callback=undefined;
        try {
          // Stale callbacks must not consume the one-shot subscription.
          // Do not restart the deadline when requesting another one.
          const error=Math.abs(metadata.mediaTime-frame/fps)*1000;
          if (!Number.isFinite(error)) return stop();
          if (error>0.5) {
            callback=video.requestVideoFrameCallback(presented);
            return;
          }
          errorMs=error;
          finish();
        } catch { stop(); }
      }
      callback=video.requestVideoFrameCallback(presented);
      start=performance.now();
      video.currentTime=frame/fps+0.0001;
    });
    if (!settled()) throw Error();
    // Read just one scan line after the timer stops, even on a 4K cut.
    const canvas=document.createElement('canvas');
    canvas.width=width;
    canvas.height=1;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(video,0,Math.floor(height/16),width,1,0,0,width,1);
    const pixels=ctx.getImageData(0,0,width,1).data;
    let ordinal=0;
    for (let i=0;i<8;i++) ordinal=2*ordinal+Number(pixels[Math.floor((i+0.5)*width/8)*4]>127);
    if (ordinal!==frame%(4*fps) || !(Math.abs(video.currentTime-frame/fps)<=0.0005)) {
      reason='Frame mismatch';
      throw Error();
    }
    return {ms:end-start,frame,errorMs};
  } catch {
    throw Error(reason);
  } finally {
    events.abort();
    clearTimeout(timer);
    if (callback!==undefined) video.cancelVideoFrameCallback(callback);
  }
}

export async function playWindow({fps,width,height,path,frame,seconds,checkpointSeconds}, env=globalThis) {
  const {document,performance,setTimeout,clearTimeout,setInterval,clearInterval}=env;
  const video=document.querySelector('video'), source=video?.currentSrc;
  const valid=()=>!document.hidden && video.currentSrc===source && !video.error && !video.seeking &&
    video.videoWidth===width && video.videoHeight===height && video.playbackRate===1;
  const events=new AbortController();
  let timer,poll,reason='Playback interrupted';
  try {
    if (!source || new URL(source).searchParams.get('path')!==path || !valid() ||
        !video.paused || video.readyState<2 || video.ended || !Number.isFinite(seconds) || seconds<=0) throw Error();
    if (!video.getVideoPlaybackQuality) {
      reason='Playback counters unavailable';
      throw Error();
    }
    function counters() {
      const {totalVideoFrames:total,droppedVideoFrames:dropped}=video.getVideoPlaybackQuality();
      if (!Number.isSafeInteger(total) || !Number.isSafeInteger(dropped) || dropped<0 || dropped>total) {
        reason='Playback counters incomplete';
        throw Error();
      }
      return {total,dropped};
    }
    const first=video.currentTime, before=counters();
    if (!(Math.abs(first-frame/fps)<=0.0005)) throw Error();
    const checkpoints=[];
    const start=performance.now();
    return await new Promise((resolve,reject)=>{
      const stop=()=>reject();
      const options={signal:events.signal};
      for (const event of ['error','emptied','loadstart','seeking','ratechange']) video.addEventListener(event,stop,options);
      document.addEventListener('visibilitychange',stop,options);
      let last=first, previous=before;
      // A wait before the first playing event is decoder startup.
      video.addEventListener('playing',()=>video.addEventListener('waiting',stop,options),
        {...options,once:true});
      function check() {
        try {
          if (!valid() || (video.paused && !video.ended)) return stop();
          const now=performance.now(), time=video.currentTime;
          const elapsed=time-first;
          if (!Number.isFinite(time) || time<last || Math.abs(now-start-elapsed*1000)>1000) return stop();
          last=time;
          const after=counters();
          if (after.total<previous.total || after.dropped<previous.dropped) {
            reason='Playback counters incomplete';
            return stop();
          }
          previous=after;
          if (checkpointSeconds) {
            const next=(checkpoints.length+1)*checkpointSeconds;
            if (next<seconds && elapsed>=next) {
              checkpoints.push({seconds:elapsed,wallMs:now-start,
                total:after.total-before.total,dropped:after.dropped-before.dropped});
              // Never block playback on optional host measurements.
              // A lost binding means fewer samples and a null renderer report.
              try { Promise.resolve(env.sampleRenderer?.()).catch(()=>{}); } catch {}
            }
            if (!video.ended) return;
          }
          if (!video.ended && elapsed<seconds) return;
          // A full pass can end at EOF a fraction of a frame before
          // the deadline due to the small offset inside a seek target.
          if (elapsed<seconds-1/fps) return stop();
          const total=after.total-before.total;
          const dropped=after.dropped-before.dropped;
          // totalVideoFrames already includes drops. A few frames may
          // cross a counter boundary while the browser updates its clock.
          if (total<=0 || dropped<0 || dropped>total || Math.abs(total-elapsed*fps)>4) {
            reason='Playback counters incomplete';
            return stop();
          }
          const result={total,dropped,seconds:elapsed,wallMs:now-start};
          if (checkpointSeconds) Object.assign(result,{ended:video.ended,checkpoints});
          resolve(result);
        } catch { stop(); }
      }
      video.addEventListener('ended',check,options);
      // A play request can clear paused before the queued pause event arrives.
      video.addEventListener('pause',()=>video.ended ? check() : stop(),options);
      timer=setTimeout(stop,seconds*1000+10000);
      poll=setInterval(check,25);
      video.play().catch(stop);
    });
  } catch {
    throw Error(reason);
  } finally {
    events.abort();
    clearTimeout(timer);
    clearInterval(poll);
    video?.pause();
  }
}
