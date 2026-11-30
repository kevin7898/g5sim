'use strict';
// G5Link Ops Center field store. Fields own versioned boundaries with a source:
//   game     imported from the map's field polygons (fields.json from the mod), optional per save
//   driven   recorded by driving the edge (Boundary app on the display)
//   coverage traced from recorded coverage, e.g. after plowing or cultivating new ground
//   drawn    drawn on the Ops Center map
// The newest driven/coverage/drawn boundary wins over game boundaries unless the operator picks a version.
// Work records are computed from coverage (coverage.js) against the active boundaries when asked,
// so correcting a boundary also corrects the records. Stored in <dir>/maps/<save>/ops-fields.json.
// Zero dependencies.

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const { quadArea, CELL, TILE } = require('./coverage.js');
const { polygonArea, crossingSegments, perimeter, distance, MAX_POINTS, MIN_AREA_M2 } = require('./boundary-geometry.js');

const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

// ---------------------------------------------------------------- geometry
function bbox(poly) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of poly) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  return { x0, x1, z0, z1 };
}
function inPolygon(poly, x, z) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function centroid(poly) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    a += f; cx += (poly[j][0] + poly[i][0]) * f; cz += (poly[j][1] + poly[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) return poly[0] ? { x: poly[0][0], z: poly[0][1] } : { x: 0, z: 0 };
  return { x: cx / (3 * a), z: cz / (3 * a) };
}
// x-ranges of the polygon interior on the horizontal line z
function scanline(poly, z) {
  const xs = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z)) xs.push(xi + (z - zi) * (xj - xi) / (zj - zi));
  }
  xs.sort((a, b) => a - b);
  const out = [];
  for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]]);
  return out;
}
function simplify(points, tol) {                      // Douglas-Peucker on an open polyline
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length); keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, az] = points[a], [bx, bz] = points[b];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1e-9;
    let best = -1, bestD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((points[i][0] - ax) * dz - (points[i][1] - az) * dx) / len;
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
function simplifyRing(ring, tol) {
  if (ring.length < 4) return ring;
  // split at the point farthest from the first so both halves are open polylines
  let far = 0, fd = -1;
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]); if (d > fd) { fd = d; far = i; } }
  const a = simplify(ring.slice(0, far + 1), tol), b = simplify(ring.slice(far).concat([ring[0]]), tol);
  return a.slice(0, -1).concat(b.slice(0, -1));
}
const round1 = p => p.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);

// Outer edge of a set of grid cells (Set of "cx,cz") as a polygon in metres, tracing cell edges.
function traceOutline(cells, cell) {
  const has = (x, z) => cells.has(x + ',' + z);
  const next = new Map();                             // vertex "x,z" -> list of next vertices
  const add = (x0, z0, x1, z1) => { const k = x0 + ',' + z0; if (!next.has(k)) next.set(k, []); next.get(k).push([x1, z1]); };
  for (const key of cells) {
    const [x, z] = key.split(',').map(Number);
    // edges with the inside on the left, walking counter-clockwise around each cell
    if (!has(x, z - 1)) add(x, z, x + 1, z);
    if (!has(x + 1, z)) add(x + 1, z, x + 1, z + 1);
    if (!has(x, z + 1)) add(x + 1, z + 1, x, z + 1);
    if (!has(x - 1, z)) add(x, z + 1, x, z);
  }
  const used = new Set(), loops = [];
  for (const [start, outs] of next) {
    for (let o = 0; o < outs.length; o++) {
      const id = start + '>' + o;
      if (used.has(id)) continue;
      const loop = [];
      let cur = start, idx = o, guard = 0;
      while (guard++ < 2e6) {
        const list = next.get(cur);
        const eid = cur + '>' + idx;
        if (!list || used.has(eid)) break;
        used.add(eid);
        loop.push(cur.split(',').map(Number));
        const [nx, nz] = list[idx];
        cur = nx + ',' + nz;
        const nl = next.get(cur) || [];
        idx = nl.findIndex((_, i) => !used.has(cur + '>' + i));
        if (idx < 0) break;
      }
      if (loop.length > 2) loops.push(loop);
    }
  }
  if (!loops.length) return null;
  loops.sort((a, b) => polygonArea(b) - polygonArea(a));
  return loops[0].map(([x, z]) => [x * cell, z * cell]);
}

