import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createCanvas,GlobalFonts,loadImage} from '@napi-rs/canvas';
import {ROOT} from '../src/common.mjs';
import {inspectLookFrame} from '../src/look-pixels.mjs';

const right = {frame:6,box:[874,444,1114,516],marker:[832,462,868,498],leader:[868,479,874,481]};
const left = {frame:6,box:[636,764,876,836],marker:[882,782,918,818],leader:[876,799,882,801]};
const above = {frame:6,box:[780,704,1020,776],marker:left.marker,leader:[899,776,901,782]};
const moved = {frame:7,box:[879,452,1119,524],marker:[837,470,873,506],leader:[873,487,879,489]};
const wide = {width:1920,height:1080,frames:30,placements:[{side:'right',frames:[right,moved]}]};
const paper = '#faf8ee', ink = '#126b68';
const asset = path => readFileSync(join(ROOT,path));
GlobalFonts.register(asset('assets/fonts/DMSans.ttf'),'WorkshopPixelFixture');
const standard = await loadImage(asset('examples/identity/marker.svg'));
const replacement = await loadImage(asset('examples/identity/marker-v3.svg'));

// Draw the expected public fixture independently, without a renderer or codec.
function paint(plan,row,{marker=standard,background=paper,fill='#d9eee6',border=ink,
  leader=ink,text='Axle',size=42,shiftX=0,shiftY=0,spot=false}={}) {
  const {width,height} = plan;
  const canvas = createCanvas(width,height), ctx = canvas.getContext('2d');
  function rect(color,[l,t,r,b]) {
    ctx.fillStyle=color;
    ctx.fillRect(l,t,r-l,b-t);
  }
  rect(background,[0,0,width,height]);
  if (spot) rect(ink,[32,27,35,30]);
  if (row) {
    ctx.translate(shiftX,shiftY);
    const [l,t,r,b] = row.box;
    if (marker) ctx.drawImage(marker,row.marker[0],row.marker[1],36,36);
    if (leader) rect(leader,row.leader);
    rect(border,row.box);
    rect(fill,[l+2,t+2,r-2,b-2]);
    ctx.fillStyle=ink;
    ctx.font='500 '+size+'px "WorkshopPixelFixture"';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    ctx.fillText(text,(l+r)/2,(t+b)/2);
  }
  const rgba = canvas.data(), rgb = Buffer.alloc(width*height*3);
  for (let i=0,j=0;i<rgba.length;i+=4) {
    rgb[j++] = rgba[i];
    rgb[j++] = rgba[i+1];
    rgb[j++] = rgba[i+2];
  }
  return rgb;
}

const mismatch = e => e.code === 'PIXEL_MISMATCH' && !e.message.includes('PRIVATE');

test('04-D/F · readable ink must match the full-size letters on both sides',() => {
  for (const [side,row] of [['right',{...right,box:[874,420,1146,540]}],['left',{...left,box:[604,740,876,860]}]]) {
    const plan = {width:side==='right'?1920:1080,height:side==='right'?1080:1920,frames:48,
      recipe:{version:'1.1.0'},fontSize:96,placements:[{side,frames:[row]}]};
    const draw = options=>paint(plan,row,{size:96,...options});
    const active = draw();
    const result = inspectLookFrame(active,plan,6);
    assert.ok(result.inkPixels>3800 && result.inkPixels<5100);
    for (const change of [{size:42},{size:88},{text:'Axlc'},{text:'Axla'},{text:'Anle'},{text:'Ax1e'},
      {text:'A+le'},{text:'axle'},{text:'Axle '},{text:'AxLe'}]) {
      assert.throws(()=>inspectLookFrame(draw(change),plan,6),mismatch,JSON.stringify(change));
    }
    const [l,t] = row.box;
    // Remove only the middle of the A crossbar without disturbing the outline.
    for (let y=t+54;y<t+66;y++) for (let x=l+69;x<l+84;x++) active.set([217,238,230],(plan.width*y+x)*3);
    assert.throws(()=>inspectLookFrame(active,plan,6),mismatch);
  }
});

test('04-D · measure the visible footprint in either orientation and follow the moving point',() => {
  for (const [side,row] of [['right',right],['left',left],['above',above],['right',moved]]) {
    const plan = side==='right' ? wide : {width:1080,height:1920,frames:30,placements:[{side,frames:[row]}]};
    const result = inspectLookFrame(paint(plan,row),plan,row.frame);
    assert.equal(result.frame,row.frame);
    assert.equal(result.visible,true);
    assert.ok(result.inkPixels > 400);
    for (const part of ['box','marker','leader']) assert.deepEqual(result[part],row[part]);
  }
});

test('04-D · report observed coordinates for a one-pixel displacement, reject larger shifts and frozen motion',() => {
  const result = inspectLookFrame(paint(wide,right,{shiftX:1,shiftY:-1}),wide,6);
  for (const part of ['box','marker','leader']) {
    assert.deepEqual(result[part],right[part].map((v,i)=>v+(i%2 ? -1 : 1)));
  }
  for (const shift of [{shiftX:2},{shiftY:-2}]) {
    assert.throws(()=>inspectLookFrame(paint(wide,right,shift),wide,6),mismatch);
  }
  assert.throws(()=>inspectLookFrame(paint(wide,right),wide,7),mismatch);
});

