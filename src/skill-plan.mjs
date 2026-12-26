// Plan from validated registry records only. Discovery and tool verification
// stay with the host. An assignment cannot add guides or run a command.
import {digest} from './common.mjs';
import {isSkillId} from './skill-files.mjs';
import {toolBlocker, toolOptions, validateSkillGraph} from './skill-index.mjs';
import {stages} from './studio-stages.mjs';

function requireField(ok, message, code = 'INVALID_REQUEST') {
  if (!ok) throw Object.assign(new Error(message), {code});
}

function ids(values, field) {
  requireField(Array.isArray(values) && [...values].every(isSkillId) && new Set(values).size === values.length,
    'Supply an array of distinct IDs for '+field+'.');
  return values.toSorted();
}

function validate({skills, guides}, request) {
  const record = value => value !== null && typeof value === 'object' &&
    [Object.prototype,null].includes(Object.getPrototypeOf(value));
  const fields = ['stage','requested','tools','inputs','available'];
  requireField(record(request) && Object.keys(request).length === fields.length &&
    fields.every(key => Object.hasOwn(request,key)), 'Use the documented skill request fields.');
  const {stage, tools} = request;
  requireField(stages.some(s => s.id === stage), 'Choose a Studio stage.', 'UNKNOWN_STAGE');
  const requested = ids(request.requested,'requested');
  for (const id of requested) {
    requireField(skills.has(id), 'Choose a registered skill for '+id+'.', 'UNKNOWN_SKILL');
    requireField(skills.get(id).stages.includes(stage), id+' does not support '+stage+'.', 'INCOMPATIBLE_STAGE');
  }
  requireField(record(tools) && Object.keys(tools).every(isSkillId), 'Supply tools as a map of capabilities to guide IDs.');
  const available = ids(request.available,'available');
  for (const id of [...available,...Object.values(tools)]) {
    requireField(isSkillId(id) && guides.has(id), 'Choose a registered guide ID.', 'UNKNOWN_TOOL');
  }
  return {stage, requested, inputs:ids(request.inputs,'inputs'), tools, available:new Set(available)};
}

// Count only required edges. A root may also be another root's prerequisite.
function select(skills, requested, reasons) {
  const roots = new Set(requested);
  const parents = new Map(requested.map(id => [id,[]]));
  for (const id of parents.keys()) {
    for (const child of skills.get(id).requires) {
      if (!parents.has(child)) parents.set(child,[]);
      parents.get(child).push(id);
    }
  }
  const remaining = new Map(), ready = [], ordered = [];
  for (const id of parents.keys()) {
    const count = skills.get(id).requires.length;
    remaining.set(id,count);
    if (!count) ready.push(id);
  }
  ready.sort().reverse();
  while (ready.length) {
    const id = ready.pop();
    const requiredBy = parents.get(id).sort();
    ordered.push(skills.get(id));
    reasons.push({skill:id, requested:roots.has(id), requiredBy});
    const previous = ready.length;
    for (const parent of requiredBy) {
      const count = remaining.get(parent) - 1;
      remaining.set(parent,count);
      if (!count) ready.push(parent);
    }
    if (ready.length > previous) ready.sort().reverse();
  }
  requireField(ordered.length === parents.size, 'Check the registry for a required cycle.', 'REQUIRED_CYCLE');
  return ordered;
}

function checkRoles(selected, inputs, blockers) {
  const supplied = new Set(inputs), writers = new Map(), produced = new Map();
  // Only propagate the roles a consumer still needs, even when a long
  // sequence of skills produces many independent review artifacts.
  const needed = new Set(selected.flatMap(skill => skill.inputs).filter(role => !supplied.has(role)));
  for (const skill of selected) {
    const roles = new Set();
    for (const child of skill.requires) {
      for (const role of produced.get(child)) roles.add(role);
    }
    for (const input of skill.inputs.toSorted()) {
      if (!supplied.has(input) && !roles.has(input)) {
        blockers.push({code:'MISSING_INPUT', skill:skill.id, input,
          action:'Supply '+input+' to '+skill.id+' or declare a prerequisite that produces it.'});
      }
    }
    // Keep outputs local to this branch. An unrelated earlier writer cannot
    // satisfy an input just because it happened to be ready first.
    for (const output of skill.outputs) {
      if (needed.has(output)) roles.add(output);
      if (!writers.has(output)) writers.set(output,[]);
      writers.get(output).push(skill.id);
    }
    produced.set(skill.id,roles);
  }
  for (const output of [...writers.keys()].sort()) {
    const skills = writers.get(output).sort();
    if (skills.length > 1) blockers.push({code:'MULTIPLE_WRITERS', output, skills,
      action:'Keep one selected writer for '+output+'.'});
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])]));
}
const pin = ({id,version,digest}) => ({id,version,digest});

export function resolveSkills(registry, request, {looks} = {}) {
  validateSkillGraph(registry,{looks});
  const {available, ...normalized} = validate(registry,request);
  const {requested, tools, inputs} = normalized;
  const reasons = [], blockers = [], bindings = new Map();
  const selected = select(registry.skills,requested,reasons);
  checkRoles(selected,inputs,blockers);
  const choices = toolOptions(selected);
  for (const key of Object.keys(tools)) {
    requireField(choices.has(key), 'Remove the unused tool choice for '+key+'.');
  }
  for (const [capability,options] of choices) {
    const explicit = Object.hasOwn(tools,capability);
    const choice = explicit ? tools[capability] : undefined;
    const issue = toolBlocker(capability,options,available,choice);
    if (issue) {
      const skills = selected.filter(s => Object.hasOwn(s.toolGuides,capability)).map(s => s.id).sort();
      blockers.push({...issue,skills});
      continue;
    }
    const guide = choice ?? options.find(id => available.has(id));
    bindings.set(capability,guide);
    reasons.push({capability,guide,explicit});
  }
  const skills = selected.map(pin);
  const guides = [...new Set(bindings.values())].sort().map(id => pin(registry.guides.get(id)));
  const optional = new Set(selected.flatMap(s => s.suggests));
  for (const {id} of selected) optional.delete(id);
  const suggestions = [...optional].sort();
  const schemaVersion = 1;
  const planDigest = blockers.length ? null : digest(canonical({
    schemaVersion,request:normalized,skills,guides,bindings:Object.fromEntries(bindings),
  }));
  return {schemaVersion,skills,guides,reasons,suggestions,blockers,planDigest};
}
