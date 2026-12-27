import {stages} from './studio-stages.mjs';
import {isSkillId} from './skill-files.mjs';
import {qualifications} from './skill-qualification.mjs';

// Combine a skill's own guide declarations with its prerequisites, or the
// declarations of an entire selection when resolving an assignment.
export function toolOptions(selected, inherited = []) {
  const choices = new Map();
  for (const group of [...selected.map(s => Object.entries(s.toolGuides)), ...inherited]) {
    for (const [capability, guides] of group) {
      const prior = choices.get(capability);
      choices.set(capability, prior ? prior.filter(id => guides.includes(id)) : guides.toSorted());
    }
  }
  return new Map([...choices.keys()].sort().map(key => [key,choices.get(key)]));
}

export function toolBlocker(capability, options, available, guide) {
  const issue = (code, action, choices = options) =>
    ({code, action, capability, options:[...choices], ...(guide === undefined ? {} : {guide})});
  if (!options.length) return issue('TOOL_CONFLICT', 'Select skills with a common guide for '+capability+'.');
  if (guide !== undefined && !options.includes(guide)) {
    return issue('TOOL_CONFLICT', 'Choose a compatible guide for '+capability+' from '+options.join(', ')+'.');
  }
  const candidates = guide === undefined ? options : [guide];
  const ready = candidates.filter(id => available.has(id));
  if (!ready.length) return issue('TOOL_UNAVAILABLE', 'Verify availability of '+candidates.join(' or ')+' for '+capability+'.');
  if (ready.length > 1) return issue('TOOL_CHOICE_REQUIRED', 'Choose a guide for '+capability+' from '+ready.join(', ')+'.',ready);
  return null;
}

function fail(code, message) {
  throw Object.assign(new Error(message), {code});
}

// Visit each skill once, keeping the active path for cycle diagnostics. A
// shared prerequisite contributes its effective choices to every parent.
function indexTools(skills, ids) {
  const tools = new Map(), active = new Set();
  // One large prerequisite can be inherited by every row in a listing.
  // Bound the expanded choices before building the blocker descriptions.
  let remaining = 65_536;
  for (const root of ids) {
    const pending = [root];
    while (pending.length) {
      const id = pending.at(-1);
      if (tools.has(id)) { pending.pop(); continue; }
      const skill = skills.get(id);
      if (active.has(id)) {
        const options = toolOptions([skill],skill.requires.map(child => tools.get(child)));
        for (const guides of options.values()) remaining -= Math.max(1,guides.length);
        if (remaining < 0) fail('INVALID_REGISTRY',
          'Limit the registry to 65,536 guide choices including inherited choices. Narrow the local list.');
        tools.set(id, options);
        active.delete(id);
        pending.pop();
        continue;
      }
      active.add(id);
      for (const child of skill.requires.toSorted().reverse()) {
        if (active.has(child)) {
          const path = [...active,child];
          fail('REQUIRED_CYCLE', 'Break the required cycle '+path.slice(path.indexOf(child)).join(' -> ')+'.');
        }
        pending.push(child);
      }
    }
  }
  return tools;
}

export function validateSkillGraph({skills,guides,operations = false}, {available = [], looks} = {}) {
  for (const entry of [...skills.values(),...guides.values()]) {
    if (Object.hasOwn(entry,'operations') !== operations || (entry.schemaVersion === 2 && !operations)) {
      fail('INVALID_REGISTRY','Keep the complete operation registry separate from reading previews.');
    }
  }
  const ids = [...skills.keys()].sort(), ready = new Set(available);
  const parents = new Map(ids.map(id => [id,[]]));
  const reference = id => isSkillId(id) ? ' '+id : '';
  function requireSkill(id, source) {
    if (!skills.has(id)) fail('UNKNOWN_SKILL', 'Unknown skill'+reference(id)+'. Check '+source+'.');
  }
  function requireTool(id, source) {
    if (!guides.has(id)) fail('UNKNOWN_TOOL', 'Unknown tool guide'+reference(id)+'. Check '+source+'.');
  }
  function requireStage(id, source) {
    if (!stages.some(s => s.id === id)) fail('UNKNOWN_STAGE', 'Unknown Studio stage'+reference(id)+'. Check '+source+'.');
  }
  for (const id of ids) {
    const skill = skills.get(id);
    for (const stage of skill.stages) requireStage(stage,id);
    for (const key of ['requires','suggests','related']) {
      for (const link of skill[key]) requireSkill(link,id+'.'+key);
    }
    for (const dep of skill.requires) {
      for (const stage of skill.stages) {
        if (!skills.get(dep).stages.includes(stage)) {
          fail('INCOMPATIBLE_STAGE', id+' requires '+dep+' to support '+stage+'. Check the declared stages.');
        }
      }
      parents.get(dep).push(id);
    }
    for (const guide of Object.values(skill.toolGuides).flat()) requireTool(guide,id+'.toolGuides');
  }
  for (const guide of ready) requireTool(guide,'the host inventory');
  for (const [look, roots] of Object.entries(looks ?? {})) {
    for (const id of roots) requireSkill(id,'look '+look);
  }
  return {ids, ready, parents, tools:indexTools(skills,ids), requireSkill, requireStage, requireTool};
}

