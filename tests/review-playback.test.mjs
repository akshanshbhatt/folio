import test from 'node:test';
import assert from 'node:assert/strict';
import {cutPlayback} from '../src/review-ui/review.js';

const original = {version:'v1', video_rel:'cuts/first cut.mp4'};
const stream = {version:'v1-stream', stream_for:'v1', video_rel:'playback/stream.mp4'};
const cut = {version:'v1', manifest:original, project:{versions:[original,stream]}};

// Make metadata delivery and interrupted network reads deterministic. In
// particular, changing src resets the media element's clock immediately.
function setup() {
  const video = new EventTarget();
  let src, plays = 0, fallbacks = 0, quality, prompt;
  Object.defineProperty(video, 'src', {
    set(url) { src = url; video.load(); },
    get() { return src; },
  });
  video.getAttribute = name => video[name];
  video.load = () => Object.assign(video, {error:null, readyState:0, currentTime:0, paused:true});
  video.pause = () => { video.paused = true; };
  video.play = async () => { plays++; video.paused = false; };
  const player = cutPlayback(video, {
    browserTime: t => t,
    notice: (message, action) => { prompt = action; },
    quality: (copy, selected) => { quality = copy && (selected ? 'stream' : 'original'); },
    fallback: () => fallbacks++,
  });
  return {
    video, player,
    stats: () => ({plays, fallbacks, quality, prompt}),
    metadata() {
      Object.assign(video, {duration:600, readyState:1});
      video.dispatchEvent(new Event('loadedmetadata'));
    },
    fail() {
      video.error = {code:2};
      video.dispatchEvent(new Event('error'));
    },
  };
}

test('remote playback can start from a gesture before metadata or a first frame arrives', () => {
  const {video, player, metadata, stats} = setup();
  player.open('demo', cut, 0, true);
  assert.equal(video.src, '/review-media/demo?path=playback%2Fstream.mp4');
  player.seek(12.5);
  player.play();
  assert.equal(stats().plays, 1);
  assert.equal(video.readyState, 0);
  metadata();
  assert.equal(video.currentTime, 12.5);
  assert.equal(video.paused, false);
  player.pause();
  player.select(false);
  assert.equal(video.src, '/review-media/demo?path=cuts%2Ffirst%20cut.mp4');
  assert.equal(player.now(), 12.5);
  metadata();
  assert.equal(video.currentTime, 12.5);
  assert.equal(video.paused, true);
});

test('interrupted stream falls back once, then offers retry at the same time', () => {
  const {video, player, stats, metadata, fail} = setup();
  player.open('demo', cut, 0, true);
  metadata();
  player.play();
  video.currentTime = 183.25;
  fail();
  assert.equal(stats().quality, 'original');
  assert.equal(stats().plays, 2);
  assert.equal(player.now(), 183.25);
  fail();
  assert.equal(stats().fallbacks, 1);
  assert.equal(stats().prompt, 'Retry playback');
  player.retry();
  assert.equal(stats().prompt, undefined);
  assert.equal(stats().plays, 3);
  metadata();
  assert.equal(video.currentTime, 183.25);
  assert.equal(video.paused, false);
});

test('copies are per cut, can arrive during review and do not interrupt playback', () => {
  const {video, player, metadata, stats} = setup();
  player.open('demo', {...cut, project:{versions:[original, {...stream,stream_for:'v2'}]}}, 0, true);
  assert.equal(stats().quality, undefined);
  metadata();
  video.currentTime = 13;
  player.refresh('demo', cut);
  assert.equal(stats().quality, 'original');
  assert.equal(video.currentTime, 13);
  player.select(true);
  metadata();
  assert.equal(video.currentTime, 13);
  player.open('demo', cut, 0, false);
  assert.equal(stats().quality, 'original');
});

test('only the current cut can surface a rejected play gesture', async () => {
  const {video, player, stats} = setup();
  player.open('demo', cut, 0, false);
  video.play = async () => { throw new DOMException('gesture required', 'NotAllowedError'); };
  const old = player.play();
  player.open('another', cut, 0, true);
  await old;
  assert.equal(stats().prompt, undefined);
  await player.play();
  assert.equal(stats().prompt, 'Play');
});
