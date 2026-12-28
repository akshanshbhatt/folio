import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {json,ROOT,treeHash,write} from '../src/common.mjs';
import {changeStudio} from '../src/studio.mjs';
import {workshop} from './fixtures/identity.mjs';

const example = name => join(ROOT,'examples/looks',name+'.json');
const allowed = join(ROOT,'examples/skills/timing-host.json');
const guard = join(ROOT,'tests/fixtures/cli-import-guard.mjs');
const hash = /^[a-f0-9]{64}$/;
async function pilot(t) {
  const {root,library} = await workshop(t);
  const invoke = (args,status,block = []) => {
    const before = treeHash(root);
    const result = spawnSync(process.execPath,['--import',guard,join(ROOT,'src/cli.mjs'),'studio','look',...args,'--json'],
      {cwd:root,encoding:'utf8',timeout:12000,env:{...process.env,FOLIO_TEST_BLOCK_IMPORTS:[
        './studio-render.mjs','./studio-server.mjs','playwright-core',...block].join(',')}});
    assert.ifError(result.error);
    assert.equal(result.status,status,result.stderr||result.stdout.slice(0,200));
    assert.equal(status===2 ? result.stdout : result.stderr,'');
    assert.equal(treeHash(root),before);
    assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE|folio-identity-|Workshop palette|DMSans|marker\.svg|side change|SKILL\.md|references\//);
    const data = JSON.parse(status===2 ? result.stderr : result.stdout);
    if (status===3) {
      assert.equal(data.previewDigest,null);
      assert.deepEqual(data.placements,[]);
      assert.ok(data.blockers.length);
    }
    return data;
  };
  const args = (video,request,host) => [root,video,'--target','scene/axle','--request',request,'--host',host];
  function run(video = 'gears',status = 0,{request = example(video),host = allowed,block} = {}) {
    if (typeof request !== 'string') {
      const file = join(root,'PRIVATE-request.json');
      write(file,request);
      request = file;
    }
    return invoke(args(video,request,host),status,block);
  }
  function update(slot,mutate) {
    const path = join(library,slot+'.json'), data = json(path);
    mutate(data);
    write(path,data);
  }
  return {root,library,run,invoke,update,args:args('gears',example('gears'),allowed)};
}

test('04-A/B · shared Workshop inputs, distinct full-cue placements and reading guides',async t => {
  const {run} = await pilot(t);
  const wide = run(), short = run('pulleys');
  assert.deepEqual(run(),wide);
  assert.deepEqual(wide.assets,short.assets);
  assert.equal(wide.assets.marker.revision,'v2');
  assert.equal(wide.assets.face.representation,'ttf');
  assert.match(wide.assets.face.dependencies[0].sha256,hash);
  assert.equal(wide.controls.ink.value,'#126b68');
  assert.equal(wide.controls.ink.from,'theme.accent');
  assert.equal(wide.controls.ink.locked,true);
  assert.equal(wide.controls.ink.scope,'series');
  assert.equal(wide.recipe.source,'bundled');
  assert.match(wide.recipe.digest,hash);
  assert.notEqual(wide.identityDigest,short.identityDigest);
  assert.notEqual(wide.previewDigest,short.previewDigest);
  for (const [plan,guide,side,box] of [[wide,'remotion','right',[874,444,1114,516]],
    [short,'hyperframes','left',[636,764,876,836]]]) {
    assert.equal(plan.schemaVersion,1);
    assert.match(plan.previewDigest,hash);
    assert.match(plan.readingPlan.planDigest,hash);
    assert.deepEqual(plan.readingPlan.guides.map(x=>x.id),[guide]);
    assert.deepEqual(plan.verification,{placement:'unverified',finish:'unverified'});
    assert.equal(plan.renderDigest,undefined);
    const [label] = plan.placements;
    assert.equal(label.side,side);
    assert.equal(label.frames.length,12);
    label.frames.forEach((f,i) => {assert.equal(f.frame,6+i); assert.deepEqual(f.box,box);});
  }
  assert.equal(short.placements[0].rejected[0].frame,6);
  const request = json(example('pulleys'));
  request.scale = 0.5;
  request.labels[0].side = 'above';
  const manual = run('pulleys',0,{request});
  assert.deepEqual(manual.placements[0].frames[0].box,[390,352,510,388]);
  assert.equal(manual.fontSize,21);
  assert.deepEqual(run('pulleys'),short);
});

