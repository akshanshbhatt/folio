import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {json, ROOT} from '../src/common.mjs';
import {placeLabels} from '../src/look-placement.mjs';

const example = name => json(join(ROOT,'examples/looks',name+'.json'));
const {placement} = example('technical-drawing');
const {labels:[axle]} = example('gears');
const wide = {width:1920,height:1080}, short = {width:1080,height:1920};
const order = ['right','left','above'];
const obstacle = (id,box,startFrame = 12,endFrame = startFrame+1) => ({id,box,startFrame,endFrame});
const measure = (text,size) => ({width:size*2,height:size});
const layout = (overrides,frame = wide) =>
  placeLabels({...example('gears'),...overrides},placement,frame,order,measure);

test('04-B · Workshop keeps one side through every visible frame at full and half size', () => {
  for (const scale of [1,0.5]) {
    const cases = [
      ['gears',wide,null,'right',[874,444,1114,516],[832,462,868,498],[868,479,874,481]],
      ['pulleys',short,null,'left',[636,764,876,836],[882,782,918,818],[876,799,882,801]],
      ['pulleys',short,'above','above',[780,704,1020,776],[882,782,918,818],[899,776,901,782]],
    ];
    for (const [name,frame,manual,side,box,marker,leader] of cases) {
      const request = {...example(name),scale};
      if (manual) request.labels[0].side = manual;
      const sizes = [];
      const result = placeLabels(request,placement,frame,order,(text,size) => {
        sizes.push(size);
        return measure(text,size);
      });
      assert.deepEqual(result.blockers,[]);
      assert.equal(result.fontSize,42*scale);
      assert.deepEqual(sizes,[42*scale]);
      const [item] = result.placements;
      assert.equal(item.side,side);
      assert.equal(item.frames.length,12);
      const rounded = values => values.map(x => Math.round(x*scale));
      for (const [index,bounds] of item.frames.entries()) {
        assert.deepEqual(bounds,{frame:6+index,box:rounded(box),marker:rounded(marker),leader:rounded(leader)});
      }
      if (side === 'left') {
        assert.equal(item.rejected[0].code,'OUT_OF_BOUNDS');
        assert.equal(item.rejected[0].frame,6);
      }
    }
  }
});

test('04-B · follow projected points while holding the first side that fits the full cue', () => {
  const {anchor,...label} = axle;
  const anchors = Array.from({length:12},(_,i) => [750+10*i,800+i]);
  const result = layout({labels:[{...label,anchors}]},short);
  const [item] = result.placements;
  assert.equal(item.side,'left');
  assert.equal(item.rejected[0].frame,8);
  assert.deepEqual(item.frames[0].box,[486,764,726,836]);
  assert.deepEqual(item.frames[11].box,[596,775,836,847]);
  assert.deepEqual(item.frames[11].marker,[842,793,878,829]);
});

test('04-C · one blocked frame changes the whole cue, a manual side never falls back', () => {
  const obstacles = [obstacle('badge',[950,460,990,500])];
  const [item] = layout({obstacles}).placements;
  assert.equal(item.side,'left');
  for (const bounds of item.frames) assert.deepEqual(bounds.box,[586,444,826,516]);
  assert.deepEqual(item.rejected,[
    {id:'axle',side:'right',frame:12,part:'box',obstacle:'badge',code:'COLLISION'},
  ]);
  const manual = layout({obstacles,labels:[{...axle,side:'right'}]});
  assert.deepEqual(manual.blockers,item.rejected);
  assert.deepEqual(manual.placements,[]);
  obstacles.push(obstacle('icon',[690,460,730,500]),obstacle('logo',[830,400,870,430]));
  const blocked = layout({obstacles});
  assert.deepEqual(blocked.placements,[]);
  assert.equal(blocked.fontSize,42);
  assert.deepEqual(blocked.blockers.map(r => [r.side,r.frame,r.obstacle]),[
    ['right',12,'badge'],['left',12,'icon'],['above',12,'logo'],
  ]);
});

test('04-C · check leader and marker separately and never publish an earlier partial success', () => {
  const link = layout({obstacles:[obstacle('logo',[869,479,873,481])]});
  assert.equal(link.placements[0].side,'left');
  assert.equal(link.placements[0].rejected[0].part,'leader');
  const prior = {...axle,id:'earlier',priority:2,anchor:[200,200]};
  const blocked = layout({labels:[prior,axle],obstacles:[obstacle('logo',[850,480,851,481])]});
  assert.deepEqual(blocked.placements,[]);
  assert.equal(blocked.blockers.length,3);
  for (const reason of blocked.blockers) assert.equal(reason.part,'marker');
});

test('04-C · manual, then priority, then ASCII ID, reserving shapes only while visible', () => {
  const a = {...axle,id:'alpha',anchor:[650,450]};
  const b = {...axle,id:'beta',anchor:[650,510]};
  const choices = labels => layout({labels}).placements.map(item => [item.id,item.side]);
  assert.deepEqual(choices([b,a]),[['alpha','right'],['beta','left']]);
  assert.deepEqual(choices([a,b]),choices([b,a]));
  assert.deepEqual(choices([a,{...b,priority:2}]),[['beta','right'],['alpha','left']]);
  assert.deepEqual(choices([{...a,priority:3},{...b,side:'right'}]),[['beta','right'],['alpha','left']]);
  assert.deepEqual(choices([{...a,endFrame:10},{...b,startFrame:10}]),[['alpha','right'],['beta','right']]);
  assert.deepEqual(choices([a,{...b,startFrame:17}]),[['alpha','right'],['beta','left']]);
});

