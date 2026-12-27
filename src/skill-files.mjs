import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, join} from 'node:path';
import {marked} from 'marked';
import {isAlias, isMap, parseDocument, visit} from 'yaml';
import {digest, duplicateJsonKey, safeId} from './common.mjs';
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

function parseJson(text, slot) {
  let result, invalidVersion = false;
  try {
    result = JSON.parse(text, (key, value, context) => {
      // A fractional token can round to the supported version during parsing.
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

function sidecar(text, id) {
  const slot = id+'/skill.json', data = parseJson(text, slot);
  const sets = ['stages','inputs','outputs','requires','suggests','related'];
  fields(data, ['schemaVersion','id','version',...sets,'toolGuides'], slot);
  if (data.schemaVersion !== 1 || data.id !== id || !version(data.version)) {
    fail('Check '+slot+'. Use schemaVersion 1, the directory ID and a three-part numeric version.');
  }
  for (const key of sets) idSet(data[key], slot+' '+key, key === 'stages');
  if (!data.stages.every(stage => stageIds.has(stage))) fail('Use Studio stage IDs in '+slot+'.');
  if (!object(data.toolGuides)) fail('Supply a toolGuides object in '+slot+'.');
  for (const [capability,guides] of Object.entries(data.toolGuides)) {
    if (!isSkillId(capability)) fail('Use valid capability IDs in '+slot+' toolGuides.');
    idSet(guides, slot+' toolGuides.'+capability, true);
  }
  return data;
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

function skillFiles(root,id) {
  const hashes = [];
  function read(name) {
    const slot = id+'/'+name;
    const {text,hash} = source(join(root,slot),slot,true);
    hashes.push([name,hash]);
    return text;
  }
  // Stable ASCII filename order. Never enumerate adjacent files.
  const instructions = read('SKILL.md'), example = read('references/example.md'), manifest = read('skill.json');
  return {instructions, example, manifest, digest:digest(hashes)};
}

export function loadSkillFiles(registryFiles) {
  const skills = new Map(), guides = new Map(), locations = new Map();
  function unique(id) {
    if (!isSkillId(id)) fail('Use lowercase IDs up to 64 characters in registry.json.');
    if (skills.has(id) || guides.has(id)) fail('Remove duplicate ID '+id+' from registry.json.', 'DUPLICATE_ID');
  }
  for (const path of registryFiles) {
    if (typeof path !== 'string' || !isAbsolute(path)) fail('Supply an absolute registry file path.');
    const data = readJsonFile(path,'registry.json');
    fields(data,['schemaVersion','skills','guides'],'registry.json');
    if (data.schemaVersion !== 1 || !Array.isArray(data.skills) || !Array.isArray(data.guides)) {
      fail('Provide schemaVersion 1 and arrays of skills and guides in registry.json.');
    }
    if (skills.size + guides.size + data.skills.length + data.guides.length > 1024) {
      fail('Limit the combined registry to 1,024 skills and guides.');
    }
    let root;
    try { root = realpathSync(dirname(path)); }
    catch { fail('Check the directory containing registry.json.'); }
    for (const id of data.skills) {
      unique(id);
      const files = skillFiles(root,id);
      const entry = sidecar(files.manifest,id);
      validateExample(files.example,id);
      skills.set(id,{...entry, description:description(files.instructions,id), digest:files.digest});
      locations.set(id,{root,pin:files.digest});
    }
    for (const entry of data.guides) {
      fields(entry,['id','version'],'registry.json guide');
      const {id,version:v} = entry;
      unique(id);
      if (!version(v)) fail('Provide a three-part version for guide '+id+' in registry.json.');
      const slot = 'guides/'+id+'/GUIDE.md';
      const {hash} = source(join(root,slot),slot,true);
      guides.set(id,{id,version:v,digest:digest([['GUIDE.md',hash]])});
    }
  }
  function readExample(id) {
    const location = locations.get(id);
    if (!location) fail('Select a registered skill ID to read its example.','UNKNOWN_SKILL');
    const files = skillFiles(location.root,id);
    if (files.digest !== location.pin) fail('Reload the changed skill '+id+' before reading its example.','STALE_PIN');
    return files.example;
  }
  return {skills,guides,readExample};
}