test('04-D · reject early, missing or late ink, stray marks and incomplete RGB frames',() => {
  const clear = paint(wide,null), active = paint(wide,right);
  for (const frame of [5,8]) {
    assert.deepEqual(inspectLookFrame(clear,wide,frame),{frame,visible:false});
    assert.throws(()=>inspectLookFrame(active,wide,frame),mismatch);
  }
  assert.throws(()=>inspectLookFrame(clear,wide,6),mismatch);
  assert.throws(()=>inspectLookFrame(paint(wide,null,{spot:true}),wide,8),mismatch);
  assert.throws(()=>inspectLookFrame(active.subarray(3),wide,6),mismatch);
  assert.throws(()=>inspectLookFrame(active,{...wide,width:1080},6),mismatch);
  assert.throws(()=>inspectLookFrame(clear,wide,30),mismatch);
});

test('04-D · an intact outline cannot cover up missing or substituted artwork, leader or lettering',() => {
  for (const change of [{marker:null},{marker:replacement},{leader:null},{text:''},{text:'Boot'},
    {border:paper},{fill:paper},{spot:true},{background:'#ffffff'},{text:'Axla'},{text:'Axlc'},
    {border:'#800020'},{leader:'#800020'}]) {
    assert.throws(()=>inspectLookFrame(paint(wide,right,change),wide,6),mismatch,Object.keys(change)[0]);
  }
});

test('04-D · tolerate local compression noise while rejecting unrelated marks',() => {
  const active = paint(wide,right);
  const noise = [255,242,219];
  active.set(noise,(514*wide.width+1119)*3);
  assert.equal(inspectLookFrame(active,wide,6).visible,true);
  active.set(noise,(514*wide.width+1200)*3);
  assert.throws(()=>inspectLookFrame(active,wide,6),mismatch);
});

test('04-D · require the crossing and vertical strokes even when the lettering bounds match',() => {
  const missing = paint(wide,right);
  // Mask just the x. The remaining A, l and e still satisfy the overall ink count.
  for (let y=460;y<505;y++) for (let x=981;x<1003;x++) missing.set([217,238,230],(wide.width*y+x)*3);
  assert.throws(()=>inspectLookFrame(missing,wide,6),mismatch);
  for (const text of ['Anle','Aole','Azle','Asle','A+le','Ax1e']) {
    assert.throws(()=>inspectLookFrame(paint(wide,right,{text}),wide,6),mismatch,text);
  }
});

test('04-D · both the outline and leader need Workshop ink, including thin strokes',() => {
  // The narrow line can lose much of its blue-green chroma in YUV 4:2:0.
  const compressed = paint(wide,right,{leader:'#435945'});
  assert.deepEqual(inspectLookFrame(compressed,wide,6).leader,right.leader);
  for (const part of ['border','leader']) for (const color of ['#000000','#0000ff','#00b500','#808080']) {
    assert.throws(()=>inspectLookFrame(paint(wide,right,{[part]:color}),wide,6),mismatch,part+' '+color);
  }
});

test('04-D · a two-row leader can share chroma with paper while retaining both rows of contrast',() => {
  const rgb = paint(wide,right);
  // In the 24 fps HyperFrames encode the second row of the line shared
  // chroma with the clear row below it. The line still spans all 12 pixels.
  for (let x=868;x<874;x++) rgb.set([95,87,75],(480*wide.width+x)*3);
  assert.deepEqual(inspectLookFrame(rgb,wide,6).leader,right.leader);
  rgb.set([250,248,238],(480*wide.width+871)*3);
  assert.throws(()=>inspectLookFrame(rgb,wide,6),mismatch);
});

test('04-D · a shorter three-pixel stroke with the same ink area cannot replace a connected line',() => {
  const detached = paint(wide,{...right,leader:[869,478,873,481]});
  assert.throws(()=>inspectLookFrame(detached,wide,6),mismatch);
  const short = {width:1080,height:1920,frames:30,placements:[{side:'above',frames:[above]}]};
  assert.throws(()=>inspectLookFrame(paint(short,{...above,leader:[898,777,901,781]}),short,6),mismatch);
});

test('04-D · intact lettering bounds cannot conceal a missing A crossbar',() => {
  const rgb = paint(wide,right);
  for (let y=477;y<484;y++) for (let x=966;x<972;x++) rgb.set([217,238,230],(wide.width*y+x)*3);
  assert.throws(()=>inspectLookFrame(rgb,wide,6),mismatch);
});

test('04-D · averaging the leader cannot conceal a foreign stripe or a mostly grey line',() => {
  for (const [color,count] of [[[255,20,20],2],[[125,125,125],10]]) {
    const rgb = paint(wide,right);
    for (let i=0;i<count;i++) rgb.set(color,((479+Math.floor(i/6))*wide.width+868+i%6)*3);
    assert.throws(()=>inspectLookFrame(rgb,wide,6),mismatch);
  }
});
