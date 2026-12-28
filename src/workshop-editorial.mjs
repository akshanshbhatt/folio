// Private evidence for a single Workshop proof. An editor fills in the
// checklist. Only the offline review folder contains playable media.
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,constants,fstatSync,linkSync,lstatSync,mkdirSync,openSync,readSync,
  realpathSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {ROOT,removeOwnedFile} from './common.mjs';
import {readJsonFile,readProofSource} from './skill-files.mjs';

const shots = ['gears','pulleys'];
const validHash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const maxPlate = 16*1024*1024;
const reviewPage = () => readProofSource(join(ROOT,'examples/looks/review.html'));
const stat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
const owner = s => !process.getuid || s.uid === BigInt(process.getuid());
const encode = data => JSON.stringify(data,null,2)+'\n';
const outputError = () => Object.assign(Error('Choose a fresh Workshop folder under a private directory outside projects. Keep partial attempts separate.'),{code:'INVALID_OUTPUT'});

function checklist(proof,passed) {
  if (!validHash(proof.proofDigest)) throw Error();
  const checks = {}, decision = passed ? 'pass' : 'pending';
  for (const name of shots) {
    const {plateSha256} = proof.observed[name];
    if (!validHash(plateSha256)) throw Error();
    checks[name] = {plateSha256,phoneSize:passed,normalSpeed:passed,
      legibility:decision,timing:decision,stability:decision,exceptions:[]};
  }
  return {schemaVersion:1,proofDigest:proof.proofDigest,checks};
}

// Historical reviews must stay readable after the operator moves the clips.
export function validWorkshopEditorial(proof,editorial) {
  try { return isDeepStrictEqual(editorial,checklist(proof,true)); }
  catch { return false; }
}

const projectMarkers = ['.git','studio.json','series.json','workflow.json','SKILL.md','skill.json','guide.json'];
const evidenceMarkers = ['v1.json','.review.lock','proof.json','editorial.json'];
const reserved = new Set([...projectMarkers,...evidenceMarkers].map(name=>name.toLowerCase()));

function folder(path) {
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
  return {root,guard};
}

function revision(s) {
  if (!s?.isFile() || !owner(s) || s.nlink!==1n || !s.size || s.size>maxPlate) throw Error();
  return [s.dev,s.ino,s.birthtimeNs,s.ctimeNs,s.size].join('/');
}

function plateHash(file) {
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

function verifyPlates(root,proof) {
  for (const name of shots) {
    if (plateHash(join(root,name+'.mp4'))!==proof.observed[name].plateSha256) throw Error();
  }
}

export function openWorkshopOutput(out) {
  try {
    if (typeof out!=='string' || !out.trim()) throw Error();
    const path = resolve(out), parent = folder(dirname(path));
    // A review history permits only its own records. Adding a directory
    // there would block all future reads, even after a failed proof.
    if (reserved.has(basename(path).toLowerCase()) ||
        evidenceMarkers.some(name=>stat(join(parent.root,name)))) throw Error();
    const dest = join(parent.root,basename(path));
    mkdirSync(dest,{mode:0o700});
    const {root,guard} = folder(dest);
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
    return function publish(proof,media) {
      try {
        const pending = checklist(proof,false);
        const page = reviewPage();
        for (const name of shots) {
          const bytes = media[name];
          if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length>maxPlate ||
              createHash('sha256').update(bytes).digest('hex')!==pending.checks[name].plateSha256) throw Error();
        }
        for (const name of shots) write(name+'.mp4',media[name]);
        write('review.html',page.text);
        write('editorial.json',encode(pending));
        // Publish the complete report by exclusive link only after the pair
        // has been verified on disk. Never replace a concurrent writer.
        const {file,info} = write('.proof-'+randomUUID()+'.tmp',encode(proof));
        verifyPlates(root,proof);
        check();
        const report = join(root,'proof.json');
        linkSync(file,report);
        pins.delete(file);
        check();
        removeOwnedFile(file,info);
        const published = stat(report);
        if (published?.ino!==info.ino || published.dev!==info.dev || published.nlink!==1n) throw Error();
      } catch { throw outputError(); }
    };
  } catch { throw outputError(); }
}

export function readWorkshopEditorial(proof,proofPath,editorialPath) {
  try {
    const path = resolve(proofPath), dir = dirname(path);
    if (path!==join(dir,'proof.json') || resolve(editorialPath)!==join(dir,'editorial.json')) throw Error();
    const {root,guard} = folder(dir);
    const files = ['proof.json','editorial.json','review.html','gears.mp4','pulleys.mp4'].map(name=>join(root,name));
    const pins = files.map(file=>revision(stat(file)));
    // The proof parser rejects duplicate keys, rounded numbers and malformed UTF-8.
    if (!isDeepStrictEqual(readJsonFile(files[0],'proof'),proof)) throw Error();
    const editorial = readJsonFile(files[1],'proof');
    if (!validWorkshopEditorial(proof,editorial) || readProofSource(files[2]).hash!==reviewPage().hash) throw Error();
    verifyPlates(root,proof);
    guard();
    if (files.some((file,i)=>revision(stat(file))!==pins[i])) throw Error();
    return editorial;
  } catch {
    throw Object.assign(Error('Check both original Workshop clips and complete every editorial check in the private proof folder.'),{code:'INVALID_EDITORIAL'});
  }
}
