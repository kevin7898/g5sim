'use strict';
// In-game map image: the map's overview image (map.xml <map imageFilename>, the picture behind the game's own
// map screen) as a satellite-style background for the display's maps.
//
// The mod copies the image out of the game next to map.json (the engine's copyFile reads through mod zips and
// game archives) and writes map.json with the map size. This file finds the image (that copy, else the original
// path: a loose file, a file inside a mod zip, or a path under the game folder), decodes the DDS (BC1/BC2/BC3,
// their DX10 forms, or uncompressed 32-bit), crops it to the map area and serves it as a PNG.
//
// FS25 overview images cover twice the map (IngameMap mapExtensionScaleFactor 0.5, offset 0.25): the map is the
// middle half. map.json carries the scale and offset the game used, so other values work too.
//
// Zero dependencies (zlib is built into Node).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAX_SIDE = 4096;          // largest PNG side served (a 4096 px overview crops to 2048)

// ---------------------------------------------------------------- DDS
function rgb565(c) {
  const r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

// One BC1 colour block (8 bytes at o) into a 16 x RGBA palette index list. bc1 = true allows the 3-colour mode.
function colorBlock(buf, o, out, bc1) {
  const c0 = buf.readUInt16LE(o), c1 = buf.readUInt16LE(o + 2), bits = buf.readUInt32LE(o + 4);
  const a = rgb565(c0), b = rgb565(c1);
  const pal = [a.concat(255), b.concat(255)];
  if (c0 > c1 || !bc1) {
    pal.push([0, 1, 2].map(i => (2 * a[i] + b[i] + 1) / 3 | 0).concat(255));
    pal.push([0, 1, 2].map(i => (a[i] + 2 * b[i] + 1) / 3 | 0).concat(255));
  } else {
    pal.push([0, 1, 2].map(i => (a[i] + b[i]) >> 1).concat(255));
    pal.push([0, 0, 0, 0]);
  }
  for (let i = 0; i < 16; i++) out[i] = pal[(bits >>> (2 * i)) & 3];
}

// BC3 alpha block (8 bytes at o) into 16 alpha values.
function alphaBlock(buf, o, out) {
  const a0 = buf[o], a1 = buf[o + 1];
  const pal = [a0, a1];
  if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7 | 0);
  else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5 | 0); pal.push(0, 255); }
  // 48 bits of 3-bit indices, little-endian
  let lo = buf[o + 2] | (buf[o + 3] << 8) | (buf[o + 4] << 16), hi = buf[o + 5] | (buf[o + 6] << 8) | (buf[o + 7] << 16);
  for (let i = 0; i < 8; i++) { out[i] = pal[lo & 7]; lo >>= 3; }
  for (let i = 8; i < 16; i++) { out[i] = pal[hi & 7]; hi >>= 3; }
}

// Returns { width, height, rgba } for the first mip level, or throws with a readable reason.
function decodeDds(buf) {
  if (buf.length < 128 || buf.toString('latin1', 0, 4) !== 'DDS ') throw new Error('not a DDS file');
  const height = buf.readUInt32LE(12), width = buf.readUInt32LE(16);
  const pfFlags = buf.readUInt32LE(80), fourCC = buf.toString('latin1', 84, 88);
  let offset = 128, format = null;
  if (pfFlags & 4) {
    if (fourCC === 'DXT1') format = 'bc1';
    else if (fourCC === 'DXT2' || fourCC === 'DXT3') format = 'bc2';
    else if (fourCC === 'DXT4' || fourCC === 'DXT5') format = 'bc3';
    else if (fourCC === 'DX10') {
      const dxgi = buf.readUInt32LE(128);
      offset = 148;
      format = { 71: 'bc1', 72: 'bc1', 74: 'bc2', 75: 'bc2', 77: 'bc3', 78: 'bc3', 28: 'rgba', 29: 'rgba', 87: 'bgra', 91: 'bgra' }[dxgi];
      if (!format) throw new Error(`DDS format DXGI ${dxgi} is not supported (BC1-BC3 and 32-bit only)`);
    } else throw new Error(`DDS format ${fourCC} is not supported (BC1-BC3 and 32-bit only)`);
  } else if (pfFlags & 0x40 && buf.readUInt32LE(88) === 32) {
    // uncompressed: find where red sits from the channel masks
    format = buf.readUInt32LE(92) === 0xff ? 'rgba' : 'bgra';
  } else throw new Error('DDS pixel format is not supported');
  if (!width || !height || width > 16384 || height > 16384) throw new Error(`DDS size ${width}x${height} is not supported`);

  const rgba = Buffer.alloc(width * height * 4);
  if (format === 'rgba' || format === 'bgra') {
    const need = offset + width * height * 4;
    if (buf.length < need) throw new Error('DDS file is cut short');
    for (let i = 0, o = offset; i < width * height; i++, o += 4) {
      const p = i * 4;
      if (format === 'rgba') { rgba[p] = buf[o]; rgba[p + 2] = buf[o + 2]; } else { rgba[p] = buf[o + 2]; rgba[p + 2] = buf[o]; }
      rgba[p + 1] = buf[o + 1]; rgba[p + 3] = buf[o + 3];
    }
    return { width, height, rgba };
  }
  const bw = Math.ceil(width / 4), bh = Math.ceil(height / 4), blockBytes = format === 'bc1' ? 8 : 16;
  if (buf.length < offset + bw * bh * blockBytes) throw new Error('DDS file is cut short');
  const colors = new Array(16), alphas = new Array(16);
  let o = offset;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++, o += blockBytes) {
      if (format === 'bc1') colorBlock(buf, o, colors, true);
      else {
        colorBlock(buf, o + 8, colors, false);
        if (format === 'bc3') alphaBlock(buf, o, alphas);
        else for (let i = 0; i < 16; i++) { const v = (buf[o + (i >> 1)] >> ((i & 1) * 4)) & 15; alphas[i] = v * 17; }
      }
      for (let i = 0; i < 16; i++) {
        const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2);
        if (x >= width || y >= height) continue;
        const p = (y * width + x) * 4, c = colors[i];
        rgba[p] = c[0]; rgba[p + 1] = c[1]; rgba[p + 2] = c[2];
        rgba[p + 3] = format === 'bc1' ? c[3] : alphas[i];
      }
    }
  }
  return { width, height, rgba };
}

