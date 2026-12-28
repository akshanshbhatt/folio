// Host records and project requests have different trust boundaries. Only
// an explicit proof invocation may start an adapter, never a status read.
import {resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {canonical,digest} from './common.mjs';
import {isSkillId,readJsonFile,verifyOperationRegistry} from './skill-files.mjs';
import {appendReview,readReviews} from './skill-reviews.mjs';
import {provePulse,pulseEnvironment} from './skill-pulse.mjs';
import {finishEnvironment,proveFinish,validFinishObservation} from './skill-finish.mjs';
import {proveWorkshop,validCurrentWorkshopObservation,validWorkshopObservation,workshopEnvironment} from './workshop-proof.mjs';
import {openWorkshopOutput,readWorkshopEditorial,validWorkshopEditorial} from './workshop-editorial.mjs';
import {operationSpec} from './skill-operation-specs.mjs';
import {proveSlider,sliderEnvironment,validSliderObservation} from './skill-slider.mjs';

const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const fields = (obj,...names) => obj && typeof obj === 'object' && !Array.isArray(obj)
  && Object.keys(obj).length === names.length && names.every(k => Object.hasOwn(obj,k));
const pin = ({id,version,digest}) => ({id,version,digest});
const proofId = evidence => digest('skill-proof-v1',canonical(evidence));
const targetKey = (id,operation) => id+'/'+(operation ?? '');
const fail = (code,message) => { throw Object.assign(Error(message),{code}); };
const workshop = 'workshop-callout';
function liveEnvironment(id,operation) {
  if (operation === workshop) return workshopEnvironment(id);
  if (id === 'ffmpeg') return finishEnvironment();
  return id === 'blender' ? sliderEnvironment() : pulseEnvironment(id);
}

function checkedOperation(registry,id,operation) {
  const guide = registry.guides.get(id), spec = operationSpec(id,operation);
  const entry = guide?.operations?.find(op => op.id === operation);
  if (!spec || operation !== spec.id || !isDeepStrictEqual(entry,spec)) {
    fail('UNKNOWN_OPERATION','Select plate-check for FFmpeg, keyed-slider for Blender, or timed-plate or workshop-callout for Remotion or HyperFrames.');
  }
  return guide;
}

function validateProof(proof,target,operation) {
  const bad = () => fail('INVALID_PROOF','Check the complete passing operation proof and the selected guide pin.');
  if (!fields(proof,'schemaVersion','guide','operation','test','result','observed','versions','environment','proofDigest')) bad();
  const {proofDigest,...evidence} = proof;
  const {environment:env,versions} = proof;
  const spec = operationSpec(target.id,operation), slider = target.id === 'blender', finish = target.id === 'ffmpeg';
  const version = value => typeof value === 'string' && /^v?\d+(?:\.\d+){0,4}(?:[-+][\w.-]+)?$/.test(value) && value.length <= 80;
  if (proof.schemaVersion !== 1 || !isDeepStrictEqual(proof.guide,target)
      || !spec || proof.operation !== spec.id || proof.test !== spec.test || proof.result !== 'pass'
      || !(operation === workshop ? validWorkshopObservation(proof.observed)
        : finish ? validFinishObservation(proof.observed)
        : slider ? validSliderObservation(proof.observed,env?.fixtureDigest)
        : isDeepStrictEqual(proof.observed,{fps:24,frames:24,boundaries:[false,true,true,false]}))
      || !fields(versions,'ffmpeg','ffprobe',...(finish ? [] : [slider ? 'blender' : 'browser'])) || !Object.values(versions).every(version)
      || !fields(env,'adapterDigest','fixtureDigest','runtimeDigest','platform','arch','node',...(slider || finish ? [] : ['renderer']))
      || ![env.adapterDigest,env.fixtureDigest,env.runtimeDigest].every(hash)
      || !isSkillId(env.platform) || !isSkillId(env.arch) || !version(env.node) || (!slider && !finish && !version(env.renderer))
      || proofDigest !== proofId(evidence)) bad();
}

export async function proveOperation(registry,id,operation,reload,{out,signal}={}) {
  const guide = pin(checkedOperation(registry,id,operation));
  if (operation === workshop ? !out?.trim() : out !== undefined) {
    fail('INVALID_INPUT','Supply a new --out DIR only for workshop-callout.');
  }
  const publish = operation === workshop ? openWorkshopOutput(out) : null;
  let result;
  try {
    if (publish) result = await proveWorkshop(id,{signal});
    else if (id === 'ffmpeg') result = proveFinish();
    else result = id === 'blender' ? await proveSlider() : await provePulse(id);
  } catch {
    if (signal?.aborted) fail('PROOF_CANCELLED','Check the interrupted proof folder and retry in a new directory.');
    if (publish) fail('PROOF_FAILED','Check the Workshop fixtures, browser, FFmpeg and temporary files before retrying.');
    if (id === 'ffmpeg') fail('PROOF_FAILED','Check FFmpeg with libx264, FFprobe and the temporary directory.');
    if (id === 'blender') fail('PROOF_FAILED','Check Blender, FFmpeg, FFprobe and both 24 fps slider trajectories before retrying.');
    fail('PROOF_FAILED','Timing proof failed. Check installed tools, browsers and the 24 fps contact boundaries before retrying.');
  }
  if (!isDeepStrictEqual(guide,pin(checkedOperation(reload(),id,operation)))) {
    fail('STALE_PIN','Guide changed during the proof. Reload and retest.');
  }
  const {observed,environment,versions} = result;
  const evidence = {schemaVersion:1,guide,operation,test:operationSpec(id,operation).test,
    result:'pass',observed,environment,versions};
  const proof = {...evidence,proofDigest:proofId(evidence)};
  validateProof(proof,guide,operation);
  if (publish) {
    if (signal?.aborted) fail('PROOF_CANCELLED','Check the interrupted proof folder before retrying.');
    if (!isDeepStrictEqual(environment,liveEnvironment(id,operation))) {
      fail('STALE_PROOF','Workshop setup changed. Repeat the proof in a new directory.');
    }
    publish(proof,result.media);
  }
  return proof;
}

function validateDecision(row) {
  const editorial = row?.operation === workshop && row.decision === 'qualified';
  if (!fields(row,'target','operation','reviewer','decision','proof',...(editorial ? ['editorial'] : []))
      || !fields(row.target,'id','version','digest') || !isSkillId(row.target.id)
      || typeof row.target.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(row.target.version)
      || !hash(row.target.digest) || !isSkillId(row.reviewer) || !['qualified','retired'].includes(row.decision)
      || (row.operation !== null && (!isSkillId(row.operation) || !operationSpec(row.target.id,row.operation)))) {
    fail('INVALID_DECISION','Supply a current pin, reviewer ID and qualified or retired decision.');
  }
  if (row.operation && row.decision === 'qualified') {
    validateProof(row.proof,row.target,row.operation);
    if (editorial && !validWorkshopEditorial(row.proof,row.editorial)) {
      fail('INVALID_DECISION','Check both editorial decisions against the reviewed proof.');
    }
  } else if (row.proof !== null) fail('INVALID_DECISION','Omit proof for a method or withdrawal.');
}

function decisions(dir) {
  const {base,records} = readReviews(dir,validateDecision);
  const latest = new Map(), reviewed = new Set();
  for (const row of records) {
    const {target,operation} = row.decision;
    const key = targetKey(target.id,operation);
    const exact = key+'/'+target.digest;
    const previous = latest.get(exact)?.decision;
    if (previous && !isDeepStrictEqual(previous.target,target)) {
      fail('INVALID_REVIEWS','Conflicting versions for one pin. Restore the trusted history.');
    }
    if (previous?.decision === 'retired') {
      fail('INVALID_REVIEWS','A withdrawal is final for that pin. Restore the trusted review history.');
    }
    latest.set(exact,row);
    reviewed.add(key);
  }
  function get(target,operation) {
    const key = targetKey(target.id,operation);
    const record = latest.get(key+'/'+target.digest);
    if (record && !isDeepStrictEqual(record.decision.target,target)) {
      fail('INVALID_REVIEWS','Conflicting version for a reviewed pin. Restore the trusted history.');
    }
    return {record,prior:reviewed.has(key)};
  }
  return {base,get};
}

export async function reviewSelection(registry,options,reload) {
  const {id,operation = null,decision,reviewer,reviews,base} = options;
  const select = files => operation ? checkedOperation(files,id,operation) : files.skills.get(id);
  const item = select(registry);
  if (!item || item.digest !== options.pin) fail('STALE_PIN','Check the selected ID, operation and current package digest.');
  const target = pin(item), dir = resolve(reviews);
  const current = decisions(dir);
  if (current.base !== base) fail('STALE_BASE','Read the current review base before retrying.');
  if (current.get(target,operation).record?.decision.decision === 'retired') {
    fail('RETIRED','A retired pin cannot be approved again. Publish a new version.');
  }
  let proof = null;
  if (operation && decision === 'qualified') {
    if (!options.proof || !hash(options['proof-digest'])) {
      fail('INVALID_PROOF','Supply --proof and the reviewed --proof-digest.');
    }
    try { proof = readJsonFile(resolve(options.proof),'proof'); }
    catch { fail('INVALID_PROOF','Read the complete operation proof from a local regular file.'); }
    validateProof(proof,target,operation);
    if (proof.proofDigest !== options['proof-digest']) fail('INVALID_PROOF','Check the reviewed proof digest.');
  } else if (options.proof || options['proof-digest']) {
    fail('INVALID_DECISION','Omit proof for a method or withdrawal.');
  }
  const row = {target,operation,decision,reviewer,proof};
  const editorial = proof && operation === workshop;
  if (options.editorial !== undefined && !editorial) {
    fail('INVALID_DECISION','Supply --editorial only to qualify a Workshop operation.');
  }
  if (editorial) {
    if (!validCurrentWorkshopObservation(proof.observed)) {
      fail('STALE_PROOF','Repeat the current Workshop exercise and inspect the larger label before approving.');
    }
    try { row.editorial = readWorkshopEditorial(proof,options.proof,options.editorial); }
    catch { fail('EDITORIAL_REQUIRED','Review both original clips and supply their completed --editorial file.'); }
  }
  validateDecision(row);
  function recheck() {
    if (select(reload())?.digest !== target.digest) fail('STALE_PIN','Reload the changed package before deciding.');
    if (proof && !isDeepStrictEqual(proof.environment,liveEnvironment(id,operation))) {
      fail('STALE_PROOF','Restore the proof environment or run a new proof before approving.');
    }
    if (editorial) {
      try {
        const current = readWorkshopEditorial(proof,options.proof,options.editorial);
        if (!isDeepStrictEqual(current,row.editorial)) throw Error();
      } catch { fail('STALE_PROOF','The reviewed clips or editorial evidence changed. Inspect the pair again.'); }
    }
  }
  recheck();
  const result = await appendReview(dir,base,row,validateDecision,recheck);
  return {revision:result.revision,digest:result.digest,target,operation,decision};
}

// The report contains no reviewer names, local paths or fixture contents.
// A missing runtime suspends a route without invalidating historical proof.
export function qualifications(registry,host,dir,environment = liveEnvironment) {
  verifyOperationRegistry(registry);
  const {base,get} = decisions(dir);
  function status(target,operation) {
    const {record,prior} = get(target,operation);
    if (!record) return {status:prior ? 'stale' : 'candidate'};
    const {decision,revision,digest:reviewDigest} = record;
    return {status:decision.decision,revision,reviewDigest};
  }
  const skills = [...registry.skills.keys()].sort().map(id => {
    const target = pin(registry.skills.get(id));
    return {...target,...status(target,null)};
  });
  const operations = [];
  for (const id of [...registry.guides.keys()].sort()) {
    const guide = registry.guides.get(id), target = pin(guide);
    const approved = host.available.includes(id);
    for (const {id:operation,handoff,capability} of guide.operations) {
      const live = environment(id,operation);
      const row = {...target,operation,capability,handoff,...status(target,operation),ready:!!live,approved};
      const proof = get(target,operation).record?.decision.proof;
      if (proof) {
        row.proofDigest = proof.proofDigest;
        if ((live && !isDeepStrictEqual(proof.environment,live)) ||
            (operation === workshop && !validCurrentWorkshopObservation(proof.observed))) row.status = 'stale';
      }
      row.eligible = row.status === 'qualified' && row.ready && approved;
      operations.push(row);
    }
  }
  return {schemaVersion:1,base,skills,operations};
}
