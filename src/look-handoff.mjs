// Private assembly input only. The owner chooses a destination and approves
// a current plan. No channel code, Studio job or cut registration runs here.
import {join,resolve} from 'node:path';
import {canonical,digest,ROOT} from './common.mjs';
import {resolveLook,LookInputError} from './look-preview.mjs';
import {lookProofEnvironment,proveLook,supportsLookProof} from './look-proof.mjs';
import {readLookRecipe,readLookRequest} from './look-recipes.mjs';
import {loadSkillFiles} from './skill-files.mjs';
import {resolveSkills} from './skill-plan.mjs';
import {readHost} from './skills-cli.mjs';
import {sceneInputs,studioBinding,videoFolder} from './studio.mjs';
import {planPlateOutput} from './workshop-output.mjs';

const hash = value => digest(canonical(value));
const hold = (code,action) => ({approvalDigest:null,blockers:[{code,action}]});
const stale = () => hold('STALE_HANDOFF','The shot, destination or reviewed route changed. Inspect a new plan.');
const cancelled = () => hold('PROOF_CANCELLED','Check the interrupted folder and review a fresh destination.');

function reviewedPlans(recipe,options,picture) {
  const {available,looks} = readHost(options.host);
  const registry = loadSkillFiles([join(ROOT,'skills/operations.json')],{operations:true});
  const plan = (requested,inputs,tools) =>
    resolveSkills(registry,{stage:recipe.stage,requested,inputs,tools,available},{looks,reviews:options.reviews});
  const {finish} = recipe.toolPaths.find(path=>path.picture===picture);
  return {
    placement:plan(recipe.skills,['anchor','label','layout'],{picture}),
    finish:plan(recipe.checks,['plate'],{finish}),
  };
}

function inspect(root,options,destinationPin) {
  const {video,shot} = options;
  const look = resolveLook(root,options);
  if (!look) return hold('LOOK_REQUIRED','Select a Workshop identity for this shot.');
  if (!look.previewDigest) return {approvalDigest:null,blockers:look.blockers};
  const input = readLookRequest(resolve(options.request)), label = input.labels[0];
  if (hash(input)!==look.requestDigest) return stale();
  if (look.recipe.version!=='1.1.0' || !supportsLookProof(look,input) || look.fps!==30 || look.frames!==48 ||
      label.id!=='axle' || label.startFrame!==6 || label.endFrame!==42) {
    return hold('UNSUPPORTED_HANDOFF','Use the full-size Workshop 1.1.0 Axle cue on frames 6–41 at 30 fps.');
  }
  const {scene,ready,signature} = sceneInputs(root,video,shot);
  if (scene) {
    const patch = scene.outputs.config?.shot;
    // The Workshop recipe supplies both implementations. A saved custom
    // implementation or clock must never be overwritten or silently ignored.
    if (patch!==undefined && (!patch || typeof patch!=='object' || Array.isArray(patch) ||
        Object.keys(patch).some(k=>k!=='renderer') ||
        (Object.hasOwn(patch,'renderer') && patch.renderer!==look.picture))) {
      return hold('SCENE_CONFLICT','Review the saved scene renderer and use a compatible Workshop shot.');
    }
  }
  if (!ready) return hold('SCENE_NOT_READY','Check the scene and its inputs. Save ready revisions against the current upstream work.');
  const recipe = readLookRecipe(look.recipe.version);
  const {placement,finish} = reviewedPlans(recipe,options,look.picture);
  const blockers = [...placement.blockers,...finish.blockers];
  if (blockers.length) return {approvalDigest:null,blockers};
  const {picture,width,height,fps,frames,fontSize,assets,placements,controls} = look;
  const source = lookProofEnvironment(picture);
  if (!source) return hold('TOOL_UNAVAILABLE','Restore the selected renderer before planning.');
  const profile = picture==='remotion' && process.env.FOLIO_REMOTION_TEST==='1' ? 'review' : 'production';
  const plate = {width,height,fps,frames,codec:'h264',pixelFormat:'yuv420p',silent:true,squarePixels:true};
  // Keep approval context out of picture identity. Only drawing inputs and
  // the selected implementation affect the latter.
  const implementation = {picture,profile,sourceDigest:source.composition.hash,
    adapterDigest:source.runtime.adapterDigest,runtimeDigest:source.runtime.runtimeDigest};
  const renderDigest = digest('look-render-v1',canonical({plate,implementation,fontSize,
    ink:controls.ink.value,text:label.text,rows:placements[0].frames,
    marker:assets.marker.sha256,face:assets.face.sha256}));
  const plan = {schemaVersion:1,video,shot,sceneRevision:scene?.version ?? 0,recipe:look.recipe,
    identityDigest:look.identityDigest,previewDigest:look.previewDigest,controls,assets,placements,
    plate,implementation,placement,finish,renderDigest,blockers:[]};
  const binding = studioBinding(root,videoFolder(root,video));
  return {...plan,approvalDigest:digest('look-handoff-v1',binding,destinationPin,signature,hash(plan))};
}

