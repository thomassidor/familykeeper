// Reads camera data stored in a JPEG (EXIF) without dependencies.
import fs from 'node:fs';

// Camera data stored in a JPEG (EXIF): make, model, software and the capture date.
// A camera date usually dates a modern photo exactly; a scanner's date only dates the scan.
// `input` is the file's bytes (Buffer) or a path.
export function exif(input) {
  let b;
  try { b = Buffer.isBuffer(input) ? input : fs.readFileSync(input); } catch { return null; }
  if (!b || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 4 < b.length;) {
    if (b[i] !== 0xff) return null;
    const mk = b[i + 1], len = b.readUInt16BE(i + 2);
    if (mk === 0xe1 && b.toString('ascii', i + 4, i + 8) === 'Exif') return readTiff(b, i + 10);
    if (mk === 0xda) return null;
    i += 2 + len;
  }
  return null;
}
function readTiff(b, t) {
  const le = b.toString('ascii', t, t + 2) === 'II';
  const u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const out = {};
  const NAMES = { 0x010f: 'make', 0x0110: 'model', 0x0131: 'software', 0x0132: 'modified', 0x9003: 'taken', 0x9004: 'digitized' };
  const ifd = (off, depth) => {
    if (depth > 2 || t + off + 2 > b.length) return;
    const n = u16(t + off);
    for (let k = 0; k < n; k++) {
      const e = t + off + 2 + k * 12;
      if (e + 12 > b.length) return;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      if (tag === 0x8769) { ifd(u32(e + 8), depth + 1); continue; }
      if (NAMES[tag] && type === 2) {
        const at = count > 4 ? t + u32(e + 8) : e + 8;
        out[NAMES[tag]] = b.toString('latin1', at, at + count).replace(/\0+$/, '').trim();
      }
    }
  };
  try { ifd(u32(t + 4), 0); } catch { /* damaged EXIF */ }
  for (const k of ['taken', 'digitized', 'modified']) if (out[k]) out[k] = out[k].replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3');
  return Object.keys(out).length ? out : null;
}

