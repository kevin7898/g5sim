// In-game map image (bridge/map-image.js): DDS decoding, cropping to the map, PNG output, and finding the image
// from map.json (the mod's copy, a loose file, or a file inside a mod zip).
//   node G5Link/tests/map_image_test.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { MapImage, decodeDds, encodePng, readZipEntry, crc32 } = require('../bridge/map-image.js');

let checks = 0, failures = 0;
function check(cond, label) { checks++; if (!cond) { failures++; console.log('  FAIL ' + label); } }
function eq(a, b, label) { check(a === b, `${label}: expected ${b}, got ${a}`); }

const pack565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
function ddsHeader(w, h, fourCC) {
  const b = Buffer.alloc(128);
  b.write('DDS ', 0, 'latin1'); b.writeUInt32LE(124, 4); b.writeUInt32LE(h, 12); b.writeUInt32LE(w, 16);
  b.writeUInt32LE(32, 76); b.writeUInt32LE(4, 80); b.write(fourCC, 84, 'latin1');
  return b;
}
// a DDS whose 4x4 blocks are solid colours chosen by blockColor(bx, by) -> [r, g, b]
function solidDds(w, h, fourCC, blockColor) {
  const blocks = [];
  for (let by = 0; by < h / 4; by++) for (let bx = 0; bx < w / 4; bx++) {
    const [r, g, b] = blockColor(bx, by), c = pack565(r, g, b);
    const color = Buffer.alloc(8); color.writeUInt16LE(c, 0); color.writeUInt16LE(c, 2);   // all indices 0
    if (fourCC === 'DXT1') blocks.push(color);
    else blocks.push(Buffer.from([255, 255, 0, 0, 0, 0, 0, 0]), color);                    // BC3 alpha 255
  }
  return Buffer.concat([ddsHeader(w, h, fourCC), ...blocks]);
}
function px(img, x, y) { const p = (y * img.width + x) * 4; return [...img.rgba.subarray(p, p + 4)]; }
function pngSize(buf) { return [buf.readUInt32BE(16), buf.readUInt32BE(20)]; }
// decode our own PNG (RGB, Paeth on every row) to check the pixels survive
function readPng(buf) {
  const [w, h] = pngSize(buf);
  let p = 8; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8);
    if (type === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * 3, out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? out[y * stride + i - 3] : 0, b = y ? out[(y - 1) * stride + i] : 0, c = y && i >= 3 ? out[(y - 1) * stride + i - 3] : 0;
      let pred = 0;
      if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + i] = (raw[y * (stride + 1) + 1 + i] + pred) & 0xff;
    }
  }
  return { w, h, at: (x, y) => [...out.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)] };
}

// ---- decoding
{
  const red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255];
  const dds = solidDds(8, 8, 'DXT1', (bx, by) => (bx ? (by ? blue : green) : red));
  const img = decodeDds(dds);
  eq(img.width, 8, 'BC1 width'); eq(img.height, 8, 'BC1 height');
  eq(px(img, 0, 0).join(), '255,0,0,255', 'BC1 top-left block is red');
  eq(px(img, 5, 1).join(), '0,255,0,255', 'BC1 top-right block is green');
  eq(px(img, 7, 7).join(), '0,0,255,255', 'BC1 bottom-right block is blue');
  const bc3 = decodeDds(solidDds(4, 4, 'DXT5', () => [255, 255, 255]));
  eq(px(bc3, 3, 3).join(), '255,255,255,255', 'BC3 white with full alpha');
  // BC1 3-colour mode: c0 <= c1 and index 3 = transparent
  const t = Buffer.concat([ddsHeader(4, 4, 'DXT1'), Buffer.from([0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])]);
  eq(px(decodeDds(t), 0, 0)[3], 0, 'BC1 punch-through alpha is transparent');
  let threw = '';
  try { decodeDds(ddsHeader(4, 4, 'BC7X')); } catch (e) { threw = e.message; }
  check(/not supported/.test(threw), 'an unknown DDS format gives a readable error');
  try { decodeDds(Buffer.from('nope')); threw = ''; } catch (e) { threw = e.message; }
  check(/not a DDS/.test(threw), 'a non-DDS file is refused');
}

