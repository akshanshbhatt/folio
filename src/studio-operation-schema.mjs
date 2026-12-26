import {closeSync, constants, fstatSync, lstatSync, openSync, readSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {duplicateJsonKey} from './common.mjs';
import {stages} from './studio-stages.mjs';

export const limits = Object.freeze({packetBytes:128 * 1024, textUnits:12000, comments:5, defaultRows:20, maxRows:50});
const actions = {
  INVALID_REQUEST:'Check the fields and reviewed digest against studio ops describe.',
  UNSUPPORTED_VERSION:'Check the supported version with studio ops describe.',
  UNAVAILABLE:'Ask the owner to check access and the saved history.',
  CONTEXT_LIMIT:'Review the complete text and discussion locally in Studio.',
  STALE_TARGET:'Keep the draft, compare the current Script and plan again.',
  STALE_INPUT:'Keep the draft, review the updated assignment and plan again.',
  STALE_CURSOR:'Discard the partial listing and start again at the first page.',
  BUSY:'Wait for the writer to finish and retry the same request.',
  ID_REUSED:'Stop and ask the owner to check the operation history.',
  CANCELLED:'Check the saved history before continuing.',
  UNKNOWN_RESULT:'Check the saved history and retry only the same approved plan.',
};

// Keep discovery and the local validator on the same small set of schema keywords.
const object = (properties, optional = []) => ({type:'object', properties,
  required:Object.keys(properties).filter(key => !optional.includes(key)), additionalProperties:false});
const integer = (minimum = 0) => ({type:'integer', minimum, maximum:Number.MAX_SAFE_INTEGER});
const string = maxLength => ({type:'string', maxLength, description:'Length limit in UTF-16 units.'});
const version = {const:1}, target = {const:'script'};
const idPattern = '(?!projects$)[a-z0-9]+(?:-[a-z0-9]+)*';
const video = {type:'string', maxLength:80, pattern:'^' + idPattern + '$'};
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
const savedOperation = object({operationId:plan.properties.operationId, actorId:hash, requestFingerprint:hash});

// Stored metadata is private. Never describe it as a caller-supplied packet
// or report its individual fields in a validation failure.
export function checkSavedOperation(operation, text) {
  try {
    check(savedOperation,operation);
    check(replacement,text);
  } catch {
    throw new OperationError('UNAVAILABLE','history');
  }
}

const stage = {enum:stages.map(s => s.id)};
const scene = {type:'string', maxLength:video.maxLength + 6, pattern:'^scene/' + idPattern + '$'};
const targetId = {type:'string', maxLength:scene.maxLength,
  pattern:'^(?:' + stage.enum.join('|') + '|scene/' + idPattern + ')$'};
const revisionId = {type:'string', pattern:'^v[1-9][0-9]*$'};
const targetParent = object({kind:{const:'target'}, video, target:targetId});
const targetNext = {const:['inputs','consumers','revisions']};
const stageItem = object({kind:{enum:['stage']}, id:stage, label:{enum:stages.map(s => s.label)}, revision:integer(), next:targetNext});
const sceneItem = object({kind:{enum:['scene']}, id:scene, label:scene, revision:integer(), next:targetNext});
const targets = {oneOf:[stageItem, sceneItem]};
const videoItem = object({kind:{const:'video'}, id:video, label:video, revision:integer(1), next:{const:['targets']}});
const revisionItem = object({kind:{const:'revision'}, id:revisionId, label:revisionId, revision:integer(1), next:{const:[]}});

// One relation fixes both the parent shape and the allowed rows. Reuse the
// same alternatives for discovery, request validation and result validation.
const relations = [
  {kinds:['video'], parent:object({kind:{const:'project'}}), item:videoItem},
  {kinds:['target'], parent:object({kind:{const:'video'}, id:video}), item:targets},
  {kinds:['input','consumer'], parent:targetParent, item:targets},
  {kinds:['revision'], parent:targetParent, item:revisionItem},
];
function listing(request) {
  const kind = {enum:relations.flatMap(r => r.kinds)};
  const limit = {type:'integer', minimum:1, maximum:limits.maxRows, default:limits.defaultRows};
  const rows = {type:'array', maxItems:limits.maxRows};
  const base = request
    ? object({version, operation:{const:'list'}, parent:{}, kind, limit, cursor:hash}, ['limit','cursor'])
    : object({version, kind, parent:{}, parentRevision:integer(), items:{...rows,items:{}}, nextCursor:{...hash,type:['string','null']}});
  return {...base, oneOf:relations.map(({kinds,parent,item}) => ({
    properties:{kind:{enum:kinds}, parent, ...(request ? {} : {
      items:{...rows,items:item}, parentRevision:integer(parent === targetParent ? 0 : 1),
    })},
  }))};
}
const list = listing(false);
const requests = {
  read:object({version, operation:{const:'read'}, video, target}),
  plan:object({version, operation:{const:'plan'}, read, text:replacement}),
  apply:object({version, operation:{const:'apply'}, plan, accept:hash}),
  list:listing(true),
};
const fields = ['request','operation','read','plan','accept','file','history','script', ...read.required, ...plan.required,
  'list','parent','kind','limit','cursor','scope','parentRevision','items','id','label','next','nextCursor',
  'replayed','brief','compute','name','width','height','code','field','action'];
const error = object({version, code:{enum:Object.keys(actions)}, field:{enum:[...new Set(fields)]}, action:{enum:Object.values(actions)}});
const schemas = {read, plan, receipt, error, text:replacement, list};

export function describeOperations() {
  return structuredClone({version:1, operations:Object.keys(requests), limits, requests, results:{read, plan, apply:receipt, list}, error});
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
  // List variants have disjoint kinds. A target row has its complete shape
  // in the branch, while a listing also has common fields to validate.
  const branch = schema.oneOf?.find(option => option.properties.kind.enum.includes(value?.kind));
  if (schema.oneOf && !branch) invalid();
  if (branch && !schema.type) return check(branch, value, field);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (Array.isArray(schema.type) && value === null) return;
  if ('const' in schema) {
    if (!isDeepStrictEqual(value,schema.const)) invalid();
  } else if (schema.enum) {
    if (!schema.enum.includes(value)) invalid();
  } else if (type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    const keys = Object.keys(value);
    if (schema.required.some(key => !keys.includes(key))) invalid();
    // An inherited or hidden paging option must not influence a JS caller's
    // query while being absent from the validated wire representation.
    if (schema === requests.list && ['limit','cursor'].some(key => key in value && !keys.includes(key))) invalid();
    for (const key of keys) {
      if (!Object.hasOwn(schema.properties,key)) invalid();
      check(branch?.properties[key] ?? schema.properties[key], value[key], key);
    }
    // These depend on a sibling value, beyond JSON Schema's field types.
    if (schema === plan && value.revision !== value.base + 1) invalid();
    if (schema === stageItem && value.label !== stages.find(s => s.id === value.id).label) invalid();
    if ((schema === videoItem || schema === sceneItem || schema === revisionItem) && value.label !== value.id) invalid();
    if (schema === revisionItem && value.id !== 'v' + value.revision) invalid();
    if (schema === list) {
      const {items, kind, parentRevision, nextCursor} = value;
      if (!items.length && nextCursor !== null) invalid();
      for (const [i, row] of items.entries()) {
        if (kind === 'revision') {
          if (row.revision > parentRevision || (i && row.revision !== items[i-1].revision + 1)) invalid();
        } else if (i && row.id <= items[i-1].id) invalid();
      }
    }
  } else if (type === 'array') {
    if (!Array.isArray(value) || value.length < schema.minItems) invalid();
    if (value.length > schema.maxItems) {
      if (field === 'comments') oversized();
      invalid();
    }
    for (const item of value) check(schema.items, item, field);
  } else if (type === 'string') {
    if (typeof value !== 'string' || !value.isWellFormed()) invalid();
    if (value.length > schema.maxLength) {
      if (schema === video || schema === scene || schema === targetId) invalid();
      oversized();
    }
    if (schema.pattern && !new RegExp(schema.pattern,'u').test(value)) invalid();
  } else if (type === 'boolean') {
    if (typeof value !== 'boolean') invalid();
  } else {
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
