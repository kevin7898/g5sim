'use strict';
// Sprayer run pages on the module grid (modules.js): Spraying and Boom & Sections. Readings come from the sprayer
// (tank, application, flow, boom groups) and the rate controller (d.rate, rate.js); work totals and boom width
// commands live in machine-pages.js. Tap a module or tile for its settings: Target Rate and Flow open the Rate
// Controller, Actual Rate opens the large map on the rate layer, Product opens Work Setup, Tank goes to Implement
// Details, Working Width to Boom & Sections, speed to Machine Monitor, totals to Work Monitor; the map opens large.
(function () {
  const { kv, none, num, smallTile } = G5Grid;
  const spray = d => { const i = (d.implements || []).findIndex(t => t.sprayer); return i < 0 ? null : { index: i, tool: d.implements[i], s: d.implements[i].sprayer }; };
  const NO = 'Attach a sprayer to see application data.';
  const big = (v, u) => `${v}${u ? `<small>${esc(u)}</small>` : ''}`;
  const tankPct = s => s && s.cap > 0 && num(s.level) ? s.level / s.cap * 100 : null;
  const opState = s => s && s.applying === true ? 'Applying' : s && s.applying === false ? 'Idle' : 'Unavailable';
  const targetTxt = r => r && r.value != null ? r.system === 'sf' ? `${fmt(r.value, 2)}×` : `Level ${fmt(r.value, 0)}` : '---';
  const actualRate = (d, sp) => {
    const m = d.link === 'live' && sp.s.applying && d.applicationRate && d.applicationRate.implement === sp.tool.id ? d.applicationRate.litersPerHa : null;
    return num(m) ? U.vol(m) / U.areaFromHa(1) : null;
  };
  const flow = (d, s) => d.link === 'live' && num(s.flowLpm) ? s.flowLpm : null;
  const area = n => num(n) ? `${fmt(U.areaFromHa(n), 2)} ${U.areaUnit()}` : '---';

  const MODULES = {
    spTiles(d) {
      const sp = spray(d); if (!sp) return none(NO);
      const s = sp.s, v = d.vehicle, pct = tankPct(s), act = actualRate(d, sp), f = flow(d, s), on = s.applying === true;
      const product = s.product !== 'UNKNOWN' && (s.productTitle || s.product) || (d.workSetup && d.workSetup.product);
      return `<div class="pm-tiles c4">${[
        smallTile('Tank', big(pct === null ? '---' : fmt(pct, 0), '%'), num(s.level) ? `${fmt(U.vol(s.level), 0)} ${U.volUnit()}` : '', { alert: pct !== null && pct < 10, open: 'implements' }),
        smallTile('Application', big(opState(s)), s.master === true ? 'Master on' : s.master === false ? 'Master off' : '', { off: !on, open: 'boomPage' }),
        smallTile('Target Rate', big(targetTxt(d.rate)), d.rate ? (d.rate.auto ? 'Auto' : 'Manual') : 'No rate controller', { off: !d.rate, open: 'rate' }),
        smallTile('Actual Rate', big(act === null ? '---' : fmt(act, 1), `${U.volUnit()}/${U.areaUnit()}`), 'Map: Rate', { off: !on, open: 'rateMap' }),
        smallTile('Flow', big(f === null ? '---' : fmt(U.vol(f), 1), `${U.volUnit()}/min`), '', { off: !on, open: 'rate' }),
        smallTile('Product', `<span class="pm-txt">${esc(product || '---')}</span>`, '', { open: 'workSetup' }),
        smallTile('Working Width', big(sp.tool.width > 0 ? U.width(sp.tool.width) : '---'), s.boom ? `${s.boom.leftMax + s.boom.rightMax + 1} groups` : 'Broadcast', { open: 'boomPage' }),
        smallTile('Ground Speed', big(v ? fmt(U.speed(v.speed || 0), 1) : '---', U.speedUnit()), '', { off: !on, open: 'machine' }),
      ].join('')}</div>`;
    },
    // Boom groups: tap a wing group to move that wing's outer edge (machine-pages.js sends boomWidth)
    boom(d) {
      const sp = spray(d); if (!sp) return none(NO);
      const view = window.G5MachinePages ? G5MachinePages.boomView(d) : { strip: '', note: '', status: '' };
      return `<div class="lane-strip pm-boom" aria-label="Application width">${view.strip}</div>
        <p class="pm-msg">${esc(view.note)}${view.status ? `<br><b>${esc(view.status)}</b>` : ''}</p>`;
    },
    spSystem(d) {
      const sp = spray(d); if (!sp) return none(NO);
      const s = sp.s, f = flow(d, s);
      return `<div class="pm-kv">${kv([['Master', s.master == null ? '---' : s.master ? 'On' : 'Off'], ['Application', opState(s)],
        ['Work Job', d.workJob && d.workJob.active ? 'Open' : 'Idle'], ['Flow', f === null ? '---' : `${fmt(U.vol(f), 1)} ${U.volUnit()}/min`], ['Pressure', '---']])}</div>`;
    },
    spTank(d) {
      const sp = spray(d); if (!sp) return none(NO);
      const s = sp.s, pct = tankPct(s);
      return `<div class="pm-fert"><div class="pm-meter"><i class="${pct !== null && pct < 10 ? 'low' : ''}" style="width:${(pct || 0).toFixed(0)}%"></i></div>
        <div class="pm-kv">${kv([['Product', esc(s.productTitle || s.product || '---')], ['Tank', `${pct === null ? '---' : fmt(pct, 0) + ' %'} · ${num(s.level) ? fmt(U.vol(s.level), 0) : '---'} ${U.volUnit()}`]])}</div></div>`;
    },
    spTotals(d) {
      const sp = spray(d); if (!sp) return none(NO);
      const tot = window.G5MachinePages && G5MachinePages.jobTotals();
      const used = tot && tot.productUsed && tot.productUsed.quantity;
      return `<div class="pm-kv">${kv([['Worked', area(tot && tot.workedHa)], ['Applied', area(tot && tot.appliedHa)],
        ['Mapped Product Used', num(used) ? `${fmt(U.vol(used), 0)} ${U.volUnit()}` : '---']])}</div>`;
    },
  };

  G5Grid.define({
    pages: {
      'Spraying': [['spTiles', 0, 0, 7, 3], ['map', 7, 0, 5, 3], ['boom', 0, 3, 4, 3], ['spTank', 4, 3, 3, 3], ['spTotals', 7, 3, 5, 3]],
      'Boom & Sections': [['boom', 0, 0, 4, 3], ['spSystem', 0, 3, 4, 3], ['map', 4, 0, 8, 6]],
    },
    modules: MODULES,
    titles: { spTiles: 'Spraying', boom: 'Boom Sections', spSystem: 'Spray System', spTank: 'Tank', spTotals: 'Work Totals' },
    opens: { spTank: 'implements', spTotals: 'counters', spSystem: 'rate' },
    actions: {
      rate: () => window.G5Rate ? G5Rate.open() : null,
      rateMap: () => { window.G5Layers && G5Layers.showLayer('rate'); G5Grid.growActiveMap(); },
      workSetup: () => $('appWorkSetup').click(),
      boomPage: () => showPage('Boom & Sections'),
      implements: () => showPage('Implement Details'),
      machine: () => showPage('Machine Monitor'),
    },
  });
})();
