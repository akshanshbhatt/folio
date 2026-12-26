import assert from 'node:assert/strict';
import {readFileSync, readlinkSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {treeHash} from '../../src/common.mjs';
import {changeStudio} from '../../src/studio.mjs';

export async function checkTraversal({root,dir,ops,scope}) {
  // The caller checks the exact encoding and stream of each reply. Compare
  // their key order too and verify the project immediately after each read.
  async function both(run, args, code) {
    const before = treeHash(root);
    const node = await run('node',args,code);
    assert.equal(treeHash(root),before);
    const bun = await run('bun',args,code);
    assert.equal(treeHash(root),before);
    assert.equal(JSON.stringify(bun),JSON.stringify(node));
    return node;
  }
  const add = id => changeStudio(root,{action:'add',data:{id,title:'PRIVATE'}});
  await add('pulleys');
  const ids = page => page.items.map(item => item.id);
  const query = ['list','videos','--limit','1'];
  const first = await both(ops,query);
  assert.deepEqual(ids(first),['gears']);
  assert.match(first.nextCursor,/^[a-f0-9]{64}$/);
  // Both engines produced the same cursor, so each can resume its peer's page.
  const resume = [...query,'--cursor',first.nextCursor];
  const last = await both(ops,resume);
  assert.deepEqual(ids(last),['pulleys']);
  assert.equal(last.nextCursor,null);
  await both(ops,['list','videos','--limit','2','--cursor',first.nextCursor],'STALE_CURSOR');
  assert.deepEqual(ids(await both(ops,['list','consumers','gears','script'])),['audio','visuals']);

  const visible = await both(scope,['videos']);
  assert.deepEqual(ids(visible),['gears']);
  await add('buried');
  await both(ops,resume,'STALE_CURSOR');
  assert.deepEqual(await both(scope,['videos']),visible);
  const tail = await both(scope,['videos',visible.nextCursor]);
  assert.deepEqual(ids(tail),['pulleys']);
  assert.equal(tail.nextCursor,null);
  const targets = await both(scope,['targets']);
  assert.match(targets.nextCursor,/^[a-f0-9]{64}$/);
  const denied = await both(scope,['revoked',targets.nextCursor],'UNAVAILABLE');
  assert.deepEqual(denied,await both(scope,['missing'],'UNAVAILABLE'));

  const note = 'Cafe\u0301 · 轴';
  await changeStudio(root,{action:'comment',video:'gears',target:'script',base:1,author:'PRIVATE',text:note});
  const read = await both(ops,['read','gears','script']);
  assert.equal(read.text,'Show the axle 🛞.\n');
  assert.equal(read.story,read.text);
  assert.equal(read.comments.at(-1).text,note);
  const file = join(dir,'read.json'), draft = join(dir,'new draft.txt');
  const plan = ['plan','--read',file,'--text-file'];
  const original = JSON.stringify(read);
  writeFileSync(draft,'Watch the axle.');
  // Both spellings would silently become base 1 with a plain JSON.parse.
  for (const base of ['"ba\\u0073e":2,"base":1','"base":1.00000000000000001']) {
    writeFileSync(file,original.replace('"base":1',base));
    assert.equal((await both(ops,[...plan,draft],'INVALID_REQUEST')).field,'read');
  }
  writeFileSync(file,original);
  const link = join(dir,'linked draft');
  symlinkSync(draft,link);
  assert.equal((await both(ops,[...plan,link],'INVALID_REQUEST')).field,'file');
  assert.equal(readlinkSync(link),draft);
  assert.equal(readFileSync(draft,'utf8'),'Watch the axle.');
  const malformed = Buffer.from([0xe2,0x82]);
  writeFileSync(draft,malformed);
  assert.equal((await both(ops,[...plan,draft],'INVALID_REQUEST')).field,'text');
  assert.deepEqual(readFileSync(draft),malformed);
}
