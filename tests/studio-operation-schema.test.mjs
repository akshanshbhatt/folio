import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  describeOperations, OperationError, readOperationFile, validatePacket,
} from '../src/studio-operation-schema.mjs';

const assignment = {version:1, video:'gears', target:'script', base:1, inputs:{story:1}, assignmentDigest:'a'.repeat(64)};
const read = {...assignment, text:'Show the axle.', story:'The axle stays still.',
  direction:{brief:'Workshop', compute:''}, format:{name:'hd', width:1920, height:1080},
  comments:[{text:'Explain the motion.', version:1}], omittedComments:0};
const plan = {...assignment, text:'Watch the axle.\n', changedFields:['outputs.text'], revision:2, status:'draft',
  operationId:'b9edada0-a847-467d-a381-b8157260e89f', planDigest:'b'.repeat(64)};
const receipt = {version:1, target:'script', revision:2, replayed:false};

function rejects(fn, code = 'INVALID_REQUEST') {
  assert.throws(fn, error => {
    assert.ok(error instanceof OperationError);
    assert.equal(error.code, code);
    assert.doesNotMatch(error.field + error.message, /private-value/);
    return true;
  });
}

test('09-A · discovery describes closed Script and traversal contracts', () => {
  const contract = describeOperations();
  assert.equal(contract.version, 1);
  assert.deepEqual(contract.operations, ['read','plan','apply','list']);
  assert.deepEqual(contract.limits, {packetBytes:131072, textUnits:12000, comments:5, defaultRows:20, maxRows:50});
  function closed(schema) {
    for (const branch of schema.oneOf ?? []) closed(branch);
    for (const field of Object.values(schema.properties ?? {})) closed(field);
    if (schema.type === 'array') closed(schema.items);
    if (schema.type !== 'object') return;
    assert.equal(schema.additionalProperties, false);
    const optional = schema.properties.operation?.const === 'list' ? ['limit','cursor'] : [];
    assert.deepEqual(schema.required, Object.keys(schema.properties).filter(key => !optional.includes(key)));
  }
  for (const op of contract.operations) {
    assert.equal(contract.requests[op].properties.operation.const, op);
    for (const schema of [contract.requests[op], contract.results[op]]) {
      assert.equal(schema.properties.version.const, 1);
      closed(schema);
    }
  }
  const {limit, cursor} = contract.requests.list.properties;
  assert.deepEqual([limit.minimum, limit.default, limit.maximum], [1,20,50]);
  assert.equal(cursor.type, 'string');
  closed(contract.error);
  for (const code of ['INVALID_REQUEST','UNSUPPORTED_VERSION','STALE_TARGET','STALE_INPUT','CONTEXT_LIMIT',
    'BUSY','ID_REUSED','UNAVAILABLE','CANCELLED','UNKNOWN_RESULT','STALE_CURSOR']) {
    const error = new OperationError(code);
    assert.ok(error.message);
    const wire = JSON.parse(JSON.stringify(error));
    assert.deepEqual(wire,{version:1, code, field:'request', action:error.message});
    validatePacket('error', wire);
  }
  for (const field of ['history','script','cursor','parent','limit','kind','scope']) {
    assert.equal(new OperationError('UNAVAILABLE',field).field, field);
  }
  assert.equal(new OperationError('INVALID_REQUEST','private-value').field, 'request');
});

const project = {kind:'project'}, gears = {kind:'video', id:'gears'};
const axle = {kind:'target', video:'gears', target:'scene/axle'};
const cursor = 'a'.repeat(64);
const listing = (parent, kind, options) => ({version:1, operation:'list', parent, kind, ...options});

