// Local geometry inspection only. A reading plan is never a tool approval.
import {join,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {canonical,digest,ROOT} from './common.mjs';
import {formats,readVideo} from './studio.mjs';
import {IdentityError,identitySource,resolveIdentity} from './studio-identity.mjs';
import {loadSkillFiles} from './skill-files.mjs';
import {readHost} from './skills-cli.mjs';
import {resolveSkills} from './skill-plan.mjs';
import {readLookRecipe,readLookRequest} from './look-recipes.mjs';
import {withLookType} from './look-type.mjs';
import {placeLabels} from './look-placement.mjs';

// The pilot knows these two marker footprints. Never interpret a project's
// SVG or guess the artwork from a filename or a revision alone.
const workshopMarkers = new Map([
  ['v2','b50b9bad87a2b3aabbd7b5dbfe62ad057079ec17c1c918be01e10620f760b6b5'],
  ['v3','06f5f6a696a08414854a7dea9a0c3ca465bfdcba7887dede89ba9f430ec0d113'],
]);

export class LookInputError extends Error {
  constructor(code,message) {
    super(message);
    this.code = code;
  }
}

function blocked(video,shot,blockers) {
  return {schemaVersion:1,video,shot,previewDigest:null,placements:[],blockers};
}

export function stalePreview(video,shot) {
  return blocked(video,shot,[{code:'STALE_PREVIEW',action:'The selection changed. Read the shot again.'}]);
}

function frameSize(root,video) {
  const {format,width,height} = readVideo(root,video,{checkPins:true});
  if (format === 'unset' && width === null && height === null) return null;
  if (typeof format !== 'string' || !Object.hasOwn(formats,format) ||
      (format !== 'custom' && !isDeepStrictEqual(formats[format],[width,height])) ||
      ![width,height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 16384)) {
    throw new LookInputError('INVALID_VIDEO','Check the Studio video format and dimensions.');
  }
  return {width,height};
}

function readInputs({request,host}) {
  try {
    return {request:readLookRequest(resolve(request)),recipe:readLookRecipe(),inventory:readHost(host)};
  } catch (error) {
    if (['INVALID_REQUEST','INVALID_RECIPE','INVALID_HOST'].includes(error.code)) {
      throw new LookInputError(error.code,error.message);
    }
    throw new LookInputError('INVALID_INPUT','Check the local request, recipe and host inventory.');
  }
}

function readingPlan({recipe,request,inventory}) {
  try {
    const registry = loadSkillFiles([join(ROOT,'skills/registry.json')]);
    const plan = resolveSkills(registry,{stage:recipe.stage,requested:recipe.skills,inputs:['anchor','label','layout'],
      tools:{picture:request.picture},available:inventory.available},{looks:inventory.looks});
    const {planDigest,skills,guides,blockers} = plan;
    return {planDigest,skills,guides,blockers};
  } catch {
    throw new LookInputError('INVALID_GUIDES','Check the placement skill, reading registry and host guide IDs.');
  }
}

function control(decision) {
  const {history,...effective} = decision;
  return effective;
}

function plan(root,options,identity) {
  const {video,shot,decisions,identityDigest} = identity;
  const stop = (code,action,details) => blocked(video,shot,[{code,action,...details}]);
  const inputs = readInputs(options);
  const {recipe,request} = inputs;
  if (decisions['look.id'].value !== recipe.id || request.recipe.id !== recipe.id || request.recipe.version !== recipe.version) {
    return stop('UNKNOWN_RECIPE','Match the shot to the bundled technical-drawing recipe and exact version.');
  }
  if (!recipe.toolPaths.some(path => path.picture === request.picture)) {
    return stop('UNSUPPORTED_PICTURE','Choose Remotion or HyperFrames explicitly.');
  }
  const videoSize = frameSize(root,video);
  if (!videoSize) return stop('FORMAT_REQUIRED','Set a Studio video format before checking placement.');
  const controls = {};
  for (const [id,{from}] of Object.entries(recipe.controls)) {
    if (!decisions[from]) return stop('CONTROL_REQUIRED','Supply the designer decision for '+from+'.',{key:from});
    controls[id] = {from,...control(decisions[from])};
  }
  const markers = identity.assets.filter(item => item.asset === recipe.slots.marker);
  const marker = markers[0], face = identity.assets.find(item => item.asset === controls.face.value);
  if (markers.length !== 1 || marker.representation !== 'svg' || !marker.bytes) {
    return stop('MARKER_REQUIRED','Select one authorized axle-marker SVG for this shot.');
  }
  if (marker.variant !== 'standard' || workshopMarkers.get(marker.revision) !== marker.sha256) {
    return stop('UNSUPPORTED_MARKER','Match the standard Workshop v2 or v3 marker to its original SVG.');
  }
  for (const {id,side} of request.labels) {
    if (!side) continue;
    if (controls.order.locked) return stop('SIDE_LOCKED','Remove the manual side or ask the rule owner.',{id});
    if (!controls.order.value.includes(side)) return stop('SIDE_UNAVAILABLE','Choose a side in callout.order.',{id});
  }
  const reading = readingPlan(inputs);
  if (reading.blockers.length) return blocked(video,shot,reading.blockers);
  let layout;
  try {
    layout = withLookType(face,measure => placeLabels(request,recipe.placement,videoSize,controls.order.value,measure));
  } catch (error) {
    if (['UNSUPPORTED_FACE','TYPE_UNAVAILABLE'].includes(error.code)) return stop(error.code,error.message);
    throw error;
  }
  if (layout.blockers.length) return {...blocked(video,shot,layout.blockers),fontSize:layout.fontSize};

  // Re-open selected files after measurement. Discard a candidate if any
  // requested input, designer selection, guide pin or output size drifted.
  try {
    const current = identitySource(root,video,shot);
    if (current?.selection.identityDigest !== identityDigest ||
        !isDeepStrictEqual(videoSize,frameSize(root,video)) ||
        !isDeepStrictEqual(inputs,readInputs(options)) || !isDeepStrictEqual(reading,readingPlan(inputs))) {
      return stalePreview(video,shot);
    }
    if (!/\.svg$/i.test(current.assets.find(a => a.asset === marker.asset).path)) {
      return stop('MARKER_REQUIRED','Use a local SVG for the marker.');
    }
  } catch { return stalePreview(video,shot); }

  const result = {
    schemaVersion:1,video,shot,series:identity.series,episode:identity.episode,scene:identity.scene,
    recipe:{source:'bundled',...request.recipe,digest:digest(canonical(recipe))},
    requestDigest:digest(canonical(request)),identityDigest,controls,assets:{marker,face},
    picture:request.picture,readingPlan:reading,verification:{placement:'unverified',finish:'unverified'},
    fps:request.fps,frames:request.frames,scale:request.scale,...layout,
  };
  return {...result,previewDigest:digest('look-preview-v1',canonical(result))};
}

export function resolveLook(root,{video,shot,request,host}) {
  let identity;
  try { identity = resolveIdentity(root,{video,shot}); }
  catch (error) {
    if (!(error instanceof IdentityError)) throw error;
    if (error.statusCode === 409) return blocked(video,shot,[{code:'IDENTITY_CONFLICT',action:error.message}]);
    throw new LookInputError('INVALID_IDENTITY',error.message);
  }
  if (!identity?.decisions['look.id']) return null;
  return plan(root,{request,host},identity);
}
