import {copyFileSync, cpSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ROOT} from '../../src/common.mjs';
import {changeStudio, initStudio} from '../../src/studio.mjs';

export async function workshop(t) {
  const {root} = initStudio(mkdtempSync(join(tmpdir(),'folio-identity-')), {title:'Workshop'});
  t.after(() => rmSync(root,{recursive:true,force:true}));
  for (const [id,format] of [['gears','hd'],['pulleys','short']]) {
    await changeStudio(root,{action:'add',data:{id,title:id,format}});
  }
  const library = join(root,'library');
  cpSync(join(ROOT,'examples/identity'),library,{recursive:true});
  for (const name of ['DMSans.ttf','DMSans-LICENSE.txt']) {
    copyFileSync(join(ROOT,'assets/fonts',name),join(library,name));
  }
  return {root,library};
}