test('09-A · one exact parent and relation per list request with optional paging', () => {
  for (const [parent,kinds] of [[project,['video']], [gears,['target']], [axle,['input','consumer','revision']]]) {
    for (const kind of ['video','target','input','consumer','revision','recursive']) {
      const req = listing(parent,kind);
      if (kinds.includes(kind)) assert.equal(validatePacket('request',req),req);
      else rejects(() => validatePacket('request',req));
    }
  }
  const req = listing({...axle,target:'script'},'consumer',{limit:50,cursor});
  validatePacket('request', req);
  validatePacket('request', listing({...axle,target:'scene/'+'x'.repeat(80)},'input',{limit:1}));
  for (const target of ['unknown','projects','scene/','scene/projects','scene/scene/axle','scene/../x',
    'scene/*','scene/AXLE','scene/'+'x'.repeat(81)]) {
    rejects(() => validatePacket('request',{...req,parent:{...axle,target}}));
  }
  rejects(() => validatePacket('request',listing({...project,id:'x'},'video')));
  rejects(() => validatePacket('request',listing({...gears,id:'../x'},'target')));
  for (const parent of [{...axle,video:'projects'},{...axle,path:'x'},null]) {
    rejects(() => validatePacket('request',{...req,parent}));
  }
  for (const limit of [0,51,1.5,'1',null,undefined]) rejects(() => validatePacket('request',{...req,limit}));
  for (const bad of [null,'',cursor.toUpperCase(),cursor+'a',42]) rejects(() => validatePacket('request',{...req,cursor:bad}));
  const inherited = Object.assign(Object.create({limit:0}),listing(project,'video'));
  rejects(() => validatePacket('request',inherited));
  const hidden = Object.defineProperty(listing(project,'video'),'cursor',{value:null});
  rejects(() => validatePacket('request',hidden));
  rejects(() => validatePacket('request',{...req,scope:'private-value'}));
  rejects(() => validatePacket('request',{...req,version:2}), 'UNSUPPORTED_VERSION');
});

test('09-A · each listing returns only typed metadata, safe labels and allowed next steps', () => {
  const next = ['inputs','consumers','revisions'];
  const stage = {kind:'stage',id:'idea',label:'Topic',revision:0,next};
  const scene = {kind:'scene',id:'scene/axle',label:'scene/axle',revision:1,next};
  const video = {...gears,label:'gears',revision:1,next:['targets']};
  const revision = {kind:'revision',id:'v12',label:'v12',revision:12,next:[]};
  const page = (parent,kind,...items) => ({version:1, parent, kind, parentRevision:1, items, nextCursor:null});
  validatePacket('list',page(project,'video',video));
  validatePacket('list',page(gears,'target',stage,scene));
  validatePacket('list',{...page(axle,'consumer',stage),parentRevision:0,nextCursor:cursor});
  validatePacket('list',{...page(axle,'revision',revision),parentRevision:12});
  for (const impossible of [
    page(project,'video',{...video, revision:0}),
    {...page(gears,'target',stage), parentRevision:0},
    {...page(project,'video',video), parentRevision:0},
    {...page(axle,'input'),nextCursor:cursor},
    page(gears,'target',stage,stage), page(gears,'target',scene,stage),
    page(axle,'revision',revision),
  ]) rejects(() => validatePacket('list',impossible));
  validatePacket('list',page(axle,'input'));
  for (const item of [video,revision,{...stage,label:'Script'},{...scene,label:'scene/wheel'},{...stage,next:['apply']},
    {...scene,id:'script'},{...stage,revision:-1},{...stage,text:'private-value'}]) {
    rejects(() => validatePacket('list',page(axle,'input',item)));
  }
  for (const item of [{...revision,revision:1},{...revision,id:'v0',label:'v0',revision:0},{...revision,next}]) {
    rejects(() => validatePacket('list',page(axle,'revision',item)));
  }
  rejects(() => validatePacket('list',page(project,'video',{...video,label:'private-value'})));
  rejects(() => validatePacket('list',page(gears,'consumer',scene)));
  for (const patch of [{nextCursor:''},{items:Array(51).fill(scene)},{parentRevision:-1},{title:'private-value'}]) {
    rejects(() => validatePacket('list',{...page(gears,'target'),...patch}));
  }
});

test('09-A · request and result fields are required, typed and closed through nested arrays', () => {
  const requests = [{version:1, operation:'read', video:'gears', target:'script'},
    {version:1, operation:'plan', read, text:plan.text}, {version:1, operation:'apply', plan, accept:plan.planDigest}];
  for (const [kind, packet] of [['read',read], ['plan',plan], ['receipt',receipt], ...requests.map(r => ['request',r])]) {
    assert.deepEqual(validatePacket(kind, packet), packet);
    rejects(() => validatePacket(kind, {...packet, 'private-value':true}));
    rejects(() => validatePacket(kind, {...packet, version:2}), 'UNSUPPORTED_VERSION');
    for (const key of Object.keys(packet)) {
      const copy = {...packet};
      delete copy[key];
      rejects(() => validatePacket(kind, copy));
    }
  }
  for (const patch of [{target:'scene/axle'}, {video:'../private-value'}, {video:'projects'}, {base:0},
    {inputs:{story:1, topic:1}}, {inputs:{story:1.5}}, {assignmentDigest:'a'.repeat(63)}, {format:{...read.format, width:-1}},
    {comments:[{text:'a', version:0, author:'private-value'}]}, {omittedComments:-1}, {text:'\ud800'}]) {
    rejects(() => validatePacket('read', {...read,...patch}));
  }
  for (const patch of [{text:' \n'}, {text:1}, {status:'ready'}, {operationId:plan.operationId.replace('467d','167d')},
    {changedFields:['outputs.text','outputs.config']}, {changedFields:[]}, {revision:3}, {planDigest:'z'.repeat(64)}]) {
    rejects(() => validatePacket('request', {...requests[2], plan:{...plan,...patch}}));
  }
  rejects(() => validatePacket('request', {...requests[1], read:{...read, version:2}}), 'UNSUPPORTED_VERSION');
  for (const version of [null, '1', 1.25, Infinity]) rejects(() => validatePacket('read',{...read,version}));
  rejects(() => validatePacket('request', {...requests[2], accept:'private-value'}));
  rejects(() => validatePacket('receipt', {...receipt, replayed:1}));
  validatePacket('read', {...read, text:'', story:'', inputs:{story:0}, format:{name:'unset', width:null, height:null}});
});