// Method reviews are per package. Combining two reviewed methods can still
// require a change of output ownership. Visit a shared producer only once.
function compatibleWriters(skills,root) {
  const selected = new Set([root]), outputs = new Set();
  for (const id of selected) {
    const skill = skills.get(id);
    for (const role of skill.outputs) {
      if (outputs.has(role)) return false;
      outputs.add(role);
    }
    for (const child of skill.requires) selected.add(child);
  }
  return true;
}

export function createSkillIndex(registry, host = {}) {
  const {skills} = registry, {looks} = host;
  const {ids,ready,parents,tools,requireSkill,requireStage,requireTool} = validateSkillGraph(registry,host);

  function coverage(reviews) {
    const counts = {gap:0,draft:0,covered:0};
    const methods = new Set(), routes = new Map();
    if (registry.operations) {
      const report = qualifications(registry,{available:[...ready]},reviews);
      const reviewed = new Set(report.skills.filter(s => s.status === 'qualified').map(s => s.id));
      // indexTools inserts every prerequisite before its consumers.
      for (const id of tools.keys()) {
        const skill = skills.get(id);
        if (reviewed.has(id) && skill.requires.every(dep => methods.has(dep))
            && compatibleWriters(skills,id)) methods.add(id);
        const options = toolOptions([skill],skill.requires.map(dep => routes.get(dep)));
        for (const [capability,required] of Object.entries(skill.operations)) {
          options.set(capability,options.get(capability).filter(guide => required.every(operation =>
            report.operations.some(row => row.id === guide && row.capability === capability
              && row.operation === operation && row.eligible))));
        }
        routes.set(id,options);
      }
    }
    const rows = stages.map(({id,label}) => {
      const candidates = [];
      for (const key of ids) {
        const skill = skills.get(key);
        if (!skill.stages.includes(id)) continue;
        const pending = methods.has(key) ? [] : ['method-review'];
        if ([...tools.get(key).keys()].some(cap => !routes.get(key)?.get(cap)?.length)) pending.push('operation-proof');
        candidates.push({id:key,version:skill.version,status:pending.length ? 'draft' : 'covered',pending});
      }
      const status = candidates.some(c => c.status === 'covered') ? 'covered' : candidates.length ? 'draft' : 'gap';
      counts[status]++;
      return {id,label,status,skills:candidates};
    });
    return {schemaVersion:1,counts,stages:rows};
  }

  function list({stage,tool,look} = {}) {
    if (stage !== undefined) requireStage(stage,'the stage filter');
    if (tool !== undefined) requireTool(tool,'the tool filter');
    let members;
    if (look !== undefined) {
      if (!looks) fail('MISSING_LOOK_CATALOG', 'Supply a host look catalog or omit the look filter.');
      if (!Object.hasOwn(looks,look)) fail('UNKNOWN_LOOK', 'Choose a look from the host catalog.');
      members = new Set(looks[look]);
      for (const id of members) for (const dep of skills.get(id).requires) members.add(dep);
    }
    const rows = [];
    for (const id of ids) {
      const {version,description,stages} = skills.get(id);
      if ((members && !members.has(id)) || (stage && !stages.includes(stage))) continue;
      const choices = tools.get(id);
      if (tool && ![...choices.values()].some(options => options.includes(tool))) continue;
      const blockers = [];
      for (const [capability, options] of choices) {
        const blocker = toolBlocker(capability,options,ready,options.includes(tool) ? tool : undefined);
        if (blocker) blockers.push(blocker);
      }
      rows.push({id,version,description,stages:[...stages],blockers});
    }
    return rows;
  }

  function show(id) {
    requireSkill(id,'the selected ID');
    // Breadth first, with parents already in ASCII order, gives one stable
    // shortest path per consumer even when a diamond has many routes.
    const paths = new Map([[id,[id]]]);
    for (const [node,path] of paths) {
      for (const parent of parents.get(node)) if (!paths.has(parent)) paths.set(parent,[parent,...path]);
    }
    paths.delete(id);
    const requiredBy = [...paths.keys()].sort().map(id => ({id,path:paths.get(id)}));
    const {schemaVersion,version,description,digest,stages,inputs,outputs,requires,suggests,related,toolGuides} = skills.get(id);
    const metadata = structuredClone({schemaVersion,id,version,description,digest,stages,inputs,outputs,
      requires,suggests,related,toolGuides});
    if (registry.operations) metadata.operations = structuredClone(skills.get(id).operations);
    return {...metadata,requiredBy};
  }
  return {list,show,coverage};
}
