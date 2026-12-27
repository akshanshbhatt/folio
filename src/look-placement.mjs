// Geometry only. The host has validated the shot, recipe, order and sample budget.
const byId = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const byPriority = (a,b) => Number(!!b.side)-Number(!!a.side) || b.priority-a.priority || byId(a,b);
const parts = ['marker','leader','box'];
const valid = ([l,t,r,b]) => l < r && t < b;
const overlaps = (a,b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

function bounds(frame,x,y,side,shortEdge,{markerSize,leaderWidth,labelWidth:w,labelHeight:h,gap}) {
  // Combine offsets in design units before rounding. Subtracting a scaled gap
  // and height in separate steps can push an exact half pixel below the tie.
  const rect = (l,t,r,b) => [
    Math.round((x*1080+l*shortEdge)/1080),Math.round((y*1080+t*shortEdge)/1080),
    Math.round((x*1080+r*shortEdge)/1080),Math.round((y*1080+b*shortEdge)/1080),
  ];
  const m = markerSize/2, s = leaderWidth/2;
  const marker = rect(-m,-m,m,m);
  let leader,box;
  if (side === 'above') {
    box = rect(-w/2,-gap-h,w/2,-gap);
    leader = rect(-s,-gap,s,-m);
  } else if (side === 'left') {
    box = rect(-gap-w,-h/2,-gap,h/2);
    leader = rect(-gap,-s,-m,s);
  } else {
    box = rect(gap,-h/2,gap+w,h/2);
    leader = rect(m,-s,gap,s);
  }
  return {frame,box,marker,leader};
}

function conflict(current,usable,bottom,reservations) {
  for (const part of parts) {
    const [l,t,r,b] = current[part];
    if (!valid(current[part])) return {code:'COLLAPSED_SHAPE',part};
    if (l < usable[0] || t < usable[1] || r > usable[2] || b > bottom) {
      return {code:'OUT_OF_BOUNDS',part,obstacle:'inset'};
    }
  }
  for (const part of parts) {
    if (current[part][3] > usable[3]) return {code:'CAPTION_BAND',part,obstacle:'caption-band'};
  }
  for (const {id,boxes} of reservations) {
    for (const part of parts) {
      if (boxes.some(box => overlaps(current[part],box))) return {code:'COLLISION',part,obstacle:id};
    }
  }
}

// Reserve a label's swept path only after every visible frame on that side
// has passed. A failed attempt cannot poison later candidates or other cues.
export function placeLabels(request,placement,video,order,measure) {
  const {scale} = request;
  const width = video.width*scale, height = video.height*scale;
  const shortEdge = Math.min(width,height);
  const {captionBand} = placement;
  // Divide last so an integral inset (e.g. 55 at 1100 px) stays exact before ceil.
  const pixels = distance => distance*shortEdge/1080;
  const fontSize = pixels(placement.minType), padding = pixels(placement.padding);
  const inset = Math.ceil(pixels(placement.inset)), bottom = height-inset;
  const usable = [inset,inset,width-inset,Math.min(bottom,height-Math.ceil(height*captionBand))];
  const result = {width,height,usable,fontSize};
  const blocked = blockers => ({...result,placements:[],blockers});
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || !valid(usable)) {
    return blocked([{code:'INVALID_FRAME'}]);
  }

  const reserved = Array.from({length:request.frames},() => []);
  for (const {id,startFrame,endFrame,box} of request.obstacles) {
    const protectedBox = box.map((v,i) => i < 2 ? Math.floor(v*scale) : Math.ceil(v*scale));
    const reservation = {id,boxes:[protectedBox]};
    for (let frame=startFrame; frame<endFrame; frame++) reserved[frame].push(reservation);
  }
  const placements = [];
  for (const label of request.labels.toSorted(byPriority)) {
    const {id,startFrame,endFrame} = label;
    const ink = measure(label.text,fontSize);
    if (!ink || ![ink.width,ink.height].every(n => Number.isFinite(n) && n > 0)) {
      return blocked([{code:'UNSUPPORTED_TEXT',id,frame:startFrame}]);
    }
    for (let f=startFrame; f<endFrame; f++) reserved[f].sort(byId);
    const rejected = [];
    let accepted;
    for (const side of label.side ? [label.side] : order) {
      const frames = [];
      for (let frame=startFrame; frame<endFrame; frame++) {
        const [x,y] = label.anchor ?? label.anchors[frame-startFrame];
        const current = bounds(frame,x*scale,y*scale,side,shortEdge,placement);
        const [l,t,r,b] = current.box;
        const failure = conflict(current,usable,bottom,reserved[frame]) ??
          (ink.width+2*padding > r-l || ink.height+2*padding > b-t ? {code:'TEXT_OVERFLOW',part:'box'} : null);
        if (failure) {
          rejected.push({id,side,frame,...failure});
          break;
        }
        frames.push(current);
      }
      if (frames.length === endFrame-startFrame) {
        accepted = {id,side,rejected,frames};
        break;
      }
    }
    if (!accepted) return blocked(rejected);
    placements.push(accepted);
    for (const row of accepted.frames) {
      reserved[row.frame].push({id,boxes:parts.map(part => row[part])});
    }
  }
  return {...result,placements,blockers:[]};
}