// ---------------------------------------------------------------- store
class FieldStore {
  constructor({ dir = null, persist = false, coverage = null } = {}) {
    this.dir = dir;
    this.persist = !!(persist && dir);
    this.coverage = coverage;
    this.saves = new Map();
    this.game = new Map();                             // save -> latest fields.json from the mod
    this.version = 0;
    this.lastWorkMs = 10000;
    this.proposals = new Map();
  }
  file(save) { return path.join(this.dir, 'maps', slug(save), 'ops-fields.json'); }
  db(save) {
    if (!this.saves.has(save)) {
      let d = { settings: { importGame: true }, fields: {}, nextCustom: 1 };
      if (this.persist) { try { d = { ...d, ...JSON.parse(fs.readFileSync(this.file(save), 'utf8')) }; } catch (e) { /* new save */ } }
      this.saves.set(save, d);
    }
    return this.saves.get(save);
  }
  write(save, next = null, change = 'boundary') {
    if (this.persist) {
      const f = this.file(save);
      try {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f + '.tmp', JSON.stringify(next || this.db(save)));
        fs.renameSync(f + '.tmp', f);
      } catch (e) {
        if (next) throw new Error(`Could not save ${change}: ${e.message}`);
        console.warn('Could not save fields:', e.message);
      }
    }
    if (next) this.saves.set(save, next);
    this.version++;
  }

  // Map conversions number their fields themselves ("343 (field199)") while the in-game map shows the land parcel's
  // number (44), and the two collide. Such a field is named by its parcel: "Field 44" when it is the parcel's only
  // field, "Field 172 (field044)" when the parcel holds several. Other names are kept.
  gameName(gf, perParcel) {
    const own = /^\d+ \((field\d+)\)$/.exec(gf.name || '');
    if (!own || !(gf.farmland > 0)) return gf.name || `Field ${gf.id}`;
    return perParcel.get(gf.farmland) > 1 ? `Field ${gf.farmland} (${own[1]})` : `Field ${gf.farmland}`;
  }
  // fields.json from the mod: {farmId, fields: [{id, name, areaHa, farmland, owner, x, z, polygon}]}
  importGame(save, game) {
    if (!game || !Array.isArray(game.fields)) return;
    this.game.set(save, game);
    const d = this.db(save);
    let changed = false;
    // A list stamped with its session is this map's whole list: game fields that aren't in it came from another map
    // (an earlier career in the slot, or the switch bug). Anything the operator drove, drew or traced is kept.
    if (game.session !== undefined && game.fields.length && d.settings.importGame) {
      const listed = new Set(game.fields.map(gf => String(gf.id)));
      for (const [id, f] of Object.entries(d.fields)) {
        if (!listed.has(id) && f.game && f.boundaries.every(b => b.source === 'game')) { delete d.fields[id]; changed = true; }
      }
    }
    const perParcel = new Map();
    for (const gf of game.fields) perParcel.set(gf.farmland, (perParcel.get(gf.farmland) || 0) + 1);
    for (const gf of game.fields) {
      if (!Array.isArray(gf.polygon) || gf.polygon.length < 3) continue;
      const id = String(gf.id);
      let f = d.fields[id];
      const label = this.gameName(gf, perParcel);
      if (!f) {
        if (!d.settings.importGame) continue;
        f = d.fields[id] = { id, name: label, gameName: label, boundaries: [], game: true };
        changed = true;
      } else if (f.name !== label && (f.name === gf.name || f.name === f.gameName)) {
        f.name = f.gameName = label;                    // the map's name, not one the operator typed
        changed = true;
      }
      if (f.farmland !== gf.farmland || f.owner !== gf.owner) { f.farmland = gf.farmland; f.owner = gf.owner; changed = true; }
      if (!d.settings.importGame) continue;
      const poly = round1(gf.polygon);
      // The map's outline is reference data: with this session's list, any other game outline (another map's, or
      // before a reshape) goes instead of piling up as versions. The operator's own boundaries are untouched.
      if (game.session !== undefined) {
        const keep = JSON.stringify(poly), before = f.boundaries.length;
        const gone = new Set(f.boundaries.filter(b => b.source === 'game' && JSON.stringify(b.polygon) !== keep).map(b => b.v));
        f.boundaries = f.boundaries.filter(b => !gone.has(b.v));
        if (gone.has(f.activeV)) delete f.activeV;
        if (f.boundaries.length !== before) changed = true;
      }
      const lastGame = [...f.boundaries].reverse().find(b => b.source === 'game');
      // The same outline with fewer of its points (the mod thins dense map outlines) replaces it in place: a second
      // version of every field would only double the file.
      const has = lastGame && poly.length < lastGame.polygon.length ? new Set(lastGame.polygon.map(String)) : null;
      if (has && poly.every(point => has.has(String(point)))) {
        lastGame.polygon = poly;
        lastGame.areaHa = +(polygonArea(poly) / 10000).toFixed(3);
        changed = true;
      } else if (!lastGame || JSON.stringify(lastGame.polygon) !== JSON.stringify(poly)) {
        const v = f.boundaries.reduce((max, boundary) => Math.max(max, boundary.v), 0) + 1;
        f.boundaries.push({ v, source: 'game', polygon: poly, areaHa: +(polygonArea(poly) / 10000).toFixed(3), at: Date.now() });
        changed = true;
      }
    }
    if (changed) this.write(save);
  }
  // Seeding target rate presets: five per crop, in the seeder's own units (per acre, seeds or lb), shared by every
  // screen. null leaves a slot empty.
  seedRates(save) { return this.db(save).settings.seedRates || {}; }
  setSeedRates(save, crop, rates) {
    if (typeof crop !== 'string' || !/^[A-Z0-9_]{1,40}$/.test(crop)) throw new Error('unknown crop');
    if (!Array.isArray(rates) || rates.length !== 5) throw new Error('five rates expected');
    const clean = rates.map(v => v === null ? null : Number(v));
    if (clean.some(v => v !== null && !(Number.isFinite(v) && v > 0 && v <= 3000000))) throw new Error('rate out of range');
    const d = this.db(save);
    d.settings.seedRates = { ...(d.settings.seedRates || {}), [crop]: clean };
    this.write(save, null, 'seed rates');
    return d.settings.seedRates;
  }
  setSettings(save, s) {
    const d = this.db(save);
    if (typeof s.importGame === 'boolean') d.settings.importGame = s.importGame;
    if (typeof s.client === 'string' && s.client.trim()) d.settings.client = s.client.trim().slice(0, 60);
    this.write(save);
    if (d.settings.importGame && this.game.has(save)) this.importGame(save, this.game.get(save));
    return d.settings;
  }
  active(f) {
    if (!f || !f.boundaries.length) return null;
    if (f.activeV) { const b = f.boundaries.find(x => x.v === f.activeV); if (b) return b; }
    const own = [...f.boundaries].reverse().find(b => b.source !== 'game');
    return own || f.boundaries[f.boundaries.length - 1];
  }
  // Game field containing a point (for naming a driven or coverage boundary).
  gameFieldAt(save, x, z) {
    const g = this.game.get(save);
    if (!g) return null;
    return g.fields.find(f => Array.isArray(f.polygon) && f.polygon.length > 2 && inPolygon(f.polygon, x, z)) || null;
  }
  addBoundary(save, { fieldId = null, name = null, source, polygon, note = null, newField = false, recording = null }) {
    if (!Array.isArray(polygon) || polygon.length < 3) throw new Error('a boundary needs at least 3 points');
    if (!['driven', 'coverage', 'drawn', 'game'].includes(source)) throw new Error('unknown boundary source');
    const d = this.db(save);
    const poly = round1(polygon);
    let f = fieldId ? d.fields[String(fieldId)] : null;
    let nextCustom = d.nextCustom;
    if (!f) {
      const c = centroid(poly);
      const gf = fieldId || newField ? null : this.gameFieldAt(save, c.x, c.z);
      const id = fieldId ? String(fieldId) : gf ? String(gf.id) : 'u' + (nextCustom++);
      f = d.fields[id] || { id, name: name || (gf && gf.name) || (gf ? `Field ${gf.id}` : `New Field ${id.slice(1)}`), boundaries: [] };
    }
    const b = { v: (f.boundaries.reduce((m, x) => Math.max(m, x.v), 0)) + 1, source, polygon: poly, areaHa: +(polygonArea(poly) / 10000).toFixed(3), at: Date.now(), note };
    if (recording) b.recording = recording;
    const updated = { ...f, name: name || f.name, boundaries: [...f.boundaries, b] };
    delete updated.activeV;                            // the new boundary becomes active
    this.write(save, { ...d, fields: { ...d.fields, [f.id]: updated }, nextCustom });
    return { field: f.id, v: b.v };
  }
  recordedBoundary(save, draft, review) {
    if (typeof draft !== 'string' || typeof review !== 'string') return null;
    for (const field of Object.values(this.db(save).fields)) {
      const boundary = field.boundaries.find(item => item.recording?.draft === draft && item.recording.review === review);
      if (boundary) return { field: field.id, v: boundary.v };
    }
    return null;
  }
  setActive(save, fieldId, v) {
    const f = this.db(save).fields[String(fieldId)];
    if (!f || !f.boundaries.some(b => b.v === v)) throw new Error('no such boundary');
    f.activeV = v; this.write(save);
  }
  rename(save, fieldId, name) {
    const f = this.db(save).fields[String(fieldId)];
    if (!f || !String(name || '').trim()) throw new Error('no such field or empty name');
    f.name = String(name).trim().slice(0, 60); this.write(save);
  }
  removeBoundary(save, fieldId, v) {
    const d = this.db(save), f = d.fields[String(fieldId)];
    if (!f) throw new Error('no such field');
    f.boundaries = f.boundaries.filter(b => b.v !== v);
    if (f.activeV === v) delete f.activeV;
    if (!f.boundaries.length) delete d.fields[f.id];
    this.write(save);
  }

  list(save) {
    const d = this.db(save);
    return Object.values(d.fields).map(f => {
      const b = this.active(f);
      return b ? { id: f.id, name: f.name, owner: f.owner, farmland: f.farmland, source: b.source, v: b.v, areaHa: b.areaHa,
        versions: f.boundaries.length, polygon: b.polygon, center: centroid(b.polygon) } : null;
    }).filter(Boolean).sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  }
  field(save, id) {
    const f = this.db(save).fields[String(id)];
    if (!f) return null;
    const b = this.active(f);
    return { ...f, active: b ? b.v : null, center: b ? centroid(b.polygon) : null };
  }
  // Field whose active boundary contains a point.
  fieldAt(save, x, z, list = this.list(save)) {
    for (const f of list) {
      if (!f.bb) f.bb = bbox(f.polygon);
      if (x < f.bb.x0 || x > f.bb.x1 || z < f.bb.z0 || z > f.bb.z1) continue;
      if (inPolygon(f.polygon, x, z)) return f;
    }
    return null;
  }

  // ---------------------------------------------------------------- work records
  // Unique covered and overlapped area of one operation inside a polygon, on the coverage grid.
  coveredIn(op, poly) {
    const bb = bbox(poly);
    const ranges = new Map();
    let covered = 0, overlap = 0;
    for (const tile of op.tiles.values()) {
      const x0 = tile.tx * TILE, z0 = tile.tz * TILE;
      if (x0 * CELL > bb.x1 || (x0 + TILE) * CELL < bb.x0 || z0 * CELL > bb.z1 || (z0 + TILE) * CELL < bb.z0) continue;
      for (let row = 0; row < TILE; row++) {
        const z = z0 + row;
        if (!ranges.has(z)) ranges.set(z, scanline(poly, (z + 0.5) * CELL));
        for (const [xa, xb] of ranges.get(z)) {
          const start = Math.max(x0, Math.ceil(xa / CELL - 0.5));
          const end = Math.min(x0 + TILE - 1, Math.floor(xb / CELL - 0.5));
          for (let x = start; x <= end; x++) {
            const n = tile.cnt[row * TILE + x - x0];
            if (n) { covered++; if (n > 1) overlap++; }
          }
        }
      }
    }
    return { coveredHa: covered * CELL * CELL / 10000, overlapHa: overlap * CELL * CELL / 10000 };
  }
  records(save, fieldId) {
    const fields = this.list(save);
    const target = fieldId ? fields.find(f => f.id === String(fieldId)) : null;
    if (fieldId && !target) return [];
    const ops = this.coverage ? [...this.coverage.ops(save).values()] : [];
    const out = [];
    for (const op of ops) {
      const per = new Map();
      for (const fr of op.frames) {
        const q = fr.q[0];
        if (!q) continue;
        const cx = (q[0] + q[2] + q[4] + q[6]) / 4, cz = (q[1] + q[3] + q[5] + q[7]) / 4;
        const f = target ? (inPolygon(target.polygon, cx, cz) ? target : null) : this.fieldAt(save, cx, cz, fields);
        if (target && !f) continue;                     // only this field's work
        const key = f ? f.id : '';
        let r = per.get(key);
        if (!r) { r = { field: f ? f.id : null, fieldName: f ? f.name : 'Outside fields', op: op.id, title: op.meta.title, kind: op.meta.kind,
          product: op.meta.product, rateUnit: op.meta.rateUnit, swathHa: 0, frames: 0, first: null, last: null, sums: {}, weights: {} }; per.set(key, r); }
        const a = fr.q.reduce((s, qq) => s + quadArea(qq), 0);
        r.swathHa += a / 10000; r.frames++;
        if (fr.d !== undefined) { if (r.first === null || fr.d < r.first) r.first = fr.d; if (r.last === null || fr.d > r.last) r.last = fr.d; }
        for (const [k, v] of Object.entries(fr.v || {})) {
          if (typeof v !== 'number') continue;
          r.sums[k] = (r.sums[k] || 0) + v * a; r.weights[k] = (r.weights[k] || 0) + a;
        }
      }
      for (const r of per.values()) {
        const avg = {};
        for (const k of Object.keys(r.sums)) avg[k] = +(r.sums[k] / r.weights[k]).toFixed(3);
        const f = r.field ? fields.find(x => x.id === r.field) : null;
        const area = f ? this.coveredIn(op, f.polygon) : { coveredHa: null, overlapHa: null };
        out.push({ field: r.field, fieldName: r.fieldName, op: r.op, title: r.title, kind: r.kind, product: r.product, rateUnit: r.rateUnit,
          firstDay: r.first, lastDay: r.last, frames: r.frames, swathHa: +r.swathHa.toFixed(3),
          coveredHa: area.coveredHa === null ? null : +area.coveredHa.toFixed(3), overlapHa: area.overlapHa === null ? null : +area.overlapHa.toFixed(3),
          fieldHa: f ? f.areaHa : null, avg });
      }
    }
    return out.sort((a, b) => (b.lastDay ?? -1) - (a.lastDay ?? -1));
  }

  // Latest work type per field (for coloring fields like "Last Work Type"), cheap and cached.
  lastWork(save) {
    const ops = this.coverage ? [...this.coverage.ops(save).values()] : [];
    const key = save + '|' + this.version + '|' + ops.map(o => o.id + ':' + o.seq).join(',');
    const now = Date.now();
    if (this.lwCache && this.lwCache.key === key) return this.lwCache.out;
    // new coverage refreshes at most every lastWorkMs; a boundary change (version) refreshes at once
    if (this.lwCache && this.lwCache.save === save && this.lwCache.version === this.version && now - this.lwCache.at < this.lastWorkMs) return this.lwCache.out;
    const fields = this.list(save), out = {};
    for (const op of ops) {
      // sample every 10th frame: enough to know which fields an operation touched and when
      for (let i = 0; i < op.frames.length; i += 10) {
        const fr = op.frames[i], q = fr.q[0];
        if (!q) continue;
        const f = this.fieldAt(save, (q[0] + q[4]) / 2, (q[1] + q[5]) / 2, fields);
        if (!f) continue;
        const day = fr.d ?? -1, cur = out[f.id];
        if (!cur || day > cur.day || (day === cur.day && fr.s > cur.s && op.id === cur.op)) out[f.id] = { kind: op.meta.kind, title: op.meta.title, op: op.id, day, s: fr.s };
      }
    }
    this.lwCache = { key, save, version: this.version, at: now, out };
    return out;
  }

  // ---------------------------------------------------------------- guidance tracks (Data Sync)
  // Straight tracks shared by every display and the Ops Center: {id, name, fieldId, how, ax, az, h, at}.
  tracks(save, fieldId = undefined) {
    const list = this.db(save).tracks || [];
    return fieldId === undefined ? list : list.filter(t => String(t.fieldId ?? '') === String(fieldId ?? ''));
  }
  addTrack(save, t) {
    const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    if (n(t.ax) === null || n(t.az) === null || n(t.h) === null) throw new Error('a track needs ax, az and h');
    const d = this.db(save);
    const tracks = d.tracks || [];
    const nextTrack = d.nextTrack || 1;
    const fieldId = t.fieldId !== undefined && t.fieldId !== null && t.fieldId !== '' ? String(t.fieldId) : null;
    const how = ['A+B', 'A+Heading', 'Quick Line', 'Boundary Edge'].includes(t.how) ? t.how : 'A+Heading';
    const sameField = tracks.filter(x => x.fieldId === fieldId).length;
    const track = { id: 'T' + nextTrack, name: String(t.name || `Track ${sameField + 1} (${how})`).slice(0, 60), fieldId, how,
      ax: +n(t.ax).toFixed(2), az: +n(t.az).toFixed(2), h: +(((n(t.h) % 360) + 360) % 360).toFixed(2), at: Date.now() };
    if (how === 'Boundary Edge' && Number.isInteger(t.boundaryVersion)) track.boundaryVersion = t.boundaryVersion;
    this.write(save, { ...d, tracks: [...tracks, track], nextTrack: nextTrack + 1 }, 'track');
    return track;
  }
  trackFromBoundary(save, fieldId, version) {
    const f = this.db(save).fields[fieldId];
    const boundary = f?.boundaries.find(item => item.v === version);
    if (!boundary) throw new Error('The selected boundary version is unavailable.');
    let longest;
    const points = boundary.polygon;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const length = distance(a, b);
      if (!longest || length > longest.length) longest = { a, b, length };
    }
    if (!longest || longest.length < 3) throw new Error('The outline has no usable straight edge.');
    const { a, b } = longest;
    return this.addTrack(save, { fieldId, name: `${f.name} v${version} edge`, how: 'Boundary Edge', boundaryVersion: version,
      ax: a[0], az: a[1], h: Math.atan2(b[0] - a[0], a[1] - b[1]) * 180 / Math.PI });
  }
  updateTrack(save, id, changes) {
    const t = (this.db(save).tracks || []).find(x => x.id === id);
    if (!t) throw new Error('no such track');
    if (typeof changes.name === 'string' && changes.name.trim()) t.name = changes.name.trim().slice(0, 60);
    if ('fieldId' in changes) t.fieldId = changes.fieldId === null || changes.fieldId === '' ? null : String(changes.fieldId);
    this.write(save);
    return t;
  }
  deleteTrack(save, id) {
    const d = this.db(save), before = (d.tracks || []).length;
    d.tracks = (d.tracks || []).filter(x => x.id !== id);
    if (d.tracks.length === before) throw new Error('no such track');
    this.write(save);
  }

  // ---------------------------------------------------------------- Work Setup (G5: client, farm, field, crop, variety, product)
  workSetup(save) {
    const d = this.db(save);
    d.workSetup = Object.assign({ client: null, farm: null, fieldMode: 'auto', fieldId: null, crop: null, variety: null, product: null }, d.workSetup || {});
    return d.workSetup;
  }
  prepareWorkSetup(save, w) {
    const ws = { ...this.workSetup(save) };
    const str = v => (v === null || v === '' ? null : typeof v === 'string' ? v.trim().slice(0, 60) || null : undefined);
    for (const k of ['client', 'farm', 'variety', 'product', 'crop']) if (k in w && str(w[k]) !== undefined) ws[k] = str(w[k]);
    if (ws.crop) ws.crop = ws.crop.toUpperCase();
    if (w.fieldMode === 'auto' || w.fieldMode === 'fixed') ws.fieldMode = w.fieldMode;
    if ('fieldId' in w) ws.fieldId = w.fieldId === null || w.fieldId === '' ? null : String(w.fieldId);
    return ws;
  }
  setWorkSetup(save, w) {
    const ws = this.prepareWorkSetup(save, w);
    const db = this.db(save);
    const settings = ws.client ? { ...db.settings, client: ws.client } : db.settings;
    this.write(save, { ...db, workSetup: ws, settings }, 'work setup');
    return ws;
  }

  activeJob(save) {
    const db = this.db(save);
    return (db.jobs || []).find(job => job.id === db.activeJob) || null;
  }

  startJob(save, context, setup) {
    if (this.activeJob(save)) throw new Error('Finish the active work before starting another job.');
    if (!context.op || !context.kind) throw new Error('Choose a working implement first.');
    const db = this.db(save);
    const field = context.fieldId === null ? null : db.fields[context.fieldId];
    const boundary = this.active(field);
    if (context.fieldId !== null && !boundary) throw new Error('Choose a field with a boundary.');
    const job = { id: randomUUID(), ...context, started: Date.now(), finished: null, fieldName: field?.name || null,
      boundary: boundary ? { v: boundary.v, polygon: boundary.polygon, areaHa: boundary.areaHa } : null };
    const settings = setup?.client ? { ...db.settings, client: setup.client } : db.settings;
    this.write(save, { ...db, ...(setup ? { workSetup: setup, settings } : {}), jobs: [...(db.jobs || []), job], activeJob: job.id }, 'work job');
    return job;
  }

  finishJob(save, id) {
    const db = this.db(save);
    const active = this.activeJob(save);
    if (!active || active.id !== id) throw new Error('The active work has changed.');
    this.coverage?.settleWork(save, id);
    if (this.coverage?.flush(Date.now(), true) === false) throw new Error('Could not save the work map. Try Finish Work again.');
    const job = { ...active, finished: Date.now(), totals: this.jobTotals(save, active) };
    this.write(save, { ...db, activeJob: null, jobs: db.jobs.map(old => old.id === id ? job : old) }, 'work job');
    return job;
  }

  jobTotals(save, job) {
    if (job.totals) return job.totals;
    if (!this.coverage) return null;
    const view = this.coverage.jobCoverage(save, job);
    const poly = job.boundary?.polygon;
    const cached = this.jobTotalsCache;
    if (cached?.view === view && cached.seq === view.worked.seq) return cached.totals;
    const inside = poly ? this.coveredIn(view.worked, poly) : null;
    const hectares = cells => cells * CELL * CELL / 10000;
    const applied = view.applied ? (poly ? this.coveredIn(view.applied, poly).coveredHa : hectares(view.applied.coveredCells)) : null;
    const workedHa = inside?.coveredHa ?? hectares(view.worked.coveredCells);
    const fieldHa = poly ? polygonArea(poly) / 10000 : null;
    const totals = { sweptM2: view.sweptM2, distanceM: view.distanceM, timeS: view.timeS,
      workedHa, overlapHa: inside?.overlapHa ?? hectares(view.worked.overlapCells), fieldHa,
      outsideHa: inside ? Math.max(0, hectares(view.worked.coveredCells) - inside.coveredHa) : null,
      remainingHa: inside ? Math.max(0, fieldHa - inside.coveredHa) : null,
      appliedHa: applied, appliedPercent: applied !== null && workedHa > 0 ? 100 * applied / workedHa : null,
      productUsed: view.inputProduct && !view.inputIncomplete ? { product: view.inputProduct, unit: 'L',
        quantity: +view.inputLiters.toFixed(3), scope: 'mapped', source: 'tank' } : null };
    this.jobTotalsCache = { view, seq: view.worked.seq, totals };
    return totals;
  }

  jobs(save, id = null) {
    return (this.db(save).jobs || []).filter(job => id === null || job.id === id).map(({ boundary, ...job }) => ({ ...job, boundaryVersion: boundary?.v ?? null,
      totals: job.totals || this.jobTotals(save, { ...job, boundary }) }));
  }

  // ---------------------------------------------------------------- Headland management (G5 headland automation)
  // width: distance mode in metres, or passes x the implement width; perField overrides the width per field.
  headland(save) {
    const d = this.db(save);
    d.headland = Object.assign({ armed: false, widthMode: 'distance', width: 20, passes: 2, perField: {},
      raiseLead: 0.6, lowerLead: 1.0, lowerMode: 'auto', headSpeed: 0, workSpeed: 0, useBoundary: true, useCoverage: true }, d.headland || {});
    return d.headland;
  }
  setHeadland(save, h) {
    const cur = this.headland(save);
    const n = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined;
    for (const [k, lo, hi] of [['width', 0, 200], ['passes', 0, 10], ['raiseLead', 0, 5], ['lowerLead', 0, 5], ['headSpeed', 0, 40], ['workSpeed', 0, 40]]) {
      if (n(h[k], lo, hi) !== undefined) cur[k] = +n(h[k], lo, hi).toFixed(2);
    }
    for (const k of ['armed', 'useBoundary', 'useCoverage']) if (typeof h[k] === 'boolean') cur[k] = h[k];
    if (['distance', 'passes'].includes(h.widthMode)) cur.widthMode = h.widthMode;
    if (['auto', 'steer', 'both'].includes(h.lowerMode)) cur.lowerMode = h.lowerMode;
    if (h.field !== undefined && h.field !== null && String(h.field) !== '') {
      const w = n(h.fieldWidth, 0, 200);
      if (h.fieldWidth === null) delete cur.perField[String(h.field)];
      else if (w !== undefined) cur.perField[String(h.field)] = +w.toFixed(2);
    }
    this.write(save);
    return cur;
  }

  // ---------------------------------------------------------------- Prescriptions (variable rate, G5 "Rx")
  // A grid of rate multipliers over a field, built from a recorded layer (yield, soil N/P/K/pH, moisture...)
  // split into zones by quantile, one rate per zone. The active one goes to the mod (rx.xml, RateControl.lua),
  // which applies it through Precision Farming or Realistic Soil & Fertilizer.
  prescriptions(save, fieldId) {
    const d = this.db(save);
    d.rx = d.rx || { list: [], active: null, next: 1 };
    return fieldId === undefined ? d.rx.list : d.rx.list.filter(r => String(r.fieldId) === String(fieldId));
  }
  activeRx(save) {
    const d = this.db(save);
    return d.rx && d.rx.active ? (d.rx.list.find(r => r.id === d.rx.active) || null) : null;
  }
  // Per-cell mean of a layer over the field, from the recorded frames of one operation.
  layerGrid(save, fieldId, opId, layer, cell = 10) {
    const f = this.list(save).find(x => String(x.id) === String(fieldId));
    if (!f) throw new Error('no such field');
    const op = this.coverage && this.coverage.ops(save).get(opId);
    if (!op) throw new Error('no such operation');
    const bb = bbox(f.polygon);
    const ox = Math.floor(bb.x0 / cell) * cell, oz = Math.floor(bb.z0 / cell) * cell;
    const cols = Math.max(1, Math.ceil((bb.x1 - ox) / cell)), rows = Math.max(1, Math.ceil((bb.z1 - oz) / cell));
    if (cols * rows > 40000) throw new Error('field too large for this cell size');
    const sum = new Float64Array(cols * rows), n = new Uint32Array(cols * rows);
    for (const fr of op.frames) {
      const v = fr.v && fr.v[layer];
      if (typeof v !== 'number' || !fr.q || !fr.q.length) continue;
      for (const q of fr.q) {
        const cx = (q[0] + q[2] + q[4] + q[6]) / 4, cz = (q[1] + q[3] + q[5] + q[7]) / 4;
        const c = Math.floor((cx - ox) / cell), r = Math.floor((cz - oz) / cell);
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        sum[r * cols + c] += v; n[r * cols + c]++;
      }
    }
    const inside = new Uint8Array(cols * rows), mean = new Array(cols * rows).fill(null);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      inside[i] = inPolygon(f.polygon, ox + (c + 0.5) * cell, oz + (r + 0.5) * cell) ? 1 : 0;
      if (inside[i] && n[i]) mean[i] = sum[i] / n[i];
    }
    return { field: f, cell, ox, oz, cols, rows, inside, mean };
  }
  createRx(save, o) {
    const zones = Math.max(2, Math.min(5, Math.round(Number(o.zones) || 3)));
    const cell = Math.max(5, Math.min(50, Number(o.cell) || 10));
    const g = this.layerGrid(save, o.fieldId, o.opId, o.layer, cell);
    const vals = g.mean.filter(v => v !== null).sort((a, b) => a - b);
    if (vals.length < zones) throw new Error('not enough recorded data for that layer on this field');
    // zone breaks at quantiles; zone 0 = lowest values
    const breaks = [];
    for (let z = 1; z < zones; z++) breaks.push(vals[Math.floor(vals.length * z / zones)]);
    const zoneOf = v => { let z = 0; while (z < breaks.length && v >= breaks[z]) z++; return z; };
    const median = vals[Math.floor(vals.length / 2)];
    const zoneGrid = g.mean.map((v, i) => (g.inside[i] ? zoneOf(v === null ? median : v) : -1));
    let rates = Array.isArray(o.rates) && o.rates.length === zones ? o.rates.map(Number) : null;
    if (!rates || rates.some(r => !(r >= 0 && r <= 5))) {
      // default: more where the layer is low (soil nutrients), more where it is high (yield)
      const up = /yield/i.test(o.layer);
      rates = Array.from({ length: zones }, (_, z) => +(up ? 0.8 + 0.4 * z / (zones - 1) : 1.2 - 0.4 * z / (zones - 1)).toFixed(2));
    }
    const d = this.db(save);
    this.prescriptions(save);
    const lo = vals[0], hi = vals[vals.length - 1];
    const rx = { id: 'rx' + d.rx.next++, name: String(o.name || '').trim().slice(0, 60) || `${o.layer} zones`, fieldId: String(o.fieldId),
      opId: o.opId, layer: o.layer, zones, breaks, range: [lo, hi], rates, cell: g.cell, ox: g.ox, oz: g.oz, cols: g.cols, rows: g.rows,
      grid: zoneGrid, created: Date.now() };
    d.rx.list.push(rx);
    this.write(save);
    return rx;
  }
  updateRx(save, id, ch) {
    const rx = this.prescriptions(save).find(r => r.id === id);
    if (!rx) throw new Error('no such prescription');
    if (typeof ch.name === 'string' && ch.name.trim()) rx.name = ch.name.trim().slice(0, 60);
    if (Array.isArray(ch.rates) && ch.rates.length === rx.zones && ch.rates.every(r => Number(r) >= 0 && Number(r) <= 5)) rx.rates = ch.rates.map(r => +Number(r).toFixed(2));
    this.write(save);
    return rx;
  }
  deleteRx(save, id) {
    const d = this.db(save);
    this.prescriptions(save);
    d.rx.list = d.rx.list.filter(r => r.id !== id);
    if (d.rx.active === id) d.rx.active = null;
    this.write(save);
  }
  setActiveRx(save, id) {
    const d = this.db(save);
    this.prescriptions(save);
    if (id !== null && !d.rx.list.some(r => r.id === id)) throw new Error('no such prescription');
    d.rx.active = id;
    this.write(save);
    return d.rx.active;
  }
  // Multiplier per cell, row by row, for rx.xml
  rxRows(rx) {
    const rows = [];
    for (let r = 0; r < rx.rows; r++) {
      const row = [];
      for (let c = 0; c < rx.cols; c++) { const z = rx.grid[r * rx.cols + c]; row.push(z < 0 ? 0 : rx.rates[z]); }
      rows.push(row);
    }
    return rows;
  }

  // ---------------------------------------------------------------- Harvest Profit
  // Profit settings per savegame: machinery cost per hectare by work type, land rent, crop price overrides.
  profitSettings(save) {
    const d = this.db(save);
    d.settings.profit = Object.assign({ currency: '$', rent: 0, machinery: { tillage: 30, seeding: 25, application: 10, harvest: 55 }, prices: {} }, d.settings.profit || {});
    return d.settings.profit;
  }
  setProfitSettings(save, p) {
    const cur = this.profitSettings(save);
    const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
    if (typeof p.currency === 'string' && p.currency.trim()) cur.currency = p.currency.trim().slice(0, 4);
    if (num(p.rent) !== undefined) cur.rent = p.rent;
    if (p.machinery && typeof p.machinery === 'object') for (const k of ['tillage', 'seeding', 'application', 'harvest']) if (num(p.machinery[k]) !== undefined) cur.machinery[k] = p.machinery[k];
    if (p.prices && typeof p.prices === 'object') {
      for (const [crop, v] of Object.entries(p.prices)) {
        if (v === null || v === '') delete cur.prices[crop];
        else if (num(v) !== undefined) cur.prices[String(crop).toUpperCase()] = v;
      }
    }
    this.write(save);
    return cur;
  }
  // Price of a crop per tonne: the operator's price if set, else the game's (price per litre / tonnes per litre).
  pricePerT(save, crop, econ) {
    const ps = this.profitSettings(save), key = String(crop || '').toUpperCase();
    if (typeof ps.prices[key] === 'number') return { price: ps.prices[key], source: 'set' };
    const ft = econ && econ.fillTypes && econ.fillTypes[key];
    if (ft && ft.price > 0 && ft.mass > 0) return { price: ft.price / ft.mass, source: 'game' };
    return { price: null, source: 'none' };
  }
  // P&L per field from the work records: revenue from harvested tonnes, costs from seed and product used
  // (game input costs), machinery per hectare worked and rent per field hectare.
  profit(save, econ) {
    const ps = this.profitSettings(save), recs = this.records(save), fields = this.list(save);
    const costOf = name => { const ft = econ && econ.fillTypes && econ.fillTypes[String(name || '').toUpperCase()]; return ft && ft.cost > 0 ? ft.cost : null; };
    const chemical = name => /HERBICIDE|PESTICIDE|INSECTICIDE|FUNGICIDE|CHEMICAL|DEFOLIANT|GROWTHREGULATOR/i.test(String(name || ''));
    const out = [];
    // Farm Finance leases: cash rent per farmland (split over its fields by area), crop-share splits
    const ff = econ && econ.farmFinance, contracts = (ff && ff.contracts) || {};
    const farmlandArea = {};
    for (const f of fields) if (f.farmland !== undefined && f.farmland !== null) farmlandArea[f.farmland] = (farmlandArea[f.farmland] || 0) + (f.areaHa || 0);
    for (const f of fields) {
      const fr = recs.filter(r => r.field === f.id);
      if (!fr.length) continue;
      const c = f.farmland !== undefined && f.farmland !== null ? contracts[String(f.farmland)] : null;
      const lease = c && c.kind === 'in' ? c : null;
      const share = lease && lease.leaseType === 'share' ? { crop: lease.landownerShare || 0, inputs: lease.inputShare || 0 } : null;
      const leaseRent = lease && lease.leaseType !== 'share' && typeof lease.annualRent === 'number'
        ? lease.annualRent * (f.areaHa || 0) / (farmlandArea[f.farmland] || f.areaHa || 1) : null;
      const e = { seed: 0, fertilizer: 0, chemical: 0, machinery: 0, rent: share ? 0 : leaseRent !== null ? leaseRent : f.areaHa * ps.rent };
      let tonnes = 0, revenue = 0, crop = null, harvestHa = 0, missing = [];
      for (const r of fr) {
        const ha = r.coveredHa || 0, a = r.avg || {};
        e.machinery += ha * (ps.machinery[r.kind] || 0);
        if (r.kind === 'harvest') {
          crop = r.product || crop;
          const t = (a.yield || 0) * ha;
          const p = this.pricePerT(save, r.product, econ);
          tonnes += t; harvestHa += ha;
          if (p.price !== null) revenue += t * p.price; else missing.push('price of ' + (r.product || 'crop'));
        } else if (r.kind === 'seeding') {
          crop = crop || r.product;
          const lph = typeof a.seedLph === 'number' ? a.seedLph : r.rateUnit === 'L/ha' ? a.rate : null;
          const c = costOf('SEEDS');
          if (lph !== null && lph !== undefined && c !== null) e.seed += lph * ha * c; else missing.push('seed use');
        } else if (r.kind === 'application') {
          const c = costOf(r.product);
          if (typeof a.rate === 'number' && c !== null) e[chemical(r.product) ? 'chemical' : 'fertilizer'] += a.rate * ha * c;
          else missing.push('cost of ' + (r.product || 'product'));
        }
      }
      if (share) {                                       // crop share: the landowner takes part of the crop and pays part of the inputs
        revenue *= 1 - share.crop;
        for (const k of ['seed', 'fertilizer', 'chemical']) e[k] *= 1 - share.inputs;
      }
      const total = e.seed + e.fertilizer + e.chemical + e.machinery + e.rent;
      const price = crop ? this.pricePerT(save, crop, econ) : { price: null, source: 'none' };
      const ha = f.areaHa || 1;
      out.push({ field: f.id, name: f.name, areaHa: f.areaHa, crop, tonnes: +tonnes.toFixed(3), harvestHa: +harvestHa.toFixed(3),
        revenue: +revenue.toFixed(2), expenses: Object.fromEntries(Object.entries(e).map(([k, v]) => [k, +v.toFixed(2)])), expensesTotal: +total.toFixed(2),
        net: +(revenue - total).toFixed(2), netPerHa: +((revenue - total) / ha).toFixed(2), expensesPerHa: +(total / ha).toFixed(2),
        pricePerT: price.price === null ? null : +price.price.toFixed(2), priceSource: price.source,
        breakEvenYield: price.price ? +(total / ha / price.price).toFixed(3) : null,          // t/ha
        breakEvenPrice: tonnes > 0 ? +(total / tonnes).toFixed(2) : null,                     // per tonne
        operations: fr.map(r => r.title), missing: [...new Set(missing)],
        lease: lease ? { type: lease.leaseType || 'cash', annualRent: lease.annualRent ?? null, landownerShare: lease.landownerShare ?? null,
          inputShare: lease.inputShare ?? null, endCropYear: lease.endCropYear ?? null } : null });
    }
    const sum = k => out.reduce((s, x) => s + (k === 'expenses' ? x.expensesTotal : x[k]), 0);
    return { currency: ps.currency, settings: ps, fields: out.sort((a, b) => b.netPerHa - a.netPerHa),
      totals: { revenue: +sum('revenue').toFixed(2), expenses: +sum('expenses').toFixed(2), net: +sum('net').toFixed(2), areaHa: +out.reduce((s, x) => s + x.areaHa, 0).toFixed(3) },
      finances: econ ? { balance: econ.balance ?? null, loan: econ.loan ?? null, equity: econ.equity ?? null,
        farmFinance: ff ? { creditScore: ff.creditScore ?? null, creditGrade: ff.creditGrade ?? null, bankActive: ff.bankActive !== false,
          inputAccount: ff.inputAccount || null, leases: Object.keys(contracts).length } : null } : null };
  }

  // ---------------------------------------------------------------- boundary from coverage
  // Region of covered ground connected to a field (or to a point), outside every other field,
  // closed by `close` cells, traced and simplified. Returns a proposal; nothing is saved.
  fromCoverage(save, { fieldId = null, x = null, z = null, margin = 250, close = 2, operation = null, coverageClass = 'worked' } = {}) {
    const fields = this.list(save);
    const field = fieldId ? fields.find(f => f.id === String(fieldId)) : null;
    if (fieldId && !field) throw new Error('no such field');
    if (!field && (!Number.isFinite(x) || !Number.isFinite(z))) throw new Error('Choose a point on the work map.');
    if (!['worked', 'applied'].includes(coverageClass)) throw new Error('Unknown coverage class.');
    const others = fields.filter(f => !field || f.id !== field.id);
    const selected = operation && this.coverage ? this.coverage.coverageClass(save, operation, coverageClass) : null;
    const ops = operation ? (selected ? [selected] : []) : this.coverage && coverageClass === 'worked' ? [...this.coverage.ops(save).values()] : [];
    if (!ops.length) return null;
    const bb = field ? bbox(field.polygon) : { x0: x, x1: x, z0: z, z1: z };
    const X0 = Math.floor(bb.x0 - margin), X1 = Math.ceil(bb.x1 + margin), Z0 = Math.floor(bb.z0 - margin), Z1 = Math.ceil(bb.z1 + margin);
    const W = X1 - X0 + 1, H = Z1 - Z0 + 1;
    if (W * H > 9e6) throw new Error('area too large');
    const mask = new Uint8Array(W * H);
    const observed = new Uint8Array(W * H);
    const idx = (cx, cz) => (cz - Z0) * W + (cx - X0);
    const ownedByOther = (px, pz) => others.some(f => { if (!f.bb) f.bb = bbox(f.polygon); return px >= f.bb.x0 && px <= f.bb.x1 && pz >= f.bb.z0 && pz <= f.bb.z1 && inPolygon(f.polygon, px, pz); });
    if (field) {                                        // field interior by scanline
      for (let cz = Z0; cz <= Z1; cz++) {
        for (const [xa, xb] of scanline(field.polygon, cz + 0.5)) {
          for (let cx = Math.max(X0, Math.ceil(xa - 0.5)); cx + 0.5 <= xb && cx <= X1; cx++) mask[idx(cx, cz)] = 1;
        }
      }
    }
    for (const op of ops) {                             // covered cells, tile by tile
      for (const t of op.tiles.values()) {
        for (let i = 0; i < t.cnt.length; i++) {
          if (!t.cnt[i]) continue;
          const cx = t.tx * TILE + (i % TILE), cz = t.tz * TILE + Math.floor(i / TILE);
          if (cx < X0 || cx > X1 || cz < Z0 || cz > Z1) continue;
          const k = idx(cx, cz);
          if (mask[k] || !ownedByOther(cx + 0.5, cz + 0.5)) { mask[k] = 1; observed[k] = 1; }
        }
      }
    }
    // closing: dilate then erode, so the strips between passes and small skips don't split the field
    const morph = (src, grow) => {
      const dst = new Uint8Array(src.length);
      for (let zz = 0; zz < H; zz++) for (let xx = 0; xx < W; xx++) {
        let v = grow ? 0 : 1;
        for (let dz = -close; dz <= close && (grow ? !v : v); dz++) for (let dx = -close; dx <= close; dx++) {
          const ax = xx + dx, az = zz + dz;
          const s = ax >= 0 && az >= 0 && ax < W && az < H ? src[az * W + ax] : 0;
          if (grow && s) { v = 1; break; }
          if (!grow && !s) { v = 0; break; }
        }
        dst[zz * W + xx] = v;
      }
      return dst;
    };
    const closed = close > 0 ? morph(morph(mask, true), false) : mask;
    // flood fill from the seed (field interior or the given point)
    let seed = null;
    if (field) {
      const c = centroid(field.polygon);
      const cx = Math.floor(c.x), cz = Math.floor(c.z);
      if (closed[idx(cx, cz)]) seed = [cx, cz];
      else for (let i = 0; i < closed.length && !seed; i++) if (closed[i]) { const sx = (i % W) + X0, sz = Math.floor(i / W) + Z0; if (inPolygon(field.polygon, sx + 0.5, sz + 0.5)) seed = [sx, sz]; }
    } else {
      const cx = Math.floor(x), cz = Math.floor(z);
      if (closed[idx(cx, cz)]) seed = [cx, cz];
    }
    if (!seed) return null;
    const region = new Set(), stack = [seed], seen = new Uint8Array(W * H);
    let observedCells = 0, touchedField = false;
    seen[idx(...seed)] = 1;
    while (stack.length) {
      const [cx, cz] = stack.pop();
      region.add(cx + ',' + cz);
      if (observed[idx(cx, cz)]) {
        observedCells++;
        if (field && !touchedField && inPolygon(field.polygon, cx + 0.5, cz + 0.5)) touchedField = true;
      }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, nz = cz + dz;
        if (nx < X0 || nx > X1 || nz < Z0 || nz > Z1) continue;
        const k = idx(nx, nz);
        if (!seen[k] && closed[k]) { seen[k] = 1; stack.push([nx, nz]); }
      }
    }
    const ring = traceOutline(region, 1);
    if (!ring) return null;
    const polygon = round1(simplifyRing(ring, 1.2));
    const areaHa = +(polygonArea(polygon) / 10000).toFixed(3);
    const problems = [];
    const problemSegments = polygon.length >= 3 && polygon.length < MAX_POINTS ? crossingSegments(polygon) : [];
    const length = perimeter(polygon);
    if (observedCells * CELL * CELL < MIN_AREA_M2) problems.push('This operation has too little coverage connected to the selected area.');
    if (field && !touchedField) problems.push('This coverage does not reach the selected field.');
    if (polygon.length < 3 || polygon.length >= MAX_POINTS || polygonArea(polygon) < MIN_AREA_M2 || length < 30) problems.push('The outline is too small or has an invalid number of points.');
    if (problemSegments.length) problems.push('The outline crosses or doubles back on itself.');
    return { polygon, areaHa, perimeterM: length, previousHa: field?.areaHa ?? null, addedHa: field ? +(areaHa - field.areaHa).toFixed(3) : areaHa,
      field: field?.id ?? null, operation, coverageClass, previousVersion: field?.v ?? null, valid: !problems.length, problems, problemSegments };
  }

  reviewCoverage(save, options) {
    const proposal = this.fromCoverage(save, options);
    if (!proposal) return null;
    const id = randomUUID();
    this.proposals.set(id, { save, proposal });
    while (this.proposals.size > 32) this.proposals.delete(this.proposals.keys().next().value);
    return { ...proposal, id };
  }

  commitCoverage(save, id, name = null) {
    const existing = this.recordedBoundary(save, 'coverage', id);
    if (existing) return existing;
    const review = this.proposals.get(id);
    if (!review || review.save !== save) throw new Error('Review this boundary again before saving.');
    const p = review.proposal;
    if (!p.valid) throw new Error(p.problems[0]);
    if (p.field && this.field(save, p.field)?.active !== p.previousVersion) throw new Error('The active boundary changed. Review the outline again.');
    const fieldName = typeof name === 'string' ? name.trim().slice(0, 60) : null;
    return this.addBoundary(save, { fieldId: p.field, name: p.field ? null : fieldName, newField: !p.field, source: 'coverage', polygon: p.polygon,
      note: p.operation ? `${p.coverageClass === 'applied' ? 'Applied' : 'Worked'} coverage · ${p.operation}` : 'From recorded coverage',
      recording: { draft: 'coverage', review: id } });
  }
}

module.exports = { FieldStore, polygonArea, inPolygon, simplify, simplifyRing, round1, traceOutline, centroid };
