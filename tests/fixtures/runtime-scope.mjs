// A trusted host supplies the view. Production CLI callers cannot pass a policy.
import {listStudio} from '../../src/studio-traversal.mjs';
import {OperationError} from '../../src/studio-operation-schema.mjs';

const [root,view,cursor] = process.argv.slice(2);
const videos = view === 'videos';
const request = {version:1,operation:'list',limit:1,
  kind:videos ? 'video' : 'target',
  parent:videos ? {kind:'project'} : {kind:'video',id:view === 'missing' ? 'missing' : 'gears'},
  ...(cursor ? {cursor} : {})};
const policy = {
  id:'editor',
  canVideo:id => view !== 'revoked' && id !== 'buried',
  canTarget:(_,target) => target !== 'audio',
};
try {
  console.log(JSON.stringify(listStudio(root,request,policy)));
} catch (error) {
  if (!(error instanceof OperationError)) throw error;
  console.error(JSON.stringify(error));
  process.exitCode = 1;
}
