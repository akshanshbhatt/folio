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
