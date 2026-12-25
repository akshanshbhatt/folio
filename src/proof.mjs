import {join} from 'node:path';
import {digest,json,safeId} from './common.mjs';
import {inputFiles} from './input-files.mjs';
import {validateRenderers} from './scene-renderers.mjs';

export async function shotProof({channel,episodeId,shotId,out,renderer,format,...settings}) {
  if(!safeId(episodeId)||!safeId(shotId))throw Error('Use proof EPISODE --shot SHOT_ID');
  const definition=join(channel,'episodes',episodeId+'.json');
  const episode=json(definition);
  if(episode.id!==episodeId)throw Error('Episode ID differs from its filename: '+episodeId);
  const matches=episode.shots.filter(s=>s.id===shotId);
  if(matches.length!==1)throw Error('Expected one shot named '+shotId+' in '+episodeId);
  const shot=matches[0],ordinal=episode.shots.indexOf(shot)+1;
  const choice=renderer===undefined?{}:{renderer};
  const selection={
    ...episode, format:format ?? episode.format,
    title:'Shot proof · '+episode.title+' · '+shot.heading,
    proofOf:{episode:episode.id,shot:shot.id,ordinal,shotCount:episode.shots.length,episodeDigest:digest(episode)},
    sources:episode.sources.filter(source=>shot.refs.includes(source.id)),
    shots:[{...shot,...choice,section:'Shot proof · '+(shot.section||'shot '+ordinal+' of '+episode.shots.length)}]
  };
  if(renderer!==undefined)validateRenderers(selection.shots[0],channel);
  const brandFile=join(channel,'brand.json'),brand=json(brandFile);
  const {render}=await import('./render.mjs');
  // Recheck the original episode, since the proof passes only one shot to render.
  const inputs=settings.inputs ?? inputFiles(channel);
  inputs.watchJSON(definition,episode);
  inputs.watchJSON(brandFile,brand);
  // Keep the real episode and shot IDs so the normal take lookup and source
  // project are usable even when none of the other shots has been recorded.
  return render({...settings,inputs,channel,e:selection,brand,out:join(out,'shot-proofs',shot.id)});
}