export async function handoffLook(root,options,{guard,signal}) {
  const {video,shot,approve} = options;
  const target = planPlateOutput(options.out);
  const result = data => ({schemaVersion:1,video,shot,...data});
  function current() {
    guard();
    const plan = inspect(root,options,target.pin);
    guard();
    return plan;
  }
  const plan = current();
  if (!plan.approvalDigest) return result(plan);
  if (approve!==undefined && approve!==plan.approvalDigest) return result(stale());
  let changed = false;
  function recheck() {
    signal.throwIfAborted();
    try {
      const fresh = current();
      if (fresh.approvalDigest===plan.approvalDigest) return fresh;
    } catch { /* A failed reread also invalidates approval. */ }
    changed = true;
    throw new Error('The approved handoff changed.');
  }
  try {
    recheck();
    if (!approve) return plan;
    const {checkFinish} = await import('./skill-finish.mjs');
    recheck();
    const publish = target.reserve();
    let finishPlanDigest;
    const finishCheck = (file,layout,env) => {
      // Resolve the finish skill again when the actual plate exists.
      finishPlanDigest = recheck().finish.planDigest;
      return checkFinish(file,layout,env);
    };
    const {report,media,finishEvidence} = await proveLook(root,options,plan.previewDigest,{
      guard:recheck,signal,retainPlate:true,finishCheck,profile:plan.implementation.profile,
    });
    if (changed) return result(stale());
    if (!report.proofDigest) return result({approvalDigest:null,blockers:report.blockers});
    if (!finishEvidence || finishPlanDigest!==plan.finish.planDigest ||
        report.sourceDigest!==plan.implementation.sourceDigest) return result(stale());
    // Let pending termination signals run after the synchronous finish probe.
    await new Promise(done=>setImmediate(done));
    recheck();
    const receipt = {schemaVersion:1,video,shot,sceneRevision:plan.sceneRevision,approvalDigest:approve,
      recipe:plan.recipe,implementation:plan.implementation,renderDigest:plan.renderDigest,
      identityDigest:plan.identityDigest,previewDigest:plan.previewDigest,placementPlanDigest:plan.placement.planDigest,
      finishPlanDigest,operations:[...plan.placement.operations,...plan.finish.operations],
      proofDigest:report.proofDigest,plateSha256:report.plateSha256,observed:report.observed,finishEvidence,
      verification:{placement:'passed',finish:'passed'},blockers:[]};
    const complete = {...receipt,receiptDigest:digest('look-handoff-receipt-v1',canonical(receipt))};
    publish(media,complete,recheck);
    return complete;
  } catch (error) {
    if (signal.aborted) return result(cancelled());
    if (changed) return result(stale());
    if (error.code==='INVALID_OUTPUT') throw new LookInputError(error.code,error.message);
    throw error;
  }
}
