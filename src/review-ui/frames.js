// Review timestamps are stored to four decimal places. Snap only within
// half a saved tick of a frame boundary. Allow for floating-point error
// at that exact tie, which grows with the distance from the start.
export function framePosition(seconds, fps) {
  const position = seconds * fps;
  const boundary = Math.round(position);
  const tolerance = 0.00005 * fps + 2 * Number.EPSILON * Math.max(1, Math.abs(position));
  return Math.abs(position - boundary) <= tolerance ? boundary : position;
}

export function lastFrame(info) {
  const count = info.frame_count || Math.round(info.duration_sec * info.fps);
  return Math.max(0, count - 1);
}

export function frameAtTime(info, seconds) {
  return Math.max(0, Math.min(lastFrame(info), Math.floor(framePosition(seconds, info.fps))));
}

// Seek just inside a rounded boundary so the decoder presents that frame.
// Preserve arbitrary scrub times and the exact end of the cut.
export function browserTime(info, seconds) {
  const frame = framePosition(seconds, info.fps);
  return Number.isInteger(frame) && frame > 0 && frame <= lastFrame(info)
    ? frame / info.fps + 0.0001 : seconds;
}
