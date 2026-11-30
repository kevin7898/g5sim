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

  // See & Spray / spot spraying (Realistic Soil & Fertilizer See & Spray, Precision Farming WeedSeeker2)
  const SPOT_NAME = { soilFertilizer: 'Soil & Fertilizer See & Spray', precisionFarming: 'Precision Farming WeedSeeker2' };
  const SPOT_SHORT = { soilFertilizer: 'See & Spray', precisionFarming: 'WeedSeeker2' };
  const TARGET = { weed: 'Herbicide · weeds', pest: 'Insecticide · pests', disease: 'Fungicide · disease', fertilizer: 'Fertilizer · unfertilized ground', '': 'Product not targeted' };
  const spots = sp => (sp && sp.s.spot) || [];
  const shareOn = e => num(e.nozzles) && e.nozzles > 0 && num(e.nozzlesOn) ? e.nozzlesOn / e.nozzles : null;
  // product saved while spot spraying: 1 - share of nozzles on, averaged over the samples taken while applying
  const SAVE = { key: null, n: 0, sum: 0, at: 0 };
  function sampleSave(d, sp) {
    const e = spots(sp).find(x => x.active && shareOn(x) !== null);
    const key = `${d.session || ''}:${sp.tool.id}:${d.vehicle && d.vehicle.field}`;
    if (key !== SAVE.key) Object.assign(SAVE, { key, n: 0, sum: 0, at: 0 });
    if (!e || !sp.s.applying || Date.now() - SAVE.at < 1000) return;
    SAVE.at = Date.now(); SAVE.n++; SAVE.sum += 1 - shareOn(e);
  }
  const saved = () => SAVE.n ? SAVE.sum / SAVE.n * 100 : null;
  const pressures = d => {
    const sv = d.providers && d.providers['soil-fertilizer'] && d.providers['soil-fertilizer'].values;
    return { weed: sv && sv.weedPressure, pest: sv && sv.pestPressure, disease: sv && sv.shownDiseasePressure };
  };
  function spotState(e, sp) {
    if (e.active) return { word: 'ACTIVE', cls: 'on' };
    if (!sp.s.applying) return { word: 'STANDBY', cls: 'stby' };
    return { word: 'NOT TARGETED', cls: '' };
  }
  function spotBody(d, sp, full) {
    const list = spots(sp);
    if (!list.length) return none('No spot spraying on this sprayer. Buy See & Spray (Realistic Soil & Fertilizer) or WeedSeeker2 (Precision Farming) in the shop configuration.');
    const pr = pressures(d);
    return list.map(e => {
      const st = spotState(e, sp), share = shareOn(e);
      const targets = ['weed', 'pest', 'disease'].filter(t => e[t] !== undefined).map(t =>
        `<span class="pm-dot ${e[t] ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}${num(pr[t]) && e.source === 'soilFertilizer' ? ` ${fmt(pr[t], 0)}%` : ''}</span>`).join('');
      return `<div class="pm-spot"><div class="pm-head"><span>${esc(full ? SPOT_NAME[e.source] || e.source : SPOT_SHORT[e.source] || e.source)}</span><span class="ha-state ${st.cls}">${st.word}</span></div>
        <div class="pm-dots">${targets}</div>
        ${full ? `<div class="pm-kv">${kv([['Product', esc(e.active || !e.target ? TARGET[e.target] || e.target : `${e.target[0].toUpperCase() + e.target.slice(1)} · not a target here`)],
          ['Nozzles on', share === null ? '---' : `${fmt(share * 100, 0)} % · ${fmt(e.nozzlesOn, 0)} / ${fmt(e.nozzles, 0)}`],
          ...(num(e.sections) ? [['Sections off', `${fmt(e.sectionsOff || 0, 0)} / ${fmt(e.sections, 0)}`]] : [])])}</div>`
        : `<p class="pm-line">${share === null ? '' : `<b>${fmt(share * 100, 0)}%</b> nozzles on`}${num(e.sections) ? ` · <b>${fmt(e.sectionsOff || 0, 0)}/${fmt(e.sections, 0)}</b> sections off` : ''}</p>`}</div>`;
    }).join('') + `<div class="pm-kv pm-saved">${kv([['Product saved', saved() === null ? '---' : fmt(saved(), 0) + ' %']])}</div>`;
  }

  const MODULES = {
    spTiles(d) {
      const sp = spray(d); if (!sp) return none(NO);
      const s = sp.s, v = d.vehicle, pct = tankPct(s), act = actualRate(d, sp), f = flow(d, s), on = s.applying === true;
      const spot = spots(sp).find(e => e.active), spotShare = spot && shareOn(spot);
      const product = s.product !== 'UNKNOWN' && (s.productTitle || s.product) || (d.workSetup && d.workSetup.product);
      return `<div class="pm-tiles c4">${[
        smallTile('Tank', big(pct === null ? '---' : fmt(pct, 0), '%'), num(s.level) ? `${fmt(U.vol(s.level), 0)} ${U.volUnit()}` : '', { alert: pct !== null && pct < 10, open: 'implements' }),
        smallTile('Application', big(opState(s)), spot ? `Spot ${spotShare === null ? 'on' : fmt(spotShare * 100, 0) + '% nozzles'}` : s.master === true ? 'Master on' : s.master === false ? 'Master off' : '',
          { off: !on, open: spots(sp).length ? 'spot' : 'boomPage' }),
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
    seeSpray(d) {
      const sp = spray(d); if (!sp) return none(NO);
      return spotBody(d, sp, false);
    },
    spSystem(d) {
      const sp = spray(d); if (!sp) return none(NO);
      const s = sp.s, f = flow(d, s);
      return `<div class="pm-kv">${kv([['Master', s.master == null ? '---' : s.master ? 'On' : 'Off'], ['Application', opState(s)],
        ['Flow', f === null ? '---' : `${fmt(U.vol(f), 1)} ${U.volUnit()}/min`]])}</div>`;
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

  function renderSpotWin(d) {
    if ($('spotWin').hidden) return;
    const sp = spray(d);
    setHtml($('spotWinBody'), !sp ? none(NO) : `<div class="sd-grid"><div class="sd-col">${spotBody(d, sp, true)}</div>
      <div class="sd-col"><h4>How it works</h4>
        <p class="note"><b>See &amp; Spray</b> (Realistic Soil &amp; Fertilizer) shuts nozzles off where the target is below its
        threshold: weeds 15 %, pests 10 %, disease 10 %. With Variable Rate on it sprays the rest at a rate that follows the pressure.</p>
        <p class="note"><b>WeedSeeker2</b> (Precision Farming) sprays herbicide only on weeds, and liquid fertilizer only on unfertilized field.</p>
        <p class="note">Both are shop configurations of the sprayer; they work on their own while you spray. Product saved is the average share of nozzles off while spot spraying in this field.</p></div></div>`);
  }

  G5Grid.define({
    pages: {
      'Spraying': [['spTiles', 0, 0, 7, 3], ['map', 7, 0, 5, 3], ['boom', 0, 3, 4, 3], ['seeSpray', 4, 3, 3, 3], ['spTotals', 7, 3, 5, 3]],
      'Boom & Sections': [['boom', 0, 0, 4, 2], ['seeSpray', 0, 2, 4, 2], ['spSystem', 0, 4, 4, 2], ['map', 4, 0, 8, 6]],
    },
    modules: MODULES,
    after: d => { const sp = spray(d); if (sp) sampleSave(d, sp); renderSpotWin(d); },
    titles: { spTiles: 'Spraying', boom: 'Boom Sections', spSystem: 'Spray System', spTank: 'Tank', spTotals: 'Work Totals', seeSpray: 'See & Spray' },
    opens: { spTank: 'implements', spTotals: 'counters', spSystem: 'rate', seeSpray: 'spot' },
    actions: {
      rate: () => window.G5Rate ? G5Rate.open() : null,
      spot: () => { openWin('spotWin'); renderSpotWin(data); },
      rateMap: () => { window.G5Layers && G5Layers.showLayer('rate'); G5Grid.growActiveMap(); },
      workSetup: () => $('appWorkSetup').click(),
      boomPage: () => showPage('Boom & Sections'),
      implements: () => showPage('Implement Details'),
      machine: () => showPage('Machine Monitor'),
    },
  });
})();