test('09-B · text uses UTF-16 units and the compact packet includes its final newline', () => {
  const text = '😀'.repeat(6000);
  assert.equal(validatePacket('text', text), text);
  for (const field of ['story','text']) rejects(() => validatePacket('read', {...read,[field]:text+'x'}), 'CONTEXT_LIMIT');
  rejects(() => validatePacket('plan', {...plan,text:text+'x'}), 'CONTEXT_LIMIT');
  rejects(() => validatePacket('read', {...read,comments:Array(6).fill(read.comments[0])}), 'CONTEXT_LIMIT');
  const large = {...read, story:'\0'.repeat(12000), text:''};
  const remaining = 131072 - Buffer.byteLength(JSON.stringify(large)+'\n');
  large.text = '\0'.repeat(Math.floor(remaining/6)) + 'x'.repeat(remaining%6);
  validatePacket('read', large);
  rejects(() => validatePacket('read', {...large,text:large.text+'x'}), 'CONTEXT_LIMIT');
});

test('09-A/B · local input preserves prose and rejects duplicate keys, invalid bytes and indirect files', t => {
  const dir = mkdtempSync(join(tmpdir(),'folio-ops-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'private-value');
  rejects(() => readOperationFile(file,'read'), 'UNAVAILABLE');
  rejects(() => readOperationFile(dir,'text'));
  for (const [kind,packet] of [['plan',plan], ['read',read]]) {
    writeFileSync(file, JSON.stringify(packet)+'\n');
    assert.deepEqual(readOperationFile(file,kind), packet);
  }
  const json = JSON.stringify(read);
  const invalidUtf8 = Buffer.from(json);
  invalidUtf8[invalidUtf8.indexOf(read.text)] = 0xff;
  for (const source of ['{"private-value":', invalidUtf8, json.replace('"story":1','"story":2,"sto\\u0072y":1'),
    json.replace('"version":1','"version":1.00000000000000001')]) {
    writeFileSync(file,source);
    rejects(() => readOperationFile(file,'read'));
  }
  writeFileSync(file, Buffer.from([0xff]));
  rejects(() => readOperationFile(file,'text'));
  writeFileSync(file,json.padEnd(131072));
  assert.deepEqual(readOperationFile(file,'read'), read);
  writeFileSync(file,json.padEnd(131073));
  rejects(() => readOperationFile(file,'read'), 'CONTEXT_LIMIT');
  const prose = '  Watch the axle.\r\n';
  writeFileSync(file,prose);
  assert.equal(readOperationFile(file,'text'), prose);
  if (process.platform !== 'win32') {
    symlinkSync(file,join(dir,'link'));
    rejects(() => readOperationFile(join(dir,'link'),'text'));
    execFileSync('mkfifo',[join(dir,'pipe')]);
    rejects(() => readOperationFile(join(dir,'pipe'),'read'));
  }
});

test('09-A · keep the v1 Script recovery action and make the suggested discovery commands usable', () => {
  const message = 'Keep the draft, review the updated assignment and plan again.';
  const original = {version:1, code:'STALE_INPUT', field:'assignmentDigest', action:message};
  validatePacket('error', original);
  assert.deepEqual(new OperationError('STALE_INPUT', 'assignmentDigest').toJSON(), original);
});

test('09-A · discovery before choosing a project and help inside the walkthrough both work', () => {
  const run = (...args) => execFileSync(process.execPath, ['src/cli.mjs','studio','ops',...args], {encoding:'utf8'});
  assert.deepEqual(JSON.parse(run('describe')), describeOperations());
  assert.match(run('Workshop', '--help'), /list targets VIDEO/);
});
