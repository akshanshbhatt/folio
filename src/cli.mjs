#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {statSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {ROOT,json} from './common.mjs';
async function main(){
  if (process.argv[2] === 'skills') {
    const {skillsCli} = await import('./skills-cli.mjs');
    return skillsCli(process.argv.slice(3));
  }
  if (process.argv[2] === 'studio') {
    const {studioCli} = await import('./studio-cli.mjs');
    return studioCli(process.argv.slice(3));
  }
  if (process.argv[2] === 'review') {
    const {reviewCli} = await import('./review-cli.mjs');
    return reviewCli(process.argv.slice(3));
  }
  if (process.argv[2] === 'motion') {
    const {studioCli} = await import('./motion-studio.mjs');
    return studioCli(process.argv.slice(3));
  }
  if (process.argv[2] === 'mix') {
    const {mixCli} = await import('./mix.mjs');
    return mixCli(process.argv.slice(3));
  }
  if (process.argv[2] === 'series') {
    const {seriesCli} = await import('./series-cli.mjs');
    return seriesCli(process.argv.slice(3));
  }
  if (process.argv[2] === 'workflow' && process.argv[3] === 'design') {
    const {workflowDesignCli} = await import('./workflow-design.mjs');
    return workflowDesignCli(process.argv.slice(4));
  }
  if (process.argv[2] === 'workflow') {
    const {workflowCli} = await import('./workflow.mjs');
    return workflowCli(process.argv.slice(3));
  }
  const {positionals:[action,id],values:o}=parseArgs({allowPositionals:true,options:{
  channel:{type:'string'},shot:{type:'string'},renderer:{type:'string'},profile:{type:'string',default:'review'},subs:{type:'string',default:'sidecar'},out:{type:'string'},cache:{type:'string'},recordings:{type:'string'},'voice-worker':{type:'string'},'approve-voice':{type:'string'},quiet:{type:'boolean'},help:{type:'boolean',short:'h'},file:{type:'string'},provider:{type:'string'}
}});
  const channel=resolve(o.channel || join(ROOT,'channels/starter')),out=resolve(o.out||'renders'),cache=resolve(o.cache||'.folio');
  if(!action||o.help){console.log('folio studio --help (project folders, stages and review)\nfolio review --help (interactive browser video review desk and revision rounds)\nfolio motion --help (direct, render and review animation or maps)\nfolio skills --help (find production skills and preview assignments)\nfolio series --help (resolve recurring productions)\nfolio workflow --help (design, plan, run and review a production)\nfolio mix <mix.json> --out film.mp4 (layer and master sound)\nfolio list | validate [id] | render <id> | proof <id> --shot <id> [--renderer folio|remotion|hyperframes|blender] | batch | verify <bundle> | schedule | status | impact <source> | init <path> | brief <idea> | draft <brief.json>\n--channel PATH  --profile review|master  --subs sidecar|burn|both|none\n--out PATH  --cache PATH  --recordings PATH  --voice-worker CONFIG.json [--approve-voice TOKEN]\nReview missing takes first. Check provider history before approving a new charge.');return;}
  if(o['approve-voice']!==undefined&&(!['proof','render','batch'].includes(action)||!o['voice-worker']||o.recordings))
    throw Error('Use --approve-voice only with --voice-worker for proof, render or batch.');
  if(o.renderer!==undefined && action!=='proof')throw Error('--renderer selects one implementation for the proof command');
  if(['render','batch','proof'].includes(action)){
    if(!['master','review'].includes(o.profile))throw Error('Choose --profile master or review.');
    if(!['none','sidecar','burn','both'].includes(o.subs))throw Error('Choose --subs none, sidecar, burn or both.');
  }
  if(action==='init'||action==='brief'||action==='draft'||action==='schedule'||action==='status'||action==='impact'){
    const {editorial}=await import('./editorial.mjs');await editorial({action,id,channel,out,o});return;
  }
  if(action==='proof'){
    const {shotProof}=await import('./proof.mjs');
    console.log(await shotProof({channel,episodeId:id,shotId:o.shot,renderer:o.renderer,out,cache,profile:o.profile,subs:o.subs,recordings:o.recordings,voiceWorker:o['voice-worker'],approveVoice:o['approve-voice'],quiet:o.quiet}));
    return;
  }
  if(o.shot)throw Error('--shot selects one shot for the proof command');
  if(action==='verify'){
    if(!id)throw Error('Use verify BUNDLE to check a rendered movie.');
    const bundle=resolve(id);
    // Reject a missing bundle now. Keep the full integrity check next to the decode.
    if(!statSync(join(bundle,'receipt.json')).isFile())throw Error('Expected a bundle with receipt.json');
    const {inspectBundle}=await import('./integrity.mjs');
    const {verifyMovie}=await import('./render.mjs');
    const q=inspectBundle(bundle);
    console.log(JSON.stringify(verifyMovie(join(bundle,'film.mp4'),q),null,2));
    return;
  }
  const {validate,library}=await import('./model.mjs');
  const brand=json(join(channel,'brand.json')),db=library(channel);
  if(action==='list'){for(const [key,e] of db) console.log(e.format.padEnd(5),key,e.title);return;}
  if(id&&!db.has(id)) throw Error('Unknown episode: '+id);
  if(action==='validate'){for(const e of id?[db.get(id)]:db.values()) validate(e,channel);console.log('Validated '+(id?1:db.size)+' episode(s)');return;}
  if(action==='render'&&!id) throw Error('Supply an episode id. See folio list.');
  if(!['render','batch'].includes(action)) throw Error('Unknown command: '+action);
  const {render}=await import('./render.mjs');
  for(const e of action==='batch'?db.values():[db.get(id)]) console.log(await render({channel,e,brand,out,cache,profile:o.profile,subs:o.subs,recordings:o.recordings,voiceWorker:o['voice-worker'],approveVoice:o['approve-voice'],quiet:o.quiet,trackDefinitions:true}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
