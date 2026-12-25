import {closeSync, constants, fstatSync, lstatSync, openSync, readSync} from 'node:fs';
import {duplicateJsonKey} from './common.mjs';

export const limits = Object.freeze({packetBytes:128 * 1024, textUnits:12000, comments:5});
const actions = {
  INVALID_REQUEST:'Check the fields and reviewed digest against studio ops describe.',
  UNSUPPORTED_VERSION:'Check the supported version with studio ops describe.',
  UNAVAILABLE:'Ask the owner to check access and the saved history.',
  CONTEXT_LIMIT:'Review the complete text and discussion locally in Studio.',
  STALE_TARGET:'Keep the draft, compare the current Script and plan again.',
  STALE_INPUT:'Keep the draft, review the updated assignment and plan again.',
  BUSY:'Wait for the writer to finish and retry the same request.',
  ID_REUSED:'Stop and ask the owner to check the operation history.',
  CANCELLED:'Check the saved history before continuing.',
  UNKNOWN_RESULT:'Check the saved history and retry only the same approved plan.',
};

// Keep discovery and the local validator on the same small set of schema keywords.
const object = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false});
const integer = (minimum = 0) => ({type:'integer', minimum, maximum:Number.MAX_SAFE_INTEGER});
const string = maxLength => ({type:'string', maxLength, description:'Length limit in UTF-16 units.'});
const version = {const:1}, target = {const:'script'};
const video = {type:'string', maxLength:80, pattern:'^(?!projects$)[a-z0-9]+(?:-[a-z0-9]+)*$'};
const hash = {type:'string', pattern:'^[a-f0-9]{64}$'};
const dimension = {type:['integer','null'], minimum:1, maximum:16384};
const text = string(limits.textUnits);
const replacement = {...text, pattern:'\\S'};
const assignment = {version, video, target, base:integer(1), inputs:object({story:integer()}), assignmentDigest:hash};
const read = object({
  ...assignment, text, story:text, direction:object({brief:string(20000), compute:string(20000)}),
  format:object({name:{enum:['unset','hd','uhd','short','custom']}, width:dimension, height:dimension}),
  comments:{type:'array', maxItems:limits.comments, items:object({text:string(8000), version:integer()})},
  omittedComments:integer(),
});
const plan = object({
  ...assignment, text:replacement, changedFields:{type:'array', minItems:1, maxItems:1, items:{const:'outputs.text'}},
  revision:integer(2), status:{const:'draft'},
  operationId:{type:'string', pattern:'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'},
  planDigest:hash,
});
const receipt = object({version, target, revision:integer(2), replayed:{type:'boolean'}});
const requests = {
  read:object({version, operation:{const:'read'}, video, target}),
  plan:object({version, operation:{const:'plan'}, read, text:replacement}),
  apply:object({version, operation:{const:'apply'}, plan, accept:hash}),
};
const fields = ['request','operation','read','plan','accept','file','history','script', ...read.required, ...plan.required,
  'replayed','brief','compute','name','width','height','code','field','action'];
const error = object({version, code:{enum:Object.keys(actions)}, field:{enum:[...new Set(fields)]}, action:{enum:Object.values(actions)}});
const schemas = {read, plan, receipt, error, text:replacement};

export function describeOperations() {
  return structuredClone({version:1, operations:Object.keys(requests), limits, requests, results:{read, plan, apply:receipt}, error});
}

export class OperationError extends Error {
  constructor(code, field = 'request') {
    if (!Object.hasOwn(actions, code)) code = 'INVALID_REQUEST';
    super(actions[code]);
    this.code = code;
    this.field = fields.includes(field) ? field : 'request';
  }
  toJSON() {
    return {version:1, code:this.code, field:this.field, action:this.message};
  }
}

function check(schema, value, field) {
  const invalid = () => { throw new OperationError('INVALID_REQUEST', field); };
  const oversized = () => { throw new OperationError('CONTEXT_LIMIT', field); };
  if (schema === version && Number.isSafeInteger(value) && value !== 1) throw new OperationError('UNSUPPORTED_VERSION','version');
  if ('const' in schema) {
    if (value !== schema.const) invalid();
  } else if (schema.enum) {
    if (!schema.enum.includes(value)) invalid();
  } else if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== schema.required.length) invalid();
    for (const key of schema.required) {
      if (!Object.hasOwn(value,key)) invalid();
      check(schema.properties[key], value[key], key);
    }
    if (schema === plan && value.revision !== value.base + 1) invalid();
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < schema.minItems) invalid();
    if (value.length > schema.maxItems) {
      if (field === 'comments') oversized();
      invalid();
    }
    for (const item of value) check(schema.items, item, field);
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || !value.isWellFormed()) invalid();
    if (value.length > schema.maxLength) {
      if (field === 'video') invalid();
      oversized();
    }
    if (schema.pattern && !new RegExp(schema.pattern,'u').test(value)) invalid();
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') invalid();
  } else if (!(schema === dimension && value === null)) {
    if (!Number.isSafeInteger(value) || value < schema.minimum || value > schema.maximum) invalid();
  }
}

export function validatePacket(kind, value) {
  const [table, key] = kind === 'request' ? [requests, value?.operation] : [schemas, kind];
  if (typeof key !== 'string' || !Object.hasOwn(table,key)) throw new OperationError('INVALID_REQUEST');
  check(table[key], value, kind);
  if (Buffer.byteLength(JSON.stringify(value)) + 1 > limits.packetBytes) throw new OperationError('CONTEXT_LIMIT',kind);
  return value;
}

// Bound reads even if a file grows or changes type between inspection and open.
function readBytes(path) {
  if (typeof path !== 'string' || !path || !lstatSync(path).isFile()) throw new OperationError('INVALID_REQUEST','file');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new OperationError('INVALID_REQUEST','file');
    if (stat.size > limits.packetBytes) throw new OperationError('CONTEXT_LIMIT','file');
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const n = readSync(fd, bytes, used, bytes.length - used);
      if (!n) break;
      used += n;
    }
    if (used !== stat.size) throw new OperationError('UNAVAILABLE','file');
    return bytes.subarray(0,used);
  } finally { closeSync(fd); }
}

export function readOperationFile(path, kind) {
  if (!['read','plan','text'].includes(kind)) throw new OperationError('INVALID_REQUEST');
  let bytes;
  try { bytes = readBytes(path); }
  catch (err) {
    if (err instanceof OperationError) throw err;
    throw new OperationError('UNAVAILABLE','file');
  }
  try {
    const source = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    if (kind === 'text') return validatePacket(kind,source);
    const value = JSON.parse(source, (key, item, context) => {
      // Host packets use plain integers. Reject tokens that round to a different value.
      if (typeof item === 'number' && context.source !== String(item)) throw new OperationError('INVALID_REQUEST',kind);
      return item;
    });
    if (duplicateJsonKey(source) !== undefined) throw new OperationError('INVALID_REQUEST',kind);
    return validatePacket(kind,value);
  } catch (err) {
    if (err instanceof OperationError) throw err;
    throw new OperationError('INVALID_REQUEST',kind);
  }
}
