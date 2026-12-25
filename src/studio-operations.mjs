import {parseArgs} from 'node:util';
import {safeId} from './common.mjs';
import {applyScriptPlan, scriptSnapshot, stages} from './studio.mjs';
import {planScript, readScript, scriptDigest} from './studio-script.mjs';
import {describeOperations, OperationError, readOperationFile, validatePacket} from './studio-operation-schema.mjs';

const help = `folio studio ops DIR describe
folio studio ops DIR read VIDEO script
folio studio ops DIR plan --read READ.json --text-file DRAFT.txt
folio studio ops DIR apply --plan PLAN.json --accept REVIEWED_DIGEST

For existing Scripts only. Save read and plan output in private files outside the project.
Compare the exact text and Story before approving planDigest. Keep the draft on conflict.
Retry an interrupted apply with the same approved plan. See docs/studio-operations.md.
Results are JSON on stdout, errors are JSON on stderr.`;

function parse(args) {
  let parsed;
  try {
    parsed = parseArgs({args, allowPositionals:true, tokens:true, options:{
      read:{type:'string'}, 'text-file':{type:'string'}, plan:{type:'string'}, accept:{type:'string'}, json:{type:'boolean'},
    }});
  } catch { throw new OperationError('INVALID_REQUEST'); }
  const {values, positionals, tokens} = parsed;
  const [folder, operation, video, target] = positionals;
  const flags = tokens.filter(t => t.kind === 'option' && t.name !== 'json').map(t => t.name).sort();
  const wanted = {describe:'', read:'', plan:'read text-file', apply:'accept plan'};
  if (!folder || !Object.hasOwn(wanted, operation) || flags.join(' ') !== wanted[operation] ||
      positionals.length !== (operation === 'read' ? 4 : 2)) throw new OperationError('INVALID_REQUEST');
  if (operation === 'describe') return {folder};
  const request = {version:1, operation};
  if (operation === 'read') {
    if (target !== 'script' && (stages.some(s => s.id === target) ||
        (target.startsWith('scene/') && safeId(target.slice(6))))) throw new OperationError('UNAVAILABLE','target');
    Object.assign(request, {video, target});
  } else if (operation === 'plan') {
    request.read = readOperationFile(values.read, 'read');
    request.text = readOperationFile(values['text-file'], 'text');
  } else {
    request.plan = readOperationFile(values.plan, 'plan');
    request.accept = values.accept;
  }
  return {folder, request:validatePacket('request', request)};
}

// Read-only commands never create a lock directory. Compare complete assignments
// after projection and retry one torn read before asking the owner to reread.
function project(folder, request) {
  const video = request.video ?? request.read.video;
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = scriptSnapshot(folder, video);
    const result = request.operation === 'read' ? readScript(snapshot) : planScript(snapshot, request.read, request.text);
    if (result.assignmentDigest === scriptDigest(scriptSnapshot(folder, video))) return result;
  }
  throw new OperationError('STALE_INPUT', 'assignmentDigest');
}

export async function studioOperation(folder, request, signal) {
  validatePacket('request', request);
  try {
    if (request.operation !== 'apply') return project(folder, request);
    const receipt = await applyScriptPlan(folder, request.plan, request.accept, signal);
    return validatePacket('receipt', receipt);
  } catch (error) {
    if (error instanceof OperationError) throw error;
    if (error.code === 'LOCK_TIMEOUT') throw new OperationError('BUSY');
    if (error.name === 'AbortError') throw new OperationError('CANCELLED');
    // A project, file or parser error can contain private data.
    throw new OperationError('UNAVAILABLE');
  }
}

export async function operationCli(args) {
  if (args.length === 1 && ['--help','-h'].includes(args[0])) return console.log(help);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const {folder, request} = parse(args);
    const result = request ? await studioOperation(folder, request, controller.signal) : describeOperations();
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(JSON.stringify(error instanceof OperationError ? error : new OperationError('INVALID_REQUEST')));
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
