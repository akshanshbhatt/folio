import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {changeStudio, initStudio} from '../../src/studio.mjs';
import {studioOperation} from '../../src/studio-operations.mjs';

export async function workshop(t) {
  const {root} = initStudio(mkdtempSync(join(tmpdir(),'folio-storage-')));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const video = 'gears', target = 'script';
  const config = {version:1.25,inputs:{story:0.5}};
  const save = (target,base,text) => changeStudio(root,{action:'save',video,target,base,outputs:{text,config}});
  await changeStudio(root,{action:'add',data:{id:video,title:'Gears'}});
  await save('story',0,'Show the axle.');
  await save('script',0,'The axle stays still.');
  await changeStudio(root,{action:'comment',video,target,base:1,author:'Editor',text:'Shorten.'});
  const read = {version:1,operation:'read',video,target};
  const preview = {version:1,operation:'plan',read:await studioOperation(root,read),text:'A fixed axle.'};
  const plan = await studioOperation(root,preview);
  const apply = {version:1,operation:'apply',plan,accept:plan.planDigest};
  const folder = join(root,'videos',video,'stages',target);
  return {root,folder,read,preview,apply,save,config};
}
