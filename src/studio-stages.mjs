export const stages = [
  ['idea', 'Topic', [], 'What question will draw the audience in? What will they learn?'],
  ['story', 'Story', ['idea'], 'Outline the opening, turning points and payoff. Link evidence for factual claims.'],
  ['script', 'Script', ['story'], 'Write the narration, dialogue and timing cues.'],
  ['visuals', 'Visual ideas', ['script'], 'Sketch the framing. Describe what moves and why.'],
  ['scenes', 'Scenes', ['visuals'], 'Plan the shot order. Add individual scenes to record their direction and recipes.'],
  ['audio', 'Audio', ['script'], 'Plan the voice, music, effects, transcript and cue timing.'],
  ['assembly', 'Assembly', ['scenes', 'audio'], 'Stitch the shots and sound. Check sync, transitions and captions.'],
  ['review', 'Final review', ['assembly'], 'Record editorial decisions here. Use Review Desk for frame-specific requests.'],
  ['thumbnail', 'Thumbnail', ['visuals'], 'Describe the key image, title treatment and alternatives.'],
  ['release', 'Release', ['review', 'thumbnail'], 'Review the delivery checklist and prepare the publishing copy.'],
].map(([id, label, needs, guide]) => ({id, label, needs, guide}));

// Scene edges are shared by revision pinning and both traversal directions.
// Defer the directory walk until the requested stage actually touches all shots.
const sceneInputs = ['visuals'];
const sceneConsumers = ['assembly'];

export function relatedTargets(target, kind, scenes, visible = () => true) {
  const inputs = kind === 'input';
  if (target.startsWith('scene/')) return (inputs ? sceneInputs : sceneConsumers).filter(visible);
  const neighbors = inputs
    ? stages.find(stage => stage.id === target).needs
    : stages.filter(stage => stage.needs.includes(target)).map(stage => stage.id);
  const ids = neighbors.filter(visible);
  return (inputs ? sceneConsumers : sceneInputs).includes(target) ? ids.concat(scenes()) : ids;
}
