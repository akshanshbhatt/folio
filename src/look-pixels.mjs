// One decoded RGB24 Workshop frame. The preview defines search windows only.
// No measurements come from the composition or its render manifest.
function check(ok) {
  if (!ok) throw Object.assign(Error('The decoded Workshop frame does not match the preview.'),{code:'PIXEL_MISMATCH'});
}

const nearby = ([l,t,r,b],x,y,pad) => x>=l-pad && x<r+pad && y>=t-pad && y<b+pad;
const matches = (actual,expected) => actual.every((v,i)=>Math.abs(v-expected[i])<=1);

function checkPaper(rgb,width,row) {
  // Check the entire plate, including the frames outside the cue. Permit a
  // small halo from chroma subsampling only next to an expected shape.
  for (let p=0;p<rgb.length;p+=3) {
    const distance = Math.abs(rgb[p]-250)+Math.abs(rgb[p+1]-248)+Math.abs(rgb[p+2]-238);
    if (distance<=24) continue;
    check(row);
    const x = (p/3)%width, y = Math.floor(p/3/width);
    const pad = distance>150 ? 1 : distance>45 ? 4 : 16;
    check(nearby(row.box,x,y,pad) || nearby(row.marker,x,y,pad) || nearby(row.leader,x,y,pad));
  }
}

// A two-pixel border gives two long runs at each edge, well clear of
// the lettering. Measure each independently, including the far edges.
function measureBox(dark,[l,t,r,b]) {
  function edge(from,dir,start,end,vertical) {
    for (let v=from-dir;v!==from+2*dir;v+=dir) {
      let count = 0;
      for (let p=start+3;p<end-3;p++) {
        if (vertical ? dark(v,p) && dark(v+dir,p) : dark(p,v) && dark(p,v+dir)) count++;
      }
      if (count>0.97*(end-start-6)) return v;
    }
    check(false);
  }
  return [edge(l,1,t,b,true),edge(t,1,l,r,false),edge(r-1,-1,t,b,true)+1,edge(b-1,-1,l,r,false)+1];
}

// Average each stroke separately. Subsampling can leave individual pixels
// nearly grey, especially along a leader between two chroma rows.
function checkStroke(rgb,width,[l,t,r,b]) {
  const leader = r-l===2 || b-t===2;
  let red=0,green=0,blue=0,n=0,teal=0;
  for (let y=t;y<b;y++) for (let x=l;x<r;x++) {
    if (y>=t+2 && y<b-2 && x>=l+2 && x<r-2) continue;
    const i = (y*width+x)*3;
    red+=rgb[i]; green+=rgb[i+1]; blue+=rgb[i+2]; n++;
    // A 4:2:0 encode can desaturate one row or column of the line. Reject
    // strongly foreign hues and require the other half to retain its ink.
    if (leader) {
      check(rgb[i]-rgb[i+1]<40 && Math.abs(rgb[i+1]-rgb[i+2])<60);
      if (rgb[i+1]-rgb[i]>10) teal++;
    }
  }
  if (leader) check(teal*2>=n);
  check(green>68*n && green<135*n && green-red>10*n && blue>60*n && Math.abs(green-blue)<40*n);
}