// ---------------------------------------------------------------- PNG (RGB, Paeth filter)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(width, height, rgb) {
  const stride = width * 3, raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride, out = y * (stride + 1);
    raw[out] = 4;                                           // Paeth
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? rgb[row + i - 3] : 0, b = y ? rgb[row - stride + i] : 0, c = y && i >= 3 ? rgb[row - stride + i - 3] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw[out + 1 + i] = (rgb[row + i] - pred) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;   // 8-bit RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// Crop [x0, y0, cw, ch] out of an RGBA image and shrink it by a whole factor so no side passes MAX_SIDE.
// Transparent pixels (BC1 punch-through) come out as the display's ground colour.
function cropToRgb(img, x0, y0, cw, ch) {
  const k = Math.max(1, Math.ceil(Math.max(cw, ch) / MAX_SIDE));
  const w = Math.max(1, Math.floor(cw / k)), h = Math.max(1, Math.floor(ch / k));
  const rgb = Buffer.alloc(w * h * 3), n = k * k, ground = [75, 74, 67];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < k; dy++) {
        const sy = Math.min(img.height - 1, y0 + y * k + dy);
        for (let dx = 0; dx < k; dx++) {
          const sx = Math.min(img.width - 1, x0 + x * k + dx), p = (sy * img.width + sx) * 4, a = img.rgba[p + 3] / 255;
          r += img.rgba[p] * a + ground[0] * (1 - a); g += img.rgba[p + 1] * a + ground[1] * (1 - a); b += img.rgba[p + 2] * a + ground[2] * (1 - a);
        }
      }
      const o = (y * w + x) * 3;
      rgb[o] = r / n; rgb[o + 1] = g / n; rgb[o + 2] = b / n;
    }
  }
  return { width: w, height: h, rgb };
}

