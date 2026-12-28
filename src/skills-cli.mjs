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
folio skills prove remotion|hyperframes --operation timed-plate
folio skills prove remotion|hyperframes --operation workshop-callout --out DIR
folio skills prove blender --operation keyed-slider
folio skills prove ffmpeg --operation plate-check
folio skills qualifications --reviews DIR [--host FILE]
folio skills review ID --reviews DIR --decision qualified|retired
  --reviewer ID --pin DIGEST --base empty|DIGEST [--operation ID]
  [--proof FILE --proof-digest DIGEST] [--editorial FILE]

All commands accept --json. Use --registry FILE for a trusted extra list.
The first five commands accept --host FILE for trusted inventory and
--operations for the reviewed operations registry. In that mode coverage and
resolve also require --reviews DIR. Only prove runs the test render.
Workshop proof writes a private pair. Review requires its editorial checklist.
Only review writes decisions. Only show --example prints a reference.
Coverage lists every Studio stage. Gaps and drafts are successful reads.
Exit 0 for success, 2 for invalid data and 3 for a blocked preview.
See docs/skills.md, docs/skill-qualification.md, docs/blender-qualification.md,
docs/workshop-qualification.md and docs/finish-qualification.md.`;

function invalid(message, code = 'INVALID_INPUT') {
  throw Object.assign(new Error(message), {code});
}

function argumentsFor(args) {
  const options = {help:{type:'boolean',short:'h'}, json:{type:'boolean'}, example:{type:'boolean'}};
  options.operations = {type:'boolean'};
  for (const key of ['registry','host','stage','tool','look','request','operation','reviews','decision',
    'reviewer','pin','base','proof','proof-digest','editorial','out']) options[key] = {type:'string'};
  const {values, positionals, tokens} = parseArgs({args, options, tokens:true, allowPositionals:true});
  const [command,id] = positionals;
  if (values.help || !args.length) return {help:true};
  const flags = new Map([['check',[]], ['coverage',['reviews']], ['show',['example']], ['list',['stage','tool','look']],
    ['resolve',['request','reviews']], ['prove',['operation','out']], ['qualifications',['reviews','host']],
    ['review',['reviews','operation','decision','reviewer','pin','base','proof','proof-digest','editorial']]]);
  if (!flags.has(command) || positionals.length !== (['show','review','prove'].includes(command) ? 2 : 1)) invalid(help);
  const pilot = ['prove','review','qualifications'].includes(command);
  const valid = new Set(['json','registry', ...flags.get(command)]);
  if (!pilot) { valid.add('host'); valid.add('operations'); }
  for (const {kind,name,value} of tokens) {
    if (kind === 'option' && (!valid.delete(name) || value === '')) invalid('Use each option once with its command. See folio skills --help.');
  }
  if (command === 'resolve' && !values.request) invalid('Supply --request FILE.');
  if (pilot) values.operations = true;
  if (values.reviews && !values.operations) invalid('Use --reviews with --operations.');
  if (values.operations && flags.get(command).includes('reviews') && !values.reviews) invalid('Supply --reviews DIR.');
  if (command === 'review' && !['pin','base','reviewer','decision'].every(key => values[key])) invalid(help);
  if (command === 'prove' && !values.operation) invalid('Choose timed-plate, workshop-callout, keyed-slider or plate-check with --operation.');
  return {command,id,...values};
}

function readInput(file, label) {
  try { return readJsonFile(resolve(file),label); }
  catch (error) {
    if (error.code !== 'INVALID_REGISTRY') throw error;
    invalid(error.message, label === 'host' ? 'INVALID_HOST' : 'INVALID_REQUEST');
  }
}

export function readHost(file) {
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

function loadRegistry(o) {
  const registries = [join(ROOT,o.operations ? 'skills/operations.json' : 'skills/registry.json')];
  if (o.registry) registries.push(resolve(o.registry));
  return loadSkillFiles(registries,{operations:o.operations});
}

export async function catalogQualifications(options) {
  const registry = loadRegistry({operations:true});
  const host = readHost(options.host);
  createSkillIndex(registry,host);
  const {qualifications} = await import('./skill-qualification.mjs');
  return qualifications(registry,host,options.reviews);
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
  if (value.id && value.stages) {
    console.log(value.id+'@'+value.version+'  '+value.description);
    for (const key of ['stages','inputs','outputs','requires','suggests','related']) {
      const label = key[0].toUpperCase()+key.slice(1);
      console.log(label.padEnd(10)+(value[key].join(', ') || 'none'));
    }
    for (const [capability, guides] of Object.entries(value.toolGuides)) {
      console.log('Guides    '+capability+' → '+guides.join(' or '));
      if (value.operations) console.log('Requires  '+value.operations[capability].join(', '));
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
    const reload = () => loadRegistry(o);
    const files = reload();
    const host = readHost(o.host);
    // The planner validates the graph itself so direct host calls get the
    // same checks. Build it only once per command.
    const index = o.command === 'resolve' ? null : createSkillIndex(files,host);
    if (['prove','review','qualifications'].includes(o.command)) {
      const {qualifications,proveOperation,reviewSelection} = await import('./skill-qualification.mjs');
      if (o.command === 'prove') {
        if (o.operation !== 'workshop-callout') return print(await proveOperation(files,o.id,o.operation,reload,o),o.json);
        const controller = new AbortController();
        const cancel = () => controller.abort();
        process.on('SIGINT',cancel);
        process.on('SIGTERM',cancel);
        try {
          const proof = await proveOperation(files,o.id,o.operation,reload,{out:o.out,signal:controller.signal});
          return print(proof,o.json);
        } finally {
          process.off('SIGINT',cancel);
          process.off('SIGTERM',cancel);
        }
      }
      if (o.command === 'review') return print(await reviewSelection(files,o,reload),o.json);
      return print(qualifications(files,host,o.reviews),o.json);
    }
    switch (o.command) {
      case 'check':
        return print({skills:files.skills.size,guides:files.guides.size},o.json);
      case 'coverage':
        return print(index.coverage(o.reviews),o.json);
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
        const plan = resolveSkills(files,{...request,available:host.available},{...host,reviews:o.reviews});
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
