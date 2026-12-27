import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas, GlobalFonts} from '@napi-rs/canvas';
import {ROOT} from '../src/common.mjs';
import {loadSkillFiles} from '../src/skill-files.mjs';
import {loadMotionScene} from '../src/motion-scene.mjs';
import {encodeMotion} from '../src/motion-cli.mjs';

test('03-C · choose the safe side in the placement reference and verify the encoded box and ink', async t => {
  const files = loadSkillFiles([join(ROOT,'skills/registry.json')]);
  const example = files.readExample('folio-label-placement');
  const [,input,method,expected,check] = example.split(/^## .+$/m);
  const numbers = line => line.match(/[-−]?\d+(?:\.\d+)?/g).map(n => Number(n.replace('−','-')));
  const [width,min,max,anchor,size,gap] = numbers(input);
  assert.deepEqual(input.match(/\d+ px\b/g),[width,anchor,size,gap].map(value => value+' px'));
  assert.ok(0 <= min && min < anchor && anchor < max && max <= width && size > 0 && gap > 0);
  assert.ok(input.includes('['+min+', '+max+')'));
  const [checkGap,crossing,checkSize] = numbers(check);
  const right = [anchor+gap,anchor+gap+size], left = [anchor-gap-size,anchor-gap];
  const fits = ([start,end]) => start >= min && end <= max && (end <= anchor-gap || start >= anchor+gap);
  assert.match(input,/Try right, then left/);
  assert.ok(method.includes([anchor,gap,size].join(' + ')+' = '+right[1]+' px'));
  assert.ok(method.includes(anchor+' − '+gap+' = '+left[1]+' px'));
  assert.ok(right[1] > max);
  assert.match(expected,/^Choose left\. The label occupies \[-?\d+, -?\d+\)/m);
  assert.deepEqual([right,left].find(fits),numbers(expected));
  assert.match(check,/^The gap is \d+ px\. Reject a left edge of \d+ px/m);
  assert.equal(anchor-left[1],checkGap);
  assert.equal(size,checkSize);
  assert.ok(crossing < anchor && crossing+size > anchor);
  assert.equal(fits([crossing,crossing+size]),false);

  const dir = mkdtempSync(join(tmpdir(),'folio-skill-placement-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'scene.json'), movie = join(dir,'plate.mp4'), font = 'DMSans.ttf';
  copyFileSync(join(ROOT,'assets/fonts',font),join(dir,font));
  assert.ok(GlobalFonts.registerFromPath(join(dir,font),'PlacementSans'));
  const ctx = createCanvas(1,1).getContext('2d'), text = 'Axle', fontSize = 19;
  ctx.font = '500 '+fontSize+'px "PlacementSans"';
  const measure = ctx.measureText(text);
  assert.ok(measure.width > 0 && measure.width < size);
  const [x,end] = left, y = 32, height = 32;
  writeFileSync(file,JSON.stringify({
    version:1,width,height:96,fps:24,duration:1/24,background:'#607782',fonts:{Workshop:font},
    layers:[
      {type:'circle',x:anchor,y:48,radius:5,fill:'#35d8b0'},
      {type:'rect',x,y,width:size,height,fill:'#faf8ee'},
      {type:'text',text,fontFamily:'Workshop',fontSize,x:x+(size-measure.width)/2,y:55,fill:'#08121a'},
    ],
  }));
  const scene = await loadMotionScene(file);
  await encodeMotion(scene,movie);
  const pixels = execFileSync('ffmpeg',['-v','error','-i',movie,'-pix_fmt','gray','-f','rawvideo','-']);
  assert.equal(pixels.length,width*96);
  function bounds(matches) {
    const xs = [], ys = [];
    pixels.forEach((value,i) => {
      if (matches(value)) { xs.push(i%width); ys.push(Math.floor(i/width)); }
    });
    assert.ok(xs.length, 'Expected a visible region in the decoded frame');
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs)+1,Math.max(...ys)+1];
  }
  assert.deepEqual(bounds(value => value > 210),[x,y,end,y+height]);
  const [l,top,r,bottom] = bounds(value => value < 60);
  assert.ok(l > x && top > y && r < end && bottom < y+height);
  assert.ok(Math.abs(r-l-measure.width) <= 4 && bottom-top > fontSize/2);
});
