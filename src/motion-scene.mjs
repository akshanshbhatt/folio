// A provider-independent, full-frame vector composition with an absolute clock.
import {readFileSync, realpathSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {createCanvas, GlobalFonts, loadImage, Path2D} from '@napi-rs/canvas';
import {ROOT, json} from './common.mjs';
import {localPath, realFile, stamp} from './project-file.mjs';
import {motionGuide} from './motion-guide.mjs';
import {compileCues, finite, keys, object, requireMotion as need, timeValue, track} from './motion-tracks.mjs';

const transforms = ['x','y','scale','scaleX','scaleY','rotate','opacity','pivotX','pivotY'];
const base = ['id','type',...transforms,'in','out','delay','poseFps','space','screenSize','clip','follow','blend'];
const paintKeys = ['fill','stroke','strokeWidth','fillRule','nonScalingStroke'];
const fields = {
  group:['children'], instance:['symbol'], circle:['radius',...paintKeys], rect:['width','height','radius',...paintKeys],
  path:['d','file','trim',...paintKeys], line:['points','trim',...paintKeys], image:['file','width','height'],
  text:['text','fontSize','fontFamily','fontWeight','align','baseline','lineHeight','fill','stroke','strokeWidth']
};
const idPattern = /^[\w-]+$/;
const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const radians = n => n * Math.PI / 180;

function integer(value, min, max, name) {
  need(Number.isSafeInteger(value) && value >= min && value <= max, name + ' must be an integer between ' + min + ' and ' + max);
  return value;
}

function point(value, field) {
  need(Array.isArray(value) && value.length === 2 && value.every(Number.isFinite), field + ' needs [x,y]');
  return value;
}

const bundledFont = 'FolioMotionSans';
GlobalFonts.registerFromPath(resolve(ROOT,'assets/fonts/DMSans.ttf'), bundledFont);

function color(value, palette) {
  if (typeof value === 'string' && value.startsWith('$')) {
    need(Object.hasOwn(palette, value.slice(1)), 'Missing palette colour ' + value);
    value = palette[value.slice(1)];
  }
  need(typeof value === 'string' && (hex.test(value) || value === 'transparent'), 'Use a hex colour, transparent, or a palette reference');
  return value;
}

function paint(value, palette) {
  if (value === null) return null;
  if (typeof value === 'string') {
    const solid = color(value, palette);
    return () => solid;
  }
  keys(value, ['type','from','to','stops'], 'paint');
  need(value.type === 'linear', 'Unsupported gradient type');
  const a = point(value.from,'gradient.from'), b = point(value.to,'gradient.to');
  need(a[0] !== b[0] || a[1] !== b[1], 'Gradient endpoints must differ');
  need(Array.isArray(value.stops) && value.stops.length >= 2, 'Linear gradient needs two or more stops');
  let previous = -1;
  const stops = value.stops.map(stop => {
    need(Array.isArray(stop) && stop.length === 2 && Number.isFinite(stop[0]) && stop[0] >= 0 && stop[0] <= 1 && stop[0] >= previous, 'Invalid gradient stop');
    previous = stop[0];
    return [stop[0],color(stop[1],palette)];
  });
  return ctx => {
    const result = ctx.createLinearGradient(...a,...b);
    for (const [at, ink] of stops) result.addColorStop(at,ink);
    return result;
  };
}

function pathFrom(text, field) {
  need(typeof text === 'string' && text.trim(), field + ': expected SVG path data');
  const path = new Path2D(text);
  need(path.toSVGString().length > 0, field + ': invalid SVG path');
  return path;
}

function geometry(layer, numeric, asset) {
  function cacheStatic(factory, properties) {
    if (properties.some(key => Array.isArray(layer[key]))) return factory;
    const path = factory(0);
    return () => path;
  }
  if (layer.type === 'circle') {
    const radius = numeric('radius',undefined,{min:0});
    return cacheStatic(t => {
      const p = new Path2D();
      p.arc(0,0,radius(t),0,Math.PI * 2);
      return p;
    }, ['radius']);
  }
  if (layer.type === 'rect') {
    const w = numeric('width',undefined,{min:0}), h = numeric('height',undefined,{min:0}), r = numeric('radius',0,{min:0});
    return cacheStatic(t => {
      const p = new Path2D(), width = w(t), height = h(t);
      p.roundRect(0,0,width,height,Math.min(width / 2,height / 2,r(t)));
      return p;
    }, ['width','height','radius']);
  }
  let path;
  if (layer.type === 'line') {
    need(Array.isArray(layer.points) && layer.points.length >= 2,'line needs two or more points');
    path = new Path2D();
    layer.points.forEach((pt,i) => {
      const [x,y] = point(pt,'line.points');
      if (i === 0) path.moveTo(x,y);
      else path.lineTo(x,y);
    });
  } else {
    need((layer.d !== undefined) !== (layer.file !== undefined), 'path needs d or a local file containing SVG path data');
    path = pathFrom(layer.file === undefined ? layer.d : readFileSync(asset(layer.file),'utf8'), 'path');
  }
  return () => path;
}

function shapePainter(layer, numeric, asset, palette) {
  const shape = geometry(layer,numeric,asset);
  const fill = paint(layer.fill === undefined ? (layer.type === 'line' ? null : '#ffffff') : layer.fill,palette);
  const stroke = paint(layer.stroke === undefined ? (layer.type === 'line' ? '#ffffff' : null) : layer.stroke,palette);
  const width = numeric('strokeWidth',1,{min:0}), trim = numeric('trim',1,{min:0,max:1});
  const rule = layer.fillRule ?? 'evenodd';
  need(['evenodd','nonzero'].includes(rule),'Unknown fill rule');
  return (ctx,t,state) => {
    const path = shape(t);
    if (fill) {
      ctx.fillStyle = fill(ctx);
      ctx.fill(path,rule);
    }
    const fraction = trim(t);
    if (stroke && fraction > 0 && width(t) > 0) {
      ctx.strokeStyle = stroke(ctx);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const matrix = ctx.getTransform();
      const scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
      if (scale === 0) return;
      ctx.lineWidth = width(t) * (layer.nonScalingStroke ? state.outputScale / scale : 1);
      // Native trim mutates its receiver. Always keep the full source path immutable.
      ctx.stroke(fraction >= 1 ? path : new Path2D(path).trim(0,fraction));
    }
  };
}

function textPainter(layer, numeric, palette, fonts) {
  need(typeof layer.text === 'string','text layer needs a string');
  const size = numeric('fontSize',36,{min:1}), lineHeight = numeric('lineHeight',1.18,{min:.01});
  const family = layer.fontFamily ?? 'DM Sans';
  need(typeof family === 'string' && family && !/["\n\r]/.test(family),'Invalid fontFamily');
  const weight = integer(layer.fontWeight ?? 500,1,1000,'fontWeight');
  const align = layer.align ?? 'left', baseline = layer.baseline ?? 'alphabetic';
  need(['left','center','right'].includes(align) && ['top','middle','alphabetic','bottom'].includes(baseline), 'Unknown text alignment or baseline');
  const fill = paint(layer.fill === undefined ? '#ffffff' : layer.fill,palette);
  const stroke = paint(layer.stroke ?? null,palette), strokeWidth = numeric('strokeWidth',1,{min:0});
  const lines = layer.text.split('\n');
  return (ctx,t) => {
    ctx.font = weight + ' ' + size(t) + 'px "' + (fonts.get(family) ?? family) + '"';
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    if (stroke) {
      ctx.strokeStyle = stroke(ctx);
      ctx.lineJoin = 'round';
      ctx.lineWidth = strokeWidth(t);
    }
    if (fill) ctx.fillStyle = fill(ctx);
    lines.forEach((line,i) => {
      const y = i * size(t) * lineHeight(t);
      if (stroke && strokeWidth(t) > 0) ctx.strokeText(line,0,y);
      if (fill) ctx.fillText(line,0,y);
    });
  };
}

function validateTiming(timing) {
  if (!timing) return;
  object(timing,'timing');
  for (const name of ['words','spans','marks']) {
    if (!Object.hasOwn(timing,name)) continue;
    need(Array.isArray(timing[name]), 'timing.' + name + ' must be an array');
    let previous = 0;
    const ids = new Set();
    for (const row of timing[name]) {
      need(Number.isFinite(row.start) && Number.isFinite(row.end) && row.start >= 0 && row.end >= row.start, 'Invalid measured timing interval');
      if (name === 'marks') {
        need(typeof row.id === 'string' && row.id && !ids.has(row.id),'Timing mark needs unique id');
        ids.add(row.id);
      } else {
        need(typeof row.text === 'string' && row.text && row.start >= previous - 1e-6, 'Timing rows need ordered, non-overlapping measured text');
        previous = row.end;
      }
    }
  }
}

export async function loadMotionScene(file, options = {}) {
  const manifest = realpathSync(file);
  const scene = options.scene ?? json(manifest);
  const root = dirname(manifest), inputs = new Set([manifest]);
  function asset(name) {
    const resolved = realFile(root,localPath(name,'Scene asset'));
    inputs.add(resolved);
    return resolved;
  }
  keys(scene,['$schema','version','width','height','fps','duration','background','palette','fonts','cues','narration','timing','camera','symbols','layers'],'scene');
  need(scene.version === 1,'Expected motion scene version 1');
  const width = integer(scene.width,2,16384,'width'), height = integer(scene.height,2,16384,'height');
  const fps = integer(options.fps ?? scene.fps ?? 60,1,240,'fps');
  const duration = finite(scene.duration,'duration');
  need(duration > 0,'duration must be positive');
  const frames = Math.ceil(duration * fps - 1e-9);
  need(Number.isSafeInteger(frames) && frames > 0,'Invalid output frame count');
  const outputWidth = integer(options.width ?? width,2,16384,'output width');
  const outputHeight = integer(Math.max(2,Math.round(height * outputWidth / width / 2) * 2),2,16384,'output height');
  need(outputWidth % 2 === 0,'Use an even output width for H.264');
  const timing = typeof scene.timing === 'string' ? json(asset(scene.timing)) : scene.timing;
  validateTiming(timing);
  const cues = compileCues(scene,timing), palette = object(scene.palette ?? {},'palette');
  for (const key of Object.keys(palette)) color(palette[key],{});
  const background = paint(scene.background === undefined ? '#101820' : scene.background,palette);
  const fonts = new Map([['DM Sans',bundledFont]]);
  for (const [name,path] of Object.entries(object(scene.fonts ?? {},'fonts'))) {
    const file = asset(path);
    const alias = 'FolioMotion-' + stamp(file).sha256;
    need(GlobalFonts.registerFromPath(file,alias),'Cannot load font ' + path);
    fonts.set(name,alias);
  }
  const symbols = object(scene.symbols ?? {},'symbols'), images = new Map(), layerIds = new Set();
  const factor = outputWidth / width;
  const buffers = []; // Pool one native surface per simultaneously isolated group depth.
  function timeline(value, context) {return timeValue(value,cues,context);}
  async function children(items, parent, stack) {
    need(Array.isArray(items),parent + ': expected an ordered layer array');
    const list = [];
    for (const [i,layer] of items.entries()) list.push(await compile(layer,parent,i,stack));
    return (ctx,t,state) => { for (const draw of list) draw(ctx,t,state); };
  }
  async function compile(layer,parent,index,stack) {
    object(layer,'layer');
    need(Object.hasOwn(fields,layer.type),'Unknown motion layer type ' + layer.type);
    keys(layer,[...base,...fields[layer.type]],'layer ' + (layer.id ?? index));
    const name = layer.id ?? String(index);
    need(typeof name === 'string' && idPattern.test(name),'Layer IDs may contain letters, numbers, hyphens, underscores');
    const id = parent ? parent + '/' + name : name;
    need(!layerIds.has(id),'Duplicate layer ' + id);
    layerIds.add(id);
    if (layer.space !== undefined) need(!parent && ['screen','world'].includes(layer.space), id + ': space belongs to a root layer');
    if (layer.screenSize !== undefined) need(typeof layer.screenSize === 'boolean' && !parent && layer.space !== 'screen',id + ': screenSize belongs to a world root');
    if (layer.nonScalingStroke !== undefined) need(typeof layer.nonScalingStroke === 'boolean',id + ': nonScalingStroke must be boolean');
    const from = timeline(layer.in ?? 0,id), until = timeline(layer.out ?? duration,id);
    need(from >= 0 && until > from && until <= duration,id + ': invalid visibility interval');
    const delay = finite(layer.delay ?? 0,id + '.delay');
    const poseFps = layer.poseFps === undefined ? null : integer(layer.poseFps,1,240,id + '.poseFps');
    const blend = layer.blend ?? 'source-over';
    need(['source-over','multiply','screen','overlay','lighten','darken','difference','lighter'].includes(blend), id + ': unsupported blend');
    const group = layer.type === 'group' || layer.type === 'instance';
    const numeric = (key, fallback, opts) => track(layer[key] ?? fallback,cues,duration,id + '.' + key,opts);
    const x = numeric('x',0), y = numeric('y',0), sx = numeric('scaleX',1), sy = numeric('scaleY',1);
    const scale = numeric('scale',1), rotate = numeric('rotate',0), opacity = numeric('opacity',1,{min:0,max:1});
    const px = numeric('pivotX',0), py = numeric('pivotY',0);
    const guide = layer.follow === undefined ? null : motionGuide(layer.follow,cues,duration);
    const clip = layer.clip === undefined ? null : pathFrom(layer.clip,id + '.clip');
    let draw;
    switch (layer.type) {
      case 'group': draw = await children(layer.children,id,stack); break;
      case 'instance': {
        need(typeof layer.symbol === 'string' && Object.hasOwn(symbols,layer.symbol),id + ': unknown symbol ' + layer.symbol);
        need(!stack.includes(layer.symbol),id + ': recursive symbol ' + layer.symbol);
        draw = await compile(symbols[layer.symbol],id,0,[...stack,layer.symbol]);
        break;
      }
      case 'image': {
        const file = asset(layer.file);
        if (!images.has(file)) images.set(file,await loadImage(readFileSync(file)));
        const img = images.get(file), w = numeric('width',img.width,{min:0}), h = numeric('height',img.height,{min:0});
        draw = (ctx,t) => ctx.drawImage(img,0,0,w(t),h(t));
        break;
      }
      case 'text': draw = textPainter(layer,numeric,palette,fonts); break;
      default: draw = shapePainter(layer,numeric,asset,palette);
    }
    return (ctx,parentTime,state) => {
      const localTime = parentTime - delay;
      if (localTime < from || localTime >= until) return;
      const t = poseFps === null ? localTime : Math.floor(localTime * poseFps + 1e-10) / poseFps;
      ctx.save();
      if (!parent && layer.space !== 'screen') {
        const {x:cx,y:cy,zoom,angle} = state.camera;
        ctx.translate(width / 2,height / 2);
        ctx.rotate(-angle);
        ctx.scale(zoom,zoom);
        ctx.translate(-cx,-cy);
      }
      const pose = guide?.(t);
      ctx.translate(x(t) + (pose?.x ?? 0),y(t) + (pose?.y ?? 0));
      if (layer.screenSize) {
        ctx.scale(1 / state.camera.zoom,1 / state.camera.zoom);
        ctx.rotate(state.camera.angle);
      }
      ctx.rotate(radians(rotate(t)) + (pose?.angle ?? 0));
      ctx.scale(scale(t) * sx(t),scale(t) * sy(t));
      ctx.translate(-px(t),-py(t));
      ctx.globalAlpha *= opacity(t);
      ctx.globalCompositeOperation = blend;
      if (state.observe?.id === id) {
        const m = ctx.getTransform();
        state.observe.result = {x:m.e / state.outputScale,y:m.f / state.outputScale,opacity:state.groupAlpha * ctx.globalAlpha,
          scaleX:Math.hypot(m.a,m.b) / state.outputScale,scaleY:Math.hypot(m.c,m.d) / state.outputScale};
      }
      if (clip) ctx.clip(clip,'evenodd');
      if (ctx.globalAlpha > 0 || state.observe) {
        if (group && (ctx.globalAlpha < 1 || blend !== 'source-over')) {
          // Composite the finished group once. Two overlapping opaque children
          // must keep their appearance when the entire parent fades.
          const surface = buffers[state.depth] ??= createCanvas(outputWidth,outputHeight);
          const off = surface.getContext('2d');
          off.resetTransform();
          off.clearRect(0,0,surface.width,surface.height);
          off.setTransform(ctx.getTransform());
          draw(off,t,{...state,depth:state.depth + 1,groupAlpha:state.groupAlpha * ctx.globalAlpha});
          ctx.resetTransform();
          ctx.drawImage(surface,0,0);
        } else {
          draw(ctx,t,state);
        }
      }
      ctx.restore();
    };
  }
  need(Array.isArray(scene.layers) && scene.layers.length > 0,'Scene needs at least one layer');
  const renderLayers = await children(scene.layers,'',[]);
  const c = scene.camera ?? {};
  keys(c,['x','y','zoom','rotate'],'camera');
  const cam = (key,def,o) => track(c[key] ?? def,cues,duration,'camera.' + key,o);
  const cx = cam('x',width / 2), cy = cam('y',height / 2), zoom = cam('zoom',1,{log:true}), rotation = cam('rotate',0);
  const canvas = createCanvas(outputWidth,outputHeight), ctx = canvas.getContext('2d');
  function draw(time, observe, opaque = false) {
    finite(time,'time');
    need(time >= 0 && time < duration,'Sample time must be in [0,duration)');
    ctx.resetTransform();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if (opaque) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0,0,canvas.width,canvas.height);
    }
    ctx.scale(factor,factor);
    if (background) {
      ctx.fillStyle = background(ctx);
      ctx.fillRect(0,0,width,canvas.height / factor);
    }
    renderLayers(ctx,time,{outputScale:factor,observe,depth:0,groupAlpha:1,camera:{x:cx(time),y:cy(time),zoom:zoom(time),angle:radians(rotation(time))}});
    return canvas;
  }
  return {width:outputWidth,height:outputHeight,fps,frames,duration,encodedDuration:frames/fps,inputs,layerIds,cues,draw};
}
