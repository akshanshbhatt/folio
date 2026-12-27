import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {GlobalFonts,createCanvas} from '@napi-rs/canvas';
import {ROOT} from '../src/common.mjs';

const bytes = readFileSync(join(ROOT,'assets/fonts/DMSans.ttf'));
const face = {representation:'ttf',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};

test('04-B · shape Workshop text at each output size with advance, ink and overhangs', async () => {
  const {withLookType} = await import('../src/look-type.mjs');
  const key = GlobalFonts.register(bytes,'WorkshopExpected');
  try {
    const ctx = createCanvas(1,1).getContext('2d');
    withLookType(face,measure => {
      for (const size of [42,21]) {
        ctx.font = '500 '+size+'px "WorkshopExpected"';
        for (const text of ['Axle','j','  Wheels  ','gauge']) {
          const m = ctx.measureText(text);
          const {width,height} = measure(text,size);
          assert.equal(width,Math.max(m.width,m.actualBoundingBoxRight)+Math.max(0,m.actualBoundingBoxLeft));
          assert.equal(height,m.actualBoundingBoxAscent+m.actualBoundingBoxDescent);
        }
        assert.ok(measure('Axle',size).width < 224*size/42);
        assert.ok(measure('WWWWWW',size).width > 224*size/42);
      }
    });
  } finally { GlobalFonts.remove(key); }
});

test('04-B · missing face or unsupported characters cannot silently use a system font', async () => {
  const {withLookType} = await import('../src/look-type.mjs');
  for (const invalid of [null,{}, {...face,representation:'svg'}, {...face,bytes:0},
    {...face,sha256:'0'.repeat(64),path:'PRIVATE.ttf'}]) {
    assert.throws(() => withLookType(invalid,() => assert.fail()),e =>
      e.code === 'UNSUPPORTED_FACE' && !e.message.includes('PRIVATE'));
  }
  withLookType(face,measure => {
    for (const text of [null,'','  ','A\tx','a\n','Axle🌐','◈','A\u200dxle','A\u0301']) {
      assert.equal(measure(text,42),null);
    }
    for (const size of [0,-42,NaN,Infinity]) assert.equal(measure('Axle',size),null);
    for (let c=33;c<=126;c++) assert.ok(measure(String.fromCharCode(c),42));
  });
});

test('04-B · repeated and failed previews reuse one registration and retain existing aliases', async () => {
  const {withLookType} = await import('../src/look-type.mjs');
  const key = GlobalFonts.register(bytes,'WorkshopExisting');
  try {
    const families = () => GlobalFonts.families.map(f => f.family).sort();
    assert.equal(withLookType(face,measure => !!measure('Axle',42)),true);
    const before = families();
    for (let i=0; i<3; i++) assert.ok(withLookType(face,measure => measure('Axle',42)));
    const failure = Error('layout rejected');
    assert.throws(() => withLookType(face,() => { throw failure; }),e => e === failure);
    assert.deepEqual(families(),before);
    assert.ok(GlobalFonts.has('WorkshopExisting'));
  } finally { GlobalFonts.remove(key); }
  // Canvas can drop both aliases when another owner releases matching bytes.
  assert.ok(withLookType(face,measure => measure('Axle',42)));
});

test('04-B · unavailable canvas stops measurement without leaking native errors', async () => {
  const {withLookType} = await import('../src/look-type.mjs');
  const require = createRequire(import.meta.url);
  const entry = require.cache[require.resolve('@napi-rs/canvas')];
  const saved = entry.exports;
  try {
    entry.exports = {get GlobalFonts() { throw Error('PRIVATE renderer'); }};
    assert.throws(() => withLookType(face,() => assert.fail()),e =>
      e.code === 'TYPE_UNAVAILABLE' && !e.message.includes('PRIVATE'));
  } finally { entry.exports = saved; }
});
