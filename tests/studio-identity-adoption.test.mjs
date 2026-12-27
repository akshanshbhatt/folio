import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT, run, treeHash} from '../src/common.mjs';
import {workshop} from './fixtures/identity.mjs';

const cli = (...args) => JSON.parse(run(process.execPath,[join(ROOT,'src/cli.mjs'),...args],{timeout:12000}));

test('02-G · adopt marker v3 only for Pulleys and verify the original Gears edition',async t => {
  const {root,library} = await workshop(t);
  const output = mkdtempSync(join(tmpdir(),'folio-editions-'));
  t.after(() => rmSync(output,{recursive:true,force:true}));
  const edition = join(output,'gears-v1');
  const series = (command,...args) => cli('series',command,join(library,'series.json'),...args);
  const axle = (video,...args) => cli('studio','identity',root,video,'--target','scene/axle',...args);
  const store = video => join(root,'.folio/identity',video,'axle');
  function save(video,base) {
    const plan = axle(video,'--plan');
    assert.equal(plan.base,base);
    const receipt = axle(video,'--accept',plan.approvalDigest,'--base',String(base));
    assert.deepEqual(receipt,{revision:base+1,identityDigest:plan.selection.identityDigest,replayed:false});
    return {revision:receipt.revision,selection:plan.selection};
  }

  const wide = save('gears',0), short = save('pulleys',0);
  assert.deepEqual(wide.selection.assets,short.selection.assets);
  assert.equal(wide.selection.assets[0].revision,'v2');
  const gears = treeHash(store('gears')), episode = readFileSync(join(library,'gears.json'));
  const prior = readFileSync(join(store('pulleys'),'v1.json'));
  const exportArgs = ['gears','--saved','1','--edition',edition];
  const review = axle(...exportArgs);
  const {revision} = axle(...exportArgs,'--approve',review.approvalDigest);
  assert.match(revision,/^[0-9a-f]{64}$/);
  assert.deepEqual(readdirSync(edition),['edition.json']);
  const verify = () => cli('series','verify',edition,'--revision',revision);
  const original = verify();
  assert.equal(original.episode,'gears');
  assert.equal(original.shots[0].roles.designer.assets[0].sha256,wide.selection.assets[0].sha256);

  const registered = series('register','--record',join(library,'marker-v3.json'));
  assert.equal(registered.defaultRevision,'v2');
  const impact = series('impact','--asset','axle-marker','--candidate','v3','--edition',edition);
  assert.deepEqual(impact.working.map(row => [row.episode,row.revision,row.candidate.revision,row.candidate.changed]),
    [['gears','v2','v3',true],['pulleys','v2','v3',true]]);
  assert.deepEqual(impact.editions.map(row => [row.episode,row.edition,row.revision]),[['gears',revision,'v2']]);

  series('adopt','--episode','pulleys','--shot','axle','--asset','axle-marker','--revision','v3');
  assert.deepEqual(axle('pulleys','--saved','latest'),short);
  const next = save('pulleys',1);
  const [marker,font] = next.selection.assets;
  assert.equal(marker.revision,'v3');
  assert.equal(marker.sha256,registered.source.sha256);
  assert.notEqual(marker.sha256,short.selection.assets[0].sha256);
  assert.deepEqual(font,short.selection.assets[1]);
  assert.deepEqual(axle('pulleys','--saved','latest'),next);
  assert.deepEqual(axle('pulleys','--saved','1'),short);
  assert.deepEqual(readFileSync(join(store('pulleys'),'v1.json')),prior);

  for (const [video,pin,expected] of [['gears','1','v2'],['pulleys','2','v3']]) {
    const brief = axle(video,'--saved',pin,'--handoff','agent');
    assert.deepEqual(brief.assets[0],{asset:'axle-marker',variant:'standard',revision:expected,representation:'svg'});
  }
  assert.deepEqual(axle('gears'),wide.selection);
  assert.deepEqual(axle('gears','--saved','latest'),wide);
  assert.equal(treeHash(store('gears')),gears);
  assert.deepEqual(readFileSync(join(library,'gears.json')),episode);
  assert.deepEqual(verify(),original);
});
