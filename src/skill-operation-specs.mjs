// Only Folio selects proof fixtures. A guide can declare an existing
// operation but cannot add a command or modify its prerequisites.
function picture(id, requirements, test) {
  return Object.freeze({id,capability:'picture',handoff:'direct-adapter',
    requirements:Object.freeze(requirements),test});
}

function browser(id) {
  return Object.freeze([
    picture('timed-plate',[id,'chromium'],'pulse-boundaries'),
    picture('workshop-callout',[id,'chromium','ffmpeg','ffprobe'],'workshop-placement'),
  ]);
}

const specs = new Map([
  ['blender',Object.freeze([picture('keyed-slider',['blender','ffmpeg','ffprobe'],'slider-trajectory')])],
  ['ffmpeg',Object.freeze([Object.freeze({id:'plate-check',capability:'finish',handoff:'core-dependency',
    requirements:Object.freeze(['ffmpeg','ffprobe']),test:'silent-plate'})])],
  ['hyperframes',browser('hyperframes')],
  ['remotion',browser('remotion')],
]);

export function operationSpecs(guideId) {
  return specs.get(guideId);
}

export function operationSpec(guideId,operation) {
  const list = operationSpecs(guideId);
  // Preserve the single-operation lookup for existing catalog callers.
  // A supplied operation must always match exactly.
  return arguments.length === 1 ? list?.[0] : list?.find(spec => spec.id === operation);
}
