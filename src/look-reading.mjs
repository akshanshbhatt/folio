// Resolve the reading prerequisites without starting Studio or loading Canvas.
// A renderer cannot stay ready if its preview would lack the selected method.
import {join} from 'node:path';
import {ROOT} from './common.mjs';
import {loadSkillFiles} from './skill-files.mjs';
import {resolveSkills} from './skill-plan.mjs';

export function lookReadingPlan({recipe,request,inventory}) {
  const registry = loadSkillFiles([join(ROOT,'skills/registry.json')]);
  const {planDigest,skills,guides,blockers} = resolveSkills(registry,{
    stage:recipe.stage,requested:recipe.skills,inputs:['anchor','label','layout'],
    // The bundled finish step has no role in a version 1 picture preview.
    tools:{picture:request.picture},available:inventory.available.filter(id=>id!=='ffmpeg'),
  },{looks:inventory.looks});
  return {planDigest,skills,guides,blockers};
}