// The 96 px DM Sans drawing occupies about 175 × 69 pixels. Sample the
// stroke interiors relative to the measured ink so font hinting can move
// the edges slightly. Count the open spaces too, including inside the e.
function checkLargeAxle(dark,left,top,right,bottom) {
  check(Math.abs(right-left-175)<=3 && Math.abs(bottom-top-69)<=2);
  function stroke(x,y,w,h,present=true) {
    let hits=0;
    for (let j=y;j<y+h;j++) for (let i=x;i<x+w;i++) {
      if (dark(left+i,top+j)===present) hits++;
    }
    check(hits>=w*h*0.9);
  }
  // A has a clear counter, a continuous crossbar and two feet.
  stroke(25,3,9,4);
  stroke(27,21,6,14,false);
  stroke(16,41,27,4);
  stroke(4,60,5,5);
  stroke(50,60,5,5);
  // Four arms of the x, joined in the middle.
  for (const y of [24,59]) {
    stroke(68,y,5,4);
    stroke(94,y,5,4);
    stroke(80,y,7,4,false);
  }
  stroke(80,41,7,5);
  // The tall l must remain distinct from the x and the e.
  stroke(114,3,5,62);
  stroke(101,4,9,12,false);
  stroke(124,5,8,11,false);
  stroke(147,22,10,4);
  stroke(146,30,10,6,false);
  stroke(134,41,37,4);
  stroke(157,48,15,4,false);
  stroke(147,63,10,4);
}

function checkLabel(rgb,width,dark,[l,t,r,b],large) {
  let left=r,top=b,right=l,bottom=t,ink=0,teal=0,fill=0;
  for (let y=t+3;y<b-3;y++) for (let x=l+3;x<r-3;x++) {
    const i = (y*width+x)*3;
    if (!dark(x,y)) {
      if (Math.abs(rgb[i]-217)+Math.abs(rgb[i+1]-238)+Math.abs(rgb[i+2]-230)<25) fill++;
      continue;
    }
    ink++;
    if (rgb[i+1]-rgb[i]>30 && rgb[i+2]-rgb[i]>25) teal++;
    left=Math.min(x,left); top=Math.min(y,top);
    right=Math.max(right,x+1); bottom=Math.max(bottom,y+1);
  }
  if (large) {
    check(fill>0.80*(r-l-6)*(b-t-6) && teal>0.8*ink && ink>3800 && ink<5100);
    check(Math.abs(left+right-l-r)<=8 && Math.abs(top+bottom-t-b)<=20);
    checkLargeAxle(dark,left,top,right,bottom);
    return ink;
  }
  check(fill>0.87*(r-l-6)*(b-t-6) && teal>0.8*ink && ink>600 && ink<1150);
  check(Math.abs(left+right-l-r)<=8 && Math.abs(top+bottom-t-b)<=10);
  check(Math.abs(right-left-77)<=5 && Math.abs(bottom-top-30)<=3);
  // Only the A and the tall l of the approved "Axle" reach the top.
  let a=0,stem=0,other=0;
  for (let y=top;y<top+6;y++) for (let x=left;x<right;x++) {
    if (!dark(x,y)) continue;
    if (x-left>=5 && x-left<=20) a++;
    else if (x-left>=46 && x-left<=55) stem++;
    else other++;
  }
  check(a>24 && stem>10 && other<6);
  // The x has two separated arms at each end, joined at the center.
  const run = (y,start,end) => {
    let count=0;
    for (let x=start;x<end;x++) if (dark(left+x,y)) count++;
    return count;
  };
  // The A has a horizontal bar between its legs, above the baseline.
  let crossbar=0;
  for (let y=bottom-15;y<bottom-6;y++) if (run(y,0,26)>=16) crossbar++;
  check(crossbar>=2);
  for (const y of [bottom-18,bottom-3]) {
    check(run(y,27,34)>=3 && run(y,39,46)>=3 && run(y,34,39)<=1);
  }
  check(run(bottom-11,33,41)>=5);
  // The l stays upright throughout. A numeral 1 widens near the top.
  for (let y=top+1;y<bottom-1;y++) {
    check(run(y,48,54)>=3 && run(y,47,56)<=6);
  }
  // The final e has a full crossbar and an opening below it. A missing
  // crossbar can evade a check of the overall text size and ink count.
  let bar=0,opening=0;
  for (let y=top+15;y<bottom-5;y++) {
    let run=0;
    for (let x=right-17;x<right;x++) if (dark(x,y)) run++;
    if (run>=16) bar++;
    if (bar && run<5) opening++;
  }
  check(bar>=2 && opening);
  return ink;
}

