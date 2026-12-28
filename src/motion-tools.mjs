import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {operationSpec} from './skill-operation-specs.mjs';

const catalogURL = new URL('../docs/motion-tools.json', import.meta.url);
const usage = `folio motion tools [search words] [--json] [--host FILE --reviews DIR]
Search names, roles, handoff types and upstream accounts. Use --json for entry points and provenance.
Supply both trusted paths to check operation reviews and catalog conflicts.
Include workshop-callout to check placement. Browser tools default to timed-plate.`;

function reviewedTool(tool, operations, terms) {
  const id = tool.name.toLowerCase();
  const operation = terms.find(term => operationSpec(id,term)) ?? operationSpec(id)?.id;
  const row = operations.find(op => op.id === id && op.operation === operation);
  if (!row) return tool;
  const qualification = {...row, conflict: tool.handoff !== row.handoff};
  const result = {...tool, catalogHandoff: tool.handoff, catalogUsage: tool.usage, qualification};
  if (row.eligible) {
    result.handoff = row.handoff;
    result.usage = operation === 'plate-check'
      ? 'Check the silent H.264 plate with folio-cut-check before assembly. Review final sound and captions separately.'
      : operation === 'workshop-callout'
      ? 'Plan a Workshop callout with folio-label-placement. This review covers the two example formats only.'
      : id === 'blender'
      ? 'Use folio-visual blender with a trusted scene and shot cues. This review covers keyed slider motion only.'
      : `Use folio-visual ${row.id} with a declared composition and shot cues. This review covers cue timing only.`;
  }
  return result;
}

function note(tool) {
  const q = tool.qualification;
  if (!q) return '';
  const details = [q.operation, q.status, q.eligible ? 'eligible' : 'blocked'];
  if (!q.ready) details.push('runtime unavailable');
  if (!q.approved) details.push('outside host inventory');
  if (q.conflict) details.push(`conflict between catalog ${tool.catalogHandoff} and guide ${q.handoff}`);
  return '  '+details.join(' · ');
}

export async function motionTools(args) {
  const invalid = (code, message) => {
    console.error(args.includes('--json') ? JSON.stringify({code,message}) : message);
    process.exitCode = 2;
  };
  let parsed;
  try {
    parsed = parseArgs({
      args, allowPositionals: true, tokens: true,
      options: {json: {type: 'boolean'}, help: {type: 'boolean', short: 'h'},
        host: {type: 'string'}, reviews: {type: 'string'}},
    });
  } catch {
    return invalid('INVALID_INPUT','Invalid arguments. See folio motion tools --help.');
  }
  const {positionals, values, tokens} = parsed;
  if (values.help) {
    console.log(usage);
    return;
  }
  const catalog = JSON.parse(readFileSync(catalogURL, 'utf8'));
  const terms = positionals.join(' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const paths = tokens.filter(t => t.kind === 'option' && ['host','reviews'].includes(t.name));
  if (paths.length) {
    if (paths.length !== 2 || !values.host?.trim() || !values.reviews?.trim()) {
      return invalid('INVALID_INPUT','Supply --host FILE and --reviews DIR together, once each.');
    }
    const {catalogQualifications} = await import('./skills-cli.mjs');
    try {
      const {operations} = await catalogQualifications({host: values.host, reviews: values.reviews});
      catalog.tools = catalog.tools.map(tool => reviewedTool(tool,operations,terms));
    } catch (error) {
      return invalid(error.code ?? 'INVALID_INPUT','Check the trusted host, operation registry and review history.');
    }
  }
  const tools = catalog.tools.filter(tool => {
    const searchable = [tool.name, tool.repo, tool.role, tool.handoff, tool.usage, ...tool.sources,
      tool.qualification?.operation,tool.qualification?.status,tool.qualification?.conflict ? 'conflict' : ''].join(' ').toLowerCase();
    return terms.every(term => searchable.includes(term));
  });
  if (values.json) {
    console.log(JSON.stringify({...catalog, tools}, null, 2));
    return;
  }
  if (terms.length === 0) {
    console.log(tools.map(tool => `${tool.name.padEnd(20)} ${tool.handoff.padEnd(17)} ${tool.role}${note(tool)}`).join('\n'));
    console.log('\nUse folio motion tools <name> for a handoff and upstream link.');
    return;
  }
  if (!tools.length) {
    console.log('No matching motion tools.');
    return;
  }
  for (const tool of tools) {
    console.log(`${tool.name}  [${tool.handoff}]${note(tool)}\n${tool.role}\n${tool.usage}\n${tool.upstream}\n`);
  }
}
