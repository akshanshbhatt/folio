import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';

const catalogURL = new URL('../docs/motion-tools.json', import.meta.url);
const usage = 'folio motion tools [search words] [--json]\nSearch names, roles, handoff types and upstream accounts. Use --json for entry points and provenance.';

export function motionTools(args) {
  const {positionals, values} = parseArgs({
    args, allowPositionals: true,
    options: {json: {type: 'boolean'}, help: {type: 'boolean', short: 'h'}},
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const catalog = JSON.parse(readFileSync(catalogURL, 'utf8'));
  const terms = positionals.join(' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const tools = catalog.tools.filter(tool => {
    const searchable = [tool.name, tool.repo, tool.role, tool.handoff, tool.usage, ...tool.sources].join(' ').toLowerCase();
    return terms.every(term => searchable.includes(term));
  });
  if (values.json) {
    console.log(JSON.stringify({...catalog, tools}, null, 2));
    return;
  }
  if (terms.length === 0) {
    console.log(tools.map(tool => `${tool.name.padEnd(20)} ${tool.handoff.padEnd(17)} ${tool.role}`).join('\n'));
    console.log('\nUse folio motion tools <name> for a handoff and upstream link.');
    return;
  }
  if (!tools.length) {
    console.log('No matching motion tools.');
    return;
  }
  for (const tool of tools) {
    console.log(`${tool.name}  [${tool.handoff}]\n${tool.role}\n${tool.usage}\n${tool.upstream}\n`);
  }
}
