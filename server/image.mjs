// sharp() that also opens uncompressed BMP files (some downloaded photos are BMPs named .jpg).
import fs from 'node:fs';
import sharp from 'sharp';

function decodeBmp(buf) {
  const offset = buf.readUInt32LE(10), width = buf.readInt32LE(18), rawH = buf.readInt32LE(22);
  const bpp = buf.readUInt16LE(28), compression = buf.readUInt32LE(30);
  if (![24, 32].includes(bpp) || ![0, 3].includes(compression)) throw new Error(`unsupported BMP (${bpp} bit, compression ${compression})`);
  const height = Math.abs(rawH), bytes = bpp / 8, stride = Math.ceil((width * bytes) / 4) * 4;
  const out = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = offset + (rawH > 0 ? height - 1 - y : y) * stride;   // positive height = bottom-up rows
    for (let x = 0; x < width; x++) {
      const s = row + x * bytes, d = (y * width + x) * 3;
      out[d] = buf[s + 2]; out[d + 1] = buf[s + 1]; out[d + 2] = buf[s];   // BGR -> RGB
    }
  }
  return sharp(out, { raw: { width, height, channels: 3 } });
}

/** `input` is the image's bytes (Buffer) or a path; `options` go to sharp(). */
export function openImage(input, options) {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  if (!buf) throw new Error('no image data');
  return buf.toString('latin1', 0, 2) === 'BM' ? decodeBmp(buf) : sharp(buf, options);
}
