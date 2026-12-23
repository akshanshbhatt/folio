// A project file cannot grant access to a signed-in account. The connection
// choices, pending jobs and their checkpoints belong to this user on this host.
import {lstatSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {digest, json} from './common.mjs';
import {withLock} from './integrity.mjs';
import {ReviewError} from './review-engine.mjs';
import {videoFolder} from './studio.mjs';

const identity = path => {
  const {dev, ino, birthtimeNs} = statSync(path,{bigint:true});
  return [path,String(dev),String(ino),String(birthtimeNs)];
};
const unavailable = () => new ReviewError('Check the private Studio agent folder and its permissions.',500);
function present(path, folder) {
  const s = lstatSync(path,{throwIfNoEntry:false});
  if (!s) return false;
  if (!(folder ? s.isDirectory() : s.isFile() && s.nlink === 1) ||
    (process.getuid && (s.uid !== process.getuid() || s.mode & 0o077))) throw unavailable();
  return true;
}

export function agentBook(root, dir = join(homedir(),'.local','share','folio','studio-agents')) {
  const key = video => digest(identity(root),identity(videoFolder(root,video)));
  function read(video) {
    const scope = key(video);
    const file = join(dir,scope+'.json');
    try {
      if (!present(dir,true) || !present(file,false)) {
        return {schema:1,scope,revision:0,profiles:{},enabled:false,route:'auto',jobs:[]};
      }
      const state = json(file);
      if (state.schema !== 1 || state.scope !== scope || !Array.isArray(state.jobs)) throw unavailable();
      return state;
    } catch { throw unavailable(); }
  }
  async function update(video, mutate) {
    if (!present(dir,true)) mkdirSync(dir,{recursive:true,mode:0o700});
    present(dir,true);
    const scope = key(video);
    const file = join(dir,scope+'.json');
    return withLock(file+'.lock', () => {
      const state = read(video);
      if (state.scope !== scope) throw unavailable();
      const value = mutate(state);
      const tmp = file+'.'+randomUUID()+'.tmp';
      try {
        writeFileSync(tmp,JSON.stringify(state)+'\n',{flag:'wx',mode:0o600,flush:true});
        renameSync(tmp,file);
      } finally { rmSync(tmp,{force:true}); }
      return value;
    });
  }
  function view(video,local) {
    const {revision,profiles,enabled,route,jobs} = read(video);
    return {local,revision,profiles,enabled,route,jobs:jobs.map(job => {
      const {id,target,round,status,step,message,version,created,updated,assignments} = job;
      return {id,target,round,status,step,message,version,created,updated,assignments};
    })};
  }
  return {read,update,view};
}
