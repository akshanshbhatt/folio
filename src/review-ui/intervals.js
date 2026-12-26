// Manifests arrive as fresh arrays. For chronological input, the first
// interval whose running maximum end exceeds t is the first possible
// match, even when cues overlap. Its start distinguishes a hit from a gap.
export function intervalLookup(tolerance = 0, sameContent = () => true) {
  let previous, ends, index;
  function find(items, t) {
    if (items !== previous) {
      previous = items;
      index = 0;
      ends = [];
      for (let i = 0; i < items.length; i++) {
        if (i && items[i].t0 < items[i - 1].t0) {
          // Imported lists need not be chronological. Keep author order.
          ends = null;
          break;
        }
        ends.push(Math.max(ends[i - 1] ?? -Infinity, items[i].t1 - tolerance));
      }
    }
    if (!ends) return items.findIndex(item => t >= item.t0 - tolerance && t < item.t1 - tolerance);
    // Reuse the current interval during playback. Seek in either direction.
    if (t < ends[index - 1] || t >= ends[index]) {
      let low = 0, high = ends.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (ends[middle] <= t) low = middle + 1;
        else high = middle;
      }
      index = low;
    }
    return index < items.length && items[index].t0 - tolerance <= t ? index : -1;
  }
  // Compare on refresh, outside the next frame. A missing list releases
  // the old cut even if a closed drawer never asks for another lookup.
  find.refresh = items => {
    if (previous && items && previous.length === items.length && items.every((item,i) =>
      item.t0 === previous[i].t0 && item.t1 === previous[i].t1 && sameContent(item,previous[i]))) {
      previous = items;
      return true;
    }
    previous = ends = undefined;
    return false;
  };
  return find;
}
