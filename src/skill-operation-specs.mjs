// Only Folio selects proof fixtures. A guide can declare an existing
// operation but cannot add a command or modify its prerequisites.
function picture(id, requirements, test) {
  return Object.freeze({id,capability:'picture',handoff:'direct-adapter',
    requirements:Object.freeze(requirements),test});
}

const specs = new Map([
  ['blender',picture('keyed-slider',['blender','ffmpeg','ffprobe'],'slider-trajectory')],
  ['hyperframes',picture('timed-plate',['hyperframes','chromium'],'pulse-boundaries')],
  ['remotion',picture('timed-plate',['remotion','chromium'],'pulse-boundaries')],
]);

export function operationSpec(guideId) {
  return specs.get(guideId);
}
