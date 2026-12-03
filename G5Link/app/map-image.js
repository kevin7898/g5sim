'use strict';
// The in-game map image (bridge/map-image.js) for the Satellite Layer: asks the bridge what it has every 15 s
// and loads the whole-map PNG when its revision changes. Zoomed in past that PNG's detail, it loads full-detail
// 512 px tiles for the part in view (big maps: a 16384 px overview is 2 m per pixel where the PNG is 8).
// Used by the display (guidance.js) and the Ops Center (ops.js).
//
//   G5MapImage.current()  -> { img, x0, z0, x1, z1 } once loaded (world rectangle, x right, z down), else null
//   G5MapImage.info()     -> the bridge's last answer ({ available, reason, title, tiles, ... })
//   G5MapImage.onChange(fn)  called after a new image or tile loads, or the image goes away
//   G5MapImage.draw(ctx, view)  draws it in world metres; the caller sets the world -> canvas transform.
//       view = { x0, z0, x1, z1, mpp }: the world box on screen and metres per CSS pixel, for the tiles.

(function () {
  const POLL_MS = 15000, MAX_LOADS = 6, MAX_TILES = 240, MAX_VISIBLE = 80;
  let info = null, current = null, loadingRev = null;
  const listeners = [];
  const changed = () => listeners.forEach(fn => { try { fn(current); } catch (e) { /* a listener's bug */ } });

  async function poll() {
    try {
      const r = await fetch('/api/map-image', { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      info = await r.json();
    } catch (e) { return; }                                // bridge away: keep what we have
    if (!info.available) {
      if (current) { current = null; tiles.clear(); changed(); }
      return;
    }
    if (current && current.rev === info.rev || loadingRev === info.rev) return;
    loadingRev = info.rev;
    const img = new Image(), want = info;
    img.onload = () => {
      loadingRev = null;
      tiles.clear();
      current = { img, rev: want.rev, x0: want.x0, z0: want.z0, x1: want.x1, z1: want.z1, title: want.title, tiles: want.tiles || null };
      changed();
    };
    img.onerror = () => { loadingRev = null; };
    img.src = '/api/map-image.png?rev=' + encodeURIComponent(want.rev);
  }
  poll();
  setInterval(poll, POLL_MS);

  // ---- full-detail tiles: key "level/x/y" -> { img, ok }; Map order = least recently used first
  const tiles = new Map();
  let loads = 0;
  function tile(rev, level, tx, ty) {
    const key = `${level}/${tx}/${ty}`;
    let t = tiles.get(key);
    if (t) { tiles.delete(key); tiles.set(key, t); return t; }
    if (loads >= MAX_LOADS) return null;
    t = { img: new Image(), ok: false };
    loads++;
    t.img.onload = () => { loads--; t.ok = true; if (current && current.rev === rev) changed(); };
    t.img.onerror = () => { loads--; tiles.delete(key); };
    t.img.src = `/api/map-image/tile?rev=${encodeURIComponent(rev)}&l=${level}&x=${tx}&y=${ty}`;
    tiles.set(key, t);
    while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value);
    return t;
  }

  // Tiles of the level that gives at least one image pixel per screen pixel, over the base image.
  function drawTiles(ctx, view) {
    const T = current.tiles;
    if (!T || !view || !(view.mpp > 0)) return;
    const W = current.x1 - current.x0, H = current.z1 - current.z0;
    const mpp0 = W / T.width;                              // metres per pixel at full detail
    const level = Math.max(0, Math.floor(Math.log2(view.mpp / mpp0)));
    if (level >= T.levels) return;                         // the base image is detailed enough
    const span = T.size * 2 ** level * mpp0;               // metres per tile
    const tx0 = Math.max(0, Math.floor((view.x0 - current.x0) / span)), tx1 = Math.min(Math.ceil(T.width / (T.size * 2 ** level)) - 1, Math.floor((view.x1 - current.x0) / span));
    const ty0 = Math.max(0, Math.floor((view.z0 - current.z0) / span)), ty1 = Math.min(Math.ceil(T.height / (T.size * 2 ** level)) - 1, Math.floor((view.z1 - current.z0) / span));
    if (tx1 < tx0 || ty1 < ty0 || (tx1 - tx0 + 1) * (ty1 - ty0 + 1) > MAX_VISIBLE) return;
    // nearest the centre first, so the middle of the screen sharpens first
    const cx = (tx0 + tx1) / 2, cy = (ty0 + ty1) / 2, order = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) order.push([tx, ty]);
    order.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    for (const [tx, ty] of order) {
      const t = tile(current.rev, level, tx, ty);
      if (!t || !t.ok) continue;
      const x = current.x0 + tx * span, z = current.z0 + ty * span;
      // edge tiles are smaller; their pixels keep the same size
      ctx.drawImage(t.img, x, z, t.img.naturalWidth * 2 ** level * mpp0, t.img.naturalHeight * 2 ** level * mpp0);
    }
  }

  window.G5MapImage = {
    current: () => current,
    info: () => info,
    onChange: fn => listeners.push(fn),
    draw(ctx, view) {
      if (!current) return false;
      ctx.drawImage(current.img, current.x0, current.z0, current.x1 - current.x0, current.z1 - current.z0);
      drawTiles(ctx, view);
      return true;
    },
  };
})();
