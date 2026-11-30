'use strict';
// Combine run pages on the module grid (modules.js), after Deere's S7 combine set: Harvest Logistics, Harvesting,
// Work Monitor, Harvest Automation. Readings come from the combine and Realistic Harvesting (d.rh); the Harvest
// Settings window, trend history and speed automation live in app.js. Tap a module or tile for its settings:
// Yield, Moisture and Grain Loss open the large map on that layer, Harvest Settings / Grain Loss / Engine Load open
// Harvest Settings, Grain Level and Carts open Grain Cart, Target Speed goes to Harvest Automation.
(function () {
  const { kv, none, num, smallTile } = G5Grid;
  const combine = d => d.state === 'vehicle' ? d.combine : null;
  const cropOf = d => { const rh = d.rh, c = d.combine; return rh && rh.crop && rh.crop !== '--' ? rh.crop : c && c.crop; };
  const NO = 'Enter a combine to see harvest data.';
  const NORH = 'Needs Realistic Harvesting.';
  const tankPct = c => c && c.tankCap ? c.tank / c.tankCap * 100 : null;
  const big = (v, u) => `${v}${u ? `<small>${esc(u)}</small>` : ''}`;

  const MODULES = {
    // Counters A: the harvest readings, two rows of four tiles
    hvCounters(d) {
      const c = combine(d); if (!c) return none(NO);
      const rh = d.rh, v = d.vehicle, crop = cropOf(d), on = !!(rh && rh.harvesting);
      const val = (x, f, dg) => rh && num(x) ? fmt(f(x), dg) : '---';
      return `<div class="pm-tiles c4">${[
        smallTile('Yield', big(val(rh && rh.yield, x => HU.yield(x, crop), metric('grain') ? 2 : 1), HU.yieldUnit()), 'Map: Yield', { off: !on, open: 'yieldMap' }),
        smallTile('Moisture', big(val(rh && rh.moisture, x => x, 1), '%'), rh && rh.moistureLimit ? 'Limit ' + fmt(rh.moistureLimit, 1) + ' %' : 'Map: Moisture',
          { off: !on, alert: !!(rh && rh.moistureHigh), open: 'moistureMap' }),
        smallTile('Throughput', big(val(rh && rh.tph, x => HU.flow(x, crop), 0), HU.flowUnit()), '', { off: !on, open: 'counters' }),
        smallTile('Productivity', big(val(rh && rh.haph, x => U.areaFromHa(x), 1), U.areaUnit() + '/h'), rh && rh.avgHaph ? 'Avg ' + fmt(U.areaFromHa(rh.avgHaph), 1) : '',
          { off: !on, open: 'counters' }),
        smallTile('Grain Loss', big(val(rh && rh.loss, x => x, 1), '%'), rh && rh.rank ? 'Rank ' + esc(String(rh.rank)) : 'Map: Grain Loss',
          { off: !on, alert: !!(rh && rh.loss > 3), open: 'lossMap' }),
        smallTile('Engine Load', big(rh && num(rh.load) ? fmt(rh.load, 0) : v ? fmt(v.load, 0) : '---', '%'), rh && rh.targetLoad ? 'Target ' + fmt(rh.targetLoad, 0) + ' %' : '',
          { alert: !!(rh && rh.load > (rh.targetLoad || 100)), open: 'hs' }),
        smallTile('Target Speed', big(val(rh && rh.recSpeed, x => U.speed(x), 1), U.speedUnit()), v ? 'Now ' + fmt(U.speed(v.speed || 0), 1) : '', { off: !on, open: 'autoPage' }),
        smallTile('Fuel Rate', big(rh && rh.lph ? fmt(U.vol(rh.lph), 1) : '---', U.volUnit() + '/h'), '', { open: 'machine' }),
      ].join('')}</div>`;
    },
    // Harvest Settings: each setting on its range with Realistic Harvesting's optimum band (tap to adjust)
    hvSettings(d) {
      const c = combine(d); if (!c) return none(NO);
      const rh = d.rh; if (!rh) return none(NORH + ' Settings and losses come from that mod.');
      const sets = (rh.settings || []).slice().sort((a, b) => {
        const ia = SETTING_ORDER.indexOf(a.name), ib = SETTING_ORDER.indexOf(b.name);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      const mode = rh.mode || 'MANUAL';
      const pos = x => Math.max(0, Math.min(100, x)).toFixed(1) + '%';
      return `<div class="pm-head"><span class="hv-mode ${mode === 'AUTO' ? 'auto' : ''}">${esc(mode)}</span></div>
        <div class="pm-rows">${!sets.length ? none('No settings reported.') : sets.map(s => {
          const has = num(s.opt), tol = s.tol || 5, off = has && Math.abs(s.value - s.opt) > tol;
          return `<button class="hv-row hv-tap" data-hs-open="${esc(s.name)}" aria-label="Adjust ${esc(SETTING_LABEL[s.name] || s.name)}"><span>${esc(SETTING_LABEL[s.name] || s.name)}</span>
            <b class="hv-val ${off ? 'off' : ''}">${hsNum(s, hsValue(s))}</b>
            <div class="hv-scale">${has ? `<i class="band" style="left:${pos(s.opt - tol)};width:${(2 * tol).toFixed(1)}%"></i><i class="opt" style="left:${pos(s.opt)}"></i>` : ''}
            <i class="cur" style="left:${pos(hsValue(s))}"></i></div></button>`;
        }).join('')}</div>`;
    },
    // Grain loss by cause (Realistic Harvesting works each one out)
    hvLoss(d) {
      const c = combine(d); if (!c) return none(NO);
      const rh = d.rh; if (!rh) return none(NORH);
      const rank = rh.rank ? String(rh.rank) : '-';
      const causes = [['Total', rh.loss], ['Overload', rh.lossOverload], ['Moisture', rh.lossMoisture], ['Settings', rh.lossSettings], ['Slope', rh.lossSlope], ['Wear', rh.lossWear]];
      return `<div class="pm-head"><span>Rank</span><span class="hv-rank ${esc(rank)}">${esc(rank)}</span></div><div class="pm-rows">${causes.map(([k, x]) =>
        `<div class="hv-row pm-loss"><span>${k}</span><div class="hv-bar"><i class="${x > 3 ? 'hi' : ''}" style="width:${num(x) ? Math.min(100, x / 10 * 100).toFixed(0) : 0}%"></i></div>
        <b class="hv-val">${num(x) ? fmt(x, 1) + '%' : '---'}</b></div>`).join('')}</div>`;
    },
    // Grain tank with time to full
    grainLevel(d) {
      const c = combine(d); if (!c) return none(NO);
      const pct = tankPct(c), rh = d.rh, pipe = d.controls && d.controls.pipe;
      const trip = rh && rh.trip, kgPerL = trip && trip.liters ? trip.massKg / trip.liters : 0.78;
      const lph = rh && rh.tph > 0 ? rh.tph * 1000 / kgPerL : 0;
      const when = d.link === 'live' && pipe && pipe.unloading === true ? 'Unloading' : pct >= 99.5 ? 'Tank full'
        : lph > 0 && c.tankCap ? `Full in ${haDur((c.tankCap - c.tank) / lph * 60)}` : '';
      return `<div class="pm-tank"><div class="hv-tank"><i class="${pct >= 95 ? 'full' : ''}" style="height:${(pct || 0).toFixed(0)}%"></i><b>${pct === null ? '--' : fmt(pct, 0)}%</b></div>
        <div class="pm-kv one">${kv([['Grain', c.tank !== undefined ? HU.tank(c.tank) : '---'], ['', esc(when)]])}</div></div>`;
    },
    fieldTotals(d) {
      const c = combine(d); if (!c) return none(NO);
      const rh = d.rh, crop = cropOf(d), trip = rh && rh.trip;
      if (!trip) return none(NORH + ' Field totals come from its trip counter.');
      const lostKg = trip.lostLiters !== undefined && trip.liters ? trip.lostLiters * (trip.massKg / trip.liters) : null;
      return `<div class="pm-kv">${kv([['Area', trip.areaHa !== undefined ? fmt(U.areaFromHa(trip.areaHa), 2) + ' ' + U.areaUnit() : '---'],
        ['Harvested', trip.massKg !== undefined ? HU.mass(trip.massKg, crop) : '---'], ['Lost', lostKg !== null ? HU.mass(lostKg, crop) : '---'],
        ['Fuel', num(trip.fuelUsedL) ? `${fmt(U.vol(trip.fuelUsedL), 0)} ${U.volUnit()}` : '---']])}</div>`;
    },
    // Machine Sync partner (Grain Cart): name, what it is doing, Call
    carts(d) {
      const gc = d.grainCart;
      if (!gc || !gc.name) return none('No grain cart. Tap to set one up.');
      return `<div class="pm-kv one">${kv([['Cart', esc(gc.name)], ['State', esc(window.G5GrainCart ? G5GrainCart.stateText(gc) : '---')]])}</div>
        <div class="pm-tools"><button class="g5btn" data-pm-cart>Call Cart</button></div>`;
    },
    unloading(d) {
      const c = combine(d); if (!c) return none(NO);
      const pipe = d.controls && d.controls.pipe;
      const state = d.link === 'live' && pipe && pipe.unloading === true ? 'Unloading' : !pipe ? 'No auger' : pipe.open ? 'Auger out' : 'Auger in';
      return `<div class="pm-unload"><div class="pm-kv one">${kv([['Auger', state]])}</div>
        <div class="pm-tools">${pipe ? `<button class="g5btn ${pipe.open ? 'on' : ''}" data-cmd="pipeToggle">${pipe.open ? 'Auger In' : 'Auger Out'}</button>` : ''}
        ${d.grainCart && d.grainCart.name ? '<button class="g5btn" data-pm-cart>Call Cart</button>' : ''}</div></div>`;
    },
    // Speed automation (the mod steps cruise speed toward the target)
    speedAuto(d) {
      const c = combine(d); if (!c) return none(NO);
      const rh = d.rh, v = d.vehicle, a = d.harvestAuto || { on: false, state: 'off' };
      const active = a.on && a.state === 'active', limited = active && a.limited === true;
      const tgt = a.on && a.target !== undefined ? a.target : rh && rh.recSpeed;
      const sp = x => num(x) ? `${fmt(U.speed(x), 1)} ${U.speedUnit()}` : '---';
      return `<div class="pm-head"><span class="ha-state ${!a.on ? '' : active ? 'on' : 'stby'}">${!a.on ? 'OFF' : limited ? 'LIMITED' : active ? 'ACTIVE' : 'STANDBY'}</span></div>
        <div class="pm-auto"><button class="g5btn ha-toggle ${a.on ? 'on' : ''}" data-cmd="harvestAuto" data-value="-1"><svg><use href="#i-autospeed"/></svg><span>${a.on ? 'On' : 'Off'}</span></button>
        <div class="pm-kv">${kv([['Target', sp(tgt)], ['Ground Speed', sp(v && (v.speed || 0))], ['Max Speed', `<button class="g5btn pm-inline" data-ha-max>${sp(a.max)}</button>`]])}</div></div>
        <p class="pm-msg">${esc(limited ? 'Speed capped at the configured maximum.' : (HA_MSG[a.on ? a.state : 'off'] || HA_MSG.standby)(a.source))}</p>`;
    },
    autoSettings(d) {
      const c = combine(d); if (!c) return none(NO);
      const rh = d.rh, v = d.vehicle, mode = rh ? (rh.mode || 'MANUAL') : null;
      return `<div class="pm-head"><span class="hv-mode ${mode === 'AUTO' ? 'auto' : ''}">${esc(mode || '---')}</span></div>
        <div class="pm-kv">${kv([['Settings Efficiency', rh && num(rh.efficiency) ? fmt(rh.efficiency * 100, 0) + ' %' : '---'],
          ['Engine Load', rh && num(rh.load) ? `${fmt(rh.load, 0)} / ${fmt(rh.targetLoad || 100, 0)} %` : v ? fmt(v.load, 0) + ' %' : '---'],
          ['Loss Rank', esc(rh && rh.rank ? String(rh.rank) : '-')]])}</div>
        <p class="pm-msg">${!rh ? 'Realistic Harvesting not detected. Automation holds a 95 % engine load.'
          : mode === 'AUTO' ? 'Realistic Harvesting adjusts the threshing settings.' : 'Settings are manual. Tap to adjust them.'}</p>`;
    },
    trends(d) {
      const c = combine(d); if (!c) return none(NO);
      const crop = cropOf(d), pts = HA.hist.filter(p => p.t >= Date.now() - HA.span * 60000), last = pts[pts.length - 1] || {};
      const n = (x, f, dg) => num(x) ? fmt(f(x), dg) : '---';
      return `<div class="pm-head"><span></span><div class="seg sm pm-span" data-ha-span>${[5, 15, 30].map(m => `<button data-v="${m}" class="${HA.span === m ? 'on' : ''}">${m} min</button>`).join('')}</div></div>
        <div class="ha-trends pm-trends">${[
          haChart('Ground Speed', n(last.speed, U.speed, 1), U.speedUnit(), pts, 'speed', 'target', U.speed),
          haChart('Engine Load', n(last.load, x => x, 0), '%', pts, 'load', 'targetLoad', x => x),
          haChart('Throughput', n(last.tph, x => HU.flow(x, crop), 0), HU.flowUnit(), pts, 'tph', null, x => HU.flow(x, crop)),
          haChart('Grain Loss', n(last.loss, x => x, 1), '%', pts, 'loss', null, x => x)].join('')}</div>`;
    },
    thisField(d) {
      const c = combine(d); if (!c) return none(NO);
      const crop = cropOf(d);
      return `<div class="pm-kv">${kv([['Throughput Avg', HA.n ? `${fmt(HU.flow(HA.tphSum / HA.n, crop), 0)} ${HU.flowUnit()}` : '---'],
        ['Loss Avg', HA.n ? fmt(HA.lossSum / HA.n, 1) + ' %' : '---'], ['Time Automated', HA.harvestMs > 0 ? fmt(HA.autoMs / HA.harvestMs * 100, 0) + ' %' : '---']])}</div>`;
    },
  };

  const layer = id => () => { window.G5Layers && G5Layers.showLayer(id); G5Grid.growActiveMap(); };
  G5Grid.define({
    // [module, x, y, w, h] on the 12 x 6 grid
    pages: {
      'Harvest Logistics': [['grainLevel', 0, 0, 3, 2], ['carts', 0, 2, 3, 2], ['location', 0, 4, 3, 2], ['map', 3, 0, 9, 6]],
      'Harvesting': [['hvCounters', 0, 0, 7, 3], ['map', 7, 0, 5, 3], ['hvSettings', 0, 3, 4, 3], ['hvLoss', 4, 3, 3, 3], ['grainLevel', 7, 3, 2, 3], ['fieldTotals', 9, 3, 3, 3]],
      'Harvest Automation': [['speedAuto', 0, 0, 4, 3], ['autoSettings', 0, 3, 4, 3], ['trends', 4, 0, 8, 4], ['unloading', 4, 4, 4, 2], ['thisField', 8, 4, 4, 2]],
    },
    modules: MODULES,
    titles: { hvCounters: 'Harvest', hvSettings: 'Harvest Settings', hvLoss: 'Grain Loss', grainLevel: 'Grain Level', fieldTotals: 'Field Totals',
      carts: 'Carts', unloading: 'Unloading', speedAuto: 'Speed Automation', autoSettings: 'Harvest Settings', trends: 'Trends', thisField: 'This Field' },
    opens: { hvLoss: 'hs', grainLevel: 'cart', carts: 'cart', autoSettings: 'hs', fieldTotals: 'counters' },
    actions: {
      hs: () => { if (hsRh) { renderHsWin(); openWin('hsWin'); } else shade('Harvest Settings need Realistic Harvesting.', 'info', 3500); },
      cart: () => window.G5GrainCart && G5GrainCart.open(),
      yieldMap: layer('yield'), moistureMap: layer('moisture'), lossMap: layer('loss'),
      autoPage: () => showPage('Harvest Automation'), machine: () => showPage('Machine Monitor'),
    },
  });

  document.addEventListener('click', e => {
    const cart = e.target.closest('[data-pm-cart]');
    if (cart && window.G5GrainCart) { G5GrainCart.call(cart); return; }
    if (e.target.closest('[data-ha-max]')) return openNumpad(`Max Automation Speed (${U.speedUnit()})`, v => send('harvestAutoMax', metric('speed') ? v : v / 0.621371));
    const span = e.target.closest('[data-ha-span] button');
    if (span) { HA.span = Number(span.dataset.v); G5Planting.render(data); }
  });
})();
