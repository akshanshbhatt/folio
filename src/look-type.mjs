import {createHash,randomUUID} from 'node:crypto';
import {closeSync,constants,fstatSync,openSync,readFileSync,realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {ROOT} from './common.mjs';

const require = createRequire(import.meta.url);
const file = join(ROOT,'assets/fonts/DMSans.ttf');
// Both Unicode cmap tables in this specific face cover printable ASCII.
const approved = '8cd08d97e89c24d0aa92edd2f0f4c8ee6195eee9b7c9f154865a58b02f0c1c0d';
const alias = 'FolioLook'+randomUUID().replaceAll('-','');

function fontBytes(face) {
  let fd;
  try {
    if (face?.representation !== 'ttf' || face.sha256 !== approved || realpathSync(file) !== file) throw Error();
    fd = openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== face.bytes || stat.size > 1024*1024) throw Error();
    const bytes = readFileSync(fd);
    if (bytes.length !== face.bytes || createHash('sha256').update(bytes).digest('hex') !== approved) throw Error();
    return bytes;
  } catch {
    throw Object.assign(Error('Select the bundled Workshop DM Sans TTF and verify its bytes.'),{code:'UNSUPPORTED_FACE'});
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function unavailable() {
  return Object.assign(Error('Check the local canvas installation and repeat the type measurement.'),{code:'TYPE_UNAVAILABLE'});
}

export function withLookType(face,fn) {
  const bytes = fontBytes(face);
  let ctx;
  try {
    const {GlobalFonts,createCanvas} = require('@napi-rs/canvas');
    // Removing a FontKey can also drop another owner's alias for identical
    // bytes. Keep one private alias and restore it if that owner releases it.
    if (!GlobalFonts.has(alias) && !GlobalFonts.register(bytes,alias)) throw Error();
    if (!GlobalFonts.has(alias)) throw Error();
    ctx = createCanvas(1,1).getContext('2d');
  } catch { throw unavailable(); }

  return fn((text,size) => {
    if (typeof text !== 'string' || !text.trim() || /[^ -~]/.test(text) ||
        !Number.isFinite(size) || size < 1 || size > 16384) return null;
    try {
      ctx.font = '500 '+size+'px "'+alias+'"';
      const m = ctx.measureText(text);
      // Include both the advance (spaces) and ink beyond either end.
      const width = Math.max(m.width,m.actualBoundingBoxRight)+Math.max(0,m.actualBoundingBoxLeft);
      const height = m.actualBoundingBoxAscent+m.actualBoundingBoxDescent;
      if (!Number.isFinite(width) || !Number.isFinite(height)) throw Error();
      return width > 0 && height > 0 ? {width,height} : null;
    } catch { throw unavailable(); }
  });
}
