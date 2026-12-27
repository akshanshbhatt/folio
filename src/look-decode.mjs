import {createCanvas} from '@napi-rs/canvas';
import {ffmpegPipe} from './ffmpeg-pipe.mjs';
import {checkPlateClock} from './skill-video-check.mjs';

// Compare the same field of view across each cut. A moving cue can end far
// from where it started. Keep decoded pixels at 1:1, with captions outside.
function contactSheet({width,height,fps},first,last) {
  const w = 376, h = 176;
  const canvas = createCanvas(812,530);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0c2026';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = '#fff9eb';
  ctx.font = 'bold 23px sans-serif';
  ctx.fillText('Workshop callout',22,38);
  ctx.fillStyle = '#bdd0cf';
  ctx.textAlign = 'right';
  ctx.font = '16px sans-serif';
  ctx.fillText(width+' × '+height+'   /   '+fps+' fps',790,37);
  function origin(start,end,size,limit) {
    return Math.max(0,Math.min(limit-size,Math.floor((start+end-size)/2)));
  }
  return {canvas,draw(rgb,frame,index) {
    const {marker,box} = index<2 ? first : last;
    const left = origin(Math.min(marker[0],box[0]),Math.max(marker[2],box[2]),w,width);
    const top = origin(Math.min(marker[1],box[1]),Math.max(marker[3],box[3]),h,height);
    const x = 22+(index%2)*(w+16), y = 96+Math.floor(index/2)*(h+60);
    const image = ctx.createImageData(w,h);
    for (let row=0; row<h; row++) {
      let src = 3*((top+row)*width+left), dest = 4*row*w;
      for (let col=0; col<w; col++) {
        image.data[dest++] = rgb[src++];
        image.data[dest++] = rgb[src++];
        image.data[dest++] = rgb[src++];
        image.data[dest++] = 255;
      }
    }
    ctx.putImageData(image,x,y);
    ctx.fillStyle = index===1 || index===2 ? '#ffc56d' : '#bdd0cf';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Frame '+frame,x,y-12);
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(['Before','First visible','Last visible','After'][index],x+w,y-12);
  }};
}

export async function decodeLookPlate(file,plan,{env,signal,inspect}) {
  const {width,height,fps,frames} = plan;
  const cue = plan.placements[0].frames, first = cue[0], last = cue.at(-1);
  const targets = [first.frame-1,first.frame,last.frame,last.frame+1];
  if (![width,height,fps,frames].every(Number.isSafeInteger) || Math.min(width,height)!==1080 ||
      Math.max(width,height)!==1920 || fps<1 || fps>60 || frames>60 ||
      targets[0]<0 || targets[3]>=frames) throw Error('Check the Workshop plate and cue boundaries.');
  const checkpoint = () => signal?.throwIfAborted();
  let decoder, checking;
  try {
    checkpoint();
    checkPlateClock(file,plan,env,{squarePixels:true});
    const {canvas,draw} = contactSheet(plan,first,last);
    const boundaries = [], rgb = Buffer.alloc(width*height*3);
    let filled = 0, frame = 0;
    checkpoint();
    decoder = ffmpegPipe(['-nostdin','-v','error','-xerror','-threads','2','-filter_threads','1','-i',file,
      '-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],
    'decoder',{env,checkpoint,pipeTimeoutMs:15000});
    // One frame buffer regardless of shot length. The inspector consumes it
    // synchronously. Preserve only the four crops and their observations.
    await decoder.wait(async () => {
      for await (const chunk of decoder.stream) {
        for (let start=0; start<chunk.length;) {
          if (frame>=frames) throw Error();
          const n = chunk.copy(rgb,filled,start);
          filled += n;
          start += n;
          if (filled<rgb.length) continue;
          checkpoint();
          checking = frame;
          const result = inspect(rgb,plan,frame);
          checkpoint();
          if (result.frame!==frame || result.visible!==(frame>=first.frame && frame<=last.frame)) throw Error();
          checking = undefined;
          targets.forEach((target,i) => {
            if (frame===target) {
              draw(rgb,frame,i);
              boundaries.push(result);
            }
          });
          filled = 0;
          frame++;
        }
      }
    });
    await decoder.finish();
    if (frame!==frames || filled || boundaries.length!==4) throw Error();
    const sheet = await canvas.encode('png');
    checkpoint();
    return {observed:{width,height,fps,frames,boundaries},sheet};
  } catch {
    if (signal?.aborted) throw Object.assign(Error('Workshop decoding cancelled.'),{name:'AbortError'});
    if (checking!==undefined) throw Object.assign(Error('Check the Workshop picture at frame '+checking+'.'),{frame:checking});
    throw Error('Check the Workshop plate, frame clock and decoder.');
  } finally {
    await decoder?.stop();
  }
}
