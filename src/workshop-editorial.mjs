// Only the private review folder contains media. Decisions retain the hashes.
import {createHash} from 'node:crypto';
import {dirname,join,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {ROOT} from './common.mjs';
import {readJsonFile,readProofSource} from './skill-files.mjs';
import {outputError,plateHash,privateFolder,reserveReview,revision,stat} from './workshop-output.mjs';

const shots = ['gears','pulleys'];
const validHash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const maxPlate = 16*1024*1024;
const reviewPage = () => readProofSource(join(ROOT,'examples/looks/review.html'));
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

function verifyPlates(root,proof) {
  for (const name of shots) {
    if (plateHash(join(root,name+'.mp4'))!==proof.observed[name].plateSha256) throw Error();
  }
}

export function openWorkshopOutput(out) {
  const publish = reserveReview(out);
  return (proof,media) => {
    try {
      const pending = checklist(proof,false);
      for (const name of shots) {
        const bytes = media[name];
        if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length>maxPlate ||
            createHash('sha256').update(bytes).digest('hex')!==pending.checks[name].plateSha256) throw Error();
      }
      publish(media,reviewPage().text,pending,proof);
    } catch { throw outputError(); }
  };
}

export function readWorkshopEditorial(proof,proofPath,editorialPath) {
  try {
    const path = resolve(proofPath), dir = dirname(path);
    if (path!==join(dir,'proof.json') || resolve(editorialPath)!==join(dir,'editorial.json')) throw Error();
    const {root,guard} = privateFolder(dir);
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
