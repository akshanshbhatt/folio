// One new cache and verified hit for the recorded 423-frame wheel.
// File checks and independent full decode are outside the CLI timer.
import assert from 'node:assert/strict';
import {lstatSync,mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {basename,join} from 'node:path';
import {ROOT,digest,json} from '../../src/common.mjs';
import {inspectBundle} from '../../src/integrity.mjs';
import {stamp} from '../../src/project-file.mjs';
import {watchStudioFolders} from '../../src/studio-cuts.mjs';

function identity(file){
  const {dev,ino,ctimeNs,mtimeNs}=lstatSync(file,{bigint:true});
  return {dev,ino,ctimeNs,mtimeNs,...stamp(file)};
}

export async function proofs(cwd,{runtime,executable,version,run}) {
  const dir=mkdtempSync(join(cwd,'Proof ')),owned=watchStudioFolders(dir);
  try {
    const cache=join(dir,'cache'),out=join(dir,'out');
    const args=['--import',join(import.meta.dirname,'runtime-agent-preload.mjs'),
      join(ROOT,'src/cli.mjs'),'proof','rolling-wheel','--shot','fixed-axle',
      '--recordings',join(ROOT,'channels/starter/reference-takes'),'--subs','both',
      '--quiet','--cache',cache,'--out',out];
    let initial;
    const samples={};
    for(const mode of ['cold','warm']){
      const {pid,status,stdout,stderr,ms,peakBytes}=await run(args,{},{timeout:120000,measure:'tree',descendants:mode==='cold'});
      assert.equal(status,0);
      assert.ok(Number.isSafeInteger(pid)&&pid>0);
      assert.deepEqual(JSON.parse(stderr),{runtime,executable,version,pid});
      const bundle=stdout.trim(),revision=basename(bundle);
      assert.match(revision,/^[a-f0-9]{20}$/);
      assert.equal(bundle,join(out,'shot-proofs/fixed-axle/rolling-wheel/review',revision));
      const qc=inspectBundle(bundle,{profile:'review',revision,narration:'recorded',subtitleMode:'both',fps:30,frames:423});
      const film=join(bundle,'film.mp4');
      const {verifyMovie}=await import('../../src/render.mjs');
      assert.ok(verifyMovie(film,qc).fullDecode);
      const shots=join(cache,'shots');
      const files=readdirSync(shots).filter(name=>name.endsWith('.mp4'));
      assert.equal(files.length,1);
      const shot=join(shots,files[0]);
      assert.deepEqual(json(shot+'.sha256.json'),{version:1,key:basename(shot,'.mp4'),...stamp(shot)});
      const state={revision,movie:identity(film),shot:identity(shot)};
      initial??=state;
      assert.deepEqual(state,initial);
      const {captions}=json(join(bundle,'timeline.json'));
      assert.ok(captions.length>0);
      samples[mode]={ms,peakBytes,bytes:lstatSync(film).size,picture:digest(state.movie.sha256,captions)};
    }
    return samples;
  }finally{
    assert.ok(owned());
    rmSync(dir,{recursive:true});
  }
}
