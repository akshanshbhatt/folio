// This module runs from each independently installed checkout.
import assert from 'node:assert/strict';
import {readFileSync,realpathSync} from 'node:fs';
import {join,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,ff,json} from '../../src/common.mjs';
import {ReviewStore} from '../../src/review-engine.mjs';
import {initStudio,changeStudio,videoFolder} from '../../src/studio.mjs';
import {registerStudioCut} from '../../src/studio-cuts.mjs';

const [mode,root,kind]=process.argv.slice(2);
if (mode==='startup') {
  const modules=join(ROOT,'node_modules')+sep;
  for (const dependency of Object.keys(json(join(ROOT,'package.json')).dependencies)) {
    const path=realpathSync(fileURLToPath(import.meta.resolve(dependency)));
    assert.ok(path.startsWith(modules));
    await import(dependency);
  }
  const {createCanvas}=await import('@napi-rs/canvas');
  assert.ok(createCanvas(2,2).toBuffer('image/png').length>0);
  console.log(JSON.stringify({ready:true}));
} else {
  assert.equal(mode,'create');
  initStudio(root,{title:'Gears'});
  const video=await changeStudio(root,{action:'add',data:{id:'gears',title:'Gears',format:'hd'}});
  for (const target of ['story','script']) {
    await changeStudio(root,{action:'save',video:video.id,target,base:0,
      outputs:{text:'Find the axle.',config:{command:['worker','one argument']}}});
  }
  const file=join(videoFolder(root,video.id),'cuts','gears.mp4');
  const color=kind==='existing'?'blue':'orange';
  ff(['-f','lavfi','-i','color='+color+':s=160x90:r=24:d=1','-c:v','libx264',file]);
  await registerStudioCut(root,video,{file,version:'v1'});
  const store=new ReviewStore(join(root,'.folio/review'));
  await store.upsertComment(video.id,{scope:'global',text:'Check the axle.'});
  console.log(JSON.stringify({bytes:readFileSync(file).length}));
}
