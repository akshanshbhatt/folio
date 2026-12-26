import assert from 'node:assert/strict';
import test from 'node:test';
import {intervalLookup} from '../src/review-ui/intervals.js';

test('07-F · long timelines reuse the current interval and bound work after a distant seek', () => {
  let reads = 0;
  const items = Array.from({length:8192}, (_,i) => ({
    get t0() { reads++; return i; },
    get t1() { reads++; return i + 0.9; },
  }));
  const find = intervalLookup();
  assert.equal(find(items,0),0);
  reads = 0;
  assert.equal(find(items,8100.5),8100);
  assert.ok(reads <= 32);
  reads = 0;
  assert.equal(find(items,8100.6),8100);
  assert.ok(reads <= 2);
  assert.equal(find(items,8100.95),-1);
  assert.equal(find(items,91),91);
  assert.equal(find([{t0:0,t1:100}],91),0);
});

test('07-F · preserve supplied order, scene tolerance, gaps and exclusive ends across seeks', () => {
  for (const tolerance of [0,0.00005]) {
    const find = intervalLookup(tolerance);
    for (const items of [[], [{t0:1,t1:3},{t0:2,t1:4},{t0:4,t1:6}],
      [{t0:3,t1:4},{t0:0,t1:5},{t0:2,t1:6}]]) {
      for (const t of [1,2,3.5,4,5,6,0,2.99996,3,3.99995,4.9999,1.5]) {
        const expected = items.findIndex(item => t >= item.t0 - tolerance && t < item.t1 - tolerance);
        assert.equal(find(items,t),expected);
      }
    }
  }
});