// ---- PNG round trip
{
  const rgb = Buffer.alloc(5 * 3 * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 37) & 0xff;
  const png = encodePng(5, 3, rgb), back = readPng(png);
  eq(back.w, 5, 'PNG width'); eq(back.h, 3, 'PNG height');
  eq(back.at(4, 2).join(), [...rgb.subarray(42, 45)].join(), 'PNG pixels survive the Paeth filter');
  eq(crc32(Buffer.from('123456789')), 0xcbf43926, 'crc32 check value');
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g5map-'));
// a 16x16 overview: the map (middle half, 8x8) is green, the extension around it red
const overview = solidDds(16, 16, 'DXT1', (bx, by) => (bx >= 1 && bx <= 2 && by >= 1 && by <= 2 ? [0, 255, 0] : [255, 0, 0]));

// ---- the mod's copy, cropped to the map
{
  const dir = path.join(tmp, 'copy');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'map-overview-MapUS.dds'), overview);
  fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ mapId: 'MapUS', title: 'Riverbend Springs', width: 2048, height: 2048,
    image: 'data/maps/mapUS/textures/ui/overview.png', copy: 'map-overview-MapUS.dds', imageScale: 0.5, imageOffsetX: 0.25, imageOffsetZ: 0.25 }));
  const m = new MapImage({ dir });
  const info = m.info();
  check(info.available, 'the copy next to map.json is used: ' + info.reason);
  eq([info.x0, info.z0, info.x1, info.z1].join(), '-1024,-1024,1024,1024', 'the PNG covers the map');
  eq(info.title, 'Riverbend Springs', 'the map title is passed on');
  const png = readPng(m.image());
  eq(`${png.w}x${png.h}`, '8x8', 'cropped to the middle half');
  check(png.at(0, 0).join() === '0,255,0' && png.at(7, 7).join() === '0,255,0', 'only the map is left (no red extension)');
  const rev = info.rev;
  eq(m.info().rev, rev, 'the same files give the same revision');
  // a new map: map.json changes, the image is rebuilt
  fs.writeFileSync(path.join(dir, 'map-overview-MapUS.dds'), solidDds(16, 16, 'DXT1', () => [0, 0, 255]));
  m.checked = 0;
  check(m.info().rev !== rev, 'a changed image gets a new revision');
}

// ---- no copy: the original file under the game folder (appBase), .png name -> .dds
{
  const dir = path.join(tmp, 'game');
  const game = path.join(tmp, 'FS25');
  fs.mkdirSync(path.join(game, 'data', 'maps', 'mapEU'), { recursive: true });
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(game, 'data', 'maps', 'mapEU', 'overview.dds'), overview);
  fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ width: 1024, height: 1024, image: 'data/maps/mapEU/overview.png', appBase: game + '/' }));
  const info = new MapImage({ dir }).info();
  check(info.available, 'a base-game path is found under appBase: ' + info.reason);
  eq(info.x1, 512, 'world rectangle from the map size');
}

// ---- no copy: the image inside a mod zip
{
  const dir = path.join(tmp, 'zip');
  fs.mkdirSync(dir);
  const mods = path.join(tmp, 'mods');
  fs.mkdirSync(mods);
  // a one-entry zip, deflated
  const name = Buffer.from('maps/overview.dds'), data = zlib.deflateRawSync(overview);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(overview.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(overview.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const cdOffset = 30 + name.length + data.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + name.length, 12); eocd.writeUInt32LE(cdOffset, 16);
  fs.writeFileSync(path.join(mods, 'FS25_TestMap.zip'), Buffer.concat([local, name, data, central, name, eocd]));
  eq(readZipEntry(path.join(mods, 'FS25_TestMap.zip'), 'MAPS/overview.dds').length, overview.length, 'zip entry names match without case');
  fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ width: 2048, image: path.join(mods, 'FS25_TestMap', 'maps', 'overview.dds') }));
  const info = new MapImage({ dir }).info();
  check(info.available, 'an image inside a mod zip is found: ' + info.reason);
  eq(info.worldHeight, 2048, 'height defaults to the width');
}

