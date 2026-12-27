// Geometry only. The host has validated the shot, recipe, order and sample budget.
const byId = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const byPriority = (a,b) => Number(!!b.side)-Number(!!a.side) || b.priority-a.priority || byId(a,b);
const parts = ['marker','leader','box'];
const valid = ([l,t,r,b]) => l < r && t < b;
const overlaps = (a,b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

function bounds(frame,x,y,side,{markerSize,leaderWidth,labelWidth:w,labelHeight:h,gap}) {
  const m = markerSize/2, s = leaderWidth/2;
  const marker = [x-m,y-m,x+m,y+m].map(Math.round);
  let leader,box;
  if (side === 'above') {
    box = [x-w/2,y-gap-h,x+w/2,y-gap];
    leader = [x-s,y-gap,x+s,y-m];
  } else if (side === 'left') {
    box = [x-gap-w,y-h/2,x-gap,y+h/2];
    leader = [x-gap,y-s,x-m,y+s];
  } else {
    box = [x+gap,y-h/2,x+gap+w,y+h/2];
    leader = [x+m,y-s,x+gap,y+s];
  }
  return {frame,box:box.map(Math.round),marker,leader:leader.map(Math.round)};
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
  const factor = Math.min(width,height)/1080;
  const {captionBand,...distances} = placement;
  const sizes = Object.fromEntries(Object.entries(distances).map(([k,v]) => [k,v*factor]));
  const {minType:fontSize,padding} = sizes;
  const inset = Math.ceil(sizes.inset), bottom = height-inset;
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
        const current = bounds(frame,x*scale,y*scale,side,sizes);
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