// ---------------------------------------------------------------- zip (read one entry)
function readZipEntry(zipPath, entryName) {
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error(`${path.basename(zipPath)} is not a zip file`);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const want = entryName.replace(/\\/g, '/').toLowerCase();
  for (let i = 0; i < count && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (name.toLowerCase() === want) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(start, start + csize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error(`zip method ${method} is not supported`);
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

// The image the mod names, as bytes: the copy next to map.json, then the original path (a loose file, the .dds
// the engine loads for a .png name, or a file inside a mod zip). Returns { bytes, from } or throws.
function readSource(meta, dir) {
  const tried = [];
  const tryFile = f => { tried.push(f); try { return fs.statSync(f).isFile() ? fs.readFileSync(f) : null; } catch (e) { return null; } };
  if (meta.copy) {
    const b = tryFile(path.join(dir, path.basename(String(meta.copy))));
    if (b) return { bytes: b, from: 'copy' };
  }
  let src = String(meta.image || '');
  if (!src) throw new Error('the map has no overview image');
  if (!path.isAbsolute(src) && meta.appBase) src = path.join(String(meta.appBase), src);
  const names = /\.dds$/i.test(src) ? [src] : [src.replace(/\.[^./\\]+$/, '.dds'), src];
  for (const n of names) { const b = tryFile(n); if (b) return { bytes: b, from: n }; }
  // inside a mod zip: <mods>/<modName>/<entry> where <mods>/<modName>.zip exists
  for (const n of names) {
    const parts = path.normalize(n).split(path.sep);
    for (let i = parts.length - 2; i > 0; i--) {
      const zip = parts.slice(0, i + 1).join(path.sep) + '.zip';
      if (!fs.existsSync(zip)) continue;
      const b = readZipEntry(zip, parts.slice(i + 1).join('/'));
      if (b) return { bytes: b, from: zip };
    }
  }
  throw new Error(`overview image not found (tried ${tried.length ? tried.map(f => path.basename(f)).join(', ') : src})`);
}

// ---------------------------------------------------------------- the store
class MapImage {
  // dir: the mod's modSettings/FS25_G5Link folder. file/size: a fixed image for the demo (--map-image).
  constructor({ dir, file = null, size = 2048, log = () => {} }) {
    this.dir = dir; this.file = file; this.size = size; this.log = log;
    this.key = null; this.result = null; this.checked = 0;
  }

  meta() {
    if (this.file) return { title: path.basename(this.file), image: path.resolve(this.file), width: this.size, height: this.size };
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'map.json'), 'utf8')); } catch (e) { return null; }
  }

  // Rebuild when map.json or the copied image changed (checked at most every 2 s).
  refresh() {
    const now = Date.now();
    if (this.result && now - this.checked < 2000) return this.result;
    this.checked = now;
    const meta = this.meta();
    if (!meta) { this.key = null; return (this.result = { available: false, reason: 'No map loaded yet (the mod writes map.json when a savegame loads).' }); }
    const stamp = f => { try { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}`; } catch (e) { return '-'; } };
    const key = JSON.stringify([meta, this.file ? stamp(this.file) : stamp(path.join(this.dir, 'map.json')),
      meta.copy ? stamp(path.join(this.dir, path.basename(String(meta.copy)))) : '']);
    if (key === this.key) return this.result;
    this.key = key;
    this.result = this.build(meta);
    return this.result;
  }

  build(meta) {
    const W = Number(meta.width), H = Number(meta.height || meta.width);
    const base = { title: meta.title || null, mapId: meta.mapId || null, worldWidth: W, worldHeight: H };
    if (!(W > 0 && H > 0)) return { ...base, available: false, reason: 'map.json has no map size' };
    try {
      const started = Date.now();
      const { bytes, from } = readSource(meta, this.dir);
      let img;
      if (bytes.toString('latin1', 0, 4) === 'DDS ') img = decodeDds(bytes);
      else if (bytes.readUInt32BE(0) === 0x89504e47) return this.passPng(base, meta, bytes);
      else throw new Error('the overview image is neither DDS nor PNG');
      // the map is the middle part of the image: scale 0.5, offset 0.25 on FS25 (from the game's IngameMap)
      const scale = Number(meta.imageScale) > 0 ? Number(meta.imageScale) : 0.5;
      const offX = Number.isFinite(Number(meta.imageOffsetX)) ? Number(meta.imageOffsetX) : 0.25;
      const offZ = Number.isFinite(Number(meta.imageOffsetZ)) ? Number(meta.imageOffsetZ) : offX;
      const x0 = Math.round(offX * img.width), y0 = Math.round(offZ * img.height);
      const cw = Math.max(1, Math.min(img.width - x0, Math.round(scale * img.width)));
      const ch = Math.max(1, Math.min(img.height - y0, Math.round(scale * img.height)));
      const out = cropToRgb(img, x0, y0, cw, ch);
      const png = encodePng(out.width, out.height, out.rgb);
      this.png = png;
      const rev = crc32(png).toString(16);
      this.log(`map image: ${meta.title || 'map'} ${img.width}px from ${from === 'copy' ? 'the mod\'s copy' : from} -> ${out.width}x${out.height} PNG `
        + `(${(png.length / 1048576).toFixed(1)} MB, ${Date.now() - started} ms)`);
      return { ...base, available: true, rev, pixels: [out.width, out.height],
        // world rectangle the PNG covers (x right, z down = north up, as the game's map)
        x0: -W / 2, z0: -H / 2, x1: W / 2, z1: H / 2 };
    } catch (e) {
      this.png = null;
      this.log(`map image: ${e.message}`);
      return { ...base, available: false, reason: e.message };
    }
  }

  // A PNG overview (some mod maps ship one) is served whole; the client crops with the image rectangle.
  passPng(base, meta, bytes) {
    const scale = Number(meta.imageScale) > 0 ? Number(meta.imageScale) : 0.5;
    const offX = Number.isFinite(Number(meta.imageOffsetX)) ? Number(meta.imageOffsetX) : 0.25;
    const offZ = Number.isFinite(Number(meta.imageOffsetZ)) ? Number(meta.imageOffsetZ) : offX;
    const W = base.worldWidth, H = base.worldHeight;
    this.png = bytes;
    // image u = offX + (x / W + 0.5) * scale  ->  x at u = 0 and u = 1
    const xAt = u => ((u - offX) / scale - 0.5) * W, zAt = v => ((v - offZ) / scale - 0.5) * H;
    return { ...base, available: true, rev: crc32(bytes).toString(16), pixels: [bytes.readUInt32BE(16), bytes.readUInt32BE(20)],
      x0: xAt(0), z0: zAt(0), x1: xAt(1), z1: zAt(1) };
  }

  info() { return this.refresh(); }
  image() { const r = this.refresh(); return r.available ? this.png : null; }
}

module.exports = { MapImage, decodeDds, encodePng, readZipEntry, cropToRgb, crc32 };
