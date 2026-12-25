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

test('09-A · discovery describes only the closed local Script contract', () => {
  const contract = describeOperations();
  assert.equal(contract.version, 1);
  assert.deepEqual(contract.operations, ['read','plan','apply']);
  assert.deepEqual(contract.limits, {packetBytes:131072, textUnits:12000, comments:5});
  function closed(schema) {
    if (schema.type === 'array') closed(schema.items);
    if (schema.type !== 'object') return;
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, Object.keys(schema.properties));
    for (const field of Object.values(schema.properties)) closed(field);
  }
  for (const op of contract.operations) {
    assert.equal(contract.requests[op].properties.operation.const, op);
    for (const schema of [contract.requests[op], contract.results[op]]) {
      assert.equal(schema.properties.version.const, 1);
      closed(schema);
    }
  }
  closed(contract.error);
  for (const code of ['INVALID_REQUEST','UNSUPPORTED_VERSION','STALE_TARGET','STALE_INPUT','CONTEXT_LIMIT',
    'BUSY','ID_REUSED','UNAVAILABLE','CANCELLED','UNKNOWN_RESULT']) {
    const error = new OperationError(code);
    assert.ok(error.message);
    const wire = JSON.parse(JSON.stringify(error));
    assert.deepEqual(wire,{version:1, code, field:'request', action:error.message});
    validatePacket('error', wire);
  }
  for (const field of ['history','script']) assert.equal(new OperationError('UNAVAILABLE',field).field, field);
  assert.equal(new OperationError('INVALID_REQUEST','private-value').field, 'request');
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