test('04-C · scan by frame, then boundary, then obstacle ID, excluding end frames and touching edges', () => {
  const edge = [1114,444,1140,516], hit = [1100,444,1140,516];
  const obstacles = [obstacle('touch',edge),obstacle('before',hit,0,6),obstacle('after',hit,18)];
  assert.equal(layout({obstacles}).placements[0].side,'right');
  obstacles.push(obstacle('later',hit,17),obstacle('z',hit),obstacle('b',hit));
  const first = layout({obstacles});
  assert.equal(first.placements[0].rejected[0].obstacle,'b');
  assert.deepEqual(layout({obstacles:obstacles.toReversed()}),first);
  const boundary = layout({labels:[{...axle,anchor:[900,800]}],obstacles:[obstacle('also',[930,790,940,800],6)]},short);
  assert.equal(boundary.placements[0].rejected[0].code,'OUT_OF_BOUNDS');
});

test('04-B/C · scale design and projected pixels once, round inward at the band and outward on obstacles', () => {
  const scaled = layout({scale:0.5,labels:[{...axle,anchor:[1700,960]}]}, {width:3840,height:2160});
  assert.deepEqual(scaled.placements[0].frames[0].box,[874,444,1114,516]);
  assert.deepEqual(scaled.usable,[54,54,1866,885]);
  assert.equal(scaled.fontSize,42);
  const band = layout({labels:[{...axle,anchor:[850,850]}]});
  assert.equal(band.placements[0].side,'above');
  assert.equal(band.placements[0].rejected[0].code,'CAPTION_BAND');
  const half = layout({scale:0.5,obstacles:[obstacle('fraction',[1113.9,470,1115,480])]});
  assert.equal(half.placements[0].side,'left');
  assert.equal(half.placements[0].rejected[0].obstacle,'fraction');
});

test('04-B · an exact design inset stays on its pixel boundary for custom sizes', () => {
  const result = layout({labels:[{...axle,anchor:[73,480]}],obstacles:[]},{width:1920,height:1100});
  assert.deepEqual(result.usable,[55,55,1865,902]);
  assert.equal(result.placements[0].side,'right');
  assert.equal(result.placements[0].frames[0].marker[0],55);
  const half = layout({labels:[{...axle,anchor:[500,208.7],side:'above'}],
    obstacles:[obstacle('edge',[468,150,480,158])]},{width:1024,height:576});
  assert.deepEqual(half.blockers,[]);
  assert.equal(half.placements[0].frames[0].box[1],158);
});

test('04-B · refuse collapsed leaders, fractional output dimensions, unsupported glyphs and overfull lettering', () => {
  const small = layout({labels:[{...axle,anchor:[85,48]}],obstacles:[]},{width:192,height:108});
  assert.ok(small.blockers.some(r => r.code === 'COLLAPSED_SHAPE'));
  assert.deepEqual(small.placements,[]);
  const odd = layout({scale:0.5},{width:1921,height:1080});
  assert.equal(odd.blockers[0].code,'INVALID_FRAME');
  for (const [size,code] of [[null,'UNSUPPORTED_TEXT'],[{width:225,height:40},'TEXT_OVERFLOW'],
    [{width:80,height:57},'TEXT_OVERFLOW'],[{width:NaN,height:10},'UNSUPPORTED_TEXT']]) {
    const result = placeLabels(example('gears'),placement,wide,order,() => size);
    assert.equal(result.blockers[0].code,code);
    assert.deepEqual(result.placements,[]);
  }
});

test('04-C · use previously accepted markers and leaders as well as label boxes', () => {
  const first = {...axle,id:'first',priority:2};
  const above = {...axle,id:'lower',anchor:[750,540]};
  const hit = layout({labels:[above,first]});
  // The right option starts at y=504, overlapping only the bottom of the earlier box.
  assert.equal(hit.placements[1].rejected[0].obstacle,'first');
  // The right edge at x=860 only hits the earlier marker.
  const marker = {...above,anchor:[596,480]};
  const clear = layout({labels:[first,marker]});
  assert.equal(clear.placements[1].side,'left');
  assert.equal(clear.placements[1].rejected[0].obstacle,'first');
  // Increase the gap to isolate a leader-to-leader crossing.
  const labels = [{...first,side:'right'},{...above,side:'above',anchor:[970,620]}];
  const link = placeLabels({...example('gears'),labels},{...placement,gap:240},wide,order,measure);
  assert.equal(link.blockers[0].part,'leader');
  assert.equal(link.blockers[0].obstacle,'first');
});

test('04-C · a request at the full sample and obstacle budgets reserves only visible frames', () => {
  const labels = Array.from({length:32},(_,i) => ({...axle,id:'l'+i,startFrame:0,endFrame:256,
    anchor:[150+(i%4)*390,90+Math.floor(i/4)*99]}));
  const obstacles = Array.from({length:64},(_,i) => obstacle('o'+i,[0,950,1920,1080],0,3600));
  const result = layout({labels,obstacles,frames:3600});
  assert.deepEqual(result.blockers,[]);
  assert.equal(result.placements.length,32);
  assert.ok(result.placements.every(item => item.frames.length === 256 && item.side === 'right'));
});
