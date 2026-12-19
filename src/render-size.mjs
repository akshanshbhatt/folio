// Only a versioned Studio episode can replace the native master dimensions.
export function studioMasterSize(episode) {
  const studio = episode.studio;
  if (studio?.schema !== 1) return null;
  const {width, height} = studio;
  if (width == null && height == null) return null;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192 && n % 2 === 0)
      || width * height > 33_177_600) {
    throw Error('Studio master dimensions must be positive even integers up to 8192 per side and 33,177,600 pixels total.');
  }
  return [width, height];
}
