// Minimal PNG decoder (8-bit RGBA/RGB, non-interlaced) for local audit tooling; uses node:zlib.
import { inflateSync } from 'node:zlib';
export const PNG = {
  read(buf) {
    let p = 8, width = 0, height = 0, ct = 0; const idat = [];
    while (p < buf.length) {
      const len = buf.readUInt32BE(p); const type = buf.toString('ascii', p + 4, p + 8); const d = buf.subarray(p + 8, p + 8 + len);
      if (type === 'IHDR') { width = d.readUInt32BE(0); height = d.readUInt32BE(4); ct = d[9]; }
      if (type === 'IDAT') idat.push(d);
      p += 12 + len;
    }
    const bpp = ct === 6 ? 4 : 3; const raw = inflateSync(Buffer.concat(idat)); const stride = width * bpp;
    const out = Buffer.alloc(width * height * 4); const prev = Buffer.alloc(stride); let cur = Buffer.alloc(stride);
    for (let y = 0; y < height; y++) {
      const f = raw[y * (stride + 1)]; const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = line[i];
        if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
        else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        cur[i] = v & 255;
      }
      for (let x = 0; x < width; x++) { out[(y * width + x) * 4] = cur[x * bpp]; out[(y * width + x) * 4 + 1] = cur[x * bpp + 1]; out[(y * width + x) * 4 + 2] = cur[x * bpp + 2]; out[(y * width + x) * 4 + 3] = 255; }
      cur.copy(prev); cur = Buffer.alloc(stride);
    }
    return { width, height, data: out };
  },
};