test('04-B/F · readable previews keep 96 px lettering through the move and the entire settled hold',async t => {
  const {run} = await pilot(t);
  const original = run();
  for (const [video,picture,side] of [['gears','remotion','right'],['pulleys','hyperframes','left']]) {
    const request = json(example(video+'-readable'));
    const plan = run(video,0,{request});
    assert.equal(plan.recipe.version,'1.1.0');
    assert.notEqual(plan.recipe.digest,original.recipe.digest);
    assert.deepEqual(plan.assets,original.assets);
    assert.deepEqual([plan.picture,plan.width,plan.fps,plan.frames,plan.fontSize],
      [picture,video==='gears'?1920:1080,30,48,96]);
    const [label] = plan.placements;
    assert.equal(label.side,side);
    assert.equal(label.frames.length,36);
    for (const [i,row] of label.frames.entries()) {
      const step = Math.min(i,11);
      assert.equal(row.frame,i+6);
      assert.deepEqual(row.box,video==='gears' ? [874,420,1146,540]
        : [604-3*step,740+2*step,876-3*step,860+2*step]);
    }
    request.scale = 0.5;
    assert.equal(run(video,0,{request}).fontSize,48);
    request.scale = 1;
    request.labels[0].side = side;
    request.obstacles.push({id:'late',startFrame:41,endFrame:42,box:label.frames.at(-1).box});
    assert.equal(run(video,3,{request}).blockers[0].frame,41);
  }
  assert.deepEqual(run(),original);
});

test('04-C · a badge on frame 12 blocks right throughout the cue, a manual clash has no fallback',async t => {
  const {run} = await pilot(t), request = json(example('gears'));
  const original = run(), [label] = request.labels;
  request.obstacles.push({id:'badge',startFrame:12,endFrame:13,box:[950,460,990,500]});
  const shifted = run('gears',0,{request});
  assert.equal(shifted.placements[0].side,'left');
  assert.deepEqual(shifted.placements[0].rejected.map(x=>[x.side,x.frame,x.obstacle]),[['right',12,'badge']]);
  assert.notEqual(shifted.previewDigest,original.previewDigest);
  label.side = 'right';
  const blocked = run('gears',3,{request});
  assert.equal(blocked.fontSize,42);
  assert.deepEqual(blocked.blockers.map(x=>[x.side,x.frame,x.obstacle]),[['right',12,'badge']]);
  assert.deepEqual(run(),original);
});

test('04-A · unbound or no look is inert, unknown or unavailable choices block before font loading',async t => {
  const {library,run,update} = await pilot(t), block = ['@napi-rs/canvas'];
  const request = json(example('gears'));
  const denied = join(ROOT,'examples/skills/workshop.json');
  assert.equal(run('gears',3,{host:denied,block}).blockers[0].code,'TOOL_UNAVAILABLE');
  assert.equal(run('gears',3,{request:{...request,picture:'blender'},block}).blockers[0].code,'UNSUPPORTED_PICTURE');
  request.recipe.version='9.0.0';
  assert.equal(run('gears',3,{request,block}).blockers[0].code,'UNKNOWN_RECIPE');
  update('series',s => {s.defaults[0].value='other';});
  assert.equal(run('gears',3,{block}).blockers[0].code,'UNKNOWN_RECIPE');
  update('series',s => {s.defaults.shift();});
  assert.equal(run('gears',0,{block}),null);
  renameSync(join(library,'identity.json'),join(library,'disabled.json'));
  assert.equal(run('gears',0,{block}),null);
});

test('04-A · refuse a missing or ambiguous marker and a locked position without writes',async t => {
  const {run,update} = await pilot(t), block = ['@napi-rs/canvas'];
  const requested = () => run('gears',3,{block}).blockers[0].code;
  update('gears',g => {const uses=g.scenes[0].shots[0].uses; uses.push(uses[0]);});
  assert.equal(requested(),'MARKER_REQUIRED');
  update('gears',g => {
    const shot = g.scenes[0].shots[0];
    shot.uses = shot.uses.filter(u => u.asset !== 'axle-marker');
  });
  assert.equal(requested(),'MARKER_REQUIRED');
  const request = json(example('pulleys'));
  request.labels[0].side = 'above';
  update('series',s => {s.defaults.find(x=>x.key==='callout.order').locked=true;});
  assert.equal(run('pulleys',3,{request,block}).blockers[0].code,'SIDE_LOCKED');
  assert.equal(run('pulleys').placements[0].side,'left');
});

