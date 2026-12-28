import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {marked} from 'marked';
import {isAlias, isMap, parseDocument, visit} from 'yaml';
import {digest, duplicateJsonKey, safeId} from './common.mjs';
import {operationSpecs} from './skill-operation-specs.mjs';
import {stages} from './studio-stages.mjs';

export const isSkillId = value => safeId(value) && value.length <= 64;
const stageIds = new Set(stages.map(s => s.id));
const frontmatter = new Set(['name','description','license','compatibility','metadata','allowed-tools']);
const version = value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});

function fail(message, code = 'INVALID_REGISTRY') {
  throw Object.assign(new Error(message), {code});
}

// The chosen registry's parent can be an alias (e.g. /tmp). Once canonicalized,
// each package slot must keep its exact location, including all ancestors.
function source(path, slot, canonical = false) {
  let fd;
  try {
    if ((canonical && realpathSync(path) !== path) || !lstatSync(path).isFile()) throw Error();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw Error();
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw Error();
      offset += count;
    }
    if (fstatSync(fd).size !== bytes.length) throw Error();
    const text = decoder.decode(bytes);
    if (!text.trim()) throw Error();
    return {text, hash:digest(bytes)};
  } catch {
    fail('Check '+slot+'. Supply a nonempty regular UTF-8 file up to 1 MiB without symbolic links.');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// The proof runner needs the exact text hashed during host discovery.
export function readProofSource(path) {
  return source(path,'the bundled proof source',true);
}

function parseJson(text, slot) {
  let result, invalidVersion = false;
  try {
    result = JSON.parse(text, (key, value, context) => {
      // Never round a changed frame count or version into a reviewed value.
      if (slot === 'proof' && typeof value === 'number' &&
          (!Number.isSafeInteger(value) || context.source !== String(value))) throw Error();
      if (key === 'schemaVersion' && typeof value === 'number' && context.source !== String(value)) invalidVersion = true;
      return value;
    });
  }
  catch { fail('Correct the JSON syntax in '+slot+'.'); }
  if (invalidVersion) fail('Use a plain integer for schemaVersion in '+slot+'.');
  if (duplicateJsonKey(text) !== undefined) fail('Remove the duplicate JSON key in '+slot+'.');
  return result;
}

export function readJsonFile(path, label = 'input') {
  const slot = /^[\w .-]+$/.test(label) ? label : 'input';
  return parseJson(source(path,slot).text,slot);
}

function fields(value, names, slot) {
  if (!object(value) || Object.keys(value).length !== names.length || !names.every(key => Object.hasOwn(value,key))) {
    fail('Check the required fields in '+slot+'. Use only '+names.join(', ')+'.');
  }
}

function idSet(value, label, nonempty = false) {
  if (!Array.isArray(value) || (nonempty && !value.length) || !value.every(isSkillId) || new Set(value).size !== value.length) {
    fail('Check '+label+'. Supply '+(nonempty ? 'a nonempty array' : 'an array')+' of distinct lowercase IDs.');
  }
}

// The placement method shares its instructions and example with its
// original reading-only package. Keep both manifests pinned independently.
function manifestName(id,operations) {
  return operations && id === 'folio-label-placement' ? 'skill.v2.json' : 'skill.json';
}

function sidecar(text, id, schemaVersion) {
  const slot = id+'/'+manifestName(id,schemaVersion === 2), data = parseJson(text, slot);
  const sets = ['stages','inputs','outputs','requires','suggests','related'];
  const names = ['schemaVersion','id','version',...sets,'toolGuides'];
  if (schemaVersion === 2) names.push('operations');
  fields(data, names, slot);
  if (data.schemaVersion !== schemaVersion || data.id !== id || !version(data.version)) {
    fail('Check '+slot+'. Use schemaVersion '+schemaVersion+', the directory ID and a three-part numeric version.');
  }
  for (const key of sets) idSet(data[key], slot+' '+key, key === 'stages');
  if (!data.stages.every(stage => stageIds.has(stage))) fail('Use Studio stage IDs in '+slot+'.');
  if (!object(data.toolGuides)) fail('Supply a toolGuides object in '+slot+'.');
  for (const [capability,guides] of Object.entries(data.toolGuides)) {
    if (!isSkillId(capability)) fail('Use valid capability IDs in '+slot+' toolGuides.');
    idSet(guides, slot+' toolGuides.'+capability, true);
  }
  if (schemaVersion === 2) {
    const capabilities = Object.keys(data.toolGuides);
    if (!object(data.operations) || Object.keys(data.operations).length !== capabilities.length) {
      fail('Match the operations keys to the toolGuides capabilities in '+slot+'.');
    }
    for (const capability of capabilities) {
      idSet(data.operations[capability],slot+' operations.'+capability,true);
    }
  }
  return data;
}

// Supply permitted filenames in ASCII order. Never enumerate adjacent files.
function packageFiles(root, directory, names) {
  const hashes = [];
  const contents = names.map(name => {
    const slot = directory+'/'+name;
    const {text,hash} = source(join(root,slot),slot,true);
    hashes.push([name,hash]);
    return text;
  });
  return {contents,digest:digest(hashes)};
}

function guideFiles(root, id, version, operations) {
  const directory = 'guides/'+id;
  const files = packageFiles(root,directory,operations ? ['GUIDE.md','guide.json'] : ['GUIDE.md']);
  if (!operations) return {id,version,digest:files.digest};
  const slot = directory+'/guide.json', data = parseJson(files.contents[1],slot);
  fields(data,['schemaVersion','id','version','operations'],slot);
  if (data.schemaVersion !== 1 || data.id !== id || data.version !== version) {
    fail('Match the registry ID and version and use schemaVersion 1 in '+slot+'.');
  }
  const specs = operationSpecs(id);
  if (!specs) fail('Check '+slot+'. Choose a guide with a maintained operation.');
  if (!isDeepStrictEqual(data.operations,specs)) {
    fail('Check '+slot+'. Match all maintained operations and their test setups.');
  }
  return {id,version,operations:data.operations,digest:files.digest};
}

function checkBindings(skills, guides) {
  for (const skill of skills.values()) {
    for (const [capability,choices] of Object.entries(skill.toolGuides)) {
      for (const guide of choices) {
        const available = guides.get(guide)?.operations;
        if (!available || !skill.operations[capability].every(id =>
          available.some(op => op.id === id && op.capability === capability))) {
          fail('Check '+skill.id+'/'+manifestName(skill.id,true)+' operations.'+capability+'. Every selected guide must support each operation.');
        }
      }
    }
  }
}

function referencesExample(body) {
  let references = false;
  for (const block of marked.lexer(body)) {
    if (block.type === 'heading' && block.depth <= 2) {
      references = block.depth === 2 && block.text === 'References';
    } else if (references && visibleMarkdown([block], token =>
      // Inline links end in ")" even with a title. Reference links end in "]".
      token.type === 'link' && token.href === 'references/example.md' &&
      token.raw.endsWith(')') && visibleMarkdown(token.tokens))) return true;
  }
  return false;
}

// Require evidence in Markdown itself. A block containing raw HTML tags
// can hide its contents, and headings and image labels are not body copy.
function visibleMarkdown(tokens, matches = visibleExampleText) {
  let visible = false, markup = false;
  marked.walkTokens(tokens, token => {
    if (token.type === 'image' || token.type === 'heading') token.tokens = [];
    if (token.type === 'html' && !token.text.trimStart().startsWith('<!--')) markup = true;
    if (matches(token)) visible = true;
  });
  return visible && !markup;
}

function visibleExampleText(token) {
  if (token.tokens || !['text','escape','codespan','code'].includes(token.type)) return false;
  // Marked leaves character references encoded in prose. In code the
  // reader sees the literal characters instead.
  const text = token.type !== 'text' ? token.text : token.text
    .replace(/&(?:InvisibleTimes|InvisibleComma|ApplyFunction|af|it|ic);/g,'')
    .replace(/&(?:[A-Za-z]+Space|nbsp|emsp(?:13|14)?|ensp|thinsp|hairsp|numsp|puncsp|Tab|NewLine|zwn?j|shy|lrm|rlm|NoBreak);/g,'')
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (_,hex,decimal) => {
      const value = hex ? parseInt(hex,16) : Number(decimal);
      return value <= 0x10ffff ? String.fromCodePoint(value) : '';
    });
  return /[^\s\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(text);
}

function validateExample(text, id) {
  const slot = id+'/references/example.md';
  const required = ['Input','Method','Expected result','Check'];
  const sections = [];
  try {
    let current;
    for (const block of marked.lexer(text)) {
      if (block.type === 'heading' && block.depth <= 2) {
        current = undefined;
        if (block.depth === 2 && required.includes(block.text)) {
          current = {name:block.text,visible:false};
          sections.push(current);
        }
      } else if (current && !current.visible) current.visible = visibleMarkdown([block]);
    }
  } catch { fail('Check the Markdown syntax in '+slot+'.'); }
  for (const name of required) {
    const matches = sections.filter(section => section.name === name);
    if (matches.length !== 1) fail('Check '+slot+'. Include ## '+name+' once at the top level.');
    if (!matches[0].visible) fail('Check '+slot+'. Add visible content under ## '+name+'.');
  }
  if (sections.some((section,index) => section.name !== required[index])) {
    fail('Check '+slot+'. Use ## '+required.join(', ## ')+' in that order.');
  }
}

function description(text, id) {
  const slot = id+'/SKILL.md';
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!header || Buffer.byteLength(header[1]) > 32 * 1024) fail('Start '+slot+' with YAML frontmatter up to 32 KiB between --- lines.');
  let doc;
  try {
    doc = parseDocument(header[1], {resolveKnownTags:false, stringKeys:true, prettyErrors:false});
    if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) throw Error();
    visit(doc, (_, node) => {
      if (node?.tag || node?.anchor || isAlias(node)) throw Error();
    });
  } catch {
    fail('Use plain YAML with unique keys and no tags or aliases in '+slot+'.');
  }
  if (doc.contents.items.some(pair => !frontmatter.has(pair.key?.value))) {
    fail('Use only standard Agent Skills frontmatter fields in '+slot+'.');
  }
  const value = doc.get('description');
  if (doc.get('name') !== id) fail('Match the name in '+slot+' to its directory ID.');
  if (typeof value !== 'string' || !value.trim() || [...value].length > 1024) {
    fail('Provide a description of 1 to 1,024 characters in '+slot+'.');
  }
  let linked;
  try { linked = referencesExample(text.slice(header[0].length)); }
  catch { fail('Check the Markdown syntax in '+slot+'.'); }
  if (!linked) fail('Link references/example.md under ## References in '+slot+'.');
  return value.trim();
}

