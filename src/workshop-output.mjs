// Private local evidence. Reserve a new directory before rendering. Link the
// complete report last, only after checking the exact files on disk.
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,constants,fstatSync,linkSync,lstatSync,mkdirSync,openSync,readdirSync,readSync,
  realpathSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {ROOT,digest,removeOwnedFile} from './common.mjs';

const maxPlate = 16*1024*1024;
export const stat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
const owner = s => !process.getuid || s.uid === BigInt(process.getuid());
const encode = data => JSON.stringify(data,null,2)+'\n';
export const outputError = () => Object.assign(Error('Choose a fresh Workshop folder under a private directory outside projects. Keep partial attempts separate.'),{code:'INVALID_OUTPUT'});

const projectMarkers = ['.git','studio.json','series.json','workflow.json','SKILL.md','skill.json','guide.json'];
const evidenceMarkers = ['v1.json','.review.lock','proof.json','editorial.json','receipt.json','plate.mp4'];
const reserved = new Set([...projectMarkers,...evidenceMarkers].map(name=>name.toLowerCase()));

export function privateFolder(path) {
  const root = realpathSync(path), original = stat(root);
  if (path !== root && !(process.platform==='darwin' && /^\/(tmp|var)\//.test(path) && root==='/private'+path)) throw Error();
  function guard() {
    const s = stat(root);
    if (!s?.isDirectory() || !owner(s) || (s.mode & 0o777n)!==0o700n ||
        s.ino!==original.ino || s.dev!==original.dev || s.birthtimeNs!==original.birthtimeNs ||
        realpathSync(path)!==root) throw Error();
    for (let dir=root; dir!==dirname(dir); dir=dirname(dir)) {
      if (dir===ROOT || projectMarkers.some(name=>
        stat(join(dir,name)))) throw Error();
    }
  }
  guard();
  return {root,guard,pin:digest(root,String(original.dev),String(original.ino),String(original.birthtimeNs))};
}

export function revision(s) {
  if (!s?.isFile() || !owner(s) || s.nlink!==1n || !s.size || s.size>maxPlate) throw Error();
  return [s.dev,s.ino,s.birthtimeNs,s.ctimeNs,s.size].join('/');
}

export function plateHash(file) {
  const fd = openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd,{bigint:true});
    const pin = revision(info);
    const hash = createHash('sha256'), bytes = Buffer.allocUnsafe(65536);
    for (let left=Number(info.size);left>0;) {
      const n = readSync(fd,bytes,0,Math.min(left,bytes.length),null);
      if (!n) throw Error();
      hash.update(bytes.subarray(0,n));
      left -= n;
    }
    if (pin!==revision(stat(file)) || pin!==revision(fstatSync(fd,{bigint:true}))) throw Error();
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

function destination(out) {
  try {
    if (typeof out!=='string' || !out.trim()) throw Error();
    const path = resolve(out), parent = privateFolder(dirname(path));
    const dest = join(parent.root,basename(path));
    function available() {
      parent.guard();
      if (stat(dest) || reserved.has(basename(dest).toLowerCase()) ||
          evidenceMarkers.some(name=>stat(join(parent.root,name)))) throw Error();
    }
    available();
    function reserve() {
      try {
        available();
        mkdirSync(dest,{mode:0o700});
        return publisher(parent,privateFolder(dest));
      } catch { throw outputError(); }
    }
    return {pin:digest(parent.pin,basename(dest)),reserve};
  } catch { throw outputError(); }
}

function publisher(parent,{root,guard}) {
  const pins = new Map();
  function check() {
    parent.guard();
    guard();
    for (const [file,pin] of pins) if (revision(stat(file))!==pin) throw Error();
  }
  function write(name,data) {
    check();
    const file = join(root,name);
    const fd = openSync(file,'wx',0o600);
    try {
      writeFileSync(fd,data);
      const info = fstatSync(fd,{bigint:true});
      pins.set(file,revision(info));
      return {file,info};
    } finally { closeSync(fd); }
  }
  return function publish(files,name,report,recheck) {
    try {
      for (const [slot,bytes] of Object.entries(files)) write(slot,bytes);
      recheck();
      const {file,info} = write('.proof-'+randomUUID()+'.tmp',encode(report));
      check();
      if (readdirSync(root).length!==pins.size) throw Error();
      for (const [slot,bytes] of Object.entries(files)) {
        if (plateHash(join(root,slot))!==createHash('sha256').update(bytes).digest('hex')) throw Error();
      }
      check();
      const final = join(root,name);
      linkSync(file,final);
      pins.delete(file);
      check();
      removeOwnedFile(file,info);
      const published = stat(final);
      if (published?.ino!==info.ino || published.dev!==info.dev || published.nlink!==1n) throw Error();
    } catch { throw outputError(); }
  };
}

export function reserveReview(out) {
  const publish = destination(out).reserve();
  return ({gears,pulleys},page,editorial,proof) => publish({
    'gears.mp4':gears,'pulleys.mp4':pulleys,'review.html':page,'editorial.json':encode(editorial),
  },'proof.json',proof,()=>{});
}

export function planPlateOutput(out) {
  const target = destination(out);
  return {pin:target.pin,reserve() {
    const publish = target.reserve();
    return (bytes,receipt,recheck) => {
      if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length>maxPlate ||
          createHash('sha256').update(bytes).digest('hex')!==receipt.plateSha256) throw outputError();
      publish({'plate.mp4':bytes},'receipt.json',receipt,recheck);
    };
  }};
}