test('04-A · require the selected Workshop artwork and track only its selected revision and dependencies',async t => {
  const {run,library,update} = await pilot(t);
  const wide = run(), short = run('pulleys');
  update('series',s => {
    s.assets['axle-marker'].variants.standard.revisions.v3 = {
      representations:{svg:{file:'marker-v3.svg',roles:['designer']}}
    };
  });
  update('gears',g => {g.scenes[0].shots[0].uses[0].revision='v3';});
  const revised = run();
  assert.equal(revised.assets.marker.revision,'v3');
  assert.notEqual(revised.assets.marker.sha256,wide.assets.marker.sha256);
  assert.notEqual(revised.previewDigest,wide.previewDigest);
  assert.deepEqual(run('pulleys'),short);
  writeFileSync(join(library,'DMSans-LICENSE.txt'),'PRIVATE');
  const changed = run();
  assert.notEqual(changed.previewDigest,revised.previewDigest);
  assert.notDeepEqual(changed.assets.face.dependencies,revised.assets.face.dependencies);
  const file = join(library,'marker-v3.svg');
  for (const bytes of ['PRIVATE', join(library,'marker.svg')]) {
    if (bytes === 'PRIVATE') writeFileSync(file,bytes);
    else copyFileSync(bytes,file);
    assert.equal(run('gears',3,{block:['@napi-rs/canvas']}).blockers[0].code,'UNSUPPORTED_MARKER');
  }
});

test('04-A · denied artwork, replaced face and locked palette cannot be silently substituted',async t => {
  const {root,run,library,update} = await pilot(t);
  const face = join(library,'DMSans.ttf');
  writeFileSync(face,'PRIVATE');
  assert.equal(run('gears',3).blockers[0].code,'UNSUPPORTED_FACE');
  copyFileSync(join(ROOT,'assets/fonts/DMSans.ttf'),face);
  update('series',s=>{s.assets['axle-marker'].roles=['editor'];});
  assert.equal(run('gears',2).code,'INVALID_IDENTITY');
  update('series',s=>{s.assets['axle-marker'].roles=['designer'];});
  await changeStudio(root,{action:'save',video:'gears',target:'visuals',base:0,outputs:{config:{theme:{accent:'#bb3344'}}}});
  assert.equal(run('gears',3).blockers[0].code,'IDENTITY_CONFLICT');
  assert.equal(run('pulleys').controls.ink.value,'#126b68');
});

test('04-A · malformed options, duplicate fields and bad host files expose no paths or partial plans',async t => {
  const {root,invoke,args,run} = await pilot(t);
  const bad = spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','--json','look','--PRIVATE'],{encoding:'utf8'});
  assert.equal(bad.status,2);
  assert.doesNotMatch(bad.stderr,/PRIVATE/);
  assert.equal(JSON.parse(bad.stderr).code,'INVALID_INPUT');
  for (const inputs of [args.slice(0,-2),[...args,'--host',allowed],[...args,'--accept','PRIVATE'],
    [...args,'--PRIVATE'],args.map(x=>x==='scene/axle'?'scene/../PRIVATE':x)]) {
    assert.equal(invoke(inputs,2).code,'INVALID_INPUT');
  }
  const request = join(root,'PRIVATE.json');
  writeFileSync(request,'{"schemaVersion":1,"schemaVersion":1}');
  assert.equal(run('gears',2,{request}).code,'INVALID_REQUEST');
  assert.equal(run('gears',2,{host:request}).code,'INVALID_HOST');
  rmSync(request);
  symlinkSync(example('gears'),request);
  assert.equal(run('gears',2,{request}).code,'INVALID_REQUEST');
});

