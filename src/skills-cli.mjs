import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {ROOT} from './common.mjs';
import {isSkillId, loadSkillFiles, readJsonFile} from './skill-files.mjs';
import {createSkillIndex} from './skill-index.mjs';

const help = `folio skills check
folio skills coverage
folio skills list [--stage ID] [--tool ID] [--look ID]
folio skills show ID [--example]
folio skills resolve --request FILE

All commands accept --json, --registry FILE (additional trusted list)
and --host FILE (trusted guide availability and optional look catalog).
Only show --example prints the worked reference. Nothing is executed.
Coverage lists every Studio stage. Gaps and drafts are successful reads.
Exit 0 for success, 2 for invalid data and 3 for a blocked preview.
See docs/skills.md for the Workshop walkthrough.`;

function invalid(message, code = 'INVALID_INPUT') {
  throw Object.assign(new Error(message), {code});
}

function argumentsFor(args) {
  const options = {help:{type:'boolean',short:'h'}, json:{type:'boolean'}, example:{type:'boolean'}};
  for (const key of ['registry','host','stage','tool','look','request']) options[key] = {type:'string'};
  const {values, positionals, tokens} = parseArgs({args, options, tokens:true, allowPositionals:true});
  const [command,id] = positionals;
  if (values.help || !args.length) return {help:true};
  const flags = new Map([['check',[]], ['coverage',[]], ['show',['example']], ['list',['stage','tool','look']], ['resolve',['request']]]);
  if (!flags.has(command) || positionals.length !== (command === 'show' ? 2 : 1)) invalid(help);
  const valid = new Set(['json','registry','host', ...flags.get(command)]);
  for (const {kind,name,value} of tokens) {
    if (kind === 'option' && (!valid.delete(name) || value === '')) invalid('Use each option once with its command. See folio skills --help.');
  }
  if (command === 'resolve' && !values.request) invalid('Supply --request FILE.');
  return {command,id,...values};
}

function readInput(file, label) {
  try { return readJsonFile(resolve(file),label); }
  catch (error) {
    if (error.code !== 'INVALID_REGISTRY') throw error;
    invalid(error.message, label === 'host' ? 'INVALID_HOST' : 'INVALID_REQUEST');
  }
}

function readHost(file) {
  if (!file) return {available:[]};
  const host = readInput(file,'host');
  const record = obj => obj && typeof obj === 'object' && !Array.isArray(obj);
  const ids = list => Array.isArray(list) && list.every(isSkillId) && new Set(list).size === list.length;
  if (!record(host) || host.schemaVersion !== 1 || !ids(host.available)
      || Object.keys(host).some(key => !['schemaVersion','available','looks'].includes(key))) {
    invalid('Use host schemaVersion 1 with unique available guide IDs and optional looks.','INVALID_HOST');
  }
  if (host.looks !== undefined && (!record(host.looks)
      || Object.entries(host.looks).some(([key,value]) => !isSkillId(key) || !ids(value)))) {
    invalid('Map each host look ID to an array of unique skill IDs.','INVALID_HOST');
  }
  return host;
}

function print(value, json) {
  if (json) return console.log(JSON.stringify(value));
  if (typeof value === 'string') return process.stdout.write(value);
  if (Array.isArray(value)) {
    if (!value.length) console.log('No matching skills.');
    for (const item of value) {
      console.log(item.id+'@'+item.version+'  '+item.description);
      for (const issue of item.blockers) console.log('  '+issue.code+'  '+issue.action);
    }
    return;
  }
  if (value.counts) {
    const {gap,draft,covered} = value.counts;
    console.log(gap+' gap'+(gap === 1 ? '' : 's')+', '+draft+' draft'+(draft === 1 ? '' : 's')+' and '+covered+' covered');
    for (const stage of value.stages) {
      console.log(stage.label+' ('+stage.id+')  '+stage.status);
      for (const skill of stage.skills) {
        console.log('  '+skill.id+'@'+skill.version+'  '+skill.status+'  '+skill.pending.join(', '));
      }
    }
    return;
  }
  if (typeof value.skills === 'number') {
    return console.log('Registry valid. Skills '+value.skills+', guides '+value.guides+'.');
  }
  if (value.id) {
    console.log(value.id+'@'+value.version+'  '+value.description);
    for (const key of ['stages','inputs','outputs','requires','suggests','related']) {
      const label = key[0].toUpperCase()+key.slice(1);
      console.log(label.padEnd(10)+(value[key].join(', ') || 'none'));
    }
    for (const [capability, guides] of Object.entries(value.toolGuides)) {
      console.log('Guides    '+capability+' → '+guides.join(' or '));
    }
    for (const {path} of value.requiredBy) console.log('Used by   '+path.join(' → '));
    return;
  }
  console.log(JSON.stringify(value,null,2));
}

export async function skillsCli(args) {
  try {
    const o = argumentsFor(args);
    if (o.help) return console.log(help);
    const registries = [join(ROOT,'skills/registry.json')];
    if (o.registry) registries.push(resolve(o.registry));
    const files = loadSkillFiles(registries);
    const host = readHost(o.host);
    // The planner validates the graph itself so direct host calls get the
    // same checks. Build it only once per command.
    const index = o.command === 'resolve' ? null : createSkillIndex(files,host);
    switch (o.command) {
      case 'check':
        return print({skills:files.skills.size,guides:files.guides.size},o.json);
      case 'coverage':
        return print(index.coverage(),o.json);
      case 'list':
        return print(index.list(o),o.json);
      case 'show':
        return print(o.example ? files.readExample(o.id) : index.show(o.id),o.json);
      case 'resolve': {
        const request = readInput(o.request,'request');
        if (!request || typeof request !== 'object' || Array.isArray(request) || Object.hasOwn(request,'available')) {
          invalid('Supply a request object. Only the host can declare guide availability.','INVALID_REQUEST');
        }
        const {resolveSkills} = await import('./skill-plan.mjs');
        const plan = resolveSkills(files,{...request,available:host.available},host);
        if (plan.blockers.length) process.exitCode = 3;
        return print(plan,o.json);
      }
    }
  } catch (err) {
    const {code,message} = err.code?.startsWith('ERR_PARSE_ARGS_')
      ? {code:'INVALID_INPUT',message:'Invalid arguments. See folio skills --help.'}
      : err;
    console.error(args.includes('--json') ? JSON.stringify({code,message}) : code+'  '+message);
    process.exitCode = 2;
  }
}