// ---- a big overview (a 64x map's 16384 px DDS): the smallest mip level that still fills the output is decoded
{
  const dir = path.join(tmp, 'mips');
  fs.mkdirSync(dir);
  // 32 px level 0 (red) + 16 px level 1 (green) + 8 px level 2 (blue); the output may be 8 px
  const l0 = solidDds(32, 32, 'DXT1', () => [255, 0, 0]).subarray(128);
  const l1 = solidDds(16, 16, 'DXT1', () => [0, 255, 0]).subarray(128);
  const l2 = solidDds(8, 8, 'DXT1', () => [0, 0, 255]).subarray(128);
  const head = ddsHeader(32, 32, 'DXT1'); head.writeUInt32LE(3, 28);
  fs.writeFileSync(path.join(dir, 'map-overview-big.dds'), Buffer.concat([head, l0, l1, l2]));
  fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ width: 16384, copy: 'map-overview-big.dds' }));
  const m = new MapImage({ dir, maxSide: 8 }), info = m.info(), png = readPng(m.image());
  check(info.available, 'a mipmapped overview decodes: ' + info.reason);
  eq(`${png.w}x${png.h}`, '8x8', 'the output keeps to the size limit');
  eq(png.at(3, 3).join(), '0,255,0', 'level 1 is used (its map area is 8 px, enough for the output)');
  eq(new MapImage({ dir, maxSide: 64 }).info().pixels.join(), '16,16', 'with room, level 0 is used at full detail');

  // full-detail tiles above the 8 px whole-map PNG: level 0 = the 16 px map area of mip 0 (red)
  eq(JSON.stringify(info.tiles), JSON.stringify({ size: 512, levels: 1, width: 16, height: 16 }), 'one tile level finer than the PNG');
  const t0 = readPng(m.tile(info.rev, 0, 0, 0));
  eq(`${t0.w}x${t0.h}`, '16x16', 'a tile at full detail');
  eq(t0.at(5, 5).join(), '255,0,0', 'the level 0 tile comes from mip 0');
  eq(m.tile('stale', 0, 0, 0), null, 'a tile of another revision is refused');
  eq(m.tile(info.rev, 1, 0, 0), null, 'no tiles at the PNG level or coarser');
  eq(m.tile(info.rev, 0, 1, 0), null, 'no tiles past the map edge');
  eq(new MapImage({ dir, maxSide: 64 }).info().tiles, null, 'no tiles when the PNG is already full detail');
}

// ---- tiles from an overview without mips: coarser levels are shrunk from level 0
{
  const dir = path.join(tmp, 'nomips');
  fs.mkdirSync(dir);
  // 32 px, map area = the middle 16 px: green left half, blue right half
  fs.writeFileSync(path.join(dir, 'map-overview-x.dds'), solidDds(32, 32, 'DXT1', bx => (bx < 4 ? [0, 255, 0] : [0, 0, 255])));
  fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ width: 1024, copy: 'map-overview-x.dds' }));
  const m = new MapImage({ dir, maxSide: 4 }), info = m.info();
  eq(info.tiles && info.tiles.levels, 2, 'levels 0 (16 px) and 1 (8 px) are finer than the 4 px PNG');
  const t1 = readPng(m.tile(info.rev, 1, 0, 0));
  eq(`${t1.w}x${t1.h}`, '8x8', 'a level 1 tile is level 0 halved');
  check(t1.at(1, 4).join() === '0,255,0' && t1.at(6, 4).join() === '0,0,255', 'the shrunk tile keeps the halves in place');
}

// ---- nothing to show
{
  const dir = path.join(tmp, 'none');
  fs.mkdirSync(dir);
  const m = new MapImage({ dir });
  check(!m.info().available && /No map loaded/.test(m.info().reason), 'no map.json: not available, with a reason');
  eq(m.image(), null, 'no PNG without a map');
  fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ width: 2048, image: path.join(tmp, 'pdlc', 'x.dds') }));
  m.checked = 0;
  const info = m.info();
  check(!info.available && /not found/.test(info.reason), 'a missing image says so: ' + info.reason);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`map image checks: ${checks}, failures: ${failures}`);
process.exit(failures ? 1 : 0);
