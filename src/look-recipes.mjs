import {isAbsolute,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {ROOT,duplicateJsonKey} from './common.mjs';
import {isSkillId,readProofSource} from './skill-files.mjs';

const fields = (value,...keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const number = x => Number.isFinite(x) && Math.abs(x) <= Number.MAX_SAFE_INTEGER;
const vector = (value,size) => Array.isArray(value) && value.length === size && value.every(number);
const point = value => vector(value,2);
const pin = value => fields(value,'id','version') && isSkillId(value.id)
  && typeof value.version === 'string' && /^\d+\.\d+\.\d+$/.test(value.version);

function fail(code,message) {
  throw Object.assign(Error(message),{code});
}

function read(path,code) {
  try {
    if (!isAbsolute(path)) throw Error();
    // macOS exposes the system temporary directories through these two aliases.
    if (process.platform === 'darwin' && /^\/(var|tmp)\//.test(path)) path = '/private'+path;
    const {text} = readProofSource(path);
    const data = JSON.parse(text,(key,value,context) => {
      if (typeof value === 'number' && (!number(value) || context.source !== String(value))) throw Error();
      return value;
    });
    if (duplicateJsonKey(text) !== undefined) throw Error();
    return data;
  } catch {
    fail(code,'Use a local UTF-8 JSON file up to 1 MiB with unique keys, exact numbers and no links.');
  }
}

// Only the bundled pilot can name bindings. Request IDs are compared with
// this record by the planner and never participate in filesystem lookup.
export function readLookRecipe() {
  return validateLookRecipe(read(join(ROOT,'examples/looks/technical-drawing.json'),'INVALID_RECIPE'));
}

export function validateLookRecipe(recipe) {
  const {placement:p,...bindings} = recipe ?? {};
  if (!isDeepStrictEqual(bindings,{
    schemaVersion:1,id:'technical-drawing',version:'1.0.0',stage:'scenes',
    skills:['folio-label-placement'],checks:['folio-cut-check'],
    toolPaths:[{picture:'remotion',finish:'ffmpeg'},{picture:'hyperframes',finish:'ffmpeg'}],
    slots:{marker:'axle-marker'},
    controls:{ink:{from:'theme.accent'},face:{from:'label.face'},order:{from:'callout.order'}},
  })) fail('INVALID_RECIPE','Restore the bundled technical-drawing recipe and its Workshop bindings.');
  if (!fields(p,'gap','inset','captionBand','minType','markerSize','leaderWidth','labelWidth','labelHeight','padding')
      || !Object.values(p).every(x => number(x) && x >= 0) || p.captionBand >= 1
      || !p.minType || !p.markerSize || !p.leaderWidth || p.gap <= p.markerSize/2
      || Math.min(p.labelWidth,p.labelHeight) <= 2*p.padding) {
    fail('INVALID_RECIPE','Check the placement dimensions, padding, marker gap and caption fraction.');
  }
  return recipe;
}

function invalid(message) { fail('INVALID_REQUEST',message); }

export function readLookRequest(path) {
  const data = read(path,'INVALID_REQUEST');
  if (!fields(data,'schemaVersion','recipe','picture','fps','frames','scale','labels','obstacles')
      || data.schemaVersion !== 1 || !pin(data.recipe) || !isSkillId(data.picture)) {
    invalid('Supply a version 1 look request with a recipe ID, exact version and picture guide ID.');
  }
  const {frames,fps,scale,labels,obstacles} = data;
  if (!Number.isSafeInteger(frames) || frames < 1 || frames > 3600 || !(fps > 0 && number(fps))
      || ![1,0.5].includes(scale)) invalid('Use 1–3600 frames, a positive frame rate and scale 1 or 0.5.');
  if (!Array.isArray(labels) || !labels.length || labels.length > 32
      || !Array.isArray(obstacles) || obstacles.length > 64) {
    invalid('Supply 1–32 labels and at most 64 obstacles.');
  }
  const ids = new Set();
  let samples = 0;
  for (const item of [...labels,...obstacles]) {
    if (!isSkillId(item?.id) || ids.has(item.id)) invalid('Use unique lowercase label and obstacle IDs.');
    ids.add(item.id);
    const {startFrame:start,endFrame:end} = item;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > frames) {
      invalid('Use a nonempty frame interval inside the shot for every label and obstacle.');
    }
  }
  for (const label of labels) {
    const moving = Object.hasOwn(label,'anchors'), manual = Object.hasOwn(label,'side');
    const count = label.endFrame-label.startFrame;
    samples += count;
    if (samples > 8192) invalid('Limit the shot to 8192 visible label samples.');
    if (!fields(label,'id','text','startFrame','endFrame','priority',moving ? 'anchors' : 'anchor',
      ...(manual ? ['side'] : [])) || !Number.isSafeInteger(label.priority)
        || (manual && !['right','left','above'].includes(label.side))) {
      invalid('Check label fields, integer priority and optional right, left or above side.');
    }
    if (typeof label.text !== 'string' || !label.text.trim() || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(label.text)
        || [...label.text].length > 128) invalid('Supply 1–128 characters on one line for each label.');
    if (moving ? !Array.isArray(label.anchors) || label.anchors.length !== count || !label.anchors.every(point)
      : !point(label.anchor)) invalid('Supply one anchor or exactly one point for each visible frame.');
  }
  for (const obstacle of obstacles) {
    const b = obstacle.box;
    if (!fields(obstacle,'id','startFrame','endFrame','box') || !vector(b,4) || b[0] >= b[2] || b[1] >= b[3]) {
      invalid('Supply each obstacle as a nonempty [left,top,right,bottom] box with a frame interval.');
    }
  }
  return data;
}
