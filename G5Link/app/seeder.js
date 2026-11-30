'use strict';
// Seeder Settings window (planters and drills with Realistic Seeder 2.6+): the target rate with five presets per crop,
// as on the G5's Target Rates window, plus seed depth, downforce and closing. Changes go to the mod as "seederSet";
// Realistic Seeder checks the range and whether the setting can change from the cab while working, and its answer
// comes back as data.seederCmd. Presets are kept by the bridge so every screen shares them.
(function () {
  const W = { rates: {}, loaded: false, pending: new Map(), lastN: undefined, waiting: false };
  const seederImpl = d => (d && d.implements || []).find(i => i.seeder) || null;

  // The seeder reports per acre: seeds on planters, lb on drills. Seeds show in thousands, as the G5 does (36.0 ksds/ac).
  const seeds = sd => sd.unit !== 'poundsPerAcre';
  const shown = (sd, v) => typeof v !== 'number' ? null
    : seeds(sd) ? (metric('rate') ? v * 2.47105 : v) / 1000 : metric('rate') ? v * 1.12085 : v;
  const native = (sd, x) => seeds(sd) ? x * 1000 / (metric('rate') ? 2.47105 : 1) : x / (metric('rate') ? 1.12085 : 1);
  const unit = sd => seeds(sd) ? (metric('rate') ? 'k seeds/ha' : 'ksds/ac') : metric('rate') ? 'kg/ha' : 'lb/ac';
  const rateText = (sd, v) => { const x = shown(sd, v); return x === null ? '---' : fmt(x, seeds(sd) ? 1 : 0); };
  const stepOf = sd => seeds(sd) ? 0.5 : 1;

  const SETTINGS = [
    { key: 'depthMm', field: 'depthSet', acc: 'accDepth', label: 'Seed Depth', min: 5, max: 100,
      unit: () => metric('distance') ? 'mm' : 'in', show: v => metric('distance') ? fmt(v, 0) : fmt(v / 25.4, 2),
      step: () => metric('distance') ? 2 : 2.54 },
    { key: 'pressurePercent', field: 'pressure', acc: 'accPressure', label: 'Downforce', min: 0, max: 100, unit: () => '%', show: v => fmt(v, 0), step: () => 5 },
    { key: 'closingPercent', field: 'closing', acc: 'accClosing', label: 'Closing', min: 0, max: 100, unit: () => '%', show: v => fmt(v, 0), step: () => 5 },
  ];

  // A change shows at once and holds until the seeder reports it (or answers no).
  const valueOf = (sd, key, field) => {
    const p = W.pending.get(key);
    if (p && Date.now() - p.at < 4000) return p.value;
    W.pending.delete(key);
    return sd[field];
  };
  // "cab": any time; "stoppedManual": stopped and switched off; "unavailable": not fitted
  const blocked = (d, imp, acc) => acc === 'stoppedManual' && ((d.vehicle && d.vehicle.speed > 0.5) || imp.turnedOn);

  async function loadRates() {
    try { W.rates = (await (await fetch('/api/ops/seed-rates')).json()).rates || {}; W.loaded = true; } catch (e) { /* bridge offline */ }
    render();
  }
  async function saveRates(crop, list) {
    try {
      const r = await fetch('/api/ops/seed-rates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ crop, rates: list }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'not saved');
      W.rates = j.rates || W.rates;
    } catch (e) { shade('Rate preset not saved: ' + e.message, 'warn', 4000); }
    render();
  }
  function apply(changes) {
    for (const [key, value] of Object.entries(changes)) W.pending.set(key, { value, at: Date.now() });
    W.waiting = true;
    send('seederSet', 0, 0, null, Object.entries(changes).map(([k, v]) => `${k}=${+v.toFixed(3)}`).join(';'));
    render();
  }

  function render() {
    if ($('seedWin').hidden) return;
    const d = data, imp = seederImpl(d), sd = imp && imp.seeder;
    if (!sd) { setHtml($('seedBody'), '<p class="hv-note">No Realistic Seeder planter or drill attached.</p>'); return; }
    $('seedTitle').textContent = `Seeder Settings - ${imp.name || 'Planter'}`;
    const crop = sd.crop || '', presets = (W.rates[crop] || [null, null, null, null, null]);
    const target = valueOf(sd, 'ratePerAcre', 'rate');
    const rateBlocked = blocked(d, imp, sd.accRate);
    const close = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.max(1, b * 0.002);
    const rows = presets.map((v, i) => `<div class="sd-preset ${close(v, target) ? 'on' : ''}">
        <button class="sd-use" data-preset="${i}" ${v === null || rateBlocked ? 'disabled' : ''}><span class="sd-n">${i + 1}</span><b>${v === null ? '---' : rateText(sd, v)}</b></button>
        <button class="g5btn sd-edit" data-edit="${i}" aria-label="Set rate ${i + 1}">✎</button></div>`).join('');
    const stepper = (key, label, value, text, u, acc, extra = '') => {
      if (acc === 'unavailable') return '';
      const off = blocked(d, imp, acc);
      return `<div class="sd-row"><span>${label}${off ? '<small>Stop and switch off to change</small>' : ''}</span>
        <button class="g5btn sd-step" data-step="${key}" data-dir="-1" ${off ? 'disabled' : ''} aria-label="Lower ${label}">−</button>
        <button class="sd-val" data-type="${key}" ${off ? 'disabled' : ''}>${text}<small>${esc(u)}</small></button>
        <button class="g5btn sd-step" data-step="${key}" data-dir="1" ${off ? 'disabled' : ''} aria-label="Raise ${label}">+</button>${extra}</div>`;
    };
    setHtml($('seedBody'), `
      <div class="sd-grid">
        <div class="sd-col"><h4>Target Rate <small>${esc(unit(sd))}</small></h4>
          ${stepper('ratePerAcre', 'Target', target, rateText(sd, target), unit(sd), sd.accRate || 'cab')}
          <div class="sd-presets">${rows}</div>
          <p class="note">Tap a rate to use it. ✎ stores the value for ${esc(crop ? crop.replace(/^WV_/, '').toLowerCase() : 'this crop')}.</p></div>
        <div class="sd-col"><h4>Planter</h4>
          ${SETTINGS.map(s => { const v = valueOf(sd, s.key, s.field); return typeof v === 'number' ? stepper(s.key, s.label, v, s.show(v), s.unit(), sd[s.acc] || 'cab') : ''; }).join('')}
        </div>
      </div>`);
  }

  function open() {
    if (!seederImpl(data)) return shade('Seeder Settings: no Realistic Seeder planter or drill attached.', 'info', 3500);
    openWin('seedWin');
    render();
    if (!W.loaded) loadRates();
  }

  $('seedBody').onclick = e => {
    const d = data, imp = seederImpl(d), sd = imp && imp.seeder;
    if (!sd) return;
    const crop = sd.crop || '';
    const presets = (W.rates[crop] || [null, null, null, null, null]).slice();
    const use = e.target.closest('[data-preset]');
    if (use) { const v = presets[Number(use.dataset.preset)]; if (typeof v === 'number') apply({ ratePerAcre: v }); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const i = Number(edit.dataset.edit);
      return openNumpad(`Rate ${i + 1} (${unit(sd)})`, x => {
        if (!(x > 0)) return;
        presets[i] = +native(sd, x).toFixed(1);
        saveRates(crop, presets);
      });
    }
    const step = e.target.closest('[data-step]');
    if (step) {
      const key = step.dataset.step, dir = Number(step.dataset.dir);
      if (key === 'ratePerAcre') {
        const x = shown(sd, valueOf(sd, key, 'rate'));
        if (x !== null) apply({ ratePerAcre: native(sd, Math.max(stepOf(sd), Math.round(x / stepOf(sd)) * stepOf(sd) + dir * stepOf(sd))) });
        return;
      }
      const s = SETTINGS.find(x => x.key === key), v = valueOf(sd, key, s.field);
      if (typeof v === 'number') apply({ [key]: Math.max(s.min, Math.min(s.max, v + dir * s.step())) });
      return;
    }
    const type = e.target.closest('[data-type]');
    if (type) {
      const key = type.dataset.type;
      if (key === 'ratePerAcre') return openNumpad(`Target Rate (${unit(sd)})`, x => { if (x > 0) apply({ ratePerAcre: native(sd, x) }); });
      const s = SETTINGS.find(x => x.key === key);
      return openNumpad(`${s.label} (${s.unit()})`, x => {
        const mm = s.key === 'depthMm' && !metric('distance') ? x * 25.4 : x;
        if (mm >= s.min && mm <= s.max) apply({ [key]: mm }); else shade(`${s.label}: outside the allowed range.`, 'info', 3000);
      });
    }
  };

  window.G5Seeder = {
    open,
    onTelemetry(d) {
      const c = d && d.seederCmd;
      if (c && c.n !== W.lastN) {
        if (W.lastN !== undefined && W.waiting) {
          W.waiting = false;
          if (c.ok === false || c.ok === 'false') { W.pending.clear(); shade('Seeder: ' + (c.text || 'not applied'), 'warn', 5000); }
        }
        W.lastN = c.n;
      }
      render();
    },
    rateText: (sd, v) => rateText(sd, v), unit: sd => unit(sd),
    presets(crop) { if (!W.loaded && !W.loading) { W.loading = true; loadRates(); } return (W.rates[crop] || [null, null, null, null, null]).slice(0, 5); },
  };
})();
