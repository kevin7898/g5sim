'use strict';
// The in-game map image (bridge/map-image.js) for the Satellite Layer: asks the bridge what it has every 15 s
// and loads the PNG when its revision changes. Used by the display (guidance.js) and the Ops Center (ops.js).
//
//   G5MapImage.current()  -> { img, x0, z0, x1, z1 } once loaded (world rectangle, x right, z down), else null
//   G5MapImage.info()     -> the bridge's last answer ({ available, reason, title, ... })
//   G5MapImage.onChange(fn)  called after a new image loads or the image goes away
//   G5MapImage.draw(ctx)  draws it in world metres; the caller sets the world -> canvas transform

(function () {
  const POLL_MS = 15000;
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
      if (current) { current = null; changed(); }
      return;
    }
    if (current && current.rev === info.rev || loadingRev === info.rev) return;
    loadingRev = info.rev;
    const img = new Image(), want = info;
    img.onload = () => {
      loadingRev = null;
      current = { img, rev: want.rev, x0: want.x0, z0: want.z0, x1: want.x1, z1: want.z1, title: want.title };
      changed();
    };
    img.onerror = () => { loadingRev = null; };
    img.src = '/api/map-image.png?rev=' + encodeURIComponent(want.rev);
  }
  poll();
  setInterval(poll, POLL_MS);

  window.G5MapImage = {
    current: () => current,
    info: () => info,
    onChange: fn => listeners.push(fn),
    draw(ctx) {
      if (!current) return false;
      ctx.drawImage(current.img, current.x0, current.z0, current.x1 - current.x0, current.z1 - current.z0);
      return true;
    },
  };
})();
