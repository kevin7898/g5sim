'use strict';
// Run pages built like the G5's: every page is the same 12 x 6 module grid, and a module looks and behaves the same
// on every page it is on. This file has the grid (G5Grid) and the planting modules (Deere's planting set: Planter
// Overview, Planter & Fertilizer Summary, Guidance, Planter Summary, Planter Details); harvest-modules.js adds the
// combine set. Pages are added to #pages before app.js lists the pages. Tap a module or tile for its settings.
// Readings a planter does not report (gauge wheels, row cleaners, closing wheels, vacuum, Fast Start on
// Realistic Seeder versions without them) show "Not reported" rather than a made-up value.
(function () {
  const TITLES = {
    seedstar: 'SeedStar', seedstarTiles: 'SeedStar', map: '', location: 'Location', counters: 'Counters',
    section: 'Section Control', fastStart: 'Fast Start', gauge: 'Gauge Wheels', vacuum: 'Vacuum',
    presets: 'Target Rates', fert: 'ExactRate Fertilizer', guidance: 'Guidance',
  };
  // [module, x, y, w, h] on the 12 x 6 grid
  const PAGES = {
    'Planter': [['map', 0, 0, 4, 4], ['location', 0, 4, 4, 2], ['seedstar', 4, 0, 6, 6], ['section', 10, 0, 2, 3], ['fastStart', 10, 3, 2, 3]],
    'Planter & Fertilizer Summary': [['counters', 0, 0, 3, 2], ['presets', 3, 0, 3, 2], ['fert', 6, 0, 6, 2], ['map', 0, 2, 4, 4], ['seedstarTiles', 4, 2, 8, 4]],
    'Planter Summary': [['counters', 0, 0, 3, 2], ['map', 0, 2, 3, 4], ['guidance', 3, 0, 2, 4], ['vacuum', 3, 4, 2, 2], ['seedstar', 5, 0, 7, 6]],
    'Planter Details': [['seedstar', 0, 0, 8, 6], ['map', 8, 0, 4, 3], ['gauge', 8, 3, 4, 3]],
  };
  // modules whose body opens a window when tapped (like the G5: tap a module for its settings)
  const OPENS = { location: 'location', guidance: 'guidance', gauge: 'gauge', vacuum: 'vacuum', presets: null, counters: 'counters' };
  const MODULES = {};
  const OPEN = {};
  const AFTER = [];   // per-frame hooks of other module files (their windows)
  const host = (m, i) => m === 'map' ? '<div class="machine-map pm-map" data-shared-map></div>'
    : m === 'section' ? '<div class="pm-body" id="plSectionHome"><div class="side-body compact" id="plSection"></div></div>'
      : `<div class="pm-body" data-pm="${m}" data-pm-i="${i}"${OPENS[m] ? ` data-pm-open="${OPENS[m]}" role="button" tabindex="0"` : ''}></div>`;
  const before = document.querySelector('.page[data-name="Section Control"]');
  function addPages(pages) {
    for (const [name, layout] of Object.entries(pages)) {
      const section = document.createElement('section');
      section.className = 'page pm-page';
      section.dataset.name = name;
      section.innerHTML = `<div class="run-grid">${layout.map(([m, x, y, w, h], i) => `<section class="module pm pm-m-${m}" style="grid-column:${x + 1}/span ${w};grid-row:${y + 1}/span ${h}">
      ${TITLES[m] ? `<h2 class="mod-title">${TITLES[m]}</h2>` : ''}${host(m, i)}</section>`).join('')}</div>`;
      before.before(section);
    }
  }
  addPages(PAGES);

  let inspected = 0;
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const kv = rows => rows.map(([k, v]) => `<span>${esc(k)}</span><b>${v}</b>`).join('');
  const none = text => `<p class="pm-none">${esc(text)}</p>`;
  const plant = d => (d.implements || []).find(i => i.seeder || i.operation === 'seeding') || null;
  // G5 rates: thousands of seeds on planters (36.0 ksds/ac), lb or kg on drills
  const rate = (sd, v) => window.G5Seeder ? G5Seeder.rateText(sd, v) : num(v) ? fmt(v, 0) : '---';
  const rateUnit = sd => window.G5Seeder ? G5Seeder.unit(sd) : '';
  const kg = v => metric('rate') ? `${fmt(v, 0)} kg` : `${fmt(v * 2.20462, 0)} lb`;
  const inH2O = v => metric('pressure') ? `${fmt(v, 2)} kPa` : `${fmt(v * 4.01463, 1)} inH2O`;
  // planting alarm limits (Seed & Alarm Setup), kept with the display settings
  const alarms = () => Object.assign({ popPct: 10, singLow: 92, spacingCv: 0.35 }, settings.seedAlarms || {});
  window.G5SeedAlarms = alarms;
  const smallTile = (title, big, sub, opts = {}) => `<div class="pm-tile ${opts.alert ? 'alert' : ''} ${opts.off ? 'off' : ''}"${opts.open ? ` data-pm-open="${opts.open}" role="button" tabindex="0" aria-label="${title} settings"` : ''}>
    <div class="t-title">${title}</div><div class="pm-big">${big}</div><div class="pm-sub">${sub || '&nbsp;'}</div></div>`;
  const stages = (title, part, count, open) => {
    if (!part || !part.stages || !part.stages.length) return smallTile(title, '---', 'Not reported', { off: true, open });
    const u = part.unit === 'kPa' ? (metric('pressure') ? ' kPa' : ' psi') : '%';
    const val = v => !num(v) ? '---' : part.unit === 'kPa' && !metric('pressure') ? fmt(v * 0.145038, 1) : fmt(v, 0);
    const off = part.stages.slice(0, count).some(s => num(s.v) && num(s.t) && Math.abs(s.v - s.t) > Math.max(8, s.t * 0.15));
    return `<div class="pm-tile ${off ? 'alert' : ''}" data-pm-open="${open}" role="button" tabindex="0" aria-label="${title} settings"><div class="t-title">${title}</div><div class="pm-stages">${part.stages.slice(0, count).map((s, i) =>
      `<div><small>${esc(s.name || String(i + 1))}</small><b>${val(s.v)}</b><i>${val(s.t)}${u}</i></div>`).join('')}</div></div>`;
  };

  function seedTiles(d, imp) {
    const sd = imp.seeder, p = sd.planter || {}, drill = sd.kind === 'drill', live = !!sd.fresh;
    const sing = num(sd.skips) && num(sd.doubles) ? 100 - sd.skips - sd.doubles : null;
    const actual = sd.monitor ? rate(sd, sd.actual) : '---';
    const popDev = sd.monitor && num(sd.actual) && sd.rate > 0 ? (sd.actual - sd.rate) / sd.rate * 100 : null;
    const g = p.gauge;
    const cv = num(p.spacingCv) ? p.spacingCv : null;
    const al = alarms();
    return [
      smallTile(drill ? 'Rate' : 'Population', `${actual}<small>${esc(rateUnit(sd))}</small>`, `Target ${rate(sd, sd.rate)}`,
        { alert: live && popDev !== null && Math.abs(popDev) > al.popPct, off: !sd.monitor, open: 'rates' }),
      g ? smallTile('Gauge Wheels', `${num(g.margin) ? kg(g.margin) : '---'}`, `${num(g.contact) ? fmt(g.contact, 0) + '% contact' : ''}${num(g.target) ? ' · target ' + kg(g.target) : ''}`,
        { alert: live && num(g.contact) && g.contact < 95, open: 'gauge' })
        : smallTile('Gauge Wheels', '---', 'Not reported', { off: true, open: 'gauge' }),
      stages('Row Cleaners', p.cleaners, 3, 'cleaners'),
      drill ? smallTile('Distribution', num(sd.cv) ? `${fmt(sd.cv, 1)}<small>% CV</small>` : '---', 'Seed distribution', { open: 'seed' })
        : smallTile('Singulation', sing !== null ? `${fmt(sing, 1)}<small>%</small>` : '---',
          num(sd.skips) ? `Skips ${fmt(sd.skips, 1)}% · Mult ${fmt(sd.doubles, 1)}%` : '', { alert: live && sing !== null && sing < al.singLow, open: 'seed' }),
      cv !== null ? smallTile('Seed Spacing', fmt(cv, 2), 'CV', { alert: live && cv > al.spacingCv, open: 'seed' })
        : smallTile('Seed Spacing', '---', 'Not reported', { off: true, open: 'seed' }),
      stages('Closing Wheels', p.closers, 2, 'closers'),
    ].join('');
  }

  // Row deviation chart (each row against the target, high and low rows marked), row status strip and the inspected row
  function rowChart(d, imp) {
    const sd = imp.seeder, sc = imp.section, states = (sc && sc.states) || [];
    const rows = (sd.rows || []).length ? sd.rows : states.map((c, i) => ({ r: i + 1, on: c === '1' && !!sd.fresh }));
    if (!rows.length) return none(sd.monitor ? 'No row clutches or row drives: row readings are not available.' : 'Row readings need a seed monitor and row drives.');
    if (inspected >= rows.length) inspected = 0;
    const dev = r => r.on && num(r.actual) && r.target > 0 ? (r.actual - r.target) / r.target * 100 : null;
    const devs = rows.map(dev);
    const live = devs.map((v, i) => [v, i]).filter(([v]) => v !== null);
    const hi = live.length ? live.reduce((a, b) => b[0] > a[0] ? b : a)[1] : -1;
    const lo = live.length ? live.reduce((a, b) => b[0] < a[0] ? b : a)[1] : -1;
    const span = 10;   // ±10 % fills the chart
    const state = (r, i) => states[i] === 'a' ? 'auto' : states[i] === '0' ? 'manual' : r.on ? 'on' : sd.fresh ? 'fault' : 'idle';
    const bars = rows.map((r, i) => {
      const v = devs[i], h = v === null ? 0 : Math.min(50, Math.abs(v) / span * 50);
      const cls = v === null ? '' : Math.abs(v) <= 5 ? 'ok' : Math.abs(v) <= 10 ? 'mid' : 'bad';
      const mark = i === inspected ? 'sel' : i === hi ? 'hi' : i === lo ? 'lo' : '';
      return `<button type="button" class="pm-bar ${mark}" data-pm-row="${i}" aria-label="Inspect row ${i + 1}">
        <i class="${cls}" style="height:${h.toFixed(0)}%;${v !== null && v < 0 ? 'top:50%' : 'bottom:50%'}"></i></button>`;
    }).join('');
    const strip = rows.map((r, i) => `<i class="${state(r, i)} ${i === inspected ? 'sel' : ''}" data-pm-row="${i}"></i>`).join('');
    const r = rows[inspected], v = devs[inspected];
    const name = i => `R${rows[i].r ?? i + 1}`;
    const word = { on: 'Planting', auto: 'Off · overlap', manual: 'Off · manual', fault: 'Not planting', idle: 'Idle' }[state(r, inspected)];
    return `<div class="pm-chart"><div class="pm-scale"><span>+${span}%</span><span>0</span><span>-${span}%</span></div><div class="pm-bars">${bars}</div></div>
      <div class="pm-strip" aria-label="Row status">${strip}</div>
      <div class="pm-rowinfo"><span class="pm-tag hi">High ${hi >= 0 ? name(hi) : '---'}</span><span class="pm-tag sel">${name(inspected)} · ${word}${v !== null ? ` · ${v >= 0 ? '+' : ''}${fmt(v, 1)}%` : ''}${num(r.actual) && r.on ? ` · ${rate(sd, r.actual)}` : ''}</span><span class="pm-tag lo">Low ${lo >= 0 ? name(lo) : '---'}</span></div>`;
  }

  Object.assign(MODULES, {
    seedstarTiles(d, imp) { return imp && imp.seeder ? `<div class="pm-tiles">${seedTiles(d, imp)}</div>` : stockSeeder(d, imp); },
    seedstar(d, imp) {
      if (!imp || !imp.seeder) return stockSeeder(d, imp);
      return `<div class="pm-tiles">${seedTiles(d, imp)}</div>${rowChart(d, imp)}
        <div class="pm-tools"><button class="g5btn" data-seed-settings>Seeder Settings</button></div>`;
    },
    location: () => `<div class="pm-kv">${kv([['Field', esc($('locName').textContent)], ['', esc($('locSub').textContent)]])}</div>`,
    counters: d => `<div class="pm-kv">${kv([['Area', num(d.passReport?.areaM2) ? `${fmt(U.area(d.passReport.areaM2), 2)} ${U.areaUnit()}` : '---'],
      ['Distance', num(d.passReport?.distanceM) ? U.dist(d.passReport.distanceM) : '---'], ['Time', num(d.passReport?.timeS) ? hms(d.passReport.timeS) : '---'],
      ['Speed', num(d.vehicle?.speed) ? `${fmt(U.speed(d.vehicle.speed), 1)} ${U.speedUnit()}` : '---']])}</div>`,
    guidance: d => `<div class="pm-kv one">${kv([['Track', esc($('trkName').textContent)], ['Spacing', esc(($('trkSpacing') || {}).textContent || '---')],
      ['Heading', num(d.vehicle?.heading) ? fmt(d.vehicle.heading, 0) + '°' : '---']])}</div>`,
    fastStart(d, imp) {
      const fs = imp && imp.seeder && imp.seeder.planter && imp.seeder.planter.fastStart;
      if (!fs) return none('Not reported by the planter.');
      const ok = fs.available === true;
      return `<div class="pm-big-state ${fs.active ? 'on' : ''}">${fs.active ? 'Active' : ok ? 'Ready' : 'Unavailable'}</div>
        <div class="seg sm pm-seg" data-pm-faststart><button data-v="1" class="${fs.active ? 'on' : ''}" ${ok ? '' : 'disabled'}>On</button><button data-v="0" class="${!fs.active ? 'on' : ''}" ${ok ? '' : 'disabled'}>Off</button></div>`;
    },
    gauge(d, imp) {
      const g = imp && imp.seeder && imp.seeder.planter && imp.seeder.planter.gauge;
      if (!g) return none('Gauge-wheel load is not reported by the planter.');
      const max = Math.max(100, (g.target || 0) * 2, g.margin || 0);
      const pct = v => Math.max(0, Math.min(100, v / max * 100)).toFixed(0);
      return `<div class="pm-gauge"><div class="pm-meter"><i style="width:${pct(g.margin || 0)}%"></i>${num(g.target) ? `<b style="left:${pct(g.target)}%"></b>` : ''}</div>
        <div class="pm-kv">${kv([['Margin', num(g.margin) ? kg(g.margin) : '---'], ['Target', num(g.target) ? kg(g.target) : '---'],
          ['Contact', num(g.contact) ? fmt(g.contact, 1) + ' %' : '---'], ['Load', num(g.load) ? kg(g.load) : '---'],
          ['Mode', esc(g.mode ? g.mode[0].toUpperCase() + g.mode.slice(1) : '---')]])}</div></div>`;
    },
    vacuum(d, imp) {
      const v = imp && imp.seeder && imp.seeder.planter && imp.seeder.planter.vacuum;
      if (!v) return none('Not reported by the planter.');
      return `<div class="pm-kv">${kv([...(v.readings || []).map((r, i) => [`Fan ${i + 1}`, num(r) ? inH2O(r) : '---']), ['Target', num(v.target) ? inH2O(v.target) : '---']])}</div>`;
    },
    presets(d, imp) {
      const sd = imp && imp.seeder;
      if (!sd || !window.G5Seeder) return none('Needs a Realistic Seeder planter or drill.');
      const list = G5Seeder.presets(sd.crop || '');
      const close = v => num(v) && Math.abs(v - sd.rate) <= Math.max(1, sd.rate * 0.002);
      return `<button type="button" class="pm-presets" data-seed-settings aria-label="Target Rates">${list.map((v, i) =>
        `<span class="${close(v) ? 'on' : ''}"><small>${i + 1}</small>${v === null ? '---' : rate(sd, v)}</span>`).join('')}</button>`;
    },
    fert(d, imp) {
      const tank = imp && (imp.fills || []).find(f => /FERTILIZER/i.test(f.type || ''));
      if (!tank) return none('No fertilizer tank on this planter.');
      const pct = tank.cap > 0 ? tank.level / tank.cap * 100 : null;
      return `<div class="pm-fert"><div class="pm-meter"><i class="${pct !== null && pct < 10 ? 'low' : ''}" style="width:${(pct || 0).toFixed(0)}%"></i></div>
        <div class="pm-kv">${kv([['Product', esc(tank.title || tank.type)], ['Tank', `${pct === null ? '---' : fmt(pct, 0) + ' %'} · ${fmt(U.vol(tank.level), 0)} ${U.volUnit()}`],
          ['Application', imp.turnedOn ? (imp.seeder && imp.seeder.fresh ? 'On' : 'Ready') : 'Off']])}</div></div>`;
    },
  });

  function stockSeeder(d, imp) {
    if (!imp) return none('No planter or drill attached.');
    return `<div class="pm-tiles">${smallTile('Working Width', imp.width > 0 ? U.width(imp.width) : '---', imp.name)}
      ${smallTile('Ground Work', { active: 'Active', ready: 'Ready', paused: 'Paused' }[d.workState?.state] || '---', '')}</div>${none('Row and seed readings need Realistic Seeder.')}`;
  }

  // Section Control (lives on Planter Overview; machine-pages.js moves it to the Section Control page when that shows)
  function renderSection(d, imp) {
    const sc = imp && imp.section, g = d.section, states = (sc && sc.states) || [];
    const need = g && !g.allowed ? (g.need === 'receiver' ? 'No GPS receiver' : 'Activation needed (StarFire)') : null;
    const word = sc && sc.kind === 'section' ? 'sections' : 'rows';
    const autoOff = states.filter(c => c === 'a').length;
    const ctl = sc && sc.controller;
    const status = !sc ? 'Not fitted' : need || (ctl === 'G5Link' ? (sc.auto ? 'On' : 'Off') : ctl === 'monitor' ? (sc.auto ? 'On (implement monitor)' : 'Off (implement monitor)') : g ? 'Waiting' : 'Off');
    const ready = !!(sc && g && g.allowed);
    setHtml($('plSection'), !imp ? '<p class="hint">No planter attached.</p>' : [
      `<div class="kv"><span>${sc ? 'Status' : 'Needs row clutches'}</span><b>${esc(status)}</b></div>`,
      sc ? `<div class="kv"><span>${sc.auto && autoOff ? 'Off' : word[0].toUpperCase() + word.slice(1)}</span><b>${sc.auto && autoOff ? `${autoOff} / ${fmt(sc.lanes, 0)}` : fmt(sc.lanes, 0)}</b></div>` : '',
      `<div class="pl-sec"><div class="seg sm" id="plSecMaster"><button data-v="1" class="${g && g.on ? 'on' : ''}" ${ready ? '' : 'disabled'}>On</button><button data-v="0" class="${g && !g.on ? 'on' : ''}" ${ready ? '' : 'disabled'}>Off</button></div>`,
      `<button class="g5btn pl-overlap" id="plSecOverlap" data-v="${((Number(g && g.overlap) || 0) + 1) % 3}" ${ready ? '' : 'disabled'}>${['Minimize Skips', '50% Covered', 'Minimize Overlap'][Number(g && g.overlap) || 0]}</button></div>`,
    ].join(''));
  }

  function render(d) {
    const imp = plant(d), sd = imp && imp.seeder;
    const sing = sd && num(sd.skips) && num(sd.doubles) ? 100 - sd.skips - sd.doubles : null;
    const lim = alarms().singLow;
    edge('plSing', sing !== null && sd.fresh && sing < lim, `Singulation below ${fmt(lim, 0)}%.`, 'warn');
    for (const big of document.querySelectorAll('.pm-big-map')) if (!big.closest('.page.active')) shrinkMap(big);
    for (const f of AFTER) f(d);
    const page = document.querySelector('.pm-page.active');
    if ((page && page.querySelector('#plSection')) || settings.pageName === 'Section Control') renderSection(d, imp);
    if (!page) return;
    for (const el of page.querySelectorAll('[data-pm]')) setHtml(el, MODULES[el.dataset.pm](d, imp));
  }

  // Tap the map module for a large map (a drag pans the map instead); Close puts it back.
  let down = null;
  document.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; }, true);
  function growMap(host) {
    const box = host.closest('.pm') || host;
    box.classList.add('pm-big-map');
    host.classList.add('full');
    if (!host.querySelector('.pm-map-close')) host.insertAdjacentHTML('beforeend', '<button type="button" class="g5btn pm-map-close" aria-label="Close large map">Close</button>');
  }
  function shrinkMap(box) {
    box.classList.remove('pm-big-map');
    const host = box.matches('[data-shared-map]') ? box : box.querySelector('[data-shared-map]');
    if (host) { host.classList.remove('full'); host.querySelector('.pm-map-close')?.remove(); }
  }
  Object.assign(OPEN, {
    rates: () => window.G5Seeder && G5Seeder.open(),
    gauge: () => window.G5Seeder && G5Seeder.openPart('gauge'),
    cleaners: () => window.G5Seeder && G5Seeder.openPart('cleaners'),
    closers: () => window.G5Seeder && G5Seeder.openPart('closers'),
    vacuum: () => window.G5Seeder && G5Seeder.openPart('vacuum'),
    seed: () => window.G5Seeder && G5Seeder.openPart('seed'),
    location: () => $('appWorkSetup').click(),
    guidance: () => $('setTrackBtn').click(),
    counters: () => showPage('Work Monitor'),
  });
  // the map module of the page on screen, made large (a tile that opens a map layer uses this)
  function growActiveMap() { const host = document.querySelector('.page.active [data-shared-map]'); if (host && !host.closest('.pm-big-map')) growMap(host); }
  document.addEventListener('keydown', e => {
    const t = e.target.closest && e.target.closest('[data-pm-open]');
    if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); t.click(); }
  });

  document.addEventListener('click', e => {
    const close = e.target.closest('.pm-map-close');
    if (close) { shrinkMap(close.closest('.pm-big-map')); return; }
    const map = e.target.closest('[data-shared-map]');
    if (map && !map.closest('.pm-big-map') && map.closest('.page.active') && !e.target.closest('button, a, input, .map-legend')
        && (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8)) { growMap(map); return; }
    const open = e.target.closest('[data-pm-open]');
    if (open && !e.target.closest('button:not([data-pm-open])') && OPEN[open.dataset.pmOpen]) { OPEN[open.dataset.pmOpen](); return; }
    const row = e.target.closest('[data-pm-row]');
    if (row) { inspected = Number(row.dataset.pmRow); render(data); return; }
    const fsb = e.target.closest('[data-pm-faststart] button');
    if (fsb && !fsb.disabled) send('seederFastStart', Number(fsb.dataset.v), 0, fsb);
  });
  document.getElementById('plSection').onclick = e => {   // ($ comes from app.js, loaded after this file)
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.closest('#plSecMaster')) return send('section', Number(b.dataset.v), 0, b);
    if (b.id === 'plSecOverlap') return send('sectionOverlap', Number(b.dataset.v), 0, b);
  };

  window.G5Planting = { render, pages: Object.keys(PAGES) };
  // for other machines' module files: add pages, their modules (fn(d) -> html), titles, body taps and tap actions
  window.G5Grid = {
    define({ pages, modules, titles, opens, actions, after }) {
      if (after) AFTER.push(after);
      Object.assign(MODULES, modules); Object.assign(TITLES, titles); Object.assign(OPENS, opens || {}); Object.assign(OPEN, actions || {});
      addPages(pages);
    },
    kv, none, num, smallTile, growActiveMap,
  };
})();