test('04-A · options before look cannot expose native errors or private flags',() => {
  const run = args => spawnSync(process.execPath,[join(ROOT,'src/cli.mjs'),'studio','--target','scene/axle',
    ...args,'--json'],{encoding:'utf8'});
  for (const [args,code] of [
    [['look','--PRIVATE'],'INVALID_INPUT'],
    [['look','PRIVATE-project','gears','--request','x','--host','y'],'INVALID_PROJECT'],
  ]) {
    const result = run(args);
    assert.doesNotMatch(result.stderr,/PRIVATE/);
    assert.equal(result.status,2);
    assert.equal(result.stdout,'');
    assert.equal(JSON.parse(result.stderr).code,code);
  }
  assert.equal(run(['context','missing','look']).status,1);
});

test('04-A · changing the project during lazy loading stops a preview before it can read a replacement',async t => {
  const {root,args} = await pilot(t);
  const source = `
    import {cpSync,renameSync} from 'node:fs';
    import {studioCli} from './src/studio-cli.mjs';
    const [root,...options] = process.argv.slice(1);
    const result = studioCli(['look',root,...options,'--json']);
    renameSync(root,root+'-prior');
    cpSync(root+'-prior',root,{recursive:true});
    await result;`;
  t.after(()=>rmSync(root+'-prior',{recursive:true,force:true}));
  const result = spawnSync(process.execPath,['--input-type=module','-e',source,...args],
    {cwd:ROOT,encoding:'utf8',timeout:12000});
  assert.equal(result.status,3,result.stderr);
  assert.equal(JSON.parse(result.stdout).blockers[0].code,'STALE_PREVIEW');
});

test('04-A · guard the live request, host, dimensions and designer selection through measurement',async t => {
  const {root,library} = await workshop(t);
  const {createRequire} = await import('node:module');
  const {resolveLook} = await import('../src/look-preview.mjs');
  const require = createRequire(import.meta.url);
  const canvas = require('@napi-rs/canvas');
  const entry = require.cache[require.resolve('@napi-rs/canvas')];
  const request = join(root,'shot.json'), host = join(root,'host.json');
  copyFileSync(example('gears'),request);
  copyFileSync(allowed,host);
  const run = () => resolveLook(root,{video:'gears',shot:'axle',request,host});
  const expected = run();
  const cases = [
    [request,r => {r.labels[0].anchor[0]++;}],
    [host,h => {h.available=['hyperframes'];}],
    [join(root,'videos/gears/video.json'),v => {v.format='custom'; v.width+=10;}],
    [join(library,'series.json'),s => {s.defaults.find(d=>d.key==='callout.order').value=['left'];}],
  ];
  for (const [file,change] of cases) {
    const saved = json(file);
    const changed = structuredClone(saved);
    change(changed);
    entry.exports = {...canvas,createCanvas(...args) {
      write(file,changed);
      return canvas.createCanvas(...args);
    }};
    try {
      const result = run();
      assert.equal(result.previewDigest,null);
      assert.deepEqual(result.placements,[]);
      assert.equal(result.blockers[0].code,'STALE_PREVIEW');
    } finally {
      entry.exports = canvas;
      write(file,saved);
    }
    assert.deepEqual(run(),expected);
  }
});

test('04-A/B · honor the shot order, detect missing geometry and block unsupported lettering',async t => {
  const {root,run,update} = await pilot(t);
  const original = run('pulleys');
  update('gears',g => {g.scenes[0].shots[0].defaults=[
    {key:'callout.order',value:['left','above'],roles:['designer'],source:'PRIVATE'}];});
  const shifted = run();
  assert.equal(shifted.placements[0].side,'left');
  assert.equal(shifted.controls.order.scope,'shot');
  assert.deepEqual(run('pulleys'),original);
  const request = json(example('gears'));
  request.labels[0].side = 'right';
  assert.equal(run('gears',3,{request}).blockers[0].code,'SIDE_UNAVAILABLE');
  delete request.labels[0].side;
  request.labels[0].text='Axle🌐';
  assert.equal(run('gears',3,{request}).blockers[0].code,'UNSUPPORTED_TEXT');
  request.labels[0].text='W'.repeat(10);
  assert.ok(run('gears',3,{request}).blockers.every(b=>b.code==='TEXT_OVERFLOW'));
  await changeStudio(root,{action:'spec',video:'gears',base:1,data:{format:'unset'}});
  assert.equal(run('gears',3).blockers[0].code,'FORMAT_REQUIRED');
  const video = join(root,'videos/gears/video.json');
  write(video,{...json(video),format:['hd'],width:1920,height:1080});
  assert.equal(run('gears',2).code,'INVALID_VIDEO');
});