// Fit the v2 marker's 96-unit drawing in its 36 px slot. Use overlap of
// dark pixels so antialiased tips cannot bias the center by a whole pixel.
const pattern = Array.from({length:36*36},(_,i) => {
  const x=Math.abs(i%36-17.5), y=Math.abs(Math.floor(i/36)-17.5);
  const radius=Math.hypot(x,y), along=Math.max(x,y);
  const spoke=Math.min(x,y)<0.75 && along>=6 && along<17.25;
  return {core:radius<2.7,tip:spoke && along>14,
    dark:radius<3 || Math.abs(radius-9.375)<1.125 || Math.abs(radius-13.5)<0.75 || spoke};
});

function measureMarker(dark,[l,t]) {
  for (let y=t-1;y<=t+1;y++) for (let x=l-1;x<=l+1;x++) {
    let core=0,tips=0,common=0,total=0;
    for (let i=0;i<pattern.length;i++) {
      const actual = dark(x+i%36,y+Math.floor(i/36));
      const expected = pattern[i];
      if (actual || expected.dark) total++;
      if (actual && expected.dark) common++;
      if (actual && expected.core) core++;
      if (actual && expected.tip) tips++;
    }
    if (core>=22 && tips>=22 && common>0.78*total) return [x,y,x+36,y+36];
  }
  check(false);
}

function measureLeader(dark,expected,side,marker,box) {
  // Search only the gap between the measured marker and box. A border
  // or marker spoke alone cannot pass for a connecting line.
  const [l,t,r,b] = expected;
  const [x0,y0,x1,y1] = side==='above' ? [l-2,box[3],r+2,marker[1]]
    : side==='left' ? [box[2],t-2,marker[0],b+2] : [marker[2],t-2,box[0],b+2];
  let left=x1,top=y1,right=x0,bottom=y0,count=0;
  for (let y=y0;y<y1;y++) for (let x=x0;x<x1;x++) {
    if (!dark(x,y)) continue;
    count++;
    left=Math.min(x,left); top=Math.min(y,top);
    right=Math.max(x+1,right); bottom=Math.max(y+1,bottom);
  }
  const bounds=[left,top,right,bottom];
  check(matches(bounds,expected) && (side==='above' ? right-left : bottom-top)===2
    && count===2*(side==='above' ? y1-y0 : x1-x0)
    && count===(right-left)*(bottom-top));
  return bounds;
}

export function inspectLookFrame(rgb,plan,frame) {
  const {width,height} = plan;
  check(Buffer.isBuffer(rgb) && rgb.length===width*height*3);
  check(Number.isInteger(frame) && frame>=0 && frame<plan.frames);
  const {frames,side} = plan.placements[0];
  const row = frames.find(f=>f.frame===frame);
  checkPaper(rgb,width,row);
  if (!row) return {frame,visible:false};
  // Luma separates both inks from the paper and the mint label fill.
  const dark = (x,y) => {
    const p=(y*width+x)*3;
    return rgb[p]+2*rgb[p+1]+rgb[p+2]<4*158;
  };
  // Subsampling can drain much of the chroma from a two-pixel stroke.
  const ink = (x,y) => {
    const p=(y*width+x)*3;
    return dark(x,y) && rgb[p]<rgb[p+1]+15 && rgb[p]<rgb[p+2]+20;
  };
  const box = measureBox(ink,row.box);
  const marker = measureMarker(dark,row.marker);
  // A two-pixel line can straddle chroma samples. Require every pixel
  // of the measured line to be dark and check its color across both rows.
  const leader = measureLeader(dark,row.leader,side,marker,box);
  checkStroke(rgb,width,box);
  checkStroke(rgb,width,leader);
  const inkPixels = checkLabel(rgb,width,dark,box,plan.recipe?.version==='1.1.0');
  return {frame,visible:true,box,marker,leader,inkPixels};
}