function skillFiles(root,id,operations) {
  const files = packageFiles(root,id,['SKILL.md','references/example.md',manifestName(id,operations)]);
  const [instructions,example,manifest] = files.contents;
  return {instructions,example,manifest,digest:files.digest};
}

// A resident host can hold a registry across edits. Keep the trusted lists
// private and check both the on-disk pins and the in-memory bindings.
const operationLists = new WeakMap();
export function verifyOperationRegistry(registry) {
  const paths = operationLists.get(registry);
  if (!paths || registry.operations !== true) fail('Load the complete version 2 operation registry.');
  const fresh = loadSkillFiles(paths,{operations:true});
  if (!isDeepStrictEqual(fresh.skills,registry.skills) || !isDeepStrictEqual(fresh.guides,registry.guides)) {
    fail('Reload the changed operation registry and check the current pins.','STALE_PIN');
  }
}

export function loadSkillFiles(registryFiles, {operations = false} = {}) {
  const paths = [...registryFiles];
  const skills = new Map(), guides = new Map(), locations = new Map();
  const schemaVersion = operations ? 2 : 1;
  const slot = operations ? 'operations.json' : 'registry.json';
  function unique(id) {
    if (!isSkillId(id)) fail('Use lowercase IDs up to 64 characters in '+slot+'.');
    if (skills.has(id) || guides.has(id)) fail('Remove duplicate ID '+id+' from '+slot+'.', 'DUPLICATE_ID');
  }
  for (const path of paths) {
    if (typeof path !== 'string' || !isAbsolute(path)) fail('Supply an absolute registry file path.');
    const data = readJsonFile(path,slot);
    fields(data,['schemaVersion','skills','guides'],slot);
    if (data.schemaVersion !== schemaVersion || !Array.isArray(data.skills) || !Array.isArray(data.guides)) {
      fail('Provide schemaVersion '+schemaVersion+' and arrays of skills and guides in '+slot+'.');
    }
    if (skills.size + guides.size + data.skills.length + data.guides.length > 1024) {
      fail('Limit the combined registry to 1,024 skills and guides.');
    }
    let root;
    try { root = realpathSync(dirname(path)); }
    catch { fail('Check the directory containing '+slot+'.'); }
    for (const id of data.skills) {
      unique(id);
      const files = skillFiles(root,id,operations);
      const entry = sidecar(files.manifest,id,schemaVersion);
      validateExample(files.example,id);
      skills.set(id,{...entry, description:description(files.instructions,id), digest:files.digest});
      locations.set(id,{root,pin:files.digest});
    }
    for (const entry of data.guides) {
      fields(entry,['id','version'],slot+' guide');
      const {id,version:v} = entry;
      unique(id);
      if (!version(v)) fail('Provide a three-part version for guide '+id+' in '+slot+'.');
      guides.set(id,guideFiles(root,id,v,operations));
    }
  }
  function readExample(id) {
    const location = locations.get(id);
    if (!location) fail('Select a registered skill ID to read its example.','UNKNOWN_SKILL');
    const files = skillFiles(location.root,id,operations);
    if (files.digest !== location.pin) fail('Reload the changed skill '+id+' before reading its example.','STALE_PIN');
    return files.example;
  }
  if (!operations) return {skills,guides,readExample};
  checkBindings(skills,guides);
  const registry = {skills,guides,readExample,operations:true};
  operationLists.set(registry,paths);
  return registry;
}
