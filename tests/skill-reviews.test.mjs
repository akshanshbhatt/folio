import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {appendReview, readReviews} from '../src/skill-reviews.mjs';

const valid = decision => assert.match(decision.choice,/^(qualified|retired)$/);
const receipt = {choice:'qualified'}, retired = {choice:'retired'};
const read = dir => readReviews(dir,valid);
const save = (dir,base,decision = receipt,check = () => {}) => appendReview(dir,base,decision,valid,check);
const invalid = {code:'INVALID_REVIEWS'};
const stale = {code:'STALE_BASE'};

function setup(t) {
  const root = mkdtempSync(join(tmpdir(),'folio-reviews-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const dir = join(root,'reviews');
  mkdirSync(dir,{mode:0o700});
  return {root,dir};
}

test('03-E · concurrent decisions from one base append exactly one immutable review', async t => {
  const {dir} = setup(t);
  assert.deepEqual(read(dir),{base:'empty',records:[]});
  assert.deepEqual(readdirSync(dir),[]);
  const results = await Promise.allSettled([save(dir,'empty'),save(dir,'empty')]);
  const [success] = results.filter(r => r.status === 'fulfilled');
  const [failure] = results.filter(r => r.status === 'rejected');
  assert.equal(failure.reason.code,'STALE_BASE');
  const first = success.value;
  assert.equal(first.revision,1);
  assert.equal(first.previous,'empty');
  assert.match(first.digest,/^[a-f0-9]{64}$/);
  const v1 = join(dir,'v1.json'), original = readFileSync(v1);
  await assert.rejects(save(dir,first.digest,{choice:'unknown'}),invalid);
  const next = await save(dir,first.digest,retired);
  assert.equal(next.previous,first.digest);
  assert.deepEqual(read(dir),{base:next.digest,records:[first,next]});
  assert.deepEqual(readFileSync(v1),original);
  await assert.rejects(save(dir,first.digest),stale);
});

test('03-E · reject ambiguous bytes, forged records, broken links and history gaps', async t => {
  const {dir,root} = setup(t);
  const first = await save(dir,'empty');
  const next = await save(dir,first.digest,retired);
  const file = join(dir,'v1.json'), original = readFileSync(file,'utf8');
  for (const damaged of [original+' ', original.replace('{','{"revision":1,'),
    original.replace('"revision":1','"revision":1.00000000000000001'),
    original.replace('qualified','retired'), original.replace(first.digest,next.digest),Buffer.from([255])]) {
    writeFileSync(file,damaged);
    assert.throws(() => read(dir),invalid);
    await assert.rejects(save(dir,next.digest),invalid);
  }
  writeFileSync(file,original);
  const copy = join(root,'copy');
  renameSync(file,copy);
  assert.throws(() => read(dir),invalid);
  symlinkSync(copy,file);
  assert.throws(() => read(dir),invalid);
  rmSync(file);
  linkSync(copy,file);
  assert.throws(() => read(dir),invalid);
});

test('03-E · never accept project folders, redirected or shared directories or leak their paths', async t => {
  const {dir,root} = setup(t);
  const alias = join(root,'alias');
  symlinkSync(dir,alias);
  const blocked = async folder => {
    assert.throws(() => read(folder),invalid);
    await assert.rejects(save(folder,'empty'),error => error.code === 'INVALID_REVIEWS' && !error.message.includes(root));
  };
  await blocked(alias);
  chmodSync(dir,0o755);
  await blocked(dir);
  chmodSync(dir,0o700);
  for (const name of ['studio.json','SKILL.md','guide.json']) {
    writeFileSync(join(root,name),'{}');
    await blocked(dir);
    rmSync(join(root,name));
  }
  assert.deepEqual(readdirSync(dir),[]);
  writeFileSync(join(dir,'unrelated.json'),'{}');
  await blocked(dir);
});

test('03-E · a late pin change or replaced staging file cannot grant a qualification', async t => {
  const {dir} = setup(t);
  await assert.rejects(save(dir,'empty',receipt,() => { throw Error('stale'); }));
  for (const code of ['STALE_PIN','STALE_PROOF']) {
    await assert.rejects(save(dir,'empty',receipt,() => {
      throw Object.assign(Error('PRIVATE'),{code});
    }),err => err.code === code && !err.message.includes('PRIVATE'));
  }
  assert.equal(read(dir).base,'empty');
  let temp;
  await assert.rejects(save(dir,'empty',receipt,() => {
    temp = join(dir,readdirSync(dir).find(name => name.endsWith('.tmp')));
    rmSync(temp);
    writeFileSync(temp,'replacement');
  }),invalid);
  assert.equal(readFileSync(temp,'utf8'),'replacement');
  assert.equal(read(dir).base,'empty');
});

test('03-E · replacing a review directory while the writer starts cannot inherit its base', async t => {
  const {dir,root} = setup(t);
  const pending = save(dir,'empty');
  renameSync(dir,join(root,'prior'));
  mkdirSync(dir,{mode:0o700});
  await assert.rejects(pending,invalid);
  assert.deepEqual(readdirSync(dir),[]);
});

for (const phase of ['before','after']) {
  test('03-E · kill writer '+phase+' exclusive review link and recover under the stale lock', async t => {
    const {dir} = setup(t);
    const child = `
      import fs from 'node:fs';
      import {syncBuiltinESMExports} from 'node:module';
      const {linkSync} = fs;
      fs.linkSync = (from,to) => {
        if (!to.endsWith('v1.json')) return linkSync(from,to);
        if (process.argv[2] === 'after') linkSync(from,to);
        process.kill(process.pid,'SIGKILL');
      };
      syncBuiltinESMExports();
      const {appendReview} = await import(${JSON.stringify(new URL('../src/skill-reviews.mjs',import.meta.url).href)});
      await appendReview(process.argv[1],'empty',{choice:'qualified'},() => {},() => {});
    `;
    const stopped = spawnSync(process.execPath,['--input-type=module','-e',child,dir,phase],
      {encoding:'utf8',timeout:10000});
    assert.ifError(stopped.error);
    assert.equal(stopped.signal,'SIGKILL',stopped.stderr);
    assert.equal(read(dir).records.length,phase === 'before' ? 0 : 1);
    if (phase === 'before') await save(dir,'empty');
    else await assert.rejects(save(dir,'empty'),stale);
    const saved = read(dir);
    assert.deepEqual(saved.records.map(r => r.decision),[receipt]);
    await save(dir,saved.base,retired);
    assert.equal(read(dir).records.length,2);
  });
}
