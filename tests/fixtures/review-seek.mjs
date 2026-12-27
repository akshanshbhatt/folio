// Run in Review Desk. Wait for both the completed seek and the requested
// presented frame. Hash outside the timer, on the native proxy grid.
export async function seek(frame, {document,setTimeout,clearTimeout} = globalThis) {
  const player = document.querySelector('video');
  const source = player.currentSrc;
  const settled = () => player.paused && !player.seeking && !player.error && player.readyState>=2 &&
    player.currentSrc===source && player.videoWidth===960 && player.videoHeight===540;
  if (!source.includes('v1-stream') || !settled()) throw Error('Expected a paused proxy');
  if (!player.requestVideoFrameCallback) throw Error('Missing frame callbacks');
  let callback, timer, onSeeked, start, ms;
  try {
    const end = await new Promise((resolve,reject)=>{
      timer = setTimeout(()=>reject(Error('Proxy seek timed out')),10000);
      let sought=false, presented=false;
      function finish() {
        if (sought && presented) resolve(performance.now());
      }
      function onFrame(_,metadata) {
        callback = undefined;
        // A presentation queued before the seek can consume the first
        // one-shot callback. Keep the original deadline while waiting.
        if (Math.round(metadata.mediaTime*30)!==frame) {
          try { callback = player.requestVideoFrameCallback(onFrame); }
          catch (error) { reject(error); }
          return;
        }
        presented=true;
        finish();
      }
      onSeeked = ()=>{sought=true;finish();};
      player.addEventListener('seeked',onSeeked);
      callback = player.requestVideoFrameCallback(onFrame);
      start = performance.now();
      player.currentTime = frame/30+.0001;
    });
    ms = end-start;
  } finally {
    clearTimeout(timer);
    player.removeEventListener('seeked',onSeeked);
    if (callback!==undefined) player.cancelVideoFrameCallback(callback);
  }
  if (!settled()) throw Error('Proxy no longer settled');
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(player,0,0);
  const pixels = ctx.getImageData(0,0,960,540).data;
  let ordinal=0;
  for (let i=0;i<8;i++) ordinal=2*ordinal+Number(pixels[(60*960+60+120*i)*4]>127);
  if (ordinal!==frame) throw Error('Wrong decoded frame');
  const hash = await crypto.subtle.digest('SHA-256',pixels);
  const picture = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  return {ms,bytes:pixels.byteLength,picture,ordinal};
}
