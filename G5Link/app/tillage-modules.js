'use strict';
// Tillage run pages on the module grid (modules.js): Tillage and Tillage Summary. Depth control is TruSet-style
// (one set point for every tool; app.js tlSend sends it, Realistic Tillage takes cm, Cultivator Settings or game
// work modes take the matching level). Tap a module or tile for its settings: Working Depth and the depth module
// open the TruSet window, speed / load / fuel go to Machine Monitor, area and work rate to Work Monitor, the tools
// to Implement Details; the map opens large.
(function () {
  const { kv, none, num, smallTile } = G5Grid;
  const toolsOf = d => d.state === 'vehicle' ? (d.implements || []).filter(i => i.tillage) : [];
  const NO = 'Attach a tillage tool to see depth and work data.';
  const big = (v, u) => `${v}${u ? `<small>${esc(u)}</small>` : ''}`;
  const LEVELS = [['2', 'shallow', 'Shallow'], ['3', 'normal', 'Normal'], ['4', 'deep', 'Deep']];

  // TruSet depth control: set point with -/+, presets, game levels; the same in the module and in its window
  function truset(d, tools) {
    const rt = tools.find(i => i.tillage.depth !== undefined), leveled = tools.filter(i => i.tillage.levels), main = tools[0];
    const sp = TL.setpoint, src = rt ? 'DEPTH' : leveled.length ? 'LEVELS' : 'FIXED';
    const canSet = d.link === 'live' && !tlPending && (!!rt || leveled.some(i => !i.tillage.locked));
    const avail = new Set(leveled.flatMap(i => i.tillage.locked ? [] : i.tillage.levels.split(',')));
    const cur = (leveled[0] || main).tillage.level;
    const locked = leveled.find(i => i.tillage.locked);
    const msg = rt ? `Realistic Tillage sets ${tools.filter(i => i.tillage.canSet).length > 1 ? 'each tool' : 'the tool'} to the set point.`
        + (leveled.length ? ` Level follows: ${TL_LEVEL[{ 2: 'shallow', 3: 'normal', 4: 'deep' }[tlLevelOf(sp || 15)]]}.` : '')
      : leveled.length ? (locked ? `${locked.name}: level fixed by its shop configuration.` : `Set point picks the level: up to ${tlTxt(10)} shallow, up to ${tlTxt(22)} normal, deeper is deep.`)
        : 'This tool has no depth control. Install Cultivator Settings or Realistic Tillage.';
    return `<div class="pm-head"><span class="hv-mode ${src !== 'FIXED' ? 'auto' : ''}">${src}</span><button class="g5btn pm-inline" data-tl-edit>${tlEditing ? 'Done' : 'Edit Presets'}</button></div>
      <div class="tl-set"><button class="g5btn tl-step" data-tl-step="-1" ${canSet ? '' : 'disabled'} aria-label="Shallower">−</button>
        <button class="tl-setpoint" data-tl-setpoint ${canSet ? '' : 'disabled'}><small>Set Point</small><b>${tlTxt(sp)}</b></button>
        <button class="g5btn tl-step" data-tl-step="1" ${canSet ? '' : 'disabled'} aria-label="Deeper">+</button></div>
      <div class="tl-presets ${tlEditing ? 'editing' : ''}">${TL.presets.map((p, k) =>
        `<button class="g5btn ${!tlEditing && sp === p.cm ? 'on' : ''}" data-tl-preset="${k}" ${canSet || tlEditing ? '' : 'disabled'}>${esc(p.name)}<small>${tlTxt(p.cm)}</small></button>`).join('')}</div>
      <div class="seg sm tl-levels">${LEVELS.map(([l, name, label]) => `<button data-tl-level="${l}" class="${cur === name ? 'on' : ''}"
        ${d.link !== 'live' || tlPending || (!avail.has(name) && !(name === 'deep' && avail.has('normal'))) ? 'disabled' : ''}>${label}</button>`).join('')}</div>
      <p class="pm-msg">${esc(msg)}${tlStatus ? `<br><b>${esc(tlStatus)}</b>` : ''}</p>`;
  }

  const MODULES = {
    tlTiles(d) {
      const tools = toolsOf(d); if (!tools.length) return none(NO);
      const v = d.vehicle, w = d.work || {}, r = rates(w), main = tools[0], t = main.tillage;
      const rt = tools.find(i => i.tillage.depth !== undefined);
      const working = d.link === 'live' && tools.some(i => i.processing && i.processing.includes(true));
      const ha = v && main.width ? main.width * (v.speed || 0) / 10 : 0;
      const area = d.passReport && d.passReport.areaM2, hours = ((d.passReport && d.passReport.timeS) || 0) / 3600;
      const perArea = w.area > 0 && w.fuelUsed > 0 ? U.vol(w.fuelUsed) / U.area(w.area) : null;
      const depth = rt ? rt.tillage.depth : null;
      return `<div class="pm-tiles c4">${[
        smallTile('Ground Speed', big(v ? fmt(U.speed(v.speed || 0), 1) : '---', U.speedUnit()), '', { off: !working, open: 'machine' }),
        smallTile('Work Rate', big(working ? fmt(U.areaFromHa(ha), 1) : '---', U.areaUnit() + '/h'), hours > 0.005 ? 'Avg ' + fmt(U.area(area) / hours, 1) : '', { off: !working, open: 'counters' }),
        smallTile('Swept Area', big(num(area) ? fmt(U.area(area), 2) : '---', U.areaUnit()), '', { open: 'counters' }),
        smallTile('Engine Load', big(v ? fmt(v.load, 0) : '---', '%'), rt && rt.tillage.limited ? 'Cannot pull this depth' : '', { alert: !!(rt && rt.tillage.limited), open: 'machine' }),
        smallTile('Working Depth', big(depth !== null ? fmt(tlConv(depth), metric('distance') ? 0 : 1) : t.level ? TL_LEVEL[t.level] : '---', depth !== null ? tlUnit() : ''),
          rt ? 'Target ' + tlTxt(rt.tillage.target) : t.subsoil ? 'Subsoiling' : 'Set ' + tlTxt(TL.setpoint), { off: !working, open: 'truset' }),
        smallTile('Fuel Rate', big(r.fuelPerHour !== null ? fmt(U.vol(r.fuelPerHour), 1) : '---', U.volUnit() + '/h'), '', { open: 'machine' }),
        smallTile('Fuel per Area', big(perArea !== null ? fmt(perArea, 2) : '---', `${U.volUnit()}/${U.areaUnit()}`), '', { open: 'machine' }),
        smallTile('Tool Width', big(main.width ? U.width(main.width) : '---'), esc(TL_NAMES[t.type] || t.type || ''), { open: 'implements' }),
      ].join('')}</div>`;
    },
    truset(d) { const tools = toolsOf(d); return tools.length ? truset(d, tools) : none(NO); },
    // compact depth readout (Tillage Summary): tap for the TruSet window
    tlDepth(d) {
      const tools = toolsOf(d); if (!tools.length) return none(NO);
      const rt = tools.find(i => i.tillage.depth !== undefined), t = tools[0].tillage;
      return `<div class="pm-big-state ${rt && rt.tillage.limited ? 'warn' : ''}">${rt ? tlTxt(rt.tillage.depth) : t.level ? TL_LEVEL[t.level] : '---'}</div>
        <div class="pm-kv">${kv([['Set point', tlTxt(TL.setpoint)], ['Target', rt ? tlTxt(rt.tillage.target) : '---'], ['Level', t.level ? TL_LEVEL[t.level] : '---']])}</div>`;
    },
    tlTools(d) {
      const tools = toolsOf(d); if (!tools.length) return none(NO);
      return `<div class="pm-rows tl-list">${tools.map(i => {
        const k = i.tillage, lvl = k.level ? TL_LEVEL[k.level] : null;
        return `<div class="tl-tool"><b>${esc(i.name)}</b><span class="lvl ${i.lowered ? 'on' : ''} ${k.limited ? 'warn' : ''}">${i.lowered ? 'IN GROUND' : 'RAISED'}</span>
          <span style="text-align:left">${esc(TL_NAMES[k.type] || k.type)}${lvl ? ' · ' + lvl : ''}${k.locked ? ' (fixed)' : ''}</span>
          <span>${k.depth !== undefined ? `${tlTxt(k.depth)} / ${tlTxt(k.target)}` : ''}</span></div>`;
      }).join('')}</div>`;
    },
    // unique field area and overlap of the open work job (machine-pages.js loads the job totals)
    workSummary(d) {
      const tools = toolsOf(d); if (!tools.length) return none(NO);
      const tot = window.G5MachinePages && G5MachinePages.jobTotals();
      const area = n => num(n) ? `${fmt(U.areaFromHa(n), 2)} ${U.areaUnit()}` : '---';
      const status = tools.some(i => i.processing && i.processing.includes(true)) ? 'Active' : tools.some(i => i.areas && i.areas.includes(true)) ? 'Ready'
        : ({ unavailable: 'Unavailable', paused: 'Paused', ready: 'Ready', active: 'Active' })[d.workState && d.workState.state] || '---';
      return `<div class="pm-kv">${kv([['Ground work', status], ['Unique field area', area(tot && tot.fieldHa != null ? tot.workedHa : null)],
        ['Field overlap', area(tot && tot.fieldHa != null ? tot.overlapHa : null)]])}</div>`;
    },
  };

  function renderWin(d) {
    if ($('tlWin').hidden) return;
    const tools = toolsOf(d);
    $('tlWinTitle').textContent = tools.length ? `TruSet Depth - ${tools[0].name}` : 'TruSet Depth';
    const rt = tools.find(i => i.tillage.depth !== undefined);
    setHtml($('tlWinBody'), !tools.length ? none(NO) : `<div class="sd-grid"><div class="sd-col tl-win">${truset(d, tools)}</div>
      <div class="sd-col"><h4>Tools</h4>${MODULES.tlTools(d)}<h4 class="tl-h4">Depth sources</h4><div class="pm-kv">${kv([
        ['Cultivator Settings', tools.some(i => i.tillage.modeSource === 'cultivatorSettings') ? 'Found' : tools.some(i => i.tillage.levels) ? 'Game modes' : 'Not found'],
        ['Realistic Tillage', rt ? 'Found' : 'Not found']])}</div></div></div>`);
  }

  G5Grid.define({
    pages: {
      'Tillage': [['tlTiles', 0, 0, 7, 3], ['map', 7, 0, 5, 3], ['truset', 0, 3, 5, 3], ['tlTools', 5, 3, 4, 3], ['workSummary', 9, 3, 3, 3]],
      'Tillage Summary': [['counters', 0, 0, 3, 2], ['guidance', 0, 2, 3, 2], ['location', 0, 4, 3, 2], ['map', 3, 0, 6, 6], ['tlDepth', 9, 0, 3, 3], ['workSummary', 9, 3, 3, 3]],
    },
    modules: MODULES,
    titles: { tlTiles: 'Tillage', truset: 'TruSet Depth', tlDepth: 'Working Depth', tlTools: 'Tools', workSummary: 'Work Summary' },
    opens: { tlDepth: 'truset', tlTools: 'implements', workSummary: 'counters' },
    actions: {
      truset: () => { openWin('tlWin'); renderWin(data); },
      machine: () => showPage('Machine Monitor'),
      implements: () => showPage('Implement Details'),
    },
    after: renderWin,
  });

  // depth controls, wherever they are drawn (module or window)
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-tl-step], [data-tl-setpoint], [data-tl-preset], [data-tl-level], [data-tl-edit]');
    if (!b || b.disabled) return;
    const step = metric('distance') ? 1 : 1.27;
    if (b.dataset.tlStep) tlSend((TL.setpoint ?? 15) + Number(b.dataset.tlStep) * step);
    else if (b.hasAttribute('data-tl-setpoint')) openNumpad(`Depth Set Point (${tlUnit()})`, v => tlSend(metric('distance') ? v : v * 2.54));
    else if (b.hasAttribute('data-tl-edit')) tlEditing = !tlEditing;
    else if (b.dataset.tlLevel) tlSend({ 2: 8, 3: 15, 4: 28 }[b.dataset.tlLevel], 'tillageLevel');
    else {
      const p = TL.presets[Number(b.dataset.tlPreset)];
      if (tlEditing) openNumpad(`${p.name} Depth (${tlUnit()})`, v => { p.cm = Math.max(2, Math.min(38, metric('distance') ? v : v * 2.54)); saveSettings(); });
      else tlSend(p.cm);
    }
    G5Planting.render(data);
  });
})();
